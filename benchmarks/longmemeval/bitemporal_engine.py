"""Bi-temporal turn-level retriever built on `memharness_memory.temporal` primitives."""

from __future__ import annotations

import math
import sqlite3
from xml.sax.saxutils import escape

from memharness_memory.temporal.embeddings import (
    LocalHybridEmbedder,
    build_fts_query,
    content_tokens,
    cosine_similarity,
    segment_for_fts,
)
from memharness_memory.temporal.models import is_edge_active_at
from memharness_memory.temporal.retrieval_helpers import estimate_tokens

from .bitemporal_helpers import (
    HIST_RE,
    MULTI_RE,
    RECENCY_RE,
    TurnUnit,
    build_turn_index,
    date_anchor,
    query_month_mentions,
    recency_norm,
    salient_query_tokens,
    stem_token,
)
from .loader import QuestionInput
from .metrics import BaselineOutcome

TOP_K = 5
BUDGET_TOKENS = 1500
_RRF_K = 60.0


def _bm25_turn_scores(units: list[TurnUnit], q_tokens: list[str], query: str) -> dict[int, float]:
    conn = sqlite3.connect(":memory:")
    try:
        conn.execute("CREATE VIRTUAL TABLE turn_fts USING fts5(uid UNINDEXED, body)")
        conn.executemany(
            "INSERT INTO turn_fts (uid, body) VALUES (?, ?)",
            [(str(u.uid), segment_for_fts(f"{u.text} {u.date_anchor}")) for u in units],
        )
        fts_q = build_fts_query(" ".join(q_tokens) if q_tokens else query)
        if not fts_q:
            return {}
        try:
            rows = conn.execute(
                "SELECT uid, bm25(turn_fts) AS s FROM turn_fts WHERE turn_fts MATCH ? ORDER BY s ASC LIMIT 240",
                (fts_q,),
            ).fetchall()
        except sqlite3.OperationalError:
            return {}
        if not rows:
            return {}
        max_b = max(max(0.0, -float(r[1])) for r in rows) or 1.0
        scores: dict[int, float] = {}
        for r in rows:
            uid = int(r[0])
            role_w = 1.15 if units[uid].role == "user" else 0.90
            scores[uid] = (max(0.0, -float(r[1])) / max_b) * role_w
        return scores
    finally:
        conn.close()


def _session_idf_scores(
    inp: QuestionInput, q_stems: list[str], q_months: set[str], idf: dict[str, float]
) -> tuple[dict[str, float], dict[str, set[str]], float, float]:
    sess_idf: dict[str, float] = {}
    sess_hits: dict[str, set[str]] = {}
    total_q_idf = sum(idf.get(s, 4.5) for s in q_stems) or 1.0
    max_cov = 0.0
    for sid, iso, turns in zip(
        inp.haystack_session_ids, inp.haystack_dates, inp.haystack_sessions, strict=False
    ):
        user_txt = " ".join(t["content"].lower() for t in turns if t["role"] == "user")
        all_txt = user_txt + " " + " ".join(t["content"].lower() for t in turns if t["role"] != "user")
        u_toks = content_tokens(user_txt)
        a_toks = content_tokens(all_txt)
        tok_set = {stem_token(t) for t in a_toks} | set(a_toks)
        user_set = {stem_token(t) for t in u_toks} | set(u_toks)
        hits = {s for s in q_stems if s in tok_set}
        if not hits:
            continue
        user_bonus = sum(0.28 * idf.get(s, 4.0) for s in hits if s in user_set)
        cov = sum(idf.get(s, 4.5) for s in hits) / total_q_idf
        max_cov = max(max_cov, cov)
        month_bonus = 0.22 if (q_months and any(m in date_anchor(iso).lower() for m in q_months)) else 0.0
        sess_idf[sid] = (sum(idf.get(s, 4.5) for s in hits) + user_bonus) / total_q_idf + month_bonus
        sess_hits[sid] = hits
    return sess_idf, sess_hits, total_q_idf, max_cov


def _graph_expansion_scores(
    question: str,
    sess_idf: dict[str, float],
    sess_best_turn: dict[str, TurnUnit],
    entity_to_sids: dict[str, set[str]],
) -> dict[str, float]:
    q_low = question.lower()
    seed_sids = [sid for sid, _ in sorted(sess_idf.items(), key=lambda x: x[1], reverse=True)[:5]]
    seed_ents = {ent for ent, sids in entity_to_sids.items() if len(sids) <= 12 and ent in q_low}
    for sid in seed_sids[:3]:
        if sid in sess_best_turn:
            seed_ents.update(e for e in sess_best_turn[sid].entities if 1 < len(entity_to_sids[e]) <= 8)
    scores: dict[str, float] = {}
    for ent in seed_ents:
        sids = entity_to_sids.get(ent, set())
        if len(sids) > 12:
            continue
        weight = 1.0 / math.log2(len(sids) + 2.0)
        for sid in sids:
            scores[sid] = max(scores.get(sid, 0.0), weight)
    return scores


def _rank_map(scores: dict[str, float]) -> dict[str, int]:
    return {sid: rank for rank, (sid, _) in enumerate(sorted(scores.items(), key=lambda x: x[1], reverse=True), 1)}


