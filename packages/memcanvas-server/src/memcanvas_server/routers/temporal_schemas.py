"""Strict Pydantic v2 schemas for the `/api/temporal/*` REST API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ToolSourceLiteral = Literal["claude_code", "codex", "cursor", "t3_code", "manual"]
EntityKindLiteral = Literal["user", "project", "module", "decision", "tool"]
ConnectedToolId = Literal["claude_code", "codex", "cursor", "t3_code"]
ToolStatusLiteral = Literal["connected", "idle", "available"]


class TemporalEpisodeOut(BaseModel):
    id: str
    source_tool: ToolSourceLiteral
    namespace: str
    content: str
    event_time: str
    ingested_at: str
    external_id: str | None = None
    metadata: dict[str, str | int | float | bool | None] = Field(default_factory=dict)


class TemporalEntityOut(BaseModel):
    id: str
    name: str
    canonical_key: str
    kind: EntityKindLiteral
    aliases: list[str] = Field(default_factory=list)
    summary: str = ""
    created_at: str = ""
    updated_at: str = ""


class TemporalFactEdgeOut(BaseModel):
    id: str
    source_id: str
    target_id: str
    source_name: str
    target_name: str
    predicate: str
    fact_text: str
    namespace: str
    source_tool: ToolSourceLiteral
    source_episode_id: str
    confidence: float
    valid_at: str
    invalid_at: str | None = None
    created_at: str
    expired_at: str | None = None
    superseded_by: str | None = None


class NamespaceNodeOut(BaseModel):
    uri: str
    label: str
    count: int
    children: list[NamespaceNodeOut] = Field(default_factory=list)


NamespaceNodeOut.model_rebuild()


class ConflictAuditItemOut(BaseModel):
    new_edge: TemporalFactEdgeOut
    old_edge: TemporalFactEdgeOut
    episode_id: str
    source_tool: ToolSourceLiteral
    detected_at: str


class ConnectedToolStatusOut(BaseModel):
    tool: ConnectedToolId
    display_name: str
    status: ToolStatusLiteral
    episode_count: int
    last_synced_at: str
    transport: Literal["stdio", "http-sse"]
    config_path: str = ""
    config_detected: bool = False
    cli_command: str
    mcp_snippet: str


class TemporalSnapshotOut(BaseModel):
    is_live: bool = True
    as_of: str
    entities: list[TemporalEntityOut]
    edges: list[TemporalFactEdgeOut]
    active_edges: list[TemporalFactEdgeOut]
    invalidated_edges: list[TemporalFactEdgeOut]
    episodes: list[TemporalEpisodeOut]
    namespaces: list[NamespaceNodeOut]
    conflicts: list[ConflictAuditItemOut]
    tools: list[ConnectedToolStatusOut]


class IngestEpisodeRequest(BaseModel):
    content: str = Field(min_length=1, max_length=16000)
    source_tool: ToolSourceLiteral = "manual"
    namespace: str = "mem://general"
    event_time: str | None = None
    external_id: str | None = None
    metadata: dict[str, str | int | float | bool | None] = Field(default_factory=dict)


class IngestEpisodeResponse(BaseModel):
    episode: TemporalEpisodeOut
    created_edges: list[TemporalFactEdgeOut]
    invalidated_edge_ids: list[str]
    deduplicated: bool


class TemporalSearchWeightsIn(BaseModel):
    bm25: float = Field(default=1.0, ge=0.0, le=5.0)
    vector: float = Field(default=1.0, ge=0.0, le=5.0)
    graph: float = Field(default=0.8, ge=0.0, le=5.0)


class TemporalSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=2000)
    as_of: str | None = None
    namespace: str | None = None
    budget_tokens: int = Field(default=1024, ge=64, le=16384)
    top_k: int = Field(default=10, ge=1, le=50)
    weights: TemporalSearchWeightsIn = Field(default_factory=TemporalSearchWeightsIn)


class RetrievalBreakdownItemOut(BaseModel):
    edge: TemporalFactEdgeOut
    bm25_score: float
    vector_score: float
    graph_score: float
    rrf_score: float
    hop_distance: int
    estimated_tokens: int
    filtered_reason: str | None = None


class TemporalSearchResponse(BaseModel):
    query: str
    as_of: str
    budget_tokens: int
    used_tokens: int
    abstention: bool
    abstention_reason: str | None = None
    hits: list[RetrievalBreakdownItemOut]
    filtered_out: list[RetrievalBreakdownItemOut]
    context_packet: str


class EntityTimelineResponse(BaseModel):
    query: str
    entities: list[TemporalEntityOut]
    edges: list[TemporalFactEdgeOut]


class EdgeActionRequest(BaseModel):
    reason: str = ""


class SyncSessionsRequest(BaseModel):
    source: Literal["all", "claude", "codex"] = "all"
    limit: int = Field(default=20, ge=1, le=200)
    max_turns_per_file: int = Field(default=10, ge=1, le=50)


class SyncSessionsResponse(BaseModel):
    source: Literal["all", "claude", "codex"]
    scanned_files: int
    imported_episodes: int
    deduplicated_episodes: int
    skipped_turns: int
    created_edges: int
    errors: list[str]
    by_tool: dict[str, int]
