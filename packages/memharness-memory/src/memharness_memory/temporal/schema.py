"""SQLite WAL schema definition and connection helper for temporal memory."""

from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS episodes (
    id TEXT PRIMARY KEY,
    source_tool TEXT NOT NULL,
    namespace TEXT NOT NULL,
    content TEXT NOT NULL,
    event_time TEXT NOT NULL,
    ingested_at TEXT NOT NULL,
    external_id TEXT UNIQUE,
    metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS entities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    canonical_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    aliases_json TEXT NOT NULL DEFAULT '[]',
    summary TEXT NOT NULL DEFAULT '',
    embedding BLOB,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fact_edges (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    predicate TEXT NOT NULL,
    fact_text TEXT NOT NULL,
    namespace TEXT NOT NULL,
    source_tool TEXT NOT NULL,
    source_episode_id TEXT NOT NULL,
    confidence REAL NOT NULL DEFAULT 0.85,
    valid_at TEXT NOT NULL,
    invalid_at TEXT,
    created_at TEXT NOT NULL,
    expired_at TEXT,
    superseded_by TEXT,
    embedding BLOB,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    FOREIGN KEY (source_id) REFERENCES entities(id),
    FOREIGN KEY (target_id) REFERENCES entities(id),
    FOREIGN KEY (source_episode_id) REFERENCES episodes(id)
);

CREATE VIRTUAL TABLE IF NOT EXISTS fact_fts USING fts5(
    edge_id UNINDEXED,
    fact_text,
    predicate,
    entities_text,
    namespace,
    tokenize='unicode61'
);

CREATE TABLE IF NOT EXISTS tool_sync_state (
    tool_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    last_synced_at TEXT NOT NULL,
    episode_count INTEGER NOT NULL DEFAULT 0,
    config_path TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_fact_edges_src_tgt ON fact_edges(source_id, target_id);
CREATE INDEX IF NOT EXISTS idx_fact_edges_namespace ON fact_edges(namespace);
CREATE INDEX IF NOT EXISTS idx_fact_edges_valid_invalid ON fact_edges(valid_at, invalid_at);
CREATE INDEX IF NOT EXISTS idx_fact_edges_expired ON fact_edges(expired_at);
CREATE INDEX IF NOT EXISTS idx_fact_edges_episode ON fact_edges(source_episode_id);
"""


def init_schema(conn: sqlite3.Connection) -> None:
    """Create all tables, FTS5 virtual table, and indices idempotently."""
    conn.executescript(SCHEMA_SQL)


def connect_temporal_db(db_path: Path | str) -> sqlite3.Connection:
    """Open a SQLite connection configured with WAL, foreign keys, and busy timeout."""
    target = str(db_path)
    if target != ":memory:":
        path = Path(db_path).expanduser().resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        target = str(path)
    conn = sqlite3.connect(target, timeout=5.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=5000;")
    init_schema(conn)
    return conn
