"""Server workspace with transactional Harness extensions on the memory database."""

from memcanvas.workspace import MemCanvasWorkspace

from .storage.coordination_repo import CoordinationRepository
from .storage.run_repo import RunRepository
from .storage.store import HarnessStore


class HarnessWorkspace(MemCanvasWorkspace):
    _store_type = HarnessStore

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.harness_store = self.store
        self.runs = RunRepository(self.harness_store)
        self.coordination = CoordinationRepository(self.harness_store)
