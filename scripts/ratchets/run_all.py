#!/usr/bin/env python3
"""Run architecture checks from any directory, optionally requiring a desktop build."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parents[1]
_GUARDS_SRC = str(ROOT / "packages" / "memharness-guards" / "src")
try:
    import memharness_guards  # noqa: F401
except ModuleNotFoundError:
    if _GUARDS_SRC not in sys.path:
        sys.path.insert(0, _GUARDS_SRC)

from memharness_guards.runner import run_guards  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prune", action="store_true")
    parser.add_argument("--require-dist", action="store_true")
    parser.add_argument("--skip-openapi", action="store_true")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    return run_guards(
        args.root,
        prune=args.prune,
        require_dist=args.require_dist,
        skip_openapi=args.skip_openapi,
        scripts_dir=SCRIPTS,
    )


if __name__ == "__main__":
    sys.exit(main())
