"""Default MemHarness memory provider backed by the independent MemCanvas engine."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from memcanvas.compiler.task_packet import CodingTaskPacket, build_coding_task_packet
from memcanvas.engine.ambient import project_memory
from memcanvas.engine.auto_memory import capture_turn_memory
from memcanvas.engine.hooks import MemoryChangeHook
from memcanvas.engine.memory_ops import (
    apply_tidy_ops,
    propose_deterministic_tidy_ops,
    undo_tidy_run,
)
from memcanvas.engine.memory_salvage import SalvageTurn, scan_salvage_candidates
from memcanvas.engine.repo_sync import analyze_canvas_drift
from memcanvas.workspace import MemCanvasWorkspace


class MemCanvasProvider:
    """Adapter binding an independent MemCanvasWorkspace to MemHarness's MemoryProvider."""

    name = "memcanvas"

    def __init__(self, workspace: MemCanvasWorkspace, workspace_dir: Path) -> None:
        self.workspace = workspace
        self.workspace_dir = workspace_dir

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
    ) -> CodingTaskPacket:
        return build_coding_task_packet(
            self.workspace,
            self.workspace_dir,
            actor_id,
            canvas_id,
            prompt=prompt,
            bot_persona=bot_persona,
            ambient_rules=ambient_rules,
            attachments_section=attachments_section,
            focused_node_id=focused_node_id,
            working_budget=working_budget,
            workdir=workdir,
            read_only=read_only,
            read_only_folder=read_only_folder,
        )

    def recall_ambient(
        self,
        *,
        canvas_id: str,
        prompt: str,
        bound: Sequence[str] = (),
        omitted: Sequence[str] = (),
        redact: Callable[[str], str] | None = None,
    ) -> tuple[list[dict[str, Any]], str]:
        return project_memory(
            self.workspace,
            self.workspace_dir,
            canvas_id,
            prompt,
            bound,
            omitted=omitted,
            redact=redact,
        )

    def capture_turn(
        self,
        *,
        canvas_id: str,
        actor_id: str,
        run_id: str,
        prompt: str,
        final_answer: str,
        changed_files: Sequence[str] = (),
    ) -> list[dict[str, Any]]:
        return capture_turn_memory(
            self.workspace,
            self.workspace_dir,
            canvas_id=canvas_id,
            actor_id=actor_id,
            run_id=run_id,
            prompt=prompt,
            final_answer=final_answer,
            changed_files=changed_files,
        )

    def analyze_drift(
        self,
        *,
        canvas_id: str,
        actor_id: str,
        base_ref: str | None = None,
        head_ref: str | None = None,
        changed_files: list[str] | None = None,
        checkout_root: Path | None = None,
    ) -> dict[str, Any]:
        return analyze_canvas_drift(
            self.workspace,
            self.workspace_dir,
            actor_id,
            canvas_id,
            base_ref=base_ref,
            head_ref=head_ref,
            changed_files=changed_files,
            checkout_root=checkout_root,
        )

    def trace_impact(
        self, *, canvas_id: str, include_source: bool = True
    ) -> list[str]:
        return self.workspace.composition.trace_impact(
            canvas_id, include_source=include_source
        )

    def preview_tidy(self, *, canvas_id: str, owner_names: Sequence[str] = ()) -> dict[str, Any]:
        return propose_deterministic_tidy_ops(
            self.workspace, self.workspace_dir, canvas_id, owner_names
        )

    def apply_tidy(
        self,
        *,
        canvas_id: str,
        ops: list[dict[str, Any]] | None = None,
        expected_rev: int | None = None,
        owner_names: Sequence[str] = (),
        on_change: MemoryChangeHook | None = None,
        on_archive: Callable[[str, str], list[str]] | None = None,
    ) -> dict[str, Any]:
        return apply_tidy_ops(
            self.workspace,
            self.workspace_dir,
            canvas_id,
            ops,
            expected_rev=expected_rev,
            owner_names=owner_names,
            on_change=on_change,
            on_archive=on_archive,
        )

    def undo_tidy(
        self,
        *,
        canvas_id: str,
        run_id: str,
        on_undo: Callable[[str, str, dict[str, Any]], None] | None = None,
    ) -> dict[str, Any]:
        return undo_tidy_run(self.workspace, canvas_id, run_id, on_undo=on_undo)

    def scan_salvage(
        self,
        *,
        canvas_id: str,
        external_turns: Sequence[SalvageTurn] = (),
        owner_names: Sequence[str] = (),
    ) -> list[dict[str, Any]]:
        return scan_salvage_candidates(
            self.workspace, canvas_id, owner_names, external_turns=external_turns
        )
