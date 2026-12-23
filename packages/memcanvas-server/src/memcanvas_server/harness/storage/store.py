"""Phase 1 uses the memory connection for both sets of repositories."""

from memcanvas.domain.errors import RunConflictError
from memcanvas.storage.sqlite_store import SQLiteStore

from .migrations import migrate_harness
from .schema import SCHEMA_SQL


class HarnessStore(SQLiteStore):
    extra_schema = SCHEMA_SQL

    def _migrate_extensions(self) -> None:
        migrate_harness(self._conn)

    def _before_canvas_delete(self, canvas_id: str) -> None:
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
        self._conn.execute("DELETE FROM agent_runs WHERE canvas_id = ?", (canvas_id,))
        self._conn.execute("DELETE FROM agent_sessions WHERE canvas_id = ?", (canvas_id,))

    def on_proposal_decision(self, canvas_id: str, proposal_id: str, decision: str) -> None:
        self._conn.execute(
            "UPDATE agent_runs SET proposal_status=? WHERE canvas_id=? AND proposal_id=?",
            ("accepted" if decision == "accept" else "rejected", canvas_id, proposal_id),
        )
