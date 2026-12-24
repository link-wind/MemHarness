"""Freeze effective source line counts. Split files before lowering their ceilings."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tokenize
from pathlib import Path

BASELINE = Path("config/ratchets/max-lines.baseline")
SCOPES = ("packages", "apps/desktop/src", "apps/desktop/e2e", "tests")
IGNORE = {"node_modules", "dist", "target", "__pycache__", "research"}
TS_SUFFIXES = {".ts", ".tsx", ".mts", ".cts"}
BYPASS = re.compile(
    r"\bratchet-disable\b|\b(?:eslint|oxlint)-disable\b(?:(?!--).)*?\bmax-lines\b", re.I
)


def budget(path: Path) -> int:
    if (path.suffix == ".py" and path.name.startswith("test_")) or path.stem.endswith(
        (".spec", ".test")
    ):
        return 800
    return 400 if path.suffix == ".tsx" else 350


def sources(root: Path):
    for scope in SCOPES:
        scope_dir = root / scope
        if not scope_dir.exists():
            continue
        for directory, dirs, files in os.walk(scope_dir):
            dirs[:] = [name for name in dirs if name not in IGNORE]
            for name in files:
                path = Path(directory, name)
                if ".generated." not in name and (path.suffix == ".py" or path.suffix in TS_SUFFIXES):
                    yield path.relative_to(root)


def python_metrics(path: Path) -> tuple[int, list[str]]:
    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
    comments: list[str] = []
    for token in tokenize.generate_tokens(iter(lines).__next__):
        if token.type == tokenize.COMMENT:
            row, col = token.start
            lines[row - 1] = lines[row - 1][:col]
            comments.append(token.string)
    return sum(bool(line.strip()) for line in lines), comments


def typescript_metrics_fallback(path: Path) -> tuple[int, list[str]]:
    """Pure-Python comment stripper used when Node/TypeScript helper is unavailable."""
    text = path.read_text(encoding="utf-8")
    comments: list[str] = []
    code_chars: list[str] = []
    i = 0
    n = len(text)
    state: str | None = None
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if state is not None:
            code_chars.append(ch)
            if ch == "\\" and i + 1 < n:
                code_chars.append(nxt)
                i += 2
                continue
            if ch == state:
                state = None
            i += 1
        elif ch == "/" and nxt == "/":
            end = text.find("\n", i + 2)
            if end == -1:
                comments.append(text[i:])
                break
            comments.append(text[i:end])
            code_chars.append("\n")
            i = end + 1
        elif ch == "/" and nxt == "*":
            end = text.find("*/", i + 2)
            chunk = text[i:] if end == -1 else text[i : end + 2]
            comments.append(chunk)
            code_chars.extend("\n" * chunk.count("\n"))
            if end == -1:
                break
            i = end + 2
        elif ch in {'"', "'", "`"}:
            state = ch
            code_chars.append(ch)
            i += 1
        else:
            code_chars.append(ch)
            i += 1
    effective = sum(bool(line.strip()) for line in "".join(code_chars).splitlines())
    return effective, comments


def _resolve_ts_helper(root: Path, ts_helper: Path | None) -> Path | None:
    if shutil.which("node") is None:
        return None
    candidates: list[Path] = []
    if ts_helper is not None:
        candidates.append(ts_helper)
    candidates.append(root / "scripts" / "ratchets" / "typescript_lines.mjs")
    for helper in candidates:
        if not helper.is_file():
            continue
        ts_pkg = helper.resolve().parents[1] / "apps" / "desktop" / "node_modules" / "typescript"
        if ts_pkg.exists():
            return helper
    return None


def measure(
    root: Path, *, ts_helper: Path | None = None
) -> dict[str, tuple[int, list[str]]]:
    paths = list(sources(root))
    metrics: dict[str, tuple[int, list[str]]] = {
        p.as_posix(): python_metrics(root / p) for p in paths if p.suffix == ".py"
    }
    typescript = [p.as_posix() for p in paths if p.suffix in TS_SUFFIXES]
    if typescript:
        helper = _resolve_ts_helper(root, ts_helper)
        if helper is not None:
            result = subprocess.run(
                ["node", str(helper)],
                cwd=root,
                input=json.dumps(typescript),
                text=True,
                stdout=subprocess.PIPE,
                check=True,
            )
            metrics.update(json.loads(result.stdout))
        else:
            for rel in typescript:
                metrics[rel] = typescript_metrics_fallback(root / rel)
    return metrics


def check(root: Path, prune: bool = False, *, ts_helper: Path | None = None) -> int:
    import sys

    baseline = root / BASELINE
    limits: dict[str, int] = {}
    if baseline.exists():
        for line in baseline.read_text(encoding="utf-8").splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            name, ceiling = line.rsplit(maxsplit=1)
            limits[name] = int(ceiling)
    kept: dict[str, int] = {}
    errors: list[str] = []
    metrics = measure(root, ts_helper=ts_helper)
    for name, (count, comments) in sorted(metrics.items()):
        if any(BYPASS.search(comment) for comment in comments):
            errors.append(f"{name}: remove ratchet bypass comment")
        limit = budget(Path(name))
        ceiling = limits.get(name, limit)
        if count > ceiling:
            errors.append(
                f"{name}: {count} effective lines > {ceiling}. Split into focused modules."
            )
        if name in limits and count > limit:
            kept[name] = min(count, ceiling)
    if prune and kept != limits:
        baseline.write_text("".join(f"{name} {limit}\n" for name, limit in kept.items()))
    for message in errors:
        print(message, file=sys.stderr)
    print(f"max-lines: {len(metrics)} files, {len(kept)} grandfathered, {len(errors)} errors")
    return int(bool(errors))
