"""Episode and fact writes inside the store's single or batch transaction."""

from __future__ import annotations

import json
import sqlite3
import uuid
from dataclasses import dataclass
from typing import Any

from .consolidator import ConflictJudge, find_conflicting_edges, resolve_or_create_entity, soft_invalidate_edges
from .embeddings import Embedder, pack_vector, segment_for_fts
from .extractor import FactExtractor, RuleFactExtractor
from .models import ExtractedFact, TemporalEpisode, TemporalFactEdge, ToolSource, normalize_iso, now_iso
from .retrieval_scoring import date_anchor
from .store_queries import EDGE_SELECT, row_to_edge, row_to_episode


@dataclass
class EpisodeWriter:
    conn: sqlite3.Connection
    embedder: Embedder
    extractor: FactExtractor
    conflict_judge: ConflictJudge | None

    def ingest(
        self,
        content: str,
        *,
        source_tool: ToolSource = "manual",
        namespace: str = "mem://general",
        event_time: str | None = None,
        external_id: str | None = None,
        facts: list[ExtractedFact] | None = None,
        metadata: dict[str, Any] | None = None,
        dialogue: bool = False,
    ) -> dict[str, Any]:
        if external_id is not None:
            existing = self.conn.execute("SELECT * FROM episodes WHERE external_id = ?", (external_id,)).fetchone()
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

        if facts is None:
            if dialogue and type(self.extractor) is RuleFactExtractor:
                # Unstructured turns are already indexed in full. Avoid duplicate note edges
                # linking unrelated conversations through a shared namespace entity.
                role = (metadata or {}).get("role")
                facts = (
                    []
                    if role == "assistant" and len(content) > 420
                    else self.extractor.extract(content, namespace=norm_ns, event_time=norm_event, include_notes=False)
                )
            else:
                facts = self.extractor.extract(content, namespace=norm_ns, event_time=norm_event)
        embedding = pack_vector(self.embedder.embed(content))
        self.conn.execute(
            """
            INSERT INTO episodes (id, source_tool, namespace, content, event_time, ingested_at, external_id, metadata_json, embedding)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (episode_id, source_tool, norm_ns, content, norm_event, ingested, external_id, meta_json, embedding),
        )
        self.conn.execute(
            "INSERT INTO episode_fts (episode_id, content, date_anchor, namespace) VALUES (?, ?, ?, ?)",
            (episode_id, segment_for_fts(content), date_anchor(norm_event), norm_ns),
        )
        created_edges: list[TemporalFactEdge] = []
        invalidated_all: list[str] = []

        for fact in facts:
            edge, conflicts = self._insert_fact(fact, episode_id, norm_ns, source_tool, norm_event, ingested)
            created_edges.append(edge)
            invalidated_all.extend(conflicts)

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
