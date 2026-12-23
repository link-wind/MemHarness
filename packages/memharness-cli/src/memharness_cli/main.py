"""Headless MemHarness CLI: status, guards, run (packet + worktree + driver), server, and mcp."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from memcanvas.engine.repo_sync import find_project_workspace
from memcanvas_server.coding.adapters import get_coding_adapter, list_dialects
from memcanvas_server.coding.host_mcp import default_path as mcp_registry_path
from memcanvas_server.harness.mcp_server.cli import main as harness_mcp_main
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.main import main as server_main
from memharness_guards.cli import run_guards
from memharness_memory import MemCanvasProvider


def memharness_home(env: dict[str, str] | None = None) -> Path:
    source = os.environ if env is None else env
    override = source.get("MEMHARNESS_HOME")
    return Path(override).expanduser() if override else Path.home() / ".memharness"


def _resolve_workspace(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    found = find_project_workspace(Path.cwd())
    if found is not None:
        return found
    return Path.cwd().resolve() / ".memcanvas"


def _cmd_status(args: argparse.Namespace) -> int:
    ws_dir = _resolve_workspace(args.workspace)
    mem_db = ws_dir / "memcanvas.db"
    harness_db = ws_dir / "harness.db"
    info: dict[str, Any] = {
        "workspace_dir": str(ws_dir),
        "memory_db": str(mem_db),
        "memory_db_exists": mem_db.is_file(),
        "harness_db": str(harness_db),
        "harness_db_exists": harness_db.is_file(),
        "memharness_home": str(memharness_home()),
        "mcp_registry_path": str(mcp_registry_path()),
        "drivers": list_dialects(),
    }
    if mem_db.is_file():
        with HarnessWorkspace(mem_db, local_owner_id="human") as ws:
            info["canvases"] = [
                {"id": c.id, "title": c.title, "working_rev": c.working_rev}
                for c in ws.store.list_canvases()
            ]
            info["sessions"] = sum(
                len(ws.runs.list_sessions(c.id, limit=-1)) for c in ws.store.list_canvases()
            )
    print(json.dumps(info, ensure_ascii=False, indent=2))
    return 0


def _cmd_run(args: argparse.Namespace) -> int:
    ws_dir = _resolve_workspace(args.workspace)
    mem_db = ws_dir / "memcanvas.db"
    if not mem_db.is_file():
        print(
            f"No `.memcanvas/memcanvas.db` found at {ws_dir}. Run `memcanvas init` first.",
            file=sys.stderr,
        )
        return 1
    adapter = get_coding_adapter(args.driver)
    with HarnessWorkspace(mem_db, local_owner_id="human") as ws:
        canvases = ws.store.list_canvases()
        if not canvases:
            print("Workspace has no canvases.", file=sys.stderr)
            return 1
        cid = args.canvas_id or canvases[0].id
        provider = MemCanvasProvider(ws, ws_dir)
        hits, ambient_rules = provider.recall_ambient(canvas_id=cid, prompt=args.prompt)
        packet = provider.compile_task_packet(
            canvas_id=cid,
            actor_id="human",
            prompt=args.prompt,
            ambient_rules=ambient_rules,
            read_only=args.permission_mode == "read-only",
            read_only_folder=Path(args.cwd).expanduser().resolve(),
        )
        workdir = Path(args.cwd).expanduser().resolve()
        if args.dry_run:
            payload = {
                "driver": adapter.id,
                "canvas_id": cid,
                "workdir": str(workdir),
                "permission_mode": args.permission_mode,
                "memory_provider": provider.name,
                "ambient_hits": len(hits),
                "caveat_count": len(packet.caveats),
                "rendered_prompt_chars": len(packet.rendered_prompt),
            }
            print(json.dumps(payload, ensure_ascii=False, indent=2))
            return 0
        if not adapter.executable():
            print(f"{adapter.name} CLI is unavailable on PATH.", file=sys.stderr)
            return 2
        argv, stdin_payload = adapter.build_command(
            workdir,
            packet.rendered_prompt,
            permission_mode=args.permission_mode,
            model=args.model,
        )
        proc = subprocess.run(argv, input=stdin_payload, text=True, cwd=str(workdir), check=False)
        return proc.returncode


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="memharness",
        description="MemHarness — Local-First Agent Harness & Auditable Memory Control Plane",
    )
    sub = parser.add_subparsers(dest="subcommand", required=True)

    p_status = sub.add_parser(
        "status", help="Inspect dual-DB workspace and runtime harness status."
    )
    p_status.add_argument("--workspace", default=None, help="Path to workspace directory.")

    p_guards = sub.add_parser(
        "guards", help="Run deterministic Repo Harness architecture ratchets."
    )
    p_guards.add_argument("--root", default=None, help="Repository root.")
    p_guards.add_argument("--prune", action="store_true")
    p_guards.add_argument("--require-dist", action="store_true")

    p_run = sub.add_parser("run", help="Compile MemCanvas task packet and run a headless CLI turn.")
    p_run.add_argument("--driver", default="codex", choices=["codex", "claude", "gemini", "agy"])
    p_run.add_argument("--prompt", required=True, help="Task prompt.")
    p_run.add_argument(
        "--workspace", default=None, help="Workspace directory containing memcanvas.db."
    )
    p_run.add_argument("--canvas-id", default=None, help="Target canvas ID.")
    p_run.add_argument("--cwd", default=".", help="Working repository directory.")
    p_run.add_argument("--model", default=None, help="Optional model override.")
    p_run.add_argument(
        "--permission-mode", choices=["read-only", "ask", "auto"], default="read-only"
    )
    p_run.add_argument(
        "--dry-run", action="store_true", help="Compile packet without launching CLI."
    )

    p_server = sub.add_parser("server", help="Start the local MemHarness control plane daemon.")
    p_server.add_argument("server_args", nargs=argparse.REMAINDER)

    p_mcp = sub.add_parser("mcp", help="Start the built-in memharness-mcp stdio server.")
    p_mcp.add_argument("mcp_args", nargs=argparse.REMAINDER)

    args = parser.parse_args(argv)
    if args.subcommand == "status":
        raise SystemExit(_cmd_status(args))
    if args.subcommand == "guards":
        raise SystemExit(
            run_guards(
                Path(args.root) if args.root else None,
                prune=args.prune,
                require_dist=args.require_dist,
            )
        )
    if args.subcommand == "run":
        raise SystemExit(_cmd_run(args))
    if args.subcommand == "server":
        server_main(args.server_args)
        return
    if args.subcommand == "mcp":
        harness_mcp_main(args.mcp_args)
        return


if __name__ == "__main__":
    main()
