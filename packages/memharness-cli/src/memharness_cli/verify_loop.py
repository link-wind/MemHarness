"""Closed-loop verify-repair execution harness for `memharness run`."""

from __future__ import annotations

import os
import shlex
import subprocess
import time
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from memharness_memory import MemCanvasProvider

from .audit import AuditReport, audit_with_provider

_TAIL_LIMIT = 3000
_SHELL_META = ("|", "&&", "||", ";", ">", "<", "$(", "`")


@dataclass(slots=True)
class AttemptTrace:
    attempt: int
    driver_rc: int
    verify_rc: int | None
    audit_verdict: str
    duration_ms: int
    repair_injected: bool
    verify_output_tail: str = ""
    repair_feedback: str = ""
    changed_files: list[str] = field(default_factory=list)
    driver_stderr_tail: str = ""


@dataclass(slots=True)
class VerifiedRunResult:
    status: str
    verdict: str
    driver: str
    canvas_id: str
    workdir: str
    exec_dir: str
    worktree: bool
    run_id: str | None
    permission_mode: str
    memory_provider: str
    ambient_hits: int
    caveat_count: int
    rendered_prompt_chars: int
    working_budget: int
    verify_cmd: str | None
    max_retries: int
    audit_strict: bool
    capture_verified: bool
    attempts: list[AttemptTrace]
    promoted_memory: list[dict[str, Any]]
    final_audit: dict[str, Any]
    exit_code: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _tail(text: str | None, limit: int = _TAIL_LIMIT) -> str:
    if not text:
        return ""
    return text if len(text) <= limit else text[-limit:]


def _build_repair_feedback(
    *,
    attempt: int,
    verify_cmd: str | None,
    driver_rc: int,
    verify_rc: int | None,
    verify_output_tail: str,
    audit: AuditReport,
) -> str:
    lines = [
        f"## Self-Repair Feedback Packet (Attempt {attempt} Failed)",
        "",
        f"- Driver exit code: `{driver_rc}`",
    ]
    if verify_cmd:
        lines.append(f"- Verification command: `{verify_cmd}` (exit code: `{verify_rc}`)")
    lines.append(f"- Audit verdict: `{audit.verdict}` (strict={audit.strict})")
    if verify_output_tail:
        lines.extend(["", "### Verification Output Tail", "```", verify_output_tail.strip(), "```"])
    if audit.guards.enabled and not audit.guards.passed:
        lines.extend(["", "### Failed Architecture Guards"])
        for diag in audit.guards.diagnostics or [f"exit_code={audit.guards.exit_code}"]:
            lines.append(f"- {diag}")
    if audit.governing_invariants:
        lines.extend(["", "### Governing Invariants"])
        for inv in audit.governing_invariants:
            level = "[HARD]" if inv.hard else "[INFO]"
            files = ", ".join(inv.matched_files)
            lines.append(f"- {level} {inv.node_id} {inv.title} ({files}): {inv.content}")
    if audit.drifted_anchors:
        lines.extend(["", "### Drifted code_ref Anchors"])
        for anc in audit.drifted_anchors:
            level = "[HARD]" if anc.hard else "[SOFT]"
            lines.append(f"- {level} {anc.node_id} `{anc.path}` ({anc.reason})")
    lines.extend(["", "Fix all reported failures while respecting every governing invariant."])
    return "\n".join(lines)


def _run_driver(
    *,
    driver_cmd: str | None,
    adapter: Any,
    exec_dir: Path,
    prompt: str,
    permission_mode: str,
    model: str | None,
    non_git: bool,
    attempt: int,
) -> subprocess.CompletedProcess[str]:
    env = dict(os.environ)
    env["MEMHARNESS_ATTEMPT"] = str(attempt)
    if driver_cmd:
        use_shell = any(tok in driver_cmd for tok in _SHELL_META)
        cmd: str | list[str] = driver_cmd if use_shell else shlex.split(driver_cmd)
        return subprocess.run(
            cmd,
            input=prompt,
            text=True,
            cwd=str(exec_dir),
            env=env,
            shell=use_shell,
            capture_output=True,
            check=False,
        )
    argv, stdin_payload = adapter.build_command(
        exec_dir, prompt, permission_mode=permission_mode, model=model
    )
    if non_git:
        argv = adapter.folder_command(argv)
    return subprocess.run(
        argv,
        input=stdin_payload,
        text=True,
        cwd=str(exec_dir),
        env=adapter.process_env(env),
        capture_output=True,
        check=False,
    )


