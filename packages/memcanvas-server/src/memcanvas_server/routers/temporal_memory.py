"""Typed REST API router exposing the isolated bi-temporal memory engine at `/api/temporal`."""

from __future__ import annotations

import asyncio
import json
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from fastapi import APIRouter, HTTPException
from memharness_memory.temporal import (
    HybridRetriever,
    RetrievalWeights,
    TemporalMemoryStore,
    open_temporal_store,
    sync_local_sessions,
)

from memcanvas_server.state import ServerState

from .temporal_schemas import (
    ConflictAuditItemOut,
    ConnectedToolStatusOut,
    EdgeActionRequest,
    EntityTimelineResponse,
    IngestEpisodeRequest,
    IngestEpisodeResponse,
    LongMemEvalReportOut,
    NamespaceNodeOut,
    SyncSessionsRequest,
    SyncSessionsResponse,
    TemporalFactEdgeOut,
    TemporalSearchRequest,
    TemporalSearchResponse,
    TemporalSnapshotOut,
)
from .temporal_tools_probe import (
    probe_connected_tools,
    to_breakdown_out,
    to_conflict_out,
    to_edge_out,
    to_entity_out,
    to_episode_out,
    to_namespace_out,
)


@contextmanager
def get_temporal_store(state: ServerState, *, action: str | None = None) -> Iterator[TemporalMemoryStore]:
    """Keep the connection and its notification in the same workspace generation."""
    with state._switch_lock:
        with open_temporal_store(state.workspace_dir / "temporal_memory.db") as store:
            yield store
        if action:
            state.hub.publish_raw({"event_type": "temporal.updated", "payload": {"action": action}})


def _snapshot_sync(
    state: ServerState,
    as_of: str | None,
    namespace: str | None,
    include_invalidated: bool,
) -> TemporalSnapshotOut:
    with get_temporal_store(state) as store:
        snap = store.snapshot_as_of(
            as_of or None,
            namespace=namespace or None,
            include_invalidated=include_invalidated,
        )
        episodes = store.list_episodes(namespace=namespace or None, limit=200)
        namespaces = store.list_namespaces()
        conflicts = store.list_conflicts(limit=50)
        tools = probe_connected_tools(store, state.workspace_dir)
    return TemporalSnapshotOut(
        is_live=True,
        as_of=str(snap["as_of"]),
        entities=[to_entity_out(e) for e in snap["entities"]],
        edges=[to_edge_out(e) for e in snap["edges"]],
        active_edges=[to_edge_out(e) for e in snap["active_edges"]],
        invalidated_edges=[to_edge_out(e) for e in snap["invalidated_edges"]],
        episodes=[to_episode_out(ep) for ep in episodes],
        namespaces=[to_namespace_out(n) for n in namespaces],
        conflicts=[to_conflict_out(c) for c in conflicts],
        tools=tools,
    )


def _ingest_sync(state: ServerState, req: IngestEpisodeRequest) -> IngestEpisodeResponse:
    with get_temporal_store(state, action="episode") as store:
        res = store.ingest_episode(
            req.content,
            source_tool=req.source_tool,
            namespace=req.namespace,
            event_time=req.event_time,
            external_id=req.external_id,
            metadata=req.metadata,
        )
        if req.source_tool != "manual" and not res["deduplicated"]:
            count = len(store.list_episodes(source_tool=req.source_tool, limit=5000))
            store.record_tool_sync(req.source_tool, "connected", count)
    return IngestEpisodeResponse(
        episode=to_episode_out(res["episode"]),
        created_edges=[to_edge_out(e) for e in res["created_edges"]],
        invalidated_edge_ids=list(res["invalidated_edge_ids"]),
        deduplicated=bool(res["deduplicated"]),
    )


def _search_sync(state: ServerState, req: TemporalSearchRequest) -> TemporalSearchResponse:
    with get_temporal_store(state) as store:
        retriever = HybridRetriever(store)
        weights = RetrievalWeights(
            bm25=req.weights.bm25,
            vector=req.weights.vector,
            graph=req.weights.graph,
        )
        result = retriever.search(
            req.query,
            as_of=req.as_of or None,
            namespace=req.namespace or None,
            budget_tokens=req.budget_tokens,
            weights=weights,
            top_k=req.top_k,
        )
    return TemporalSearchResponse(
        query=result.query,
        as_of=result.as_of,
        budget_tokens=result.budget_tokens,
        used_tokens=result.used_tokens,
        abstention=result.abstention,
        abstention_reason=result.abstention_reason,
        hits=[to_breakdown_out(h) for h in result.hits],
        filtered_out=[to_breakdown_out(f) for f in result.filtered_out],
        context_packet=result.context_packet,
    )


def _timeline_sync(
    state: ServerState, entity: str, start_time: str | None, end_time: str | None
) -> EntityTimelineResponse:
    with get_temporal_store(state) as store:
        data = store.entity_timeline(entity, start_time=start_time or None, end_time=end_time or None)
    return EntityTimelineResponse(
        query=str(data["query"]),
        entities=[to_entity_out(e) for e in data["entities"]],
        edges=[to_edge_out(e) for e in data["edges"]],
    )


def _namespaces_sync(state: ServerState) -> list[NamespaceNodeOut]:
    with get_temporal_store(state) as store:
        return [to_namespace_out(n) for n in store.list_namespaces()]


def _conflicts_sync(state: ServerState, limit: int) -> list[ConflictAuditItemOut]:
    with get_temporal_store(state) as store:
        return [to_conflict_out(c) for c in store.list_conflicts(limit=limit)]


