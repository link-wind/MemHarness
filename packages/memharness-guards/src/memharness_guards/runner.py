"""Self-contained runner for MemHarness deterministic static architecture ratchets."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

from . import max_lines, package_boundaries, ui_design


def _repo_root(explicit: str | None = None) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    cwd = Path.cwd().resolve()
    for candidate in (cwd, *cwd.parents):
        if (candidate / "scripts" / "ratchets" / "run_all.py").is_file() or (
            candidate / ".git"
        ).exists():
            return candidate
    return cwd


def _find_optional_script(repo: Path, scripts_dir: Path | None, name: str) -> Path | None:
    repo_script = repo / "scripts" / "ratchets" / name
    if repo_script.is_file():
        return repo_script
    if scripts_dir is not None:
        fallback = scripts_dir / name
        if fallback.is_file():
            return fallback
    return None


def run_guards(
    root: Path | None = None,
    *,
    prune: bool = False,
    require_dist: bool = False,
    skip_openapi: bool = False,
    scripts_dir: Path | None = None,
) -> int:
    repo = root.expanduser().resolve() if root else _repo_root(None)
    desktop = repo / "apps" / "desktop"
    has_dist = (desktop / "dist").is_dir()
    if not has_dist and require_dist:
        print(
            "Missing apps/desktop/dist. Run npm --prefix apps/desktop run build first.",
            file=sys.stderr,
        )
        return 2
    if not has_dist:
        print("Skipping chat bundle audit (no apps/desktop/dist).", flush=True)

    ts_helper = scripts_dir / "typescript_lines.mjs" if scripts_dir is not None else None
    failed: list[str] = []
    total = 0

    total += 1
    if max_lines.check(repo, prune=prune, ts_helper=ts_helper):
        failed.append("check_max_lines.py")

    shared = ["--root", str(repo)]
    shrink = ["--prune"] if prune else []
    frontend_script = _find_optional_script(repo, scripts_dir, "check_frontend_boundaries.mjs")
    if frontend_script is not None and shutil.which("node") is not None:
        total += 1
        cmd = ["node", str(frontend_script), *shared, *shrink]
        if subprocess.run(cmd, cwd=repo, check=False).returncode:
            failed.append(frontend_script.name)

    total += 1
    if package_boundaries.check(repo):
        failed.append("check_package_boundaries.py")

    total += 1
    if ui_design.check(repo, prune=prune):
        failed.append("check_ui_design.py")

    if not skip_openapi:
        openapi_script = _find_optional_script(repo, scripts_dir, "check_openapi_sync.py")
        if openapi_script is not None and (repo / "packages" / "memcanvas-server").is_dir():
            total += 1
            cmd = [sys.executable, str(openapi_script), *shared]
            if subprocess.run(cmd, cwd=repo, check=False).returncode:
                failed.append(openapi_script.name)

    if has_dist:
        bundle_script = desktop / "e2e" / "check-chat-bundle.mjs"
        if bundle_script.is_file() and shutil.which("node") is not None:
            total += 1
            if subprocess.run(["node", str(bundle_script)], cwd=repo, check=False).returncode:
                failed.append(bundle_script.name)

    if failed:
        print("Failed: " + ", ".join(failed), file=sys.stderr)
        return 1
    print(f"Passed {total}/{total} architecture checks.")
    return 0
