"""Read-side row mappers, namespace tree builder, and query helpers for TemporalMemoryStore."""

from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from typing import Any

from .consolidator import canonicalize_entity
from .embeddings import Embedder, cosine_similarity, unpack_vector
from .models import (
    ConflictAuditItem,
    NamespaceNode,
    TemporalEntity,
    TemporalEpisode,
    TemporalFactEdge,
    ToolSyncState,
    normalize_iso,
)

EDGE_SELECT = """
SELECT fe.*, src.name AS source_name, tgt.name AS target_name
FROM fact_edges fe
JOIN entities src ON src.id = fe.source_id
JOIN entities tgt ON tgt.id = fe.target_id
"""


def ns_matches(value: str, prefix: str | None) -> bool:
    """Return True if `value` equals `prefix` or is nested beneath `prefix/`."""
    if not prefix:
        return True
    norm = prefix.rstrip("/")
    return value == norm or value.startswith(f"{norm}/")


def row_to_episode(row: sqlite3.Row) -> TemporalEpisode:
    return TemporalEpisode(
        id=str(row["id"]),
        source_tool=row["source_tool"],
        namespace=str(row["namespace"]),
        content=str(row["content"]),
        event_time=str(row["event_time"]),
        ingested_at=str(row["ingested_at"]),
        external_id=row["external_id"],
        metadata=json.loads(row["metadata_json"] or "{}"),
    )


def row_to_entity(row: sqlite3.Row) -> TemporalEntity:
    return TemporalEntity(
        id=str(row["id"]),
        name=str(row["name"]),
        canonical_key=str(row["canonical_key"]),
        kind=row["kind"],
        aliases=json.loads(row["aliases_json"] or "[]"),
        summary=str(row["summary"] or ""),
        created_at=str(row["created_at"]),
        updated_at=str(row["updated_at"]),
    )


def row_to_edge(row: sqlite3.Row) -> TemporalFactEdge:
    return TemporalFactEdge(
        id=str(row["id"]),
        source_id=str(row["source_id"]),
        target_id=str(row["target_id"]),
        source_name=str(row["source_name"]),
        target_name=str(row["target_name"]),
        predicate=str(row["predicate"]),
        fact_text=str(row["fact_text"]),
        namespace=str(row["namespace"]),
        source_tool=row["source_tool"],
        source_episode_id=str(row["source_episode_id"]),
        confidence=float(row["confidence"]),
        valid_at=str(row["valid_at"]),
        invalid_at=row["invalid_at"],
        created_at=str(row["created_at"]),
        expired_at=row["expired_at"],
        superseded_by=row["superseded_by"],
    )


def fetch_edge(conn: sqlite3.Connection, edge_id: str) -> TemporalFactEdge:
    row = conn.execute(f"{EDGE_SELECT} WHERE fe.id = ?", (edge_id,)).fetchone()
    if row is None:
        raise KeyError(f"Unknown edge id: {edge_id}")
    return row_to_edge(row)


def fetch_entities_by_ids(conn: sqlite3.Connection, entity_ids: set[str]) -> list[TemporalEntity]:
    if not entity_ids:
        return []
    marks = ",".join("?" for _ in entity_ids)
    rows = conn.execute(
        f"SELECT * FROM entities WHERE id IN ({marks}) ORDER BY name",
        tuple(entity_ids),
    ).fetchall()
    return [row_to_entity(r) for r in rows]


