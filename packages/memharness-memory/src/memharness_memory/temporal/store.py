"""SQLite-backed bi-temporal knowledge graph store."""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Iterator, Sequence
from contextlib import closing, contextmanager, suppress
from pathlib import Path
from typing import Any

from .batch_ingest import EpisodeWriter
from .consolidator import ConflictJudge
from .embeddings import Embedder, LocalHybridEmbedder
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
        read_only: bool = False,
    ) -> None:
        self.db_path = str(db_path)
        self.embedder: Embedder = embedder or LocalHybridEmbedder()
        self.extractor: FactExtractor = extractor or RuleFactExtractor()
        self.conflict_judge = conflict_judge
        self._lock = threading.RLock()
        self._read_only = read_only
        self.conn = connect_temporal_db(db_path, read_only=read_only)

    def close(self) -> None:
        with self._lock:
            if self.db_path != ":memory:" and not self._read_only:
                with suppress(sqlite3.Error):
                    self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
            self.conn.close()

    def backup_to(self, dest_path: Path) -> None:
        with self._lock, closing(sqlite3.connect(dest_path)) as destination:
            self.conn.backup(destination)

    def check_integrity(self) -> bool:
        with self._lock:
            row = self.conn.execute("PRAGMA integrity_check(1)").fetchone()
            return row is not None and row[0] == "ok"

    @contextmanager
    def _write(self) -> Iterator[None]:
        # Serialize read-modify-write (including external_id checks) across connections.
        with self._lock, self.conn:
            if not self.conn.in_transaction:
                self.conn.execute("BEGIN IMMEDIATE")
            yield

    def __enter__(self) -> TemporalMemoryStore:
        return self

    def __exit__(self, *_args: object) -> None:
        self.close()

    def _writer(self) -> EpisodeWriter:
        return EpisodeWriter(self.conn, self.embedder, self.extractor, self.conflict_judge)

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
        with self._write():
            return self._writer().ingest(
                content, source_tool=source_tool, namespace=namespace, event_time=event_time,
                external_id=external_id, facts=facts, metadata=metadata,
            )

    def ingest_episodes_batch(
        self, items: Sequence[dict[str, Any]], *, extract_facts: bool = True
    ) -> dict[str, Any]:
        """Atomically index episodes in event order, returning results in input order.

        Dialogue batches index unstructured turns as episodes and only create
        structured rule edges. Explicit facts bypass automatic extraction.
        """
        stamp = now_iso()
        ordered = [dict(item, event_time=normalize_iso(item.get("event_time") or stamp)) for item in items]
        results: list[dict[str, Any]] = [{} for _ in items]
        with self._write():
            writer = self._writer()
            for index, values in sorted(enumerate(ordered), key=lambda pair: pair[1]["event_time"]):
                if not extract_facts and values.get("facts") is None:
                    values["facts"] = []
                role = (values.get("metadata") or {}).get("role")
                results[index] = writer.ingest(**values, dialogue=role in ("user", "assistant"))
        created = [r for r in results if not r["deduplicated"]]
        return {
            "episodes": [r["episode"] for r in results],
            "created_edges": [edge for r in created for edge in r["created_edges"]],
            "invalidated_edge_ids": [eid for r in created for eid in r["invalidated_edge_ids"]],
            "deduplicated": len(results) - len(created),
        }

    def snapshot_as_of(
        self,
        as_of: str | None = None,
        *,
        namespace: str | None = None,
        include_invalidated: bool = True,
    ) -> dict[str, Any]:
        """Return active and (optionally) invalidated edges and entities at point-in-time `as_of`."""
        eff = normalize_iso(as_of) if as_of else now_iso()
        rows = self.conn.execute(
            f"{EDGE_SELECT} JOIN episodes ep ON ep.id = fe.source_episode_id "
            "WHERE ep.event_time <= ? AND fe.valid_at <= ? ORDER BY fe.valid_at, fe.created_at",
            (eff, eff),
        )
        active: list[TemporalFactEdge] = []
        invalidated: list[TemporalFactEdge] = []
        for row in rows:
            if not ns_matches(str(row["namespace"]), namespace):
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
        with self._write():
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
            return fetch_edge(self.conn, edge_id)

    def restore_edge(self, edge_id: str) -> TemporalFactEdge:
        with self._write():
            row = self.conn.execute("SELECT metadata_json FROM fact_edges WHERE id = ?", (edge_id,)).fetchone()
            if row is None:
                raise KeyError(f"Unknown edge id: {edge_id}")
            meta = json.loads(row["metadata_json"] or "{}")
            meta.pop("invalidation_reason", None)
            self.conn.execute(
                "UPDATE fact_edges SET invalid_at = NULL, expired_at = NULL, superseded_by = NULL, metadata_json = ? WHERE id = ?",
                (json.dumps(meta, ensure_ascii=False), edge_id),
            )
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
        with self._write():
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
            return ToolSyncState(tool_id, status, stamp, episode_count, config_path)

    def list_tool_sync_states(self) -> list[ToolSyncState]:
        return query_tool_sync_states(self.conn)
