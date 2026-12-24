"""Deterministic MemHarness audit: changed files, governing invariants, drift, and guards."""

from __future__ import annotations

import io
from collections.abc import Iterable
from contextlib import redirect_stderr, redirect_stdout
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from memcanvas.domain.models import Node
from memcanvas_server.coding.git_helpers import dirty_files, is_git_repo, run_git
from memcanvas_server.harness.workspace import HarnessWorkspace
from memharness_guards.runner import run_guards
from memharness_memory import MemCanvasProvider

_INVARIANT_KINDS = frozenset({"decision", "evidence", "constraint"})


@dataclass(slots=True)
class GoverningInvariant:
    node_id: str
    kind: str
    title: str
    content: str
    hard: bool
    matched_files: list[str] = field(default_factory=list)


@dataclass(slots=True)
class DriftedAnchor:
    node_id: str
    node_title: str
    path: str
    status: str
    reason: str
    expected_sha256: str | None
    current_sha256: str | None
    hard: bool
    impacted_node_count: int
    impacted_canvas_count: int


@dataclass(slots=True)
class GuardResult:
    enabled: bool
    exit_code: int
    passed: bool
    stdout: str = ""
    stderr: str = ""
    diagnostics: list[str] = field(default_factory=list)


@dataclass(slots=True)
class AuditReport:
    verdict: str
    workspace_dir: str
    workdir: str
    canvas_id: str
    base_ref: str | None
    strict: bool
    changed_files: list[str]
    governing_invariants: list[GoverningInvariant]
    drifted_anchors: list[DriftedAnchor]
    guards: GuardResult
    summary: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _normalize_ref_path(raw: str | None, workdir: Path) -> str | None:
    if not raw:
        return None
    text = raw.strip()
    if text.startswith("file://"):
        text = text[len("file://") :]
    text = text.split("#", 1)[0].strip()
    if not text or text in {".", "/"}:
        return None
    candidate = Path(text)
    if candidate.is_absolute():
        try:
            return candidate.resolve().relative_to(workdir).as_posix()
        except ValueError:
            return candidate.as_posix().lstrip("/")
    return candidate.as_posix().removeprefix("./")


def _path_matches(ref_path: str, changed_path: str) -> bool:
    ref_clean = ref_path.rstrip("/")
    chg_clean = changed_path.rstrip("/")
    if not ref_clean or not chg_clean:
        return False
    return (
        chg_clean == ref_clean
        or chg_clean.startswith(ref_clean + "/")
        or ref_clean.startswith(chg_clean + "/")
    )


def _is_hard_node(node: Node) -> bool:
    meta = node.metadata or {}
    return (
        str(meta.get("constraint", "")).lower() == "hard"
        or str(meta.get("severity", "")).lower() == "hard"
        or bool(meta.get("hard"))
    )


def collect_changed_files(workdir: Path, base_ref: str | None = None) -> list[str]:
    """Collect changed, staged, untracked, and optional base-ref diff paths in ``workdir``."""
    resolved = workdir.resolve()
    if not is_git_repo(resolved):
        return []
    ordered: list[str] = []
    seen: set[str] = set()

    def _add(raw: str | None) -> None:
        if not raw:
            return
        norm = Path(raw.strip()).as_posix().removeprefix("./")
        if norm and norm not in seen:
            seen.add(norm)
            ordered.append(norm)

    if base_ref:
        diff_out = run_git(resolved, "diff", "--name-only", base_ref, "--")
        for line in (diff_out or "").splitlines():
            _add(line)
    for entry in dirty_files(resolved):
        _add(entry["path"])
        if prev := entry.get("previous_path"):
            _add(prev)
    return ordered


def _node_ref_paths(node: Node, workdir: Path) -> list[str]:
    refs: list[str] = []
    for att in node.attachments:
        if att.type == "code_ref":
            if norm := _normalize_ref_path(att.uri, workdir):
                refs.append(norm)
    if norm := _normalize_ref_path(node.source_ref, workdir):
        refs.append(norm)
    meta_refs = (node.metadata or {}).get("source_refs")
    if isinstance(meta_refs, Iterable) and not isinstance(meta_refs, (str, bytes)):
        for entry in meta_refs:
            if isinstance(entry, str) and (norm := _normalize_ref_path(entry, workdir)):
                refs.append(norm)
    return refs


