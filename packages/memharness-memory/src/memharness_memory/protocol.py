"""Abstract MemoryProvider contract decoupling MemHarness from concrete memory engines."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from memcanvas.compiler.task_packet import CodingTaskPacket
from memcanvas.engine.hooks import MemoryChangeHook
from memcanvas.engine.memory_salvage import SalvageTurn


@runtime_checkable
class MemoryProvider(Protocol):
    """Contract every memory module plugged into MemHarness implements."""

    name: str

    def compile_task_packet(
        self,
        *,
        canvas_id: str,
        actor_id: str,
        prompt: str,
        bot_persona: str = "",
        ambient_rules: str = "",
        attachments_section: str = "",
        focused_node_id: str | None = None,
        working_budget: int = 1600,
        workdir: Path | None = None,
        read_only: bool = False,
        read_only_folder: Path | None = None,
    ) -> CodingTaskPacket: ...

    def recall_ambient(
        self,
        *,
        canvas_id: str,
        prompt: str,
        bound: Sequence[str] = (),
        omitted: Sequence[str] = (),
        redact: Callable[[str], str] | None = None,
    ) -> tuple[list[dict[str, Any]], str]: ...

    def capture_turn(
        self,
        *,
        canvas_id: str,
        actor_id: str,
        run_id: str,
        prompt: str,
        final_answer: str,
        changed_files: Sequence[str] = (),
    ) -> list[dict[str, Any]]: ...

    def analyze_drift(
        self,
        *,
        canvas_id: str,
        actor_id: str,
        base_ref: str | None = None,
        head_ref: str | None = None,
        changed_files: list[str] | None = None,
        checkout_root: Path | None = None,
    ) -> dict[str, Any]: ...

    def trace_impact(
        self, *, canvas_id: str, include_source: bool = True
    ) -> list[str]: ...

    def preview_tidy(
        self, *, canvas_id: str, owner_names: Sequence[str] = ()
    ) -> dict[str, Any]: ...

    def apply_tidy(
        self,
        *,
        canvas_id: str,
        ops: list[dict[str, Any]] | None = None,
        expected_rev: int | None = None,
        owner_names: Sequence[str] = (),
        on_change: MemoryChangeHook | None = None,
        on_archive: Callable[[str, str], list[str]] | None = None,
    ) -> dict[str, Any]: ...

    def undo_tidy(
        self,
        *,
        canvas_id: str,
        run_id: str,
        on_undo: Callable[[str, str, dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]: ...

    def scan_salvage(
        self,
        *,
        canvas_id: str,
        external_turns: Sequence[SalvageTurn] = (),
        owner_names: Sequence[str] = (),
    ) -> list[dict[str, Any]]: ...
