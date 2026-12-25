"""Six cross-tool bi-temporal memory MCP tools backed by `temporal_memory.db`."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

from memcanvas.domain.errors import InvalidReferenceError, NotFoundError
from memharness_memory.temporal import HybridRetriever, TemporalMemoryStore
from pydantic import BaseModel, Field

TEMPORAL_TOOL_NAMES = frozenset({
    "memory_search",
    "memory_remember",
    "memory_timeline",
    "memory_namespaces",
    "memory_conflicts",
    "memory_forget",
})


class MemorySearchArgs(BaseModel):
    query: str = Field(min_length=1)
    as_of: str | None = None
    namespace: str | None = None
    budget_tokens: int = Field(default=1024, ge=64, le=16384)


class MemoryRememberArgs(BaseModel):
    content: str = Field(min_length=1)
    source_tool: Literal["claude_code", "codex", "cursor", "t3_code", "manual"] = "manual"
    namespace: str = "mem://general"
    event_time: str | None = None
    external_id: str | None = None


class MemoryTimelineArgs(BaseModel):
    entity: str = Field(min_length=1)
    start_time: str | None = None
    end_time: str | None = None


class MemoryNamespacesArgs(BaseModel):
    pass


class MemoryConflictsArgs(BaseModel):
    limit: int = Field(default=50, ge=1, le=200)


class MemoryForgetArgs(BaseModel):
    edge_id: str = Field(min_length=1)
    reason: str = ""


def temporal_tool_definitions() -> list[dict[str, Any]]:
    return [
        {
            "name": "memory_search",
            "description": "Search bi-temporal memory with 3-way BM25 + Vector + Graph RRF and abstention guard.",
            "inputSchema": MemorySearchArgs.model_json_schema(),
        },
        {
            "name": "memory_remember",
            "description": "Ingest an episode into temporal memory, extract facts, and soft-invalidate conflicts.",
            "inputSchema": MemoryRememberArgs.model_json_schema(),
        },
        {
            "name": "memory_timeline",
            "description": "Return chronological active and superseded fact edges for an entity.",
            "inputSchema": MemoryTimelineArgs.model_json_schema(),
        },
        {
            "name": "memory_namespaces",
            "description": "List the OpenViking hierarchical memory namespace tree with fact counts.",
            "inputSchema": MemoryNamespacesArgs.model_json_schema(),
        },
        {
            "name": "memory_conflicts",
            "description": "List recent conflict-resolution audit entries where new facts superseded older ones.",
            "inputSchema": MemoryConflictsArgs.model_json_schema(),
        },
        {
            "name": "memory_forget",
            "description": "Soft-invalidate a fact edge by ID while preserving its full bi-temporal history.",
            "inputSchema": MemoryForgetArgs.model_json_schema(),
        },
    ]


def call_temporal_tool(workspace_dir: Path, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    db_path = workspace_dir / "temporal_memory.db"
    workspace_dir.mkdir(parents=True, exist_ok=True)
    with TemporalMemoryStore(db_path) as store:
        if name == "memory_search":
            args = MemorySearchArgs.model_validate(arguments)
            res = HybridRetriever(store).search(
                args.query,
                as_of=args.as_of,
                namespace=args.namespace,
                budget_tokens=args.budget_tokens,
            )
            return res.to_dict()
        if name == "memory_remember":
            args = MemoryRememberArgs.model_validate(arguments)
            res = store.ingest_episode(
                args.content,
                source_tool=args.source_tool,
                namespace=args.namespace,
                event_time=args.event_time,
                external_id=args.external_id,
            )
            if args.source_tool != "manual" and not res["deduplicated"]:
                count = len(store.list_episodes(source_tool=args.source_tool, limit=5000))
                store.record_tool_sync(args.source_tool, "connected", count)
            return {
                "episode": res["episode"].to_dict(),
                "created_edges": [e.to_dict() for e in res["created_edges"]],
                "invalidated_edge_ids": list(res["invalidated_edge_ids"]),
                "deduplicated": bool(res["deduplicated"]),
            }
        if name == "memory_timeline":
            args = MemoryTimelineArgs.model_validate(arguments)
            data = store.entity_timeline(args.entity, start_time=args.start_time, end_time=args.end_time)
            return {
                "query": data["query"],
                "entities": [e.to_dict() for e in data["entities"]],
                "edges": [e.to_dict() for e in data["edges"]],
            }
        if name == "memory_namespaces":
            MemoryNamespacesArgs.model_validate(arguments)
            return {"namespaces": [n.to_dict() for n in store.list_namespaces()]}
        if name == "memory_conflicts":
            args = MemoryConflictsArgs.model_validate(arguments)
            return {"conflicts": [c.to_dict() for c in store.list_conflicts(limit=args.limit)]}
        if name == "memory_forget":
            args = MemoryForgetArgs.model_validate(arguments)
            try:
                edge = store.soft_invalidate_edge(args.edge_id, reason=args.reason)
            except KeyError as exc:
                raise NotFoundError(f"Unknown edge id: {args.edge_id}") from exc
            return {"edge": edge.to_dict()}
    raise InvalidReferenceError(f"Unknown temporal tool: {name}")
