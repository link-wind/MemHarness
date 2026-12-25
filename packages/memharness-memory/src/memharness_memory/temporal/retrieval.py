"""Rank facts and sessions over the same visible SQLite evidence."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from .extractor import replacement_source
from .models import (
    RetrievalBreakdownItem,
    RetrievalResult,
    RetrievalWeights,
    SessionRetrievalResult,
    TemporalFactEdge,
    now_iso,
)
from .retrieval_channels import Evidence, collect_evidence
from .retrieval_helpers import (
    build_context_packet,
    estimate_tokens,
    fuse_rrf,
    infer_as_of_from_query,
    pack_sessions,
)
from .retrieval_scoring import Grounding, QuerySignals, recency_norm
from .store import TemporalMemoryStore


@dataclass
class RankedHit:
    best: Evidence
    rrf: float
    score: float
    coverage: float


def _rank(
    items: list[Evidence], query: QuerySignals, weights: RetrievalWeights, *, sessions: bool, threshold: float
) -> tuple[list[RankedHit], str | None]:
    if not items:
        return [], "No visible memories in scope."
    groups: dict[str, list[Evidence]] = defaultdict(list)
    for item in items:
        if sessions:
            groups[item.session].append(item)
        elif item.edge:
            groups[item.edge.id].append(item)
    terms = {key: set().union(*(e.terms for e in group)) for key, group in groups.items()}
    grounding = Grounding.from_corpus(query, list(terms.values()))
    bm25 = {key: max(e.bm25 for e in group) for key, group in groups.items()}
    vectors = {key: max(e.vector for e in group) for key, group in groups.items()}
    graph = {key: max(e.graph for e in group) for key, group in groups.items()}
    coverage = {key: grounding.coverage(matches) for key, matches in terms.items()}
    lexical = {}
    for key, group in groups.items():
        user_terms = set().union(*(e.terms for e in group if e.role == "user"))
        lexical[key] = coverage[key] + 0.28 * grounding.coverage(user_terms)
    rrf = fuse_rrf(bm25, vectors, graph, weights, lexical)
    oldest = min(e.stamp for e in items)
    newest = max(e.stamp for e in items)

    def strength(e: Evidence) -> float:
        return (
            weights.bm25 * (e.bm25 + grounding.coverage(e.terms)) + weights.vector * e.vector + weights.graph * e.graph
        )

    hits: list[RankedHit] = []
    for key, group in groups.items():
        best = max(group, key=strength)
        if not rrf.get(key) or not (bm25[key] or coverage[key] or graph[key] or vectors[key] >= 0.24):
            continue
        score = rrf[key] + 0.018 * weights.bm25 * lexical[key]
        score += 0.008 * weights.bm25 * bm25[key] + 0.008 * weights.vector * vectors[key]
        score += 0.0025 if best.edge and best.edge.predicate != "RECORDED_NOTE" else 0
        if int(best.episode.event_time[5:7]) in query.months:
            score += 0.012
        score += query.recency * recency_norm(best.stamp, oldest, newest) * max(0.35, coverage[key])
        hits.append(RankedHit(best, rrf[key], score, coverage[key]))

    hits.sort(key=lambda h: h.score, reverse=True)
    if not hits or hits[0].rrf < threshold:
        return [], "No relevant evidence above the retrieval threshold."
    grounded = any(h.best.bm25 or h.coverage or h.best.vector >= 0.24 or h.best.graph for h in hits[:3])
    if weights.bm25 > 0:
        reason = grounding.abstention_reason(query, max(coverage.values()), max(vectors.values()), grounded=grounded)
        if reason:
            return [], reason
    if query.recency and weights.graph > 0:
        # A later explicit replacement may name only the old value, omitting
        # the topic words that grounded the earlier session.
        anchor = hits[0]
        for hit in hits[1:]:
            if hit.best.stamp <= anchor.best.stamp or not hit.best.graph:
                continue
            previous = replacement_source(hit.best.text)
            if previous and previous in anchor.best.text.lower():
                hit.score = max(hit.score, anchor.score + query.recency * recency_norm(hit.best.stamp, oldest, newest))
        hits.sort(key=lambda h: h.score, reverse=True)
    return hits, None


def _breakdown(edge: TemporalFactEdge, hit: RankedHit | None, reason: str | None) -> RetrievalBreakdownItem:
    line = f"{edge.source_name} --{edge.predicate}--> {edge.target_name}: {edge.fact_text}"
    return RetrievalBreakdownItem(
        edge=edge,
        bm25_score=hit.best.bm25 if hit else 0.0,
        vector_score=hit.best.vector if hit else 0.0,
        graph_score=hit.best.graph if hit else 0.0,
        rrf_score=hit.rrf if hit else 0.0,
        hop_distance=hit.best.hop if hit else 0,
        estimated_tokens=estimate_tokens(line),
        filtered_reason=reason,
    )


class HybridRetriever:
    """Shared BM25, cosine, graph and bi-temporal ranking for facts and sessions."""

    def __init__(self, store: TemporalMemoryStore) -> None:
        self.store = store

    def infer_as_of(self, query: str, explicit_as_of: str | None) -> str | None:
        return infer_as_of_from_query(query, explicit_as_of)

    def _retrieve(
        self,
        query: str,
        as_of: str,
        namespace: str | None,
        weights: RetrievalWeights | None,
        *,
        sessions: bool,
        threshold: float,
    ) -> tuple[list[RankedHit], str | None, list[tuple[TemporalFactEdge, str]]]:
        signals = QuerySignals.parse(query)
        w = weights or RetrievalWeights()
        items, filtered = collect_evidence(self.store, query, signals, as_of, namespace, w, sessions=sessions)
        ranked, reason = _rank(items, signals, w, sessions=sessions, threshold=threshold)
        return ranked, reason, filtered

    def search(
        self,
        query: str,
        *,
        as_of: str | None = None,
        namespace: str | None = None,
        budget_tokens: int = 1024,
        weights: RetrievalWeights | None = None,
        top_k: int = 10,
        abstention_threshold: float = 0.012,
    ) -> RetrievalResult:
        stamp = self.infer_as_of(query, as_of) or now_iso()
        ranked, reason, excluded = self._retrieve(
            query, stamp, namespace, weights, sessions=False, threshold=abstention_threshold
        )
        filtered = [_breakdown(edge, None, why) for edge, why in excluded]
        hits: list[RetrievalBreakdownItem] = []
        used = 0
        for hit in ranked:
            if len(hits) >= top_k:
                break
            if hits and hit.rrf < abstention_threshold * 0.5:
                continue
            edge = hit.best.edge
            assert edge is not None
            item = _breakdown(edge, hit, None)
            if hits and used + item.estimated_tokens > budget_tokens:
                filtered.append(_breakdown(edge, hit, "over_budget"))
                continue
            hits.append(item)
            used += item.estimated_tokens
        return RetrievalResult(
            query,
            stamp,
            budget_tokens,
            used,
            not hits,
            reason,
            hits,
            filtered,
            build_context_packet(stamp, budget_tokens, used, not hits, hits),
        )

    def search_sessions(
        self,
        query: str,
        *,
        as_of: str | None = None,
        namespace: str | None = None,
        budget_tokens: int = 1500,
        top_k: int = 5,
        weights: RetrievalWeights | None = None,
    ) -> SessionRetrievalResult:
        stamp = self.infer_as_of(query, as_of) or now_iso()
        ranked, reason, _ = self._retrieve(query, stamp, namespace, weights, sessions=True, threshold=0.012)
        selected = [hit.best for hit in ranked[: max(0, top_k)]]
        return pack_sessions(stamp, budget_tokens, selected, reason)
