"""Domain models and timestamp helpers for the bi-temporal memory engine."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal

ToolSource = Literal["claude_code", "codex", "cursor", "t3_code", "manual"]
EntityKind = Literal["user", "project", "module", "decision", "tool"]

ISO_FMT = "%Y-%m-%dT%H:%M:%SZ"


def now_iso() -> str:
    """Return the current UTC timestamp in canonical ISO-8601 format."""
    return _utc_iso(datetime.now(UTC))


def _utc_iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def normalize_iso(value: str | None) -> str:
    """Normalize a date or ISO-8601 string into canonical UTC YYYY-MM-DDTHH:MM:SSZ."""
    if not value or not value.strip():
        return now_iso()
    raw = value.strip()
    if len(raw) == 7 and raw[4] == "-" and raw[:4].isdigit() and raw[5:7].isdigit():
        return f"{raw}-01T00:00:00Z"
    if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
        dt = datetime.fromisoformat(raw).replace(tzinfo=UTC)
        return _utc_iso(dt)
    candidate = f"{raw[:-1]}+00:00" if raw.endswith("Z") else raw
    try:
        dt = datetime.fromisoformat(candidate)
    except ValueError:
        return now_iso()
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return _utc_iso(dt)


def is_edge_active_at(
    valid_at: str,
    invalid_at: str | None,
    expired_at: str | None,
    as_of: str,
) -> bool:
    """Return True iff the edge is valid and not yet superseded/expired at `as_of`."""
    if valid_at > as_of:
        return False
    if invalid_at is not None and as_of >= invalid_at:
        return False
    if expired_at is not None and (invalid_at is None or as_of >= invalid_at):
        return False
    return True


@dataclass(frozen=True)
class TemporalEpisode:
    id: str
    source_tool: ToolSource
    namespace: str
    content: str
    event_time: str
    ingested_at: str
    external_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "source_tool": self.source_tool,
            "namespace": self.namespace,
            "content": self.content,
            "event_time": self.event_time,
            "ingested_at": self.ingested_at,
            "external_id": self.external_id,
            "metadata": dict(self.metadata),
        }


@dataclass(frozen=True)
class TemporalEntity:
    id: str
    name: str
    canonical_key: str
    kind: EntityKind
    aliases: list[str] = field(default_factory=list)
    summary: str = ""
    created_at: str = ""
    updated_at: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "canonical_key": self.canonical_key,
            "kind": self.kind,
            "aliases": list(self.aliases),
            "summary": self.summary,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


@dataclass(frozen=True)
class TemporalFactEdge:
    id: str
    source_id: str
    target_id: str
    source_name: str
    target_name: str
    predicate: str
    fact_text: str
    namespace: str
    source_tool: ToolSource
    source_episode_id: str
    confidence: float
    valid_at: str
    invalid_at: str | None
    created_at: str
    expired_at: str | None
    superseded_by: str | None

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "source_id": self.source_id,
            "target_id": self.target_id,
            "source_name": self.source_name,
            "target_name": self.target_name,
            "predicate": self.predicate,
            "fact_text": self.fact_text,
            "namespace": self.namespace,
            "source_tool": self.source_tool,
            "source_episode_id": self.source_episode_id,
            "confidence": round(self.confidence, 4),
            "valid_at": self.valid_at,
            "invalid_at": self.invalid_at,
            "created_at": self.created_at,
            "expired_at": self.expired_at,
            "superseded_by": self.superseded_by,
        }


@dataclass(frozen=True)
class ExtractedFact:
    source_name: str
    source_kind: EntityKind
    target_name: str
    target_kind: EntityKind
    predicate: str
    fact_text: str
    valid_at: str | None = None
    confidence: float = 0.85
    exclusive_predicate: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "source_name": self.source_name,
            "source_kind": self.source_kind,
            "target_name": self.target_name,
            "target_kind": self.target_kind,
            "predicate": self.predicate,
            "fact_text": self.fact_text,
            "valid_at": self.valid_at,
            "confidence": round(self.confidence, 4),
            "exclusive_predicate": self.exclusive_predicate,
        }


@dataclass(frozen=True)
class NamespaceNode:
    uri: str
    label: str
    count: int
    children: list[NamespaceNode] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "uri": self.uri,
            "label": self.label,
            "count": self.count,
            "children": [child.to_dict() for child in self.children],
        }


@dataclass(frozen=True)
class ConflictAuditItem:
    new_edge: TemporalFactEdge
    old_edge: TemporalFactEdge
    episode_id: str
    source_tool: ToolSource
    detected_at: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "new_edge": self.new_edge.to_dict(),
            "old_edge": self.old_edge.to_dict(),
            "episode_id": self.episode_id,
            "source_tool": self.source_tool,
            "detected_at": self.detected_at,
        }


@dataclass(frozen=True)
class ToolSyncState:
    tool_id: str
    status: str
    last_synced_at: str
    episode_count: int
    config_path: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "tool_id": self.tool_id,
            "status": self.status,
            "last_synced_at": self.last_synced_at,
            "episode_count": self.episode_count,
            "config_path": self.config_path,
        }


@dataclass(frozen=True)
class RetrievalWeights:
    bm25: float = 1.0
    vector: float = 1.0
    graph: float = 0.8

    def to_dict(self) -> dict[str, float]:
        return {"bm25": self.bm25, "vector": self.vector, "graph": self.graph}


@dataclass(frozen=True)
class RetrievalBreakdownItem:
    edge: TemporalFactEdge
    bm25_score: float
    vector_score: float
    graph_score: float
    rrf_score: float
    hop_distance: int
    estimated_tokens: int
    filtered_reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "edge": self.edge.to_dict(),
            "bm25_score": round(self.bm25_score, 4),
            "vector_score": round(self.vector_score, 4),
            "graph_score": round(self.graph_score, 4),
            "rrf_score": round(self.rrf_score, 6),
            "hop_distance": self.hop_distance,
            "estimated_tokens": self.estimated_tokens,
            "filtered_reason": self.filtered_reason,
        }


@dataclass(frozen=True)
class RetrievalResult:
    query: str
    as_of: str
    budget_tokens: int
    used_tokens: int
    abstention: bool
    abstention_reason: str | None
    hits: list[RetrievalBreakdownItem]
    filtered_out: list[RetrievalBreakdownItem]
    context_packet: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "query": self.query,
            "as_of": self.as_of,
            "budget_tokens": self.budget_tokens,
            "used_tokens": self.used_tokens,
            "abstention": self.abstention,
            "abstention_reason": self.abstention_reason,
            "hits": [item.to_dict() for item in self.hits],
            "filtered_out": [item.to_dict() for item in self.filtered_out],
            "context_packet": self.context_packet,
        }


@dataclass(frozen=True)
class SessionRetrievalResult:
    """Ranked source sessions represented in the budgeted context packet."""

    retrieved_session_ids: list[str]
    used_tokens: int
    abstention: bool
    abstention_reason: str | None
    top_snippet: str
    detail: str
    context_packet: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