def _pack_context(
    as_of: str,
    abstained: bool,
    top_ids: list[str],
    units: list[TurnUnit],
    sess_best_turn: dict[str, TurnUnit],
    vec_turn_scores: dict[int, float],
) -> tuple[int, str]:
    header = f'<memharness_context as_of="{escape(as_of)}" budget="{BUDGET_TOKENS}" abstention="{str(abstained).lower()}">'
    used = estimate_tokens(header)
    top_snip = ""
    if not abstained:
        for rank, sid in enumerate(top_ids):
            u = sess_best_turn.get(sid) or max(
                (t for t in units if t.sid == sid), key=lambda t: vec_turn_scores.get(t.uid, 0.0)
            )
            clip = u.text[:480]
            if rank == 0:
                top_snip = " ".join(clip.split())[:220]
            line = f'  <episode sid="{escape(sid)}" event_time="{escape(u.event_time)}" role="{u.role}">{escape(clip)}</episode>'
            cost = estimate_tokens(line)
            if used + cost > BUDGET_TOKENS and rank > 0:
                break
            used += cost
    return used + 6, top_snip


def run_bitemporal(inp: QuestionInput, embedder: LocalHybridEmbedder) -> BaselineOutcome:
    """Turn-level 3-way hybrid retrieval with bi-temporal ordering & calibrated abstention."""
    units, sid_dates, entity_to_sids, idf = build_turn_index(inp)
    if not units:
        return BaselineOutcome([], 0, True, "", "Empty haystack; abstained.")

    q_vec = embedder.embed(inp.question)
    q_tokens = salient_query_tokens(inp.question)
    q_stems = [stem_token(t) for t in q_tokens]
    q_months = query_month_mentions(inp.question)
    is_historical = bool(HIST_RE.search(inp.question) or q_months)
    is_multi = bool(MULTI_RE.search(inp.question))
    prefers_latest = bool(RECENCY_RE.search(inp.question)) or not is_historical

    bm25_turns = _bm25_turn_scores(units, q_tokens, inp.question)
    vec_turns: dict[int, float] = {}
    sess_vec: dict[str, float] = {}
    for u in units:
        sim = cosine_similarity(q_vec, embedder.embed(u.text))
        if sim > 0.0:
            w_sim = sim * (1.06 if u.role == "user" else 0.96)
            vec_turns[u.uid] = w_sim
            if w_sim > sess_vec.get(u.sid, 0.0):
                sess_vec[u.sid] = w_sim

    sess_bm25: dict[str, float] = {}
    sess_best_turn: dict[str, TurnUnit] = {}
    for uid, score in bm25_turns.items():
        u = units[uid]
        if score > sess_bm25.get(u.sid, 0.0):
            sess_bm25[u.sid] = score
            sess_best_turn[u.sid] = u

    sess_idf, sess_hits, total_q_idf, max_cov = _session_idf_scores(inp, q_stems, q_months, idf)
    graph_scores = _graph_expansion_scores(inp.question, sess_idf, sess_best_turn, entity_to_sids)

    bm25_r, vec_r, idf_r, graph_r = _rank_map(sess_bm25), _rank_map(sess_vec), _rank_map(sess_idf), _rank_map(graph_scores)
    all_dates = sorted(sid_dates.values())
    oldest_ts, newest_ts = (all_dates[0], all_dates[-1]) if all_dates else ("", "")

    latest_excl: dict[str, str] = {}
    for u in units:
        if u.exclusive_key and u.event_time > latest_excl.get(u.exclusive_key, ""):
            latest_excl[u.exclusive_key] = u.event_time

    fused: dict[str, float] = {}
    for sid in set(bm25_r) | set(vec_r) | set(idf_r) | set(graph_r):
        rrf = (
            (1.15 / (_RRF_K + bm25_r[sid]) if sid in bm25_r else 0.0)
            + (0.75 / (_RRF_K + vec_r[sid]) if sid in vec_r else 0.0)
            + (1.55 / (_RRF_K + idf_r[sid]) if sid in idf_r else 0.0)
            + (0.45 / (_RRF_K + graph_r[sid]) if sid in graph_r else 0.0)
        )
        cov = sum(idf.get(s, 4.5) for s in sess_hits.get(sid, set())) / total_q_idf
        rec = recency_norm(sid, sid_dates, oldest_ts, newest_ts)
        best_u = sess_best_turn.get(sid)
        active_boost = 0.0
        if best_u and best_u.exclusive_key:
            end = latest_excl.get(best_u.exclusive_key)
            invalid_at = end if end and end > best_u.event_time else None
            if is_edge_active_at(best_u.event_time, invalid_at, None, inp.question_date):
                active_boost = 0.0025
        temp_boost = (0.0045 * rec * max(0.35, cov)) if (prefers_latest and not is_multi) else (0.0012 * rec)
        fused[sid] = rrf + 0.012 * cov + temp_boost + active_boost

    top_ids = [sid for sid, _ in sorted(fused.items(), key=lambda x: x[1], reverse=True)[:TOP_K]]
    top_cov = sum(idf.get(s, 4.5) for s in sess_hits.get(top_ids[0], set())) / total_q_idf if top_ids else 0.0
    missing_rare = [s for s in q_stems if s not in idf and len(s) >= 4]
    best_v = max(sess_vec.values(), default=0.0)

    abstained = False
    reason = ""
    if q_stems and missing_rare and (len(missing_rare) / len(q_stems) >= 0.25) and max_cov < 0.78:
        abstained = True
        reason = f"Abstained: distinctive query term(s) {missing_rare[:2]} absent from memory haystack."
    elif max_cov < 0.34 and best_v < 0.42:
        abstained = True
        reason = f"Abstained: top coverage ({max_cov:.2f}) and similarity ({best_v:.2f}) below guard threshold."

    used_tok, top_snip = _pack_context(inp.question_date, abstained, top_ids, units, sess_best_turn, vec_turns)
    detail = reason if abstained else f"Turn-level 3-way hybrid (FTS5+Vec+Graph+BiTemporal); top_cov={top_cov:.2f}, used={used_tok} tok."
    return BaselineOutcome([] if abstained else top_ids, used_tok, abstained, top_snip, detail)
