"""Idempotent, lossless migration splitting legacy single-DB workspaces into dual DBs."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from memcanvas.domain.models import utc_now
from memcanvas.storage.sqlite_store import SQLiteStore

from .migrations import migrate_harness
from .schema import HARNESS_TABLE_ORDER, LEGACY_HARNESS_ONLY_TRIGGERS, PROJECT_TABLES
from .store import HarnessSQLiteStore

_ROWID_PRESERVED = {
    "agent_runs": "rowid",
    "coordination_events": "cursor",
    "workbench_timeline": "cursor",
    "workbench_tasks": "number",
}
_LEGACY_VIEWS = ("approved_memory_sources",)
_HARNESS_SET = set(HARNESS_TABLE_ORDER)


def _legacy_objects(memory_store: SQLiteStore) -> tuple[set[str], set[str], set[str]]:
    rows = memory_store._conn.execute(
        "SELECT name, type FROM sqlite_schema WHERE type IN ('table','trigger','view')"
    ).fetchall()
    tables = {r["name"] for r in rows if r["type"] == "table" and r["name"] in _HARNESS_SET}
    triggers = {
        r["name"]
        for r in rows
        if r["type"] == "trigger" and r["name"] in LEGACY_HARNESS_ONLY_TRIGGERS
    }
    views = {r["name"] for r in rows if r["type"] == "view" and r["name"] in _LEGACY_VIEWS}
    return tables, triggers, views


def _copy_table(conn, table: str) -> None:
    src_cols = [r["name"] for r in conn.execute(f"PRAGMA legacy.table_info({table})").fetchall()]
    dst_cols = [r["name"] for r in conn.execute(f"PRAGMA main.table_info({table})").fetchall()]
    shared = [c for c in src_cols if c in dst_cols]
    if not shared:
        return
    if table in _ROWID_PRESERVED:
        pk = _ROWID_PRESERVED[table]
        if pk == "rowid" and "rowid" not in shared:
            shared = ["rowid", *shared]
    cols_sql = ",".join(shared)
    verb = "INSERT OR REPLACE" if table == "workbench_migrations" else "INSERT OR IGNORE"
    conn.execute(
        f"{verb} INTO main.{table} ({cols_sql}) "
        f"SELECT {cols_sql} FROM legacy.{table}"
    )


def split_legacy_memory_db(
    memory_store: SQLiteStore, harness_store: HarnessSQLiteStore
) -> bool:
    """Copy legacy harness tables out of memcanvas.db into harness.db, then purify memcanvas.db."""
    if memory_store.db_path == ":memory:" or harness_store.db_path == ":memory:":
        return False
    legacy_tables, legacy_triggers, legacy_views = _legacy_objects(memory_store)
    if not (legacy_tables or legacy_triggers or legacy_views):
        return False

    mem_path = Path(memory_store.db_path)
    backup_path = mem_path.with_name(mem_path.name + ".pre-split.bak")
    if not backup_path.exists():
        memory_store.backup_to(backup_path)
    try:
        memory_store._conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
    except sqlite3.Error:
        pass

    already_split = (
        harness_store._conn.execute(
            "SELECT 1 FROM workbench_migrations WHERE name='legacy_split_v1'"
        ).fetchone()
        is not None
    )
    if legacy_tables and not already_split:
        with memory_store._lock, harness_store._lock:
            raw = harness_store._conn._raw
            raw.execute("PRAGMA foreign_keys = OFF;")
            raw.execute("ATTACH DATABASE ? AS legacy", (str(mem_path),))
            try:
                raw.execute("BEGIN IMMEDIATE;")
                # Drop auto-triggers during copy so workbench_timeline rows aren't duplicated.
                raw.execute("DROP TRIGGER IF EXISTS main.workbench_run")
                raw.execute("DROP TRIGGER IF EXISTS main.workbench_event")
                for table in HARNESS_TABLE_ORDER:
                    if table in legacy_tables:
                        _copy_table(raw, table)
                has_seq = raw.execute(
                    "SELECT 1 FROM legacy.sqlite_master "
                    "WHERE type='table' AND name='sqlite_sequence'"
                ).fetchone()
                if has_seq:
                    for row in raw.execute(
                        "SELECT name, seq FROM legacy.sqlite_sequence"
                    ).fetchall():
                        if row["name"] not in _HARNESS_SET:
                            continue
                        cur_seq = raw.execute(
                            "SELECT seq FROM main.sqlite_sequence WHERE name=?",
                            (row["name"],),
                        ).fetchone()
                        if cur_seq is None:
                            raw.execute(
                                "INSERT INTO main.sqlite_sequence(name, seq) VALUES (?, ?)",
                                (row["name"], row["seq"]),
                            )
                        else:
                            raw.execute(
                                "UPDATE main.sqlite_sequence SET seq=max(seq, ?) WHERE name=?",
                                (row["seq"], row["name"]),
                            )
                raw.execute(
                    "UPDATE main.execution_checkouts SET initial_run_id=run_id "
                    "WHERE initial_run_id IS NULL AND run_id IS NOT NULL"
                )
                has_canvases = raw.execute(
                    "SELECT 1 FROM legacy.sqlite_master WHERE type='table' AND name='canvases'"
                ).fetchone()
                if has_canvases:
                    for table in PROJECT_TABLES:
                        raw.execute(
                            f"UPDATE main.{table} SET project_id=("
                            f"SELECT project_id FROM legacy.canvases "
                            f"WHERE id=main.{table}.canvas_id) "
                            f"WHERE project_id IS NULL"
                        )
                migrate_harness(harness_store._conn)
                # Recreate harness triggers after copy.
                for _name, ddl in (
                    (
                        "workbench_run",
                        "CREATE TRIGGER IF NOT EXISTS workbench_run AFTER INSERT ON agent_runs "
                        "BEGIN INSERT INTO workbench_timeline(canvas_id,run_id) "
                        "VALUES (NEW.canvas_id,NEW.id); END",
                    ),
                    (
                        "workbench_event",
                        "CREATE TRIGGER IF NOT EXISTS workbench_event AFTER INSERT ON "
                        "coordination_events BEGIN INSERT INTO workbench_timeline(canvas_id,"
                        "event_id) VALUES (NEW.canvas_id,NEW.event_id); END",
                    ),
                ):
                    raw.execute(ddl)
                raw.execute(
                    "INSERT OR IGNORE INTO main.workbench_migrations(name, applied_at) "
                    "VALUES ('legacy_split_v1', ?)",
                    (utc_now().isoformat(),),
                )
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                raw.execute("DETACH DATABASE legacy")
                raw.execute("PRAGMA foreign_keys = ON;")

    # Preserve accepted memory candidates in memory.db's approved_memory_sources before cleanup.
    memory_store._conn.execute("PRAGMA foreign_keys = OFF;")
    try:
        with memory_store.transaction() as db:
            if "approved_memory_sources" in legacy_views:
                db.execute("DROP VIEW approved_memory_sources")
                legacy_views.remove("approved_memory_sources")
                db.execute("""CREATE TABLE approved_memory_sources (
                    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
                    id TEXT NOT NULL,
                    accepted_node_id TEXT,
                    PRIMARY KEY (canvas_id, id)
                )""")
            if "memory_candidates" in legacy_tables:
                db.execute(
                    "INSERT OR IGNORE INTO approved_memory_sources "
                    "(canvas_id, id, accepted_node_id) "
                    "SELECT canvas_id, id, accepted_node_id FROM memory_candidates "
                    "WHERE status='accepted'"
                )
            for view in legacy_views:
                db.execute(f"DROP VIEW IF EXISTS {view}")
            for trigger in legacy_triggers:
                db.execute(f"DROP TRIGGER IF EXISTS {trigger}")
            for table in reversed(HARNESS_TABLE_ORDER):
                if table in legacy_tables:
                    db.execute(f"DROP TABLE IF EXISTS {table}")
            has_mem_seq = db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'"
            ).fetchone()
            if has_mem_seq and legacy_tables:
                placeholders = ",".join("?" for _ in legacy_tables)
                db.execute(
                    f"DELETE FROM sqlite_sequence WHERE name IN ({placeholders})",
                    tuple(legacy_tables),
                )
    finally:
        memory_store._conn.execute("PRAGMA foreign_keys = ON;")
    return True
