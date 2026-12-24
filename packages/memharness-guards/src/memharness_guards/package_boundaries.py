"""Prevent reverse and private-symbol imports from product packages."""

from __future__ import annotations

import ast
import sys
from collections.abc import Iterator
from pathlib import Path

RESEARCH = {
    "fastembed",
    "numpy",
    "sklearn",
    "scikit-learn",
    "scikit_learn",
    "umap",
    "memcanvas_eval",
    "research",
    "benchmarks",
    "experiments",
}
FORBIDDEN = {
    "memharness-memory": RESEARCH | {"memcanvas_server", "fastapi", "uvicorn"},
    "memharness-guards": RESEARCH | {"memcanvas_server", "memcanvas", "fastapi", "uvicorn"},
    "memharness-cli": RESEARCH,
    "memcanvas-server": RESEARCH | {"memharness_cli", "memharness_guards"},
}
PRIVATE_BOUNDARY_PACKAGES = {
    "memcanvas-server",
    "memharness-cli",
    "memharness-memory",
    "memharness-guards",
}


def imports(tree: ast.Module) -> Iterator[tuple[int, str]]:
    """Yield (lineno, module_name) for static and literal dynamic imports."""
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, alias.name
        elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
            yield node.lineno, node.module
        elif isinstance(node, ast.Call) and node.args:
            # Also check literal dynamic imports, e.g. importlib.import_module("numpy").
            name = (
                ast.unparse(node.func) if isinstance(node.func, (ast.Name, ast.Attribute)) else ""
            )
            arg = node.args[0]
            if (
                name in {"import_module", "importlib.import_module", "__import__"}
                and isinstance(arg, ast.Constant)
                and isinstance(arg.value, str)
            ):
                yield node.lineno, arg.value


def import_entries(tree: ast.Module) -> Iterator[tuple[int, str, str | None]]:
    """Yield (lineno, module_name, imported_symbol_or_none) for boundary checks."""
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, alias.name, None
        elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
            for alias in node.names:
                yield node.lineno, node.module, alias.name
        elif isinstance(node, ast.Call) and node.args:
            name = (
                ast.unparse(node.func) if isinstance(node.func, (ast.Name, ast.Attribute)) else ""
            )
            arg = node.args[0]
            if (
                name in {"import_module", "importlib.import_module", "__import__"}
                and isinstance(arg, ast.Constant)
                and isinstance(arg.value, str)
            ):
                yield node.lineno, arg.value, None


def _is_private_memcanvas_submodule(module: str) -> bool:
    parts = module.split(".")
    return parts[0] == "memcanvas" and any(part.startswith("_") for part in parts[1:])


def check(root: Path) -> int:
    errors = 0
    scanned = 0
    for package, forbidden in FORBIDDEN.items():
        pkg_src = root / "packages" / package / "src"
        if not pkg_src.is_dir():
            continue
        for path in sorted(pkg_src.rglob("*.py")):
            scanned += 1
            rel = path.relative_to(root)
            try:
                tree = ast.parse(path.read_bytes(), filename=str(path))
            except SyntaxError as exc:
                print(f"{rel}:{exc.lineno}: {exc.msg}", file=sys.stderr)
                errors += 1
                continue
            for line, module in imports(tree):
                if module.partition(".")[0] in forbidden:
                    print(
                        f"{rel}:{line}: {package} must not import {module}. "
                        "Move the dependency to the consumer or inject it.",
                        file=sys.stderr,
                    )
                    errors += 1
            if package not in PRIVATE_BOUNDARY_PACKAGES:
                continue
            for line, module, symbol in import_entries(tree):
                if module != "memcanvas" and not module.startswith("memcanvas."):
                    continue
                if symbol is not None and symbol.startswith("_"):
                    print(
                        f"{rel}:{line}: {package} must not import private symbol "
                        f"{module}.{symbol}. Use a public memcanvas API or own the helper locally.",
                        file=sys.stderr,
                    )
                    errors += 1
                elif _is_private_memcanvas_submodule(module):
                    target = f"{module}.{symbol}" if symbol else module
                    print(
                        f"{rel}:{line}: {package} must not import private symbol "
                        f"{target}. Use a public memcanvas API or own the helper locally.",
                        file=sys.stderr,
                    )
                    errors += 1
    print(f"package boundaries: {scanned} files, {errors} errors")
    return int(bool(errors))