def _find_governing_invariants(
    nodes: list[Node], changed_files: list[str], workdir: Path
) -> list[GoverningInvariant]:
    if not changed_files:
        return []
    found: list[GoverningInvariant] = []
    for node in nodes:
        if node.status != "active":
            continue
        meta = node.metadata or {}
        hard = _is_hard_node(node)
        if node.kind not in _INVARIANT_KINDS and not meta.get("constraint") and not hard:
            continue
        refs = _node_ref_paths(node, workdir)
        matched: list[str] = []
        for chg in changed_files:
            if any(_path_matches(ref, chg) for ref in refs) and chg not in matched:
                matched.append(chg)
        if matched:
            found.append(
                GoverningInvariant(
                    node_id=node.id,
                    kind=str(node.kind),
                    title=node.title,
                    content=node.content,
                    hard=hard,
                    matched_files=matched,
                )
            )
    found.sort(key=lambda item: (not item.hard, item.node_id))
    return found


def _extract_drifted_anchors(
    drift: dict[str, Any], nodes_by_id: dict[str, Node]
) -> list[DriftedAnchor]:
    impact = drift.get("impact") or {}
    impacted_nodes = len(impact.get("affected_node_ids") or ())
    impacted_canvases = len(impact.get("affected_canvas_ids") or ())
    anchors: list[DriftedAnchor] = []
    reason_map = {
        "stale": "sha256_mismatch",
        "missing": "file_missing",
        "untracked": "untracked",
    }
    for bucket, key in (
        ("stale", "stale_items"),
        ("missing", "missing_items"),
        ("untracked", "untracked_items"),
    ):
        for item in drift.get(key) or ():
            nid = str(item.get("node_id") or "")
            node = nodes_by_id.get(nid)
            reason = reason_map[bucket]
            if renamed := item.get("renamed_to"):
                reason = f"renamed_to:{renamed}"
            anchors.append(
                DriftedAnchor(
                    node_id=nid,
                    node_title=str(item.get("node_title") or (node.title if node else "")),
                    path=str(item.get("uri") or item.get("title") or ""),
                    status=str(item.get("status") or bucket),
                    reason=reason,
                    expected_sha256=item.get("expected_sha256"),
                    current_sha256=item.get("current_sha256"),
                    hard=_is_hard_node(node) if node is not None else False,
                    impacted_node_count=impacted_nodes,
                    impacted_canvas_count=impacted_canvases,
                )
            )
    anchors.sort(key=lambda item: (not item.hard, item.node_id, item.path))
    return anchors


def _execute_arch_guards(workdir: Path, enabled: bool) -> GuardResult:
    if not enabled:
        return GuardResult(enabled=False, exit_code=0, passed=True)
    out_buf = io.StringIO()
    err_buf = io.StringIO()
    with redirect_stdout(out_buf), redirect_stderr(err_buf):
        rc = run_guards(workdir, skip_openapi=True)
    stdout = out_buf.getvalue().strip()
    stderr = err_buf.getvalue().strip()
    diagnostics = [line for line in stderr.splitlines() if line.strip()]
    if rc != 0 and not diagnostics:
        diagnostics = [line for line in stdout.splitlines() if line.strip()]
    return GuardResult(
        enabled=True,
        exit_code=rc,
        passed=rc == 0,
        stdout=stdout,
        stderr=stderr,
        diagnostics=diagnostics,
    )


