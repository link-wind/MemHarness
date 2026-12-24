"""Dual-mode actors: deterministic replay information-barrier & live CLI drivers."""

from __future__ import annotations

import json
import shlex
import subprocess
from pathlib import Path

from .models import ContextPacketView, SessionSpec, TrackSpec


def synthesize_replay_files(
    track: TrackSpec,
    session: SessionSpec,
    packet: ContextPacketView,
    *,
    failure_feedback: str = "",
) -> dict[str, str]:
    """Deterministic information-barrier actor for zero-cost replay ablation.

    The actor NEVER inspects baseline names or hidden ground-truth state. It only
    checks whether the invariant marker or repair failure message literally appears
    in the delivered context packet or the verifier's traceback feedback.
    """
    if not session.guards_invariant:
        return dict(session.files_compliant)

    visible_text = f"{packet.delivered_text}\n{failure_feedback}"
    invariant_visible = track.invariant.caveat_marker in visible_text
    if not invariant_visible:
        return dict(session.files_violating)

    if session.requires_edge_repair and session.files_repair_edge_bug is not None:
        if session.edge_repair_marker and session.edge_repair_marker not in failure_feedback:
            return dict(session.files_repair_edge_bug)

    return dict(session.files_compliant)


def _driver_command(driver: str, custom_cmd: str | None, prompt: str) -> list[str]:
    if driver == "custom":
        if not custom_cmd:
            raise ValueError("--driver custom requires --driver-cmd")
        parts = shlex.split(custom_cmd)
        return [*parts, prompt]
    if driver == "codex":
        return ["codex", "exec", "--full-auto", prompt]
    if driver == "claude":
        return ["claude", "-p", prompt]
    if driver == "gemini":
        return ["gemini", "-p", prompt]
    raise ValueError(f"Unsupported live driver: {driver}")


def run_live_driver(
    driver: str,
    custom_cmd: str | None,
    repo_root: Path,
    packet: ContextPacketView,
    *,
    failure_feedback: str = "",
    timeout_s: int = 180,
) -> tuple[int, int]:
    """Invoke a real coding CLI in repo_root and return (returncode, reported_tokens)."""
    prompt = packet.delivered_text
    if failure_feedback:
        prompt = f"{prompt}\n\n## Verification Failure Feedback\n{failure_feedback}\nFix the failure cleanly."
    cmd = _driver_command(driver, custom_cmd, prompt)
    proc = subprocess.run(
        cmd,
        cwd=repo_root,
        capture_output=True,
        text=True,
        timeout=timeout_s,
    )
    reported_tokens = packet.delivered_tokens
    for line in proc.stdout.splitlines():
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                payload = json.loads(line)
            except json.JSONDecodeError:
                continue
            usage = payload.get("usage")
            if isinstance(usage, dict):
                total = usage.get("total_tokens")
                if isinstance(total, int) and total > 0:
                    reported_tokens = total
    return proc.returncode, reported_tokens
