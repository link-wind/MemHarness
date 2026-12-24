"""Prevent reverse and private-symbol imports from product packages."""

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

from memharness_guards import package_boundaries as _impl  # noqa: E402

RESEARCH = _impl.RESEARCH
FORBIDDEN = _impl.FORBIDDEN
PRIVATE_BOUNDARY_PACKAGES = _impl.PRIVATE_BOUNDARY_PACKAGES

imports = _impl.imports
import_entries = _impl.import_entries
check = _impl.check


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    sys.exit(check(parser.parse_args().root))
