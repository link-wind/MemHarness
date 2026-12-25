"""Three baseline retrievers (`full_context`, `flat_vector`, `bm25_vector`) & dispatcher."""

from __future__ import annotations

import sqlite3

from memharness_memory.temporal.embeddings import (
    LocalHybridEmbedder,
    build_fts_query,
    cosine_similarity,
    segment_for_fts,
)
from memharness_memory.temporal.retrieval_helpers import estimate_tokens

from .bitemporal_engine import run_bitemporal
from .loader import QuestionInput
from .metrics import BaselineOutcome, haystack_total_tokens, session_text

BASELINE_IDS = ("full_context", "flat_vector", "bm25_vector", "memharness_bitemporal")
TOP_K = 5
BUDGET_TOKENS = 1500
RECENCY_WINDOW_TOKENS = 4096
_RRF_K = 60.0


def _snippet(text: str, max_chars: int = 220) -> str:
    compact = " ".join(text.split())
    return compact if len(compact) <= max_chars else f"{compact[:max_chars - 1]}…"


def _pack_session_budget(
    ordered_sids: list[str],
    sid_to_text: dict[str, str],
    budget_tokens: int = BUDGET_TOKENS,
) -> tuple[int, str]:
    used = 0
    top_snip = ""
    for idx, sid in enumerate(ordered_sids[:TOP_K]):
        txt = sid_to_text.get(sid, "")
        if idx == 0:
            top_snip = _snippet(txt)
        toks = estimate_tokens(txt)
        if used + toks <= budget_tokens:
            used += toks
        elif used < budget_tokens:
            used = budget_tokens
            break
    return used, top_snip


def run_full_context_recency(inp: QuestionInput) -> BaselineOutcome:
    """Measure exact full-haystack token cost and simulate a 4k-token recency window."""
    full_tokens = haystack_total_tokens(inp.haystack_sessions)
    order = sorted(
        range(len(inp.haystack_session_ids)),
        key=lambda i: inp.haystack_dates[i],
        reverse=True,
    )
    chosen: list[str] = []
    win_tokens = 0
    top_snip = ""
    for idx in order:
        txt = session_text(inp.haystack_sessions[idx])
        toks = estimate_tokens(txt)
        if chosen and win_tokens + toks > RECENCY_WINDOW_TOKENS:
            break
        if not chosen:
            top_snip = _snippet(txt)
        chosen.append(inp.haystack_session_ids[idx])
        win_tokens += toks
        if len(chosen) >= TOP_K:
            break
    return BaselineOutcome(
        retrieved_session_ids=chosen,
        context_tokens=full_tokens,
        window_tokens=min(win_tokens, RECENCY_WINDOW_TOKENS) if win_tokens > RECENCY_WINDOW_TOKENS else win_tokens,
        abstained=False,
        top_snippet=top_snip,
        detail=f"Full haystack={full_tokens:,} tok; recency window kept {len(chosen)} most recent session(s).",
    )


def run_flat_vector_rag(inp: QuestionInput, embedder: LocalHybridEmbedder) -> BaselineOutcome:
    """Pure session-level cosine vector retrieval (no BM25, no turn granularity, no temporal/graph)."""
    q_vec = embedder.embed(inp.question)
    sid_to_text: dict[str, str] = {}
    scored: list[tuple[float, str]] = []
    for sid, turns in zip(inp.haystack_session_ids, inp.haystack_sessions, strict=False):
        txt = session_text(turns)
        sid_to_text[sid] = txt
        sim = cosine_similarity(q_vec, embedder.embed(txt))
        scored.append((sim, sid))
    scored.sort(key=lambda item: item[0], reverse=True)
    top_ids = [sid for _, sid in scored[:TOP_K]]
    used, top_snip = _pack_session_budget(top_ids, sid_to_text)
    best_sim = scored[0][0] if scored else 0.0
    return BaselineOutcome(
        retrieved_session_ids=top_ids,
        context_tokens=used,
        abstained=False,
        top_snippet=top_snip,
        detail=f"Session-level vector cosine top-5 (best_sim={best_sim:.3f}, no abstention guard).",
    )


def run_bm25_vector_hybrid(inp: QuestionInput, embedder: LocalHybridEmbedder) -> BaselineOutcome:
    """Session-level FTS5 BM25 + Cosine Vector RRF (no turn granularity, no graph, no bi-temporal)."""
    q_vec = embedder.embed(inp.question)
    sid_to_text: dict[str, str] = {}
    vec_scores: list[tuple[float, str]] = []

    conn = sqlite3.connect(":memory:")
    try:
        conn.execute("CREATE VIRTUAL TABLE sess_fts USING fts5(sid UNINDEXED, body)")
        rows: list[tuple[str, str]] = []
        for sid, turns in zip(inp.haystack_session_ids, inp.haystack_sessions, strict=False):
            txt = session_text(turns)
            sid_to_text[sid] = txt
            vec_scores.append((cosine_similarity(q_vec, embedder.embed(txt)), sid))
            rows.append((sid, segment_for_fts(txt)))
        conn.executemany("INSERT INTO sess_fts (sid, body) VALUES (?, ?)", rows)

        bm25_ranked: list[str] = []
        fts_q = build_fts_query(inp.question)
        if fts_q:
            try:
                bm25_rows = conn.execute(
                    "SELECT sid, bm25(sess_fts) AS s FROM sess_fts WHERE sess_fts MATCH ? ORDER BY s ASC",
                    (fts_q,),
                ).fetchall()
                bm25_ranked = [str(r[0]) for r in bm25_rows]
            except sqlite3.OperationalError:
                bm25_ranked = []
    finally:
        conn.close()

    vec_scores.sort(key=lambda item: item[0], reverse=True)
    vec_ranked = [sid for _, sid in vec_scores]
    rrf: dict[str, float] = {}
    for rank, sid in enumerate(bm25_ranked, start=1):
        rrf[sid] = rrf.get(sid, 0.0) + 1.0 / (_RRF_K + rank)
    for rank, sid in enumerate(vec_ranked, start=1):
        rrf[sid] = rrf.get(sid, 0.0) + 1.0 / (_RRF_K + rank)
    ordered = sorted(rrf.items(), key=lambda item: item[1], reverse=True)
    top_ids = [sid for sid, _ in ordered[:TOP_K]]
    used, top_snip = _pack_session_budget(top_ids, sid_to_text)
    best_rrf = ordered[0][1] if ordered else 0.0
    return BaselineOutcome(
        retrieved_session_ids=top_ids,
        context_tokens=used,
        abstained=False,
        top_snippet=top_snip,
        detail=f"Session-level FTS5 BM25 + Vector RRF (best_rrf={best_rrf:.4f}).",
    )


def run_baseline(
    baseline_id: str,
    inp: QuestionInput,
    embedder: LocalHybridEmbedder | None = None,
) -> BaselineOutcome:
    """Dispatch one baseline strictly on `QuestionInput`."""
    emb = embedder or LocalHybridEmbedder(256)
    if baseline_id == "full_context":
        return run_full_context_recency(inp)
    if baseline_id == "flat_vector":
        return run_flat_vector_rag(inp, emb)
    if baseline_id == "bm25_vector":
        return run_bm25_vector_hybrid(inp, emb)
    if baseline_id == "memharness_bitemporal":
        return run_bitemporal(inp, emb)
    raise ValueError(f"Unknown baseline: {baseline_id}")
