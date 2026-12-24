"""Freeze effective source line counts. Split files before lowering their ceilings."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
_GUARDS_SRC = str(ROOT / "packages" / "memharness-guards" / "src")
try:
    import memharness_guards  # noqa: F401
except ModuleNotFoundError:
    if _GUARDS_SRC not in sys.path:
        sys.path.insert(0, _GUARDS_SRC)

from memharness_guards import max_lines as _impl  # noqa: E402

BASELINE = _impl.BASELINE
SCOPES = _impl.SCOPES
IGNORE = _impl.IGNORE
BYPASS = _impl.BYPASS
TS_HELPER = Path(__file__).with_name("typescript_lines.mjs")

budget = _impl.budget
sources = _impl.sources
python_metrics = _impl.python_metrics


def measure(root: Path):
    return _impl.measure(root, ts_helper=TS_HELPER)


def check(root: Path, prune: bool) -> int:
    return _impl.check(root, prune, ts_helper=TS_HELPER)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prune", action="store_true")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    sys.exit(check(args.root, args.prune))
