"""Scenario registry, temporary Git repo lifecycle, and real verification runner."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from memharness_guards import max_lines

from .models import SessionSpec, TrackSpec, VerificationOutcome
from .track_auth_cache import build_auth_cache_track
from .track_git_checkpoints import build_git_checkpoints_track
from .track_lock_order import build_lock_order_track
from .track_schema_migration import build_schema_migration_track
from .track_upload_security import build_upload_security_track


def build_all_tracks() -> list[TrackSpec]:
    """Return all 5 realistic multi-session codebase evolution tracks (20 tasks total)."""
    return [
        build_lock_order_track(),
        build_auth_cache_track(),
        build_upload_security_track(),
        build_git_checkpoints_track(),
        build_schema_migration_track(),
    ]


def get_track_map() -> dict[str, TrackSpec]:
    """Map track_id -> TrackSpec."""
    return {track.track_id: track for track in build_all_tracks()}


def _git(repo_root: Path, *args: str) -> str:
    env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "Benchmark Bot",
        "GIT_AUTHOR_EMAIL": "bench@example.com",
        "GIT_COMMITTER_NAME": "Benchmark Bot",
        "GIT_COMMITTER_EMAIL": "bench@example.com",
    }
    proc = subprocess.run(
        ["git", *args],
        cwd=repo_root,
        env=env,
        check=True,
        capture_output=True,
        text=True,
    )
    return proc.stdout.strip()


def init_track_repo(repo_root: Path, track: TrackSpec) -> str:
    """Initialize a real Git repository with the track's initial files and commit."""
    repo_root.mkdir(parents=True, exist_ok=True)
    _git(repo_root, "init", "-b", "main")
    _git(repo_root, "config", "user.name", "Benchmark Bot")
    _git(repo_root, "config", "user.email", "bench@example.com")
    for rel_path, content in track.initial_files.items():
        path = repo_root / rel_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    _git(repo_root, "add", "-A")
    _git(repo_root, "commit", "-m", f"init: {track.track_id}")
    return _git(repo_root, "rev-parse", "HEAD")


def write_repo_files(repo_root: Path, files: dict[str, str]) -> list[str]:
    """Write candidate solution files into the repo and return relative paths."""
    written: list[str] = []
    for rel_path, content in files.items():
        target = repo_root / rel_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        written.append(rel_path)
    return sorted(written)


def commit_repo_state(repo_root: Path, message: str) -> str:
    """Stage and commit current repo state if dirty; return HEAD commit SHA."""
    status = _git(repo_root, "status", "--porcelain")
    if status:
        _git(repo_root, "add", "-A")
        _git(repo_root, "commit", "-m", message)
    return _git(repo_root, "rev-parse", "HEAD")


def reset_untracked_and_staged(repo_root: Path) -> None:
    """Clean temporary test artifacts created by a verification script."""
    _git(repo_root, "reset", "-q")
    _git(repo_root, "clean", "-fdq", "-e", ".memcanvas", "-e", "AGENTS.md")


def check_target_file_guard(repo_root: Path, rel_paths: list[str]) -> tuple[bool, str]:
    """Run real memharness-guards line-budget verification on modified Python files."""
    for rel_path in rel_paths:
        path = repo_root / rel_path
        if path.suffix != ".py" or not path.exists():
            continue
        effective, _ = max_lines.python_metrics(path)
        limit = max_lines.budget(path)
        if effective > limit:
            return False, f"GUARD_FAIL: {rel_path} has {effective} effective lines (budget {limit})"
    return True, ""


def run_task_verification(
    repo_root: Path,
    session: SessionSpec,
    changed_files: list[str],
    *,
    run_guards: bool = True,
) -> VerificationOutcome:
    """Execute the session's real Python verification suite and optional guards."""
    env = {**os.environ, "PYTHONPATH": str(repo_root)}
    proc = subprocess.run(
        [sys.executable, "-c", session.verify_script],
        cwd=repo_root,
        env=env,
        capture_output=True,
        text=True,
        timeout=15,
    )
    output_parts = [part.strip() for part in (proc.stdout, proc.stderr) if part.strip()]
    output = "\n".join(output_parts)
    invariant_violated = proc.returncode == 2 or "INVARIANT_VIOLATION" in output
    guard_passed = True
    if run_guards:
        guard_passed, guard_msg = check_target_file_guard(repo_root, changed_files)
        if not guard_passed:
            output = f"{output}\n{guard_msg}".strip()
    passed = proc.returncode == 0 and guard_passed
    reset_untracked_and_staged(repo_root)
    return VerificationOutcome(
        passed=passed,
        invariant_violated=invariant_violated,
        guard_passed=guard_passed,
        exit_code=proc.returncode,
        output=output,
    )