def _run_verify(verify_cmd: str, exec_dir: Path, timeout_s: int = 300) -> tuple[int, str]:
    env = dict(os.environ)
    # Prevent stale same-second, same-size .pyc bytecode after rapid repair edits.
    env.setdefault("PYTHONDONTWRITEBYTECODE", "1")
    try:
        proc = subprocess.run(
            verify_cmd,
            shell=True,
            cwd=str(exec_dir),
            env=env,
            text=True,
            capture_output=True,
            timeout=timeout_s,
            check=False,
        )
        combined = "\n".join(part for part in (proc.stdout, proc.stderr) if part)
        return proc.returncode, _tail(combined)
    except subprocess.TimeoutExpired as exc:
        out = exc.stdout.decode(errors="replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        err = exc.stderr.decode(errors="replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        return 124, _tail(f"{out}\n{err}\nVerification timed out after {timeout_s}s.")


def execute_verified_run(
    *,
    provider: MemCanvasProvider,
    ws_dir: Path,
    workdir: Path,
    exec_dir: Path,
    canvas_id: str,
    adapter: Any,
    raw_prompt: str,
    base_prompt: str,
    ambient_hits: int,
    caveat_count: int,
    working_budget: int,
    permission_mode: str,
    model: str | None,
    non_git: bool,
    worktree: bool,
    run_id: str | None,
    driver_cmd: str | None = None,
    verify_cmd: str | None = None,
    max_retries: int = 0,
    audit_strict: bool = False,
    capture_verified: bool = False,
    verify_timeout_s: int = 300,
) -> VerifiedRunResult:
    """Execute a bounded closed-loop driver -> verify -> audit -> repair cycle."""
    retries = max(0, int(max_retries))
    attempts: list[AttemptTrace] = []
    promoted: list[dict[str, Any]] = []
    pending_feedback = ""
    final_audit: AuditReport | None = None
    status = "failed"
    verdict = "FAIL"
    exit_code = 1

    for attempt in range(retries + 1):
        repair_injected = attempt > 0 and bool(pending_feedback)
        prompt = f"{base_prompt}\n\n{pending_feedback}" if repair_injected else base_prompt
        started = time.monotonic()
        driver_proc = _run_driver(
            driver_cmd=driver_cmd,
            adapter=adapter,
            exec_dir=exec_dir,
            prompt=prompt,
            permission_mode=permission_mode,
            model=model,
            non_git=non_git,
            attempt=attempt,
        )
        verify_rc: int | None = None
        verify_tail = ""
        if verify_cmd:
            verify_rc, verify_tail = _run_verify(verify_cmd, exec_dir, timeout_s=verify_timeout_s)
        audit = audit_with_provider(
            provider,
            ws_dir,
            exec_dir,
            canvas_id=canvas_id,
            run_arch_guards=True,
            strict=audit_strict,
        )
        final_audit = audit
        duration_ms = int((time.monotonic() - started) * 1000)

        driver_ok = driver_proc.returncode == 0
        verify_ok = verify_rc is None or verify_rc == 0
        audit_ok = (not audit_strict) or (audit.verdict != "FAIL")
        passed = driver_ok and verify_ok and audit_ok

        feedback = ""
        if not passed and attempt < retries:
            feedback = _build_repair_feedback(
                attempt=attempt,
                verify_cmd=verify_cmd,
                driver_rc=driver_proc.returncode,
                verify_rc=verify_rc,
                verify_output_tail=verify_tail,
                audit=audit,
            )
            pending_feedback = feedback

        attempts.append(
            AttemptTrace(
                attempt=attempt,
                driver_rc=driver_proc.returncode,
                verify_rc=verify_rc,
                audit_verdict=audit.verdict,
                duration_ms=duration_ms,
                repair_injected=repair_injected,
                verify_output_tail=verify_tail,
                repair_feedback=feedback,
                changed_files=list(audit.changed_files),
                driver_stderr_tail=_tail(driver_proc.stderr, 1000),
            )
        )
        if passed:
            status = "verified"
            verdict = "VERIFIED"
            exit_code = 0
            if capture_verified:
                answer = (driver_proc.stdout or "").strip() or (
                    f"Verified on attempt {attempt} (audit={audit.verdict})."
                )
                promoted = provider.capture_turn(
                    canvas_id=canvas_id,
                    actor_id="human",
                    run_id=run_id or f"run_{uuid.uuid4().hex}",
                    prompt=raw_prompt,
                    final_answer=answer,
                    source_tool={"claude": "claude_code", "codex": "codex"}.get(adapter.id, "manual"),
                    changed_files=audit.changed_files,
                )
            break

    return VerifiedRunResult(
        status=status,
        verdict=verdict,
        driver=driver_cmd if driver_cmd else adapter.id,
        canvas_id=canvas_id,
        workdir=str(workdir),
        exec_dir=str(exec_dir),
        worktree=worktree,
        run_id=run_id,
        permission_mode=permission_mode,
        memory_provider=provider.name,
        ambient_hits=ambient_hits,
        caveat_count=caveat_count,
        rendered_prompt_chars=len(base_prompt),
        working_budget=working_budget,
        verify_cmd=verify_cmd,
        max_retries=retries,
        audit_strict=audit_strict,
        capture_verified=capture_verified,
        attempts=attempts,
        promoted_memory=promoted,
        final_audit=final_audit.to_dict() if final_audit is not None else {},
        exit_code=exit_code,
    )


def run_loop_and_report(
    *,
    ws: Any,
    provider: MemCanvasProvider,
    ws_dir: Path,
    workdir: Path,
    exec_dir: Path,
    canvas_id: str,
    adapter: Any,
    packet: Any,
    ambient_hits: int,
    working_budget: int,
    non_git: bool,
    run_id: str | None,
    args: Any,
) -> int:
    """Run closed-loop verification, update worktree run status, and emit trace outputs."""
    import json
    import sys

    from .html_report import render_run_trace_html

    try:
        result = execute_verified_run(
            provider=provider, ws_dir=ws_dir, workdir=workdir, exec_dir=exec_dir,
            canvas_id=canvas_id, adapter=adapter, raw_prompt=args.prompt,
            base_prompt=packet.rendered_prompt, ambient_hits=ambient_hits,
            caveat_count=len(packet.caveats), working_budget=working_budget,
            permission_mode=args.permission_mode, model=args.model, non_git=non_git,
            worktree=bool(args.worktree), run_id=run_id, driver_cmd=args.driver_cmd,
            verify_cmd=args.verify, max_retries=args.max_retries,
            audit_strict=args.audit_strict, capture_verified=args.capture_verified,
        )
    except Exception:
        if run_id is not None:
            ws.runs.update_run(run_id, status="failed", terminated_reason="driver_error")
        raise
    if run_id is not None:
        ws.runs.update_run(
            run_id,
            status="completed" if result.exit_code == 0 else "failed",
            terminated_reason="" if result.exit_code == 0 else f"verify_{result.status}",
        )
    if args.report_html:
        target = Path(args.report_html).expanduser().resolve()
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render_run_trace_html(result.to_dict()), encoding="utf-8")
    if args.json:
        print(json.dumps(result.to_dict(), ensure_ascii=False, indent=2))
    else:
        print(
            f"Run {result.verdict}: {len(result.attempts)} attempt(s), "
            f"promoted={len(result.promoted_memory)}",
            file=sys.stderr,
        )
    return result.exit_code

