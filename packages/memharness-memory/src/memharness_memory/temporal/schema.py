"""SQLite WAL schema definition and connection helper for temporal memory."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path

from .embeddings import segment_for_fts
from .retrieval_scoring import date_anchor

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS episodes (
    id TEXT PRIMARY KEY,
    source_tool TEXT NOT NULL,
    namespace TEXT NOT NULL,
    content TEXT NOT NULL,
    event_time TEXT NOT NULL,
    ingested_at TEXT NOT NULL,
    external_id TEXT UNIQUE,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    embedding BLOB
);

CREATE VIRTUAL TABLE IF NOT EXISTS episode_fts USING fts5(
    episode_id UNINDEXED,
    content,
    date_anchor,
    namespace,
    tokenize='unicode61'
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
    # Serialize the column check and DDL across simultaneous writable opens.
    with conn:
        conn.executescript("BEGIN IMMEDIATE;\n" + SCHEMA_SQL)
        if "embedding" not in {r[1] for r in conn.execute("PRAGMA table_info(episodes)")}:
            conn.execute("ALTER TABLE episodes ADD COLUMN embedding BLOB")
            # Backfill lexical search without sending legacy content to a remote embedder.
            rows = conn.execute("SELECT id, content, event_time, namespace FROM episodes")
            conn.executemany(
                "INSERT INTO episode_fts (episode_id, content, date_anchor, namespace) VALUES (?, ?, ?, ?)",
                ((eid, segment_for_fts(text), date_anchor(stamp), ns) for eid, text, stamp, ns in rows),
            )


def connect_temporal_db(db_path: Path | str, *, read_only: bool = False) -> sqlite3.Connection:
    """Open a SQLite connection configured with WAL, foreign keys, and busy timeout."""
    target = str(db_path)
    if read_only:
        target = f"{Path(db_path).expanduser().resolve().as_uri()}?mode=ro"
    elif target != ":memory:":
        path = Path(db_path).expanduser().resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        target = str(path)
    conn = sqlite3.connect(target, uri=read_only, timeout=5.0, check_same_thread=False)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=5000;")
        if not read_only:
            conn.execute("PRAGMA journal_mode=WAL;")
            init_schema(conn)
        return conn
    except Exception:
        conn.close()
        raise


def validate_temporal_database(path: Path) -> None:
    """Check a staged backup without initializing or repairing the uploaded file."""
    required = {"episodes", "entities", "fact_edges", "tool_sync_state"}
    try:
        with path.open("rb") as stream:
            if stream.read(16) != b"SQLite format 3\x00":
                raise ValueError("Invalid temporal database header.")
        uri = f"{path.resolve().as_uri()}?mode=ro"
        with closing(sqlite3.connect(uri, uri=True)) as conn, closing(sqlite3.connect(":memory:")) as reference:
            conn.execute("PRAGMA trusted_schema=OFF")
            # Standalone FTS5 uses shadow tables, never user-defined triggers or views.
            objects = conn.execute("SELECT name, type FROM sqlite_schema").fetchall()
            for _name, kind in objects:
                if kind in {"view", "trigger"}:
                    raise ValueError(f"Unexpected {kind} in temporal database.")
            if not required <= {name for name, kind in objects if kind == "table"}:
                raise ValueError("Temporal database is missing required tables.")
            init_schema(reference)
            for table in required:
                query = f"PRAGMA table_info({table})"
                expected = {row[1] for row in reference.execute(query)}
                if table == "episodes":
                    expected.discard("embedding")  # Optional until first writable open.
                if not expected <= {row[1] for row in conn.execute(query)}:
                    raise ValueError(f"Invalid temporal database schema for {table}.")
            if conn.execute("PRAGMA integrity_check(1)").fetchone() != ("ok",):
                raise ValueError("Temporal database failed its integrity check.")
    except (OSError, sqlite3.Error) as exc:
        raise ValueError("Cannot read temporal database.") from exc
