"""3-way hybrid retrieval (FTS5 BM25 + Vector + 1-2 hop Graph) with RRF and abstention."""

from __future__ import annotations

from collections import defaultdict

from .consolidator import canonicalize_entity
from .embeddings import build_fts_query, cosine_similarity, unpack_vector
from .models import (
    RetrievalBreakdownItem,
    RetrievalResult,
    RetrievalWeights,
    TemporalFactEdge,
    now_iso,
)
from .retrieval_helpers import (
    build_context_packet,
    estimate_tokens,
    filter_reason,
    fuse_rrf,
    infer_as_of_from_query,
)
from .store import EDGE_SELECT, TemporalMemoryStore, ns_matches, row_to_edge


class HybridRetriever:
    """Bi-temporal hybrid retriever combining FTS5 BM25, cosine vector, and 1-2 hop graph walk."""

    def __init__(self, store: TemporalMemoryStore) -> None:
        self.store = store

    def infer_as_of(self, query: str, explicit_as_of: str | None) -> str | None:
        return infer_as_of_from_query(query, explicit_as_of)

    def _abstain(
        self,
        query: str,
        as_of: str,
        budget_tokens: int,
        reason: str,
        filtered_out: list[RetrievalBreakdownItem],
    ) -> RetrievalResult:
        return RetrievalResult(
            query=query,
            as_of=as_of,
            budget_tokens=budget_tokens,
            used_tokens=0,
            abstention=True,
            abstention_reason=reason,
            hits=[],
            filtered_out=filtered_out,
            context_packet=build_context_packet(as_of, budget_tokens, 0, True, []),
        )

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
        eff_as_of = self.infer_as_of(query, as_of) or now_iso()
        w = weights or RetrievalWeights()
        rows = self.store.conn.execute(EDGE_SELECT).fetchall()
        scoped_rows = [r for r in rows if ns_matches(str(r["namespace"]), namespace)]
        if not scoped_rows:
            return self._abstain(query, eff_as_of, budget_tokens, "No memories stored in scope.", [])

        edges: dict[str, TemporalFactEdge] = {str(r["id"]): row_to_edge(r) for r in scoped_rows}
        vecs = {str(r["id"]): unpack_vector(r["embedding"]) for r in scoped_rows}

        bm25_scores = self._bm25_channel(query, set(edges.keys()))
        vec_scores = self._vector_channel(query, vecs)
        graph_scores, hops = self._graph_channel(query, edges, bm25_scores, vec_scores, eff_as_of)
        rrf_scores = fuse_rrf(bm25_scores, vec_scores, graph_scores, w)
        ranked_ids = sorted(
            (eid for eid, score in rrf_scores.items() if score > 0.0),
            key=lambda eid: rrf_scores[eid],
            reverse=True,
        )

        active_candidates: list[RetrievalBreakdownItem] = []
        filtered_out: list[RetrievalBreakdownItem] = []
        for eid in ranked_ids:
            edge = edges[eid]
            line_text = f"{edge.source_name} --{edge.predicate}--> {edge.target_name}: {edge.fact_text}"
            item = RetrievalBreakdownItem(
                edge=edge,
                bm25_score=bm25_scores.get(eid, 0.0),
                vector_score=vec_scores.get(eid, 0.0),
                graph_score=graph_scores.get(eid, 0.0),
                rrf_score=rrf_scores[eid],
                hop_distance=hops.get(eid, 0),
                estimated_tokens=estimate_tokens(line_text),
                filtered_reason=filter_reason(edge, eff_as_of),
            )
            if item.filtered_reason is not None:
                filtered_out.append(item)
            else:
                active_candidates.append(item)

        if not active_candidates:
            reason = (
                "Matching facts exist only outside the requested point-in-time window."
                if filtered_out
                else "No relevant facts matched the query."
            )
            return self._abstain(query, eff_as_of, budget_tokens, reason, filtered_out)

        best = active_candidates[0]
        has_grounding = any(
            c.bm25_score > 0.0 or c.vector_score >= 0.24 or c.graph_score > 0.0
            for c in active_candidates[:3]
        )
        if best.rrf_score < abstention_threshold or not has_grounding:
            reason = (
                f"Top relevance score ({best.rrf_score:.4f}) below abstention threshold "
                f"({abstention_threshold:.4f}) or insufficient lexical/semantic grounding."
            )
            return self._abstain(query, eff_as_of, budget_tokens, reason, filtered_out)

        hits, filtered_out, used_tokens = self._pack_budget(
            active_candidates, filtered_out, top_k, budget_tokens, abstention_threshold
        )
        return RetrievalResult(
            query=query,
            as_of=eff_as_of,
            budget_tokens=budget_tokens,
            used_tokens=used_tokens,
            abstention=False,
            abstention_reason=None,
            hits=hits,
            filtered_out=filtered_out,
            context_packet=build_context_packet(eff_as_of, budget_tokens, used_tokens, False, hits),
        )

    def _pack_budget(
        self,
        active_candidates: list[RetrievalBreakdownItem],
        filtered_out: list[RetrievalBreakdownItem],
        top_k: int,
        budget_tokens: int,
        abstention_threshold: float,
    ) -> tuple[list[RetrievalBreakdownItem], list[RetrievalBreakdownItem], int]:
        hits: list[RetrievalBreakdownItem] = []
        used_tokens = 0
        for item in active_candidates:
            if item.rrf_score < abstention_threshold * 0.5 and hits:
                continue
            if len(hits) >= top_k:
                break
            if used_tokens + item.estimated_tokens > budget_tokens and hits:
                filtered_out.append(
                    RetrievalBreakdownItem(
                        edge=item.edge,
                        bm25_score=item.bm25_score,
                        vector_score=item.vector_score,
                        graph_score=item.graph_score,
                        rrf_score=item.rrf_score,
                        hop_distance=item.hop_distance,
                        estimated_tokens=item.estimated_tokens,
                        filtered_reason="over_budget",
                    )
                )
                continue
            hits.append(item)
            used_tokens += item.estimated_tokens
        return hits, filtered_out, used_tokens

    def _bm25_channel(self, query: str, allowed_ids: set[str]) -> dict[str, float]:
        fts_q = build_fts_query(query)
        if not fts_q:
            return {}
        try:
            rows = self.store.conn.execute(
                "SELECT edge_id, bm25(fact_fts) AS score FROM fact_fts WHERE fact_fts MATCH ?",
                (fts_q,),
            ).fetchall()
        except Exception:
            return {}
        raw = {
            str(r["edge_id"]): max(0.0, -float(r["score"]))
            for r in rows
            if str(r["edge_id"]) in allowed_ids
        }
        max_val = max(raw.values(), default=0.0)
        return {eid: val / max_val for eid, val in raw.items()} if max_val > 1e-12 else {}

    def _vector_channel(self, query: str, vecs: dict[str, object]) -> dict[str, float]:
        q_vec = self.store.embedder.embed(query)
        scores: dict[str, float] = {}
        for eid, vec in vecs.items():
            sim = cosine_similarity(q_vec, vec)  # type: ignore[arg-type]
            if sim > 0.0:
                scores[eid] = sim
        return scores

    def _graph_channel(
        self,
        query: str,
        edges: dict[str, TemporalFactEdge],
        bm25_scores: dict[str, float],
        vec_scores: dict[str, float],
        as_of: str,
    ) -> tuple[dict[str, float], dict[str, int]]:
        adj: dict[str, list[str]] = defaultdict(list)
        entity_names: dict[str, str] = {}
        for eid, edge in edges.items():
            if filter_reason(edge, as_of) is not None:
                continue
            adj[edge.source_id].append(eid)
            adj[edge.target_id].append(eid)
            entity_names[edge.source_id] = edge.source_name
            entity_names[edge.target_id] = edge.target_name

        seed_scores: dict[str, float] = {}
        for eid in edges:
            b = bm25_scores.get(eid, 0.0)
            v = vec_scores.get(eid, 0.0)
            if b > 0.0 or v >= 0.24:
                seed_scores[eid] = max(b, v)

        top_seed_edges = sorted(seed_scores.items(), key=lambda x: x[1], reverse=True)[:6]
        seed_entities: dict[str, float] = {}
        hops: dict[str, int] = {eid: 0 for eid, _ in top_seed_edges}
        for eid, score in top_seed_edges:
            e = edges[eid]
            seed_entities[e.source_id] = max(seed_entities.get(e.source_id, 0.0), score)
            seed_entities[e.target_id] = max(seed_entities.get(e.target_id, 0.0), score)

        norm_query = canonicalize_entity(query)
        for ent_id, ent_name in entity_names.items():
            key = canonicalize_entity(ent_name)
            if len(key) >= 2 and key in norm_query:
                seed_entities[ent_id] = max(seed_entities.get(ent_id, 0.0), 0.9)

        graph_scores: dict[str, float] = {}
        hop1_entities: dict[str, float] = {}
        for ent_id, ent_score in seed_entities.items():
            for eid in adj.get(ent_id, ()):
                edge = edges[eid]
                cand_score = round(0.75 * ent_score, 6)
                if eid not in hops:
                    hops[eid] = 1
                graph_scores[eid] = max(graph_scores.get(eid, 0.0), cand_score)
                for nbr in (edge.source_id, edge.target_id):
                    if nbr not in seed_entities:
                        hop1_entities[nbr] = max(hop1_entities.get(nbr, 0.0), cand_score)

        for ent_id, ent_score in hop1_entities.items():
            for eid in adj.get(ent_id, ()):
                cand_score = round(0.45 * ent_score, 6)
                if eid not in hops:
                    hops[eid] = 2
                graph_scores[eid] = max(graph_scores.get(eid, 0.0), cand_score)

        return graph_scores, hops
