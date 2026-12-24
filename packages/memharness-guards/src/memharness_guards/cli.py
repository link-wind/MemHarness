"""CLI runner for MemHarness's deterministic Repo Harness static architecture ratchets."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path


def _repo_root(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    cwd = Path.cwd().resolve()
    for candidate in (cwd, *cwd.parents):
        if (candidate / "scripts" / "ratchets" / "run_all.py").is_file():
            return candidate
    return Path(__file__).resolve().parents[4]


def run_guards(
    root: Path | None = None,
    *,
    prune: bool = False,
    require_dist: bool = False,
) -> int:
    repo = root.expanduser().resolve() if root else _repo_root(None)
    script = repo / "scripts" / "ratchets" / "run_all.py"
    if not script.is_file():
        print(f"No ratchet suite found at {script}", file=sys.stderr)
        return 2
    cmd = [sys.executable, str(script)]
    if prune:
        cmd.append("--prune")
    if require_dist:
        cmd.append("--require-dist")
    return subprocess.run(cmd, cwd=str(repo), check=False).returncode


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="memharness-guards",
        description="Run MemHarness deterministic static architecture ratchets.",
    )
    parser.add_argument("--root", default=None, help="Repository root containing scripts/ratchets.")
    parser.add_argument(
        "--prune",
        action="store_true",
        help="Shrink grandfathered ratchet baselines down to current usage.",
    )
    parser.add_argument(
        "--require-dist", action="store_true", help="Require desktop dist/ bundle audit."
    )
    args = parser.parse_args(argv)
    raise SystemExit(
        run_guards(
            Path(args.root) if args.root else None,
            prune=args.prune,
            require_dist=args.require_dist,
        )
    )


if __name__ == "__main__":
    main()
