#!/usr/bin/env python3
"""Enforce MemCanvas UI design-system ratchets (frozen CSS list & raw hex ceiling)."""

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

from memharness_guards import ui_design as _impl  # noqa: E402

BASELINE = _impl.BASELINE
ALLOWED_CSS = _impl.ALLOWED_CSS
RAW_HEX_EXEMPT = _impl.RAW_HEX_EXEMPT
HEX_RE = _impl.HEX_RE
INLINE_BLOCK_COMMENT_RE = _impl.INLINE_BLOCK_COMMENT_RE

load_baseline = _impl.load_baseline
save_baseline = _impl.save_baseline
scan_raw_hex = _impl.scan_raw_hex
check = _impl.check


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--prune", action="store_true")
    parser.add_argument("--init", action="store_true")
    args = parser.parse_args()
    return check(args.root, prune=args.prune, init=args.init)


if __name__ == "__main__":
    sys.exit(main())
