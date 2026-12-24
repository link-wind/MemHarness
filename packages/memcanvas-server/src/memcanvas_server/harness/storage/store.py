"""Standalone SQLite WAL store for MemHarness operational and coordination state."""

from __future__ import annotations

import sqlite3
import threading
from collections.abc import Callable, Iterator
from contextlib import closing, contextmanager
from pathlib import Path

from memcanvas.domain.errors import InvalidReferenceError, RunConflictError
from memcanvas.storage.sqlite_connection import _LockedConnection

from .migrations import migrate_harness
from .schema import HARNESS_CORE_TABLES, HARNESS_DB_TRIGGERS, SCHEMA_SQL

_SQLITE_HEADER = b"SQLite format 3\x00"


class HarnessSQLiteStore:
    """Dedicated SQLite WAL store for harness.db, fully decoupled from memcanvas.db."""

    def __init__(
        self,
        db_path: str | Path = ":memory:",
        *,
        resolve_project_id: Callable[[str], str | None] | None = None,
        verify_canvas: Callable[[str], object] | None = None,
    ) -> None:
        self.db_path = str(db_path)
        self._resolve_project_id = resolve_project_id
        self._verify_canvas = verify_canvas
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        raw_conn = sqlite3.connect(self.db_path, check_same_thread=False)
        raw_conn.row_factory = sqlite3.Row
        self._conn = _LockedConnection(raw_conn, self._lock)
        self._in_tx = False
        try:
            self._init_db()
        except Exception:
            self._conn.close()
            raise

    def resolve_project_id(self, canvas_id: str) -> str | None:
        return self._resolve_project_id(canvas_id) if self._resolve_project_id else None

    def verify_canvas(self, canvas_id: str) -> None:
        if self._verify_canvas is not None:
            self._verify_canvas(canvas_id)

    def _init_db(self) -> None:
        self._conn.execute("PRAGMA foreign_keys = ON;")
        self._conn.execute("PRAGMA busy_timeout = 5000;")
        if self.db_path != ":memory:":
            self._conn.execute("PRAGMA journal_mode = WAL;")
        self._conn.executescript(SCHEMA_SQL)
        self._conn.execute("PRAGMA foreign_keys = OFF;")
        self._conn.execute("PRAGMA legacy_alter_table = ON;")
        try:
            with self.transaction():
                migrate_harness(self._conn)
        finally:
            self._conn.execute("PRAGMA legacy_alter_table = OFF;")
            self._conn.execute("PRAGMA foreign_keys = ON;")

    def close(self) -> None:
        if self.db_path != ":memory:":
            try:
                self._conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
            except sqlite3.Error:
                pass
        self._conn.close()

    def backup_to(self, db_path: Path) -> None:
        """Write a consistent snapshot, including committed pages still in WAL."""
        with self._lock, closing(sqlite3.connect(db_path)) as destination:
            self._conn.backup(destination)

    def check_integrity(self) -> bool:
        result = self._conn.execute("PRAGMA integrity_check(1)").fetchone()
        return result is not None and result[0] == "ok"

    @contextmanager
    def transaction(self) -> Iterator[_LockedConnection]:
        with self._lock:
            if self._in_tx:
                yield self._conn
                return
            self._in_tx = True
            try:
                self._conn.execute("BEGIN IMMEDIATE;")
                yield self._conn
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise
            finally:
                self._in_tx = False

    def check_canvas_delete_guards(self, canvas_id: str) -> None:
        if self._conn.execute(
            "SELECT 1 FROM agent_runs WHERE canvas_id = ? AND status = 'running' LIMIT 1",
            (canvas_id,),
        ).fetchone():
            raise RunConflictError("Cancel active runs before deleting this canvas.")
        if self._conn.execute(
            "SELECT 1 FROM execution_checkouts WHERE canvas_id = ? "
            "AND status != 'discarded' LIMIT 1",
            (canvas_id,),
        ).fetchone():
            raise RunConflictError("Clean up managed checkouts before deleting this canvas.")
        if self._conn.execute(
            "SELECT 1 FROM orchestration_plans WHERE canvas_id=? "
            "AND status NOT IN ('cancelled','completed') LIMIT 1",
            (canvas_id,),
        ).fetchone():
            raise RunConflictError("Cancel active plans before deleting this canvas.")

    def cascade_delete_canvas(self, canvas_id: str) -> None:
        """Clean up all canvas-scoped harness records after canvas deletion in memory.db."""
        with self.transaction() as db:
            for table in (
                "bot_suggestions",
                "session_ride_along",
                "automation_results",
                "automation_rules",
                "memory_candidates",
                "coordination_tasks",
                "orchestration_plans",
                "workbench_bots",
                "git_operations",
                "execution_checkouts",
                "agent_runs",
                "agent_sessions",
                "workbench_timeline",
            ):
                db.execute(f"DELETE FROM {table} WHERE canvas_id = ?", (canvas_id,))

    def record_proposal_decision(self, canvas_id: str, proposal_id: str, decision: str) -> None:
        with self.transaction() as db:
            db.execute(
                "UPDATE agent_runs SET proposal_status=? WHERE canvas_id=? AND proposal_id=?",
                ("accepted" if decision == "accept" else "rejected", canvas_id, proposal_id),
            )

    def is_candidate_approved(
        self, canvas_id: str, candidate_id: str, node_id: str
    ) -> bool:
        return (
            self._conn.execute(
                "SELECT 1 FROM memory_candidates WHERE canvas_id=? AND id=? "
                "AND status='accepted' AND (accepted_node_id IS NULL OR accepted_node_id=?)",
                (canvas_id, candidate_id, node_id),
            ).fetchone()
            is not None
        )


def validate_harness_database(path: Path) -> None:
    """Validate an uploaded harness.db before activating a restored workspace backup."""
    with path.open("rb") as stream:
        if stream.read(len(_SQLITE_HEADER)) != _SQLITE_HEADER:
            raise InvalidReferenceError("Workspace backup contains an invalid harness database.")
    with closing(sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)) as conn:
        objects = conn.execute("SELECT name, type, sql FROM sqlite_schema").fetchall()
        tables = {name for name, kind, _ in objects if kind == "table"}
        if not HARNESS_CORE_TABLES.keys() <= tables:
            raise InvalidReferenceError("The harness database is missing required tables.")
        for name, kind, sql in objects:
            if kind == "view":
                raise InvalidReferenceError("Unexpected view in harness database.")
            if kind == "trigger":
                if HARNESS_DB_TRIGGERS.get(name) != " ".join((sql or "").split()):
                    raise InvalidReferenceError("Unexpected trigger in harness database.")
        for table, required_columns in HARNESS_CORE_TABLES.items():
            columns = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
            if not required_columns <= columns:
                raise InvalidReferenceError("The harness database schema is invalid.")
    with closing(HarnessSQLiteStore(path)) as store:
        if not store.check_integrity():
            raise InvalidReferenceError("Harness database failed its integrity check.")
