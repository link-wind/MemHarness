"""CLI runner for MemHarness's deterministic Repo Harness static architecture ratchets."""

from __future__ import annotations

import argparse
from pathlib import Path

from .runner import run_guards

__all__ = ["main", "run_guards"]


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="memharness-guards",
        description="Run MemHarness deterministic static architecture ratchets.",
    )
    parser.add_argument("--root", default=None, help="Repository root to inspect.")
    parser.add_argument(
        "--prune",
        action="store_true",
        help="Shrink grandfathered ratchet baselines down to current usage.",
    )
    parser.add_argument(
        "--require-dist", action="store_true", help="Require desktop dist/ bundle audit."
    )
    parser.add_argument(
        "--skip-openapi",
        action="store_true",
        help="Skip OpenAPI schema sync check when present.",
    )
    args = parser.parse_args(argv)
    raise SystemExit(
        run_guards(
            Path(args.root) if args.root else None,
            prune=args.prune,
            require_dist=args.require_dist,
            skip_openapi=args.skip_openapi,
        )
    )


if __name__ == "__main__":
    main()