def _invalidate_sync(state: ServerState, edge_id: str, reason: str) -> TemporalFactEdgeOut:
    with get_temporal_store(state, action="invalidate_edge") as store:
        edge = store.soft_invalidate_edge(edge_id, reason=reason)
    return to_edge_out(edge)


def _restore_sync(state: ServerState, edge_id: str) -> TemporalFactEdgeOut:
    with get_temporal_store(state, action="restore_edge") as store:
        edge = store.restore_edge(edge_id)
    return to_edge_out(edge)


def _tools_sync(state: ServerState) -> list[ConnectedToolStatusOut]:
    with get_temporal_store(state) as store:
        return probe_connected_tools(store, state.workspace_dir)


def _find_eval_report_path(workspace_dir: Path) -> Path | None:
    rel = Path("benchmarks") / "results" / "longmemeval_s.json"
    exe_dir = Path(sys.executable).resolve().parent
    candidates: list[Path] = [
        workspace_dir / "eval" / "longmemeval_s.json",
        workspace_dir / "longmemeval_s.json",
    ]
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(meipass) / rel)
    candidates.extend(
        [
            exe_dir.parent / "Resources" / rel,
            exe_dir / "Resources" / rel,
            exe_dir / "_internal" / rel,
            Path.cwd() / rel,
        ]
    )
    for parent in Path(__file__).resolve().parents:
        candidate = parent / rel
        if candidate not in candidates:
            candidates.append(candidate)
    return next((p for p in candidates if p.is_file()), None)


def _eval_sync(state: ServerState) -> LongMemEvalReportOut | None:
    with state._switch_lock:
        report_path = _find_eval_report_path(state.workspace_dir)
    if report_path is None:
        return None
    raw = json.loads(report_path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        raw = {**raw, "is_preview": False}
    return LongMemEvalReportOut.model_validate(raw)


def _sync_sessions_sync(state: ServerState, req: SyncSessionsRequest) -> SyncSessionsResponse:
    with get_temporal_store(state, action="sync_sessions") as store:
        summary = sync_local_sessions(
            store,
            source=req.source,
            limit=req.limit,
            max_turns_per_file=req.max_turns_per_file,
        )
    return SyncSessionsResponse(**summary.to_dict())


def router(state: ServerState) -> APIRouter:
    api = APIRouter(prefix="/api/temporal", tags=["temporal-memory"])

    @api.get("/snapshot", response_model=TemporalSnapshotOut)
    async def get_snapshot(
        as_of: str | None = None,
        namespace: str | None = None,
        include_invalidated: bool = True,
    ) -> TemporalSnapshotOut:
        return await asyncio.to_thread(_snapshot_sync, state, as_of, namespace, include_invalidated)

    @api.post("/episodes", response_model=IngestEpisodeResponse)
    async def post_episode(req: IngestEpisodeRequest) -> IngestEpisodeResponse:
        return await asyncio.to_thread(_ingest_sync, state, req)

    @api.post("/search", response_model=TemporalSearchResponse)
    async def post_search(req: TemporalSearchRequest) -> TemporalSearchResponse:
        return await asyncio.to_thread(_search_sync, state, req)

    @api.get("/timeline", response_model=EntityTimelineResponse)
    async def get_timeline(
        entity: str,
        start_time: str | None = None,
        end_time: str | None = None,
    ) -> EntityTimelineResponse:
        return await asyncio.to_thread(_timeline_sync, state, entity, start_time, end_time)

    @api.get("/namespaces", response_model=list[NamespaceNodeOut])
    async def get_namespaces() -> list[NamespaceNodeOut]:
        return await asyncio.to_thread(_namespaces_sync, state)

    @api.get("/conflicts", response_model=list[ConflictAuditItemOut])
    async def get_conflicts(limit: int = 50) -> list[ConflictAuditItemOut]:
        safe_limit = max(1, min(limit, 200))
        return await asyncio.to_thread(_conflicts_sync, state, safe_limit)

    @api.post("/edges/{edge_id}/invalidate", response_model=TemporalFactEdgeOut)
    async def post_invalidate_edge(
        edge_id: str, req: EdgeActionRequest | None = None
    ) -> TemporalFactEdgeOut:
        reason = req.reason if req is not None else ""
        try:
            return await asyncio.to_thread(_invalidate_sync, state, edge_id, reason)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=f"Unknown edge id: {edge_id}") from exc

    @api.post("/edges/{edge_id}/restore", response_model=TemporalFactEdgeOut)
    async def post_restore_edge(edge_id: str) -> TemporalFactEdgeOut:
        try:
            return await asyncio.to_thread(_restore_sync, state, edge_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=f"Unknown edge id: {edge_id}") from exc

    @api.get("/tools", response_model=list[ConnectedToolStatusOut])
    async def get_tools() -> list[ConnectedToolStatusOut]:
        return await asyncio.to_thread(_tools_sync, state)

    @api.post("/sync-sessions", response_model=SyncSessionsResponse)
    async def post_sync_sessions(req: SyncSessionsRequest | None = None) -> SyncSessionsResponse:
        return await asyncio.to_thread(_sync_sessions_sync, state, req or SyncSessionsRequest())

    @api.get("/eval", response_model=LongMemEvalReportOut)
    async def get_eval_report() -> LongMemEvalReportOut:
        report = await asyncio.to_thread(_eval_sync, state)
        if report is None:
            raise HTTPException(status_code=404, detail="No LongMemEval_S evaluation report found.")
        return report

    return api
