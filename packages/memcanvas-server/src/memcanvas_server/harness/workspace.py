"""Server workspace composing pure MemCanvas memory.db with standalone harness.db."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from memcanvas.storage.project_repo import current_project, ownership
from memcanvas.workspace import MemCanvasWorkspace

from .storage.coordination_repo import CoordinationRepository
from .storage.run_repo import RunRepository
from .storage.split_migration import split_legacy_memory_db
from .storage.store import HarnessSQLiteStore


class HarnessWorkspace(MemCanvasWorkspace):
    """Dual-SQLite workspace: memcanvas.db (Memory) + harness.db (Harness)."""

    def __init__(
        self,
        db_path: str | Path = ":memory:",
        *,
        harness_db_path: str | Path | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(db_path, **kwargs)
        if harness_db_path is None:
            harness_db_path = (
                ":memory:"
                if str(db_path) == ":memory:"
                else Path(db_path).with_name("harness.db")
            )
        try:
            self.harness_store = HarnessSQLiteStore(
                harness_db_path,
                resolve_project_id=self._resolve_project_id,
                verify_canvas=self.store.get_canvas,
            )
            split_legacy_memory_db(self.store, self.harness_store)
        except Exception:
            if hasattr(self, "harness_store"):
                self.harness_store.close()
            self.store.close()
            raise

        self.store.set_approval_checker(self.harness_store.is_candidate_approved)
        self.store.register_before_canvas_delete(self.harness_store.check_canvas_delete_guards)
        self.store.register_after_canvas_delete(self.harness_store.cascade_delete_canvas)
        self.store.register_proposal_decision(self.harness_store.record_proposal_decision)
        self.runs = RunRepository(self.harness_store)
        self.coordination = CoordinationRepository(self.harness_store)

    def _resolve_project_id(self, canvas_id: str) -> str | None:
        return ownership(self.store._conn, canvas_id) or current_project.get()

    @property
    def extra_backup_databases(self) -> dict[str, Any]:
        return {"harness.db": self.harness_store}

    @contextmanager
    def dual_transaction(self) -> Iterator[tuple[Any, Any]]:
        """Acquire memory.db lock first, then harness.db lock to prevent deadlocks."""
        with self.store.transaction() as mem_db, self.harness_store.transaction() as harness_db:
            yield mem_db, harness_db

    @contextmanager
    def dual_read(self) -> Iterator[tuple[Any, Any]]:
        """Acquire memory.db then harness.db locks without starting BEGIN IMMEDIATE."""
        with self.store._lock, self.harness_store._lock:
            yield self.store._conn, self.harness_store._conn

    def close(self) -> None:
        try:
            self.harness_store.close()
        finally:
            super().close()
