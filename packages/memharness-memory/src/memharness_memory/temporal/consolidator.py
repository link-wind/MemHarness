"""Entity resolution, conflict detection, and bi-temporal soft invalidation."""

from __future__ import annotations

import json
import re
import sqlite3
import uuid
from array import array
from collections.abc import Callable
from typing import Any

from .embeddings import Embedder, cosine_similarity, pack_vector, unpack_vector
from .models import EntityKind, TemporalEntity

_SEP_RE = re.compile(r"[\s_\-]+")
_OUTER_PUNCT = " .,;!?\"'()[]{}（）【】。"

ConflictJudge = Callable[[dict[str, Any], dict[str, Any]], bool]


def canonicalize_entity(name: str) -> str:
    """Normalize an entity name to a stable lookup key."""
    cleaned = name.strip(_OUTER_PUNCT).lower()
    return _SEP_RE.sub(" ", cleaned).strip()


def _normalize_fact_text(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def _row_to_entity(row: sqlite3.Row) -> TemporalEntity:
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


def _append_alias(
    conn: sqlite3.Connection, row: sqlite3.Row, surface_name: str, now_iso: str
) -> TemporalEntity:
    aliases: list[str] = json.loads(row["aliases_json"] or "[]")
    target_key = canonicalize_entity(surface_name)
    existing_keys = {canonicalize_entity(a) for a in aliases}
    existing_keys.add(str(row["canonical_key"]))
    if target_key and target_key not in existing_keys:
        aliases.append(surface_name.strip())
        conn.execute(
            "UPDATE entities SET aliases_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(aliases, ensure_ascii=False), now_iso, row["id"]),
        )
        updated = conn.execute("SELECT * FROM entities WHERE id = ?", (row["id"],)).fetchone()
        assert updated is not None
        return _row_to_entity(updated)
    return _row_to_entity(row)


def resolve_or_create_entity(
    conn: sqlite3.Connection,
    name: str,
    kind: EntityKind,
    embedder: Embedder,
    now_iso: str,
    *,
    merge_threshold: float = 0.90,
) -> TemporalEntity:
    """Resolve an entity by key, alias, or same-kind cosine similarity, else create it."""
    surface = name.strip() or "Unknown"
    canonical = canonicalize_entity(surface) or "unknown"

    exact = conn.execute(
        "SELECT * FROM entities WHERE canonical_key = ?", (canonical,)
    ).fetchone()
    if exact is not None:
        return _append_alias(conn, exact, surface, now_iso)

    same_kind_rows = conn.execute(
        "SELECT * FROM entities WHERE kind = ?", (kind,)
    ).fetchall()
    all_rows = conn.execute("SELECT * FROM entities").fetchall()

    for row in all_rows:
        aliases: list[str] = json.loads(row["aliases_json"] or "[]")
        if any(canonicalize_entity(alias) == canonical for alias in aliases):
            return _append_alias(conn, row, surface, now_iso)

    new_vec = embedder.embed(surface)
    best_row: sqlite3.Row | None = None
    best_sim = 0.0
    if any(abs(v) > 1e-9 for v in new_vec):
        for row in same_kind_rows:
            stored = unpack_vector(row["embedding"])
            sim = cosine_similarity(new_vec, stored)
            if sim > best_sim:
                best_sim = sim
                best_row = row
    if best_row is not None and best_sim >= merge_threshold:
        return _append_alias(conn, best_row, surface, now_iso)

    entity_id = f"ent_{uuid.uuid4().hex[:12]}"
    aliases_json = json.dumps([surface], ensure_ascii=False)
    conn.execute(
        """
        INSERT INTO entities (id, name, canonical_key, kind, aliases_json, summary, embedding, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, '', ?, ?, ?)
        """,
        (entity_id, surface, canonical, kind, aliases_json, pack_vector(new_vec), now_iso, now_iso),
    )
    return TemporalEntity(
        id=entity_id,
        name=surface,
        canonical_key=canonical,
        kind=kind,
        aliases=[surface],
        summary="",
        created_at=now_iso,
        updated_at=now_iso,
    )


def find_conflicting_edges(
    conn: sqlite3.Connection,
    source_id: str,
    target_id: str,
    predicate: str,
    fact_text: str,
    namespace: str,
    new_vec: array[float],
    *,
    exclusive_predicate: bool = False,
    semantic_threshold: float = 0.72,
    judge_fn: ConflictJudge | None = None,
) -> list[str]:
    """Identify active edges contradicted by the incoming fact."""
    rows = conn.execute(
        """
        SELECT id, source_id, target_id, predicate, fact_text, namespace, embedding
        FROM fact_edges
        WHERE source_id = ? AND expired_at IS NULL AND invalid_at IS NULL
        """,
        (source_id,),
    ).fetchall()
    if not rows:
        return []

    norm_new = _normalize_fact_text(fact_text)
    new_payload = {
        "source_id": source_id,
        "target_id": target_id,
        "predicate": predicate,
        "fact_text": fact_text,
        "namespace": namespace,
        "exclusive_predicate": exclusive_predicate,
    }
    conflicts: list[str] = []
    for row in rows:
        edge_id = str(row["id"])
        cand_pred = str(row["predicate"])
        cand_target = str(row["target_id"])
        cand_text = str(row["fact_text"])
        cand_ns = str(row["namespace"])
        norm_cand = _normalize_fact_text(cand_text)

        if judge_fn is not None:
            cand_payload = {
                "id": edge_id,
                "source_id": str(row["source_id"]),
                "target_id": cand_target,
                "predicate": cand_pred,
                "fact_text": cand_text,
                "namespace": cand_ns,
            }
            if judge_fn(cand_payload, new_payload):
                conflicts.append(edge_id)
            continue

        if cand_pred != predicate or norm_cand == norm_new:
            continue
        if exclusive_predicate and cand_target != target_id:
            conflicts.append(edge_id)
            continue
        if cand_target == target_id and norm_cand != norm_new:
            conflicts.append(edge_id)
            continue
        if cand_ns == namespace:
            cand_vec = unpack_vector(row["embedding"])
            if cosine_similarity(new_vec, cand_vec) >= semantic_threshold:
                conflicts.append(edge_id)
    return conflicts


def soft_invalidate_edges(
    conn: sqlite3.Connection,
    edge_ids: list[str],
    *,
    invalid_at: str,
    expired_at: str,
    superseded_by: str | None,
) -> None:
    """Stamp invalidation metadata on superseded edges without deleting them."""
    if not edge_ids:
        return
    conn.executemany(
        """
        UPDATE fact_edges
        SET invalid_at = ?, expired_at = ?, superseded_by = ?
        WHERE id = ?
        """,
        [(invalid_at, expired_at, superseded_by, edge_id) for edge_id in edge_ids],
    )
