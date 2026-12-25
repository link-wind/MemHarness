"""SQLite-backed bi-temporal knowledge graph store."""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

from .consolidator import (
    ConflictJudge,
    find_conflicting_edges,
    resolve_or_create_entity,
    soft_invalidate_edges,
)
from .embeddings import Embedder, LocalHybridEmbedder, pack_vector, segment_for_fts
from .extractor import FactExtractor, RuleFactExtractor
from .models import (
    ConflictAuditItem,
    ExtractedFact,
    NamespaceNode,
    TemporalEpisode,
    TemporalFactEdge,
    ToolSource,
    ToolSyncState,
    is_edge_active_at,
    normalize_iso,
    now_iso,
)
from .schema import connect_temporal_db
from .store_queries import (
    EDGE_SELECT,
    build_namespace_tree,
    fetch_edge,
    fetch_entities_by_ids,
    ns_matches,
    query_conflicts,
    query_entity_timeline,
    query_episodes,
    query_tool_sync_states,
    row_to_edge,
    row_to_episode,
)

__all__ = ["EDGE_SELECT", "TemporalMemoryStore", "ns_matches", "row_to_edge"]


class TemporalMemoryStore:
    """Zero-Docker SQLite WAL bi-temporal episodic & semantic graph store."""

    def __init__(
        self,
        db_path: Path | str,
        *,
        embedder: Embedder | None = None,
        extractor: FactExtractor | None = None,
        conflict_judge: ConflictJudge | None = None,
    ) -> None:
        self.db_path = str(db_path)
        self.embedder: Embedder = embedder or LocalHybridEmbedder()
        self.extractor: FactExtractor = extractor or RuleFactExtractor()
        self.conflict_judge = conflict_judge
        self.conn = connect_temporal_db(db_path)

    def close(self) -> None:
        self.conn.close()

    def __enter__(self) -> TemporalMemoryStore:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()

    def ingest_episode(
        self,
        content: str,
        *,
        source_tool: ToolSource = "manual",
        namespace: str = "mem://general",
        event_time: str | None = None,
        external_id: str | None = None,
        facts: list[ExtractedFact] | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Persist an episode, extract/resolve entities, soft-invalidate conflicts, and index FTS."""
        if external_id is not None:
            existing = self.conn.execute(
                "SELECT * FROM episodes WHERE external_id = ?", (external_id,)
            ).fetchone()
            if existing is not None:
                edge_rows = self.conn.execute(
                    f"{EDGE_SELECT} WHERE fe.source_episode_id = ? ORDER BY fe.created_at",
                    (existing["id"],),
                ).fetchall()
                return {
                    "episode": row_to_episode(existing),
                    "created_edges": [row_to_edge(r) for r in edge_rows],
                    "invalidated_edge_ids": [],
                    "deduplicated": True,
                }

        norm_event = normalize_iso(event_time) if event_time else now_iso()
        ingested = now_iso()
        episode_id = f"ep_{uuid.uuid4().hex[:12]}"
        meta_json = json.dumps(metadata or {}, ensure_ascii=False)
        norm_ns = namespace.strip().rstrip("/") or "mem://general"

        self.conn.execute(
            """
            INSERT INTO episodes (id, source_tool, namespace, content, event_time, ingested_at, external_id, metadata_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (episode_id, source_tool, norm_ns, content, norm_event, ingested, external_id, meta_json),
        )
        extracted = (
            facts
            if facts is not None
            else self.extractor.extract(content, namespace=norm_ns, event_time=norm_event)
        )
        created_edges: list[TemporalFactEdge] = []
        invalidated_all: list[str] = []

        for fact in extracted:
            edge, conflicts = self._insert_fact(fact, episode_id, norm_ns, source_tool, norm_event, ingested)
            created_edges.append(edge)
            invalidated_all.extend(conflicts)

        self.conn.commit()
        episode = TemporalEpisode(
            episode_id, source_tool, norm_ns, content, norm_event, ingested, external_id, dict(metadata or {})
        )
        return {
            "episode": episode,
            "created_edges": created_edges,
            "invalidated_edge_ids": invalidated_all,
            "deduplicated": False,
        }

    def _insert_fact(
        self,
        fact: ExtractedFact,
        episode_id: str,
        namespace: str,
        source_tool: ToolSource,
        event_time: str,
        ingested: str,
    ) -> tuple[TemporalFactEdge, list[str]]:
        src = resolve_or_create_entity(self.conn, fact.source_name, fact.source_kind, self.embedder, ingested)
        tgt = resolve_or_create_entity(self.conn, fact.target_name, fact.target_kind, self.embedder, ingested)
        fact_valid = normalize_iso(fact.valid_at) if fact.valid_at else event_time
        new_vec = self.embedder.embed(f"{src.name} {fact.predicate} {tgt.name} {fact.fact_text}")
        conflicts = find_conflicting_edges(
            self.conn,
            src.id,
            tgt.id,
            fact.predicate,
            fact.fact_text,
            namespace,
            new_vec,
            exclusive_predicate=fact.exclusive_predicate,
            judge_fn=self.conflict_judge,
        )
        edge_id = f"edge_{uuid.uuid4().hex[:12]}"
        self.conn.execute(
            """
            INSERT INTO fact_edges (
                id, source_id, target_id, predicate, fact_text, namespace,
                source_tool, source_episode_id, confidence, valid_at, invalid_at,
                created_at, expired_at, superseded_by, embedding, metadata_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, '{}')
            """,
            (
                edge_id,
                src.id,
                tgt.id,
                fact.predicate,
                fact.fact_text,
                namespace,
                source_tool,
                episode_id,
                fact.confidence,
                fact_valid,
                ingested,
                pack_vector(new_vec),
            ),
        )
        self.conn.execute(
            "INSERT INTO fact_fts (edge_id, fact_text, predicate, entities_text, namespace) VALUES (?, ?, ?, ?, ?)",
            (
                edge_id,
                segment_for_fts(fact.fact_text),
                segment_for_fts(fact.predicate.replace("_", " ")),
                segment_for_fts(f"{src.name} {tgt.name}"),
                segment_for_fts(namespace.removeprefix("mem://").replace("/", " ")),
            ),
        )
        if conflicts:
            soft_invalidate_edges(
                self.conn, conflicts, invalid_at=fact_valid, expired_at=ingested, superseded_by=edge_id
            )
        edge = TemporalFactEdge(
            id=edge_id,
            source_id=src.id,
            target_id=tgt.id,
            source_name=src.name,
            target_name=tgt.name,
            predicate=fact.predicate,
            fact_text=fact.fact_text,
            namespace=namespace,
            source_tool=source_tool,
            source_episode_id=episode_id,
            confidence=fact.confidence,
            valid_at=fact_valid,
            invalid_at=None,
            created_at=ingested,
            expired_at=None,
            superseded_by=None,
        )
        return edge, conflicts

    def snapshot_as_of(
        self,
        as_of: str | None = None,
        *,
        namespace: str | None = None,
        include_invalidated: bool = True,
    ) -> dict[str, Any]:
        """Return active and (optionally) invalidated edges and entities at point-in-time `as_of`."""
        eff = normalize_iso(as_of) if as_of else now_iso()
        rows = self.conn.execute(f"{EDGE_SELECT} ORDER BY fe.valid_at, fe.created_at").fetchall()
        active: list[TemporalFactEdge] = []
        invalidated: list[TemporalFactEdge] = []
        for row in rows:
            if not ns_matches(str(row["namespace"]), namespace) or str(row["valid_at"]) > eff:
                continue
            edge = row_to_edge(row)
            if is_edge_active_at(edge.valid_at, edge.invalid_at, edge.expired_at, eff):
                active.append(edge)
            elif include_invalidated:
                invalidated.append(edge)
        visible_edges = active + invalidated
        entity_ids = {e.source_id for e in visible_edges} | {e.target_id for e in visible_edges}
        return {
            "as_of": eff,
            "entities": fetch_entities_by_ids(self.conn, entity_ids),
            "active_edges": active,
            "invalidated_edges": invalidated,
            "edges": visible_edges,
        }

    def soft_invalidate_edge(self, edge_id: str, *, reason: str = "") -> TemporalFactEdge:
        row = self.conn.execute("SELECT metadata_json FROM fact_edges WHERE id = ?", (edge_id,)).fetchone()
        if row is None:
            raise KeyError(f"Unknown edge id: {edge_id}")
        meta = json.loads(row["metadata_json"] or "{}")
        if reason:
            meta["invalidation_reason"] = reason
        stamp = now_iso()
        self.conn.execute(
            "UPDATE fact_edges SET invalid_at = ?, expired_at = ?, metadata_json = ? WHERE id = ?",
            (stamp, stamp, json.dumps(meta, ensure_ascii=False), edge_id),
        )
        self.conn.commit()
        return fetch_edge(self.conn, edge_id)

    def restore_edge(self, edge_id: str) -> TemporalFactEdge:
        row = self.conn.execute("SELECT metadata_json FROM fact_edges WHERE id = ?", (edge_id,)).fetchone()
        if row is None:
            raise KeyError(f"Unknown edge id: {edge_id}")
        meta = json.loads(row["metadata_json"] or "{}")
        meta.pop("invalidation_reason", None)
        self.conn.execute(
            "UPDATE fact_edges SET invalid_at = NULL, expired_at = NULL, superseded_by = NULL, metadata_json = ? WHERE id = ?",
            (json.dumps(meta, ensure_ascii=False), edge_id),
        )
        self.conn.commit()
        return fetch_edge(self.conn, edge_id)

    def entity_timeline(
        self, entity_query: str, *, start_time: str | None = None, end_time: str | None = None
    ) -> dict[str, Any]:
        return query_entity_timeline(self.conn, self.embedder, entity_query, start_time=start_time, end_time=end_time)

    def list_namespaces(self) -> list[NamespaceNode]:
        return build_namespace_tree(self.conn)

    def list_conflicts(self, limit: int = 50) -> list[ConflictAuditItem]:
        return query_conflicts(self.conn, limit=limit)

    def list_episodes(
        self, namespace: str | None = None, source_tool: str | None = None, limit: int = 100
    ) -> list[TemporalEpisode]:
        return query_episodes(self.conn, namespace=namespace, source_tool=source_tool, limit=limit)

    def record_tool_sync(
        self, tool_id: str, status: str, episode_count: int, config_path: str = ""
    ) -> ToolSyncState:
        stamp = now_iso()
        self.conn.execute(
            """
            INSERT INTO tool_sync_state (tool_id, status, last_synced_at, episode_count, config_path)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(tool_id) DO UPDATE SET
                status = excluded.status,
                last_synced_at = excluded.last_synced_at,
                episode_count = excluded.episode_count,
                config_path = excluded.config_path
            """,
            (tool_id, status, stamp, episode_count, config_path),
        )
        self.conn.commit()
        return ToolSyncState(tool_id, status, stamp, episode_count, config_path)

    def list_tool_sync_states(self) -> list[ToolSyncState]:
        return query_tool_sync_states(self.conn)