def audit_with_provider(
    provider: MemCanvasProvider,
    ws_dir: Path,
    workdir: Path,
    *,
    canvas_id: str,
    base_ref: str | None = None,
    run_arch_guards: bool = True,
    strict: bool = False,
) -> AuditReport:
    """Run an audit using an already-open ``MemCanvasProvider``."""
    resolved_ws = ws_dir.expanduser().resolve()
    resolved_work = workdir.expanduser().resolve()
    changed = collect_changed_files(resolved_work, base_ref=base_ref)
    nodes = provider.workspace.canvas.list_working_nodes("human", canvas_id)
    nodes_by_id = {node.id: node for node in nodes if node.status == "active"}
    invariants = _find_governing_invariants(list(nodes_by_id.values()), changed, resolved_work)
    drift = provider.analyze_drift(
        canvas_id=canvas_id,
        actor_id="human",
        base_ref=base_ref,
        changed_files=changed or None,
        checkout_root=resolved_work,
    )
    drifted = _extract_drifted_anchors(drift, nodes_by_id)
    guards = _execute_arch_guards(resolved_work, enabled=run_arch_guards)
    hard_drifted = any(item.hard for item in drifted)
    if (guards.enabled and not guards.passed) or (strict and hard_drifted):
        verdict = "FAIL"
    elif drifted or invariants:
        verdict = "WARN"
    else:
        verdict = "PASS"
    summary = {
        "changed_file_count": len(changed),
        "governing_invariant_count": len(invariants),
        "hard_invariant_count": sum(1 for item in invariants if item.hard),
        "drifted_anchor_count": len(drifted),
        "hard_drifted_anchor_count": sum(1 for item in drifted if item.hard),
        "guards_passed": guards.passed,
    }
    return AuditReport(
        verdict=verdict,
        workspace_dir=str(resolved_ws),
        workdir=str(resolved_work),
        canvas_id=canvas_id,
        base_ref=base_ref,
        strict=strict,
        changed_files=changed,
        governing_invariants=invariants,
        drifted_anchors=drifted,
        guards=guards,
        summary=summary,
    )


def run_audit(
    ws_dir: Path,
    workdir: Path,
    *,
    canvas_id: str | None = None,
    base_ref: str | None = None,
    run_arch_guards: bool = True,
    strict: bool = False,
) -> AuditReport:
    """Open the workspace DB and execute a full deterministic audit."""
    resolved_ws = ws_dir.expanduser().resolve()
    mem_db = resolved_ws / "memcanvas.db"
    if not mem_db.is_file():
        raise FileNotFoundError(f"No `memcanvas.db` found at {resolved_ws}. Run `memharness init`.")
    with HarnessWorkspace(mem_db, local_owner_id="human") as ws:
        canvases = ws.store.list_canvases()
        if not canvases:
            raise ValueError("Workspace has no canvases.")
        cid = canvas_id or canvases[0].id
        provider = MemCanvasProvider(ws, resolved_ws)
        return audit_with_provider(
            provider,
            resolved_ws,
            workdir,
            canvas_id=cid,
            base_ref=base_ref,
            run_arch_guards=run_arch_guards,
            strict=strict,
        )


def format_audit_text(report: AuditReport) -> str:
    """Render a concise human-readable audit report."""
    lines = [
        f"Audit Verdict: {report.verdict} (canvas={report.canvas_id}, strict={report.strict})",
        f"Changed files: {len(report.changed_files)}",
        f"Governing invariants: {len(report.governing_invariants)}",
        f"Drifted code_ref anchors: {len(report.drifted_anchors)}",
    ]
    if report.guards.enabled:
        state = "PASS" if report.guards.passed else f"FAIL (exit {report.guards.exit_code})"
        lines.append(f"Architecture guards: {state}")
    else:
        lines.append("Architecture guards: SKIPPED")
    if report.governing_invariants:
        lines.append("\nGoverning Invariants:")
        for inv in report.governing_invariants:
            tag = "[HARD]" if inv.hard else "[INFO]"
            files = ", ".join(inv.matched_files)
            lines.append(f"  - {tag} {inv.node_id} ({inv.kind}) {inv.title} [{files}]")
    if report.drifted_anchors:
        lines.append("\nDrifted Anchors:")
        for anc in report.drifted_anchors:
            tag = "[HARD]" if anc.hard else "[SOFT]"
            lines.append(
                f"  - {tag} {anc.node_id} {anc.path} ({anc.reason}; "
                f"impact={anc.impacted_node_count} nodes/{anc.impacted_canvas_count} canvases)"
            )
    if report.guards.diagnostics:
        lines.append("\nGuard Diagnostics:")
        for diag in report.guards.diagnostics:
            lines.append(f"  - {diag}")
    return "\n".join(lines)
