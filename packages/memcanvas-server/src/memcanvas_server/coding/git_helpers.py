"""Server-owned Git command and repository path inspection helpers."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path
from typing import NotRequired, TypedDict

from memcanvas.domain.errors import InvalidReferenceError, PermissionDeniedError

GIT_DIFF_FLAGS = ("--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "-M")
_GIT_PORTABLE_ENV = frozenset(
    {
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
        "GIT_PREFIX",
    }
)


class DirtyFile(TypedDict):
    path: str
    status: str
    previous_path: NotRequired[str]


def _checkout_environment() -> dict[str, str]:
    """Prevent an inherited index or worktree from overriding the assigned cwd."""
    return {key: value for key, value in os.environ.items() if key not in _GIT_PORTABLE_ENV}


def _git_env() -> dict[str, str]:
    return {
        **_checkout_environment(),
        "GIT_OPTIONAL_LOCKS": "0",
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_NO_LAZY_FETCH": "1",
    }


def run_git(repo_root: Path, *args: str) -> str | None:
    """Execute a read-only/bounded git command in ``repo_root``; return stdout or ``None``."""
    try:
        result = subprocess.run(
            ["git", "-C", str(repo_root), "-c", "core.fsmonitor=false", *args],
            env=_git_env(),
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=5,
            check=False,
        )
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None
    return result.stdout if result.returncode == 0 else None


def is_git_repo(root: Path) -> bool:
    """Return True when ``root`` is itself the top-level directory of a Git repository."""
    top_level = run_git(root, "rev-parse", "--show-toplevel")
    return top_level is not None and Path(top_level.rstrip("\n")).resolve() == root.resolve()


def commit_ref(root: Path, ref: str) -> str | None:
    """Resolve ``ref`` to a full commit SHA, or ``None`` if it cannot be verified."""
    return (
        run_git(root, "rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}") or ""
    ).strip() or None


def dirty_files(root: Path, *, required: bool = False) -> list[DirtyFile]:
    """Return porcelain status entries including untracked files and rename sources."""
    # Porcelain -z puts the destination before the source for renames.
    status = run_git(
        root,
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
        "--renames",
        "--ignore-submodules=all",
    )
    if status is None and required:
        raise InvalidReferenceError("Unable to read Git status.")
    entries = iter((status or "").rstrip("\0").split("\0"))
    files: list[DirtyFile] = []
    for entry in entries:
        if not entry:
            continue
        item: DirtyFile = {"path": entry[3:], "status": entry[:2]}
        if "R" in item["status"] or "C" in item["status"]:
            item["previous_path"] = next(entries)
        files.append(item)
    return files


def inspection_path(root: Path, path: str) -> Path:
    """Validate and resolve a repo-relative path, rejecting traversal, symlinks, and internals."""
    parts = path.split("/")
    if (
        not path
        or "\\" in path
        or "\0" in path
        or ":" in path
        or any(p.casefold() in {"", ".", "..", ".git", ".memcanvas"} for p in parts)
    ):
        raise PermissionDeniedError(message="Expected a repository-relative file path.")
    resolved_root = root.resolve()
    target = resolved_root.joinpath(*parts)
    try:
        target = target.resolve()
        if not target.is_relative_to(resolved_root) or any(
            part.casefold() in {".git", ".memcanvas"}
            for part in target.relative_to(resolved_root).parts
        ):
            raise PermissionDeniedError(message="Path escapes the repository.")
    except (OSError, RuntimeError) as exc:
        raise PermissionDeniedError(message="Cannot resolve repository path.") from exc
    return target