def query_entity_timeline(
    conn: sqlite3.Connection,
    embedder: Embedder,
    entity_query: str,
    *,
    start_time: str | None = None,
    end_time: str | None = None,
) -> dict[str, Any]:
    key = canonicalize_entity(entity_query)
    rows = conn.execute("SELECT * FROM entities").fetchall()
    matched: list[TemporalEntity] = []
    for row in rows:
        aliases = json.loads(row["aliases_json"] or "[]")
        if (
            row["canonical_key"] == key
            or key in str(row["canonical_key"])
            or any(key == canonicalize_entity(a) or key in canonicalize_entity(a) for a in aliases)
        ):
            matched.append(row_to_entity(row))
    if not matched and key:
        q_vec = embedder.embed(entity_query)
        scored = [(cosine_similarity(q_vec, unpack_vector(r["embedding"])), r) for r in rows]
        scored.sort(key=lambda item: item[0], reverse=True)
        if scored and scored[0][0] >= 0.45:
            matched.append(row_to_entity(scored[0][1]))
    if not matched:
        return {"query": entity_query, "entities": [], "edges": []}
    ent_ids = {e.id for e in matched}
    marks = ",".join("?" for _ in ent_ids)
    edge_rows = conn.execute(
        f"{EDGE_SELECT} WHERE fe.source_id IN ({marks}) OR fe.target_id IN ({marks}) "
        "ORDER BY fe.valid_at, fe.created_at",
        (*ent_ids, *ent_ids),
    ).fetchall()
    start_iso = normalize_iso(start_time) if start_time else None
    end_iso = normalize_iso(end_time) if end_time else None
    edges = [
        row_to_edge(r)
        for r in edge_rows
        if (not start_iso or str(r["valid_at"]) >= start_iso)
        and (not end_iso or str(r["valid_at"]) <= end_iso)
    ]
    return {"query": entity_query, "entities": matched, "edges": edges}


def build_namespace_tree(conn: sqlite3.Connection) -> list[NamespaceNode]:
    counts: dict[str, int] = defaultdict(int)
    for row in conn.execute("SELECT namespace, COUNT(*) AS cnt FROM fact_edges GROUP BY namespace"):
        counts[str(row["namespace"])] += int(row["cnt"])
    for row in conn.execute("SELECT DISTINCT namespace FROM episodes"):
        counts.setdefault(str(row["namespace"]), 0)
    tree: dict[str, dict[str, Any]] = {}
    for uri, cnt in sorted(counts.items()):
        parts = [p for p in uri.removeprefix("mem://").split("/") if p]
        if not parts:
            continue
        cursor = tree
        acc: list[str] = []
        for part in parts:
            acc.append(part)
            cur_uri = f"mem://{'/'.join(acc)}"
            node = cursor.setdefault(part, {"uri": cur_uri, "label": part, "count": 0, "children": {}})
            node["count"] += cnt
            cursor = node["children"]

    def _freeze(bucket: dict[str, dict[str, Any]]) -> list[NamespaceNode]:
        return [
            NamespaceNode(uri=v["uri"], label=v["label"], count=v["count"], children=_freeze(v["children"]))
            for _, v in sorted(bucket.items())
        ]

    return _freeze(tree)


def query_conflicts(conn: sqlite3.Connection, limit: int = 50) -> list[ConflictAuditItem]:
    rows = conn.execute(
        """
        SELECT old.id AS old_id, new.id AS new_id, new.source_episode_id AS ep_id,
               new.source_tool AS tool, old.expired_at AS detected_at
        FROM fact_edges old
        JOIN fact_edges new ON new.id = old.superseded_by
        WHERE old.superseded_by IS NOT NULL
        ORDER BY old.expired_at DESC, old.created_at DESC
        LIMIT ?
        """,
        (limit,),
    ).fetchall()
    return [
        ConflictAuditItem(
            new_edge=fetch_edge(conn, str(r["new_id"])),
            old_edge=fetch_edge(conn, str(r["old_id"])),
            episode_id=str(r["ep_id"]),
            source_tool=r["tool"],
            detected_at=str(r["detected_at"] or ""),
        )
        for r in rows
    ]


def query_episodes(
    conn: sqlite3.Connection,
    namespace: str | None = None,
    source_tool: str | None = None,
    limit: int = 100,
) -> list[TemporalEpisode]:
    clauses: list[str] = []
    params: list[Any] = []
    if source_tool:
        clauses.append("source_tool = ?")
        params.append(source_tool)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"SELECT * FROM episodes {where} ORDER BY event_time DESC, ingested_at DESC LIMIT ?",
        (*params, limit),
    ).fetchall()
    return [row_to_episode(r) for r in rows if ns_matches(str(r["namespace"]), namespace)]


def query_tool_sync_states(conn: sqlite3.Connection) -> list[ToolSyncState]:
    rows = conn.execute("SELECT * FROM tool_sync_state ORDER BY tool_id").fetchall()
    return [
        ToolSyncState(
            str(r["tool_id"]),
            str(r["status"]),
            str(r["last_synced_at"]),
            int(r["episode_count"]),
            str(r["config_path"]),
        )
        for r in rows
    ]
