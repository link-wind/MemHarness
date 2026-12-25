"""Zero-Docker pure-stdlib bi-temporal knowledge graph & 3-way hybrid retrieval engine."""

from .consolidator import (
    canonicalize_entity,
    find_conflicting_edges,
    resolve_or_create_entity,
    soft_invalidate_edges,
)
from .embeddings import (
    Embedder,
    LocalHybridEmbedder,
    OpenAICompatEmbedder,
    cosine_similarity,
    pack_vector,
    segment_for_fts,
    tokenize_bilingual,
    unpack_vector,
)
from .extractor import FactExtractor, LLMFactExtractor, RuleFactExtractor, resolve_relative_time
from .factory import FallbackEmbedder, TemporalEngineConfig, open_temporal_store, validate_temporal_database
from .models import (
    ConflictAuditItem,
    EntityKind,
    ExtractedFact,
    NamespaceNode,
    RetrievalBreakdownItem,
    RetrievalResult,
    RetrievalWeights,
    SessionRetrievalResult,
    TemporalEntity,
    TemporalEpisode,
    TemporalFactEdge,
    ToolSource,
    ToolSyncState,
    is_edge_active_at,
    normalize_iso,
    now_iso,
)
from .retrieval import HybridRetriever
from .schema import connect_temporal_db, init_schema
from .session_sync import SessionSyncSummary, SyncSource, sync_local_sessions
from .store import TemporalMemoryStore

__all__ = [
    "ConflictAuditItem",
    "Embedder",
    "EntityKind",
    "ExtractedFact",
    "FactExtractor",
    "FallbackEmbedder",
    "HybridRetriever",
    "LLMFactExtractor",
    "LocalHybridEmbedder",
    "NamespaceNode",
    "OpenAICompatEmbedder",
    "RetrievalBreakdownItem",
    "RetrievalResult",
    "RetrievalWeights",
    "RuleFactExtractor",
    "SessionRetrievalResult",
    "SessionSyncSummary",
    "SyncSource",
    "TemporalEngineConfig",
    "TemporalEntity",
    "TemporalEpisode",
    "TemporalFactEdge",
    "TemporalMemoryStore",
    "ToolSource",
    "ToolSyncState",
    "canonicalize_entity",
    "connect_temporal_db",
    "cosine_similarity",
    "find_conflicting_edges",
    "init_schema",
    "is_edge_active_at",
    "normalize_iso",
    "now_iso",
    "open_temporal_store",
    "pack_vector",
    "resolve_or_create_entity",
    "resolve_relative_time",
    "segment_for_fts",
    "soft_invalidate_edges",
    "sync_local_sessions",
    "tokenize_bilingual",
    "unpack_vector",
    "validate_temporal_database",
]
