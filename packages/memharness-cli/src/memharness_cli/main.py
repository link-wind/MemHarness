"""Headless MemHarness CLI: init, status, audit, guards, run, server, and mcp."""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import subprocess
import sys
import uuid
from collections.abc import Mapping
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from memcanvas.domain.errors import InvalidReferenceError, MemCanvasError
from memcanvas.engine.artifacts import load_workspace_repo_root
from memcanvas.engine.repo_sync import (
    bind_workspace_repo,
    find_project_workspace,
    init_project_workspace,
)
from memcanvas_server.coding.adapters import get_coding_adapter, list_dialects
from memcanvas_server.coding.git_helpers import is_git_repo
from memcanvas_server.coding.host_mcp import default_path as mcp_registry_path
from memcanvas_server.coding.worktree import create_worktree
from memcanvas_server.harness.mcp_server.cli import main as harness_mcp_main
from memcanvas_server.harness.storage.run_records import AgentRunRecord
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.main import main as server_main
from memharness_guards.cli import run_guards
from memharness_memory import MemCanvasProvider

from .audit import format_audit_text, run_audit
from .html_report import render_audit_html
from .temporal_cli import dispatch_temporal_command, register_temporal_subcommands
from .verify_loop import run_loop_and_report

_DEFAULT_BUDGET = 1600


def memharness_home(env: Mapping[str, str] | None = None, *, home: Path | None = None) -> Path:
    source = os.environ if env is None else env
    if override := source.get("MEMHARNESS_HOME"):
        return Path(override).expanduser().resolve()
    base = Path(home or Path.home())
    primary, legacy = base / ".memharness", base / ".memcanvas"
    return primary if primary.exists() or not legacy.exists() else legacy


def _resolve_workspace(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).expanduser().resolve()
    found = find_project_workspace(Path.cwd())
    return found if found is not None else Path.cwd().resolve() / ".memcanvas"


def _read_only(path: Path) -> sqlite3.Connection:
    # Avoid creating WAL sidecars for offline files. A live WAL must remain visible.
    options = "mode=ro" if Path(f"{path}-wal").exists() else "mode=ro&immutable=1"
    db = sqlite3.connect(f"{path.as_uri()}?{options}", uri=True)
    db.row_factory = sqlite3.Row
    return db


def _write_html(path_str: str, content: str) -> None:
    target = Path(path_str).expanduser().resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")


def _parse_rule(raw: str) -> tuple[str, str]:
    if "::" in raw:
        title, content = raw.split("::", 1)
        return title.strip() or content.strip()[:80], content.strip()
    cleaned = raw.strip()
    return cleaned[:80], cleaned


def _cmd_init(args: argparse.Namespace) -> int:
    try:
        repo = Path(args.cwd).expanduser().resolve()
        result = init_project_workspace(
            repo,
            workspace_dir=args.workspace,
            title=args.title,
            write_gitignore=True,
            actor_id="human",
        )
        ws_dir = Path(result["workspace_dir"])
        cid = result["canvas_id"]
        rules_added = 0
        with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
            for raw_rule in args.rule or ():
                title, content = _parse_rule(raw_rule)
                rev = ws.canvas.get_canvas("human", cid).working_rev
                ws.canvas.upsert_node(
                    "human",
                    cid,
                    expected_rev=rev,
                    kind="decision",
                    title=title,
                    content=content,
                    metadata={"constraint": "hard", "verified": True, "source": "cli_init"},
                )
                rules_added += 1
            node_count = sum(
                1 for node in ws.canvas.list_working_nodes("human", cid) if node.status == "active"
            )
        summary = {
            "workspace_dir": str(ws_dir),
            "canvas_id": cid,
            "repo_root": result["repo_root"],
            "is_git_repo": bool(result["is_git_repo"]),
            "node_count": node_count,
            "rules_added": rules_added,
        }
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0
    except (InvalidReferenceError, MemCanvasError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 2


def _cmd_status(args: argparse.Namespace) -> int:
    ws_dir = _resolve_workspace(args.workspace)
    mem_db, harness_db = ws_dir / "memcanvas.db", ws_dir / "harness.db"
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
        with closing(_read_only(mem_db)) as db:
            columns = {row["name"] for row in db.execute("PRAGMA table_info(canvases)")}
            rev = "working_rev" if "working_rev" in columns else "0 AS working_rev"
            info["canvases"] = (
                [dict(row) for row in db.execute(f"SELECT id, title, {rev} FROM canvases")]
                if columns else []
            )
        with closing(_read_only(harness_db if harness_db.is_file() else mem_db)) as db:
            columns = {row["name"] for row in db.execute("PRAGMA table_info(agent_sessions)")}
            active = " WHERE archived=0" if "archived" in columns else ""
            info["sessions"] = (
                db.execute("SELECT count(*) FROM agent_sessions" + active).fetchone()[0]
                if columns else 0
            )
    print(json.dumps(info, ensure_ascii=False, indent=2))
    return 0


def _cmd_audit(args: argparse.Namespace) -> int:
    workdir = Path(args.cwd).expanduser().resolve()
    ws_dir = Path(args.workspace).expanduser().resolve() if args.workspace else (
        find_project_workspace(workdir) or workdir / ".memcanvas"
    )
    try:
        report = run_audit(
            ws_dir,
            workdir,
            canvas_id=args.canvas_id,
            base_ref=args.base,
            run_arch_guards=not args.no_guards,
            strict=args.strict,
        )
    except (FileNotFoundError, ValueError, InvalidReferenceError, MemCanvasError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    if args.report_html:
        _write_html(args.report_html, render_audit_html(report.to_dict()))
    if args.format == "json":
        print(json.dumps(report.to_dict(), ensure_ascii=False, indent=2))
    else:
        print(format_audit_text(report))
    return 1 if report.verdict == "FAIL" else 0


def _cmd_run(args: argparse.Namespace) -> int:
    try:
        return _run(args)
    except (InvalidReferenceError, MemCanvasError) as exc:
        print(str(exc), file=sys.stderr)
        return 2


def _prepare_worktree_run(
    ws: HarnessWorkspace, ws_dir: Path, workdir: Path, cid: str, args: argparse.Namespace
):
    bound = load_workspace_repo_root(ws_dir)
    if bound is None:
        bind_workspace_repo(ws_dir, workdir)
    elif bound != workdir:
        raise InvalidReferenceError(
            f"Workspace is bound to {bound}, not {workdir}. Pass --cwd {bound}."
        )
    now = datetime.now(UTC).isoformat()
    session_id, run_id = f"sess_{uuid.uuid4().hex}", f"run_{uuid.uuid4().hex}"
    ws.runs.create_session(session_id, cid, title=args.prompt[:80], executor=args.driver, model=args.model or "")
    ws.runs.create_run(
        AgentRunRecord(
            id=run_id, canvas_id=cid, session_id=session_id,
            owner_instance_id=f"cli_{uuid.uuid4().hex[:12]}", actor_id="human",
            model=args.model or "", prompt=args.prompt, status="running",
            config={"mode": "cli_worktree", "permission_mode": args.permission_mode},
            created_at=now,
        )
    )
    try:
        env = create_worktree(ws, ws_dir, workdir, run_id)
    except Exception:
        ws.runs.update_run(run_id, status="failed", terminated_reason="worktree_create_failed")
        raise
    ws.runs.update_run(run_id, checkout_id=env.checkout_id)
    print(f"Worktree checkout: {env.worktree_path} (branch: {env.branch})", file=sys.stderr)
    return run_id, env


def _run(args: argparse.Namespace) -> int:
    ws_dir = _resolve_workspace(args.workspace)
    mem_db = ws_dir / "memcanvas.db"
    if not mem_db.is_file():
        print(f"No `.memcanvas/memcanvas.db` found at {ws_dir}. Run `memharness init` first.", file=sys.stderr)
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
        workdir = Path(args.cwd).expanduser().resolve()
        read_only = args.permission_mode == "read-only"
        non_git = not is_git_repo(workdir)
        if args.worktree and non_git:
            print("--worktree requires a Git repository.", file=sys.stderr)
            return 2
        if non_git and not args.driver_cmd and not adapter.capabilities.folder_read_only:
            print(f"{adapter.name} requires a Git repository.", file=sys.stderr)
            return 2
        packet = provider.compile_task_packet(
            canvas_id=cid, actor_id="human", prompt=args.prompt,
            ambient_rules=ambient_rules, read_only=read_only, working_budget=_DEFAULT_BUDGET,
            **({"read_only_folder": workdir} if read_only or non_git else {}),
        )
        if args.dry_run:
            print(json.dumps({
                "driver": args.driver_cmd or adapter.id, "canvas_id": cid, "workdir": str(workdir),
                "non_git": non_git, "worktree": bool(args.worktree),
                "permission_mode": args.permission_mode, "memory_provider": provider.name,
                "ambient_hits": len(hits), "caveat_count": len(packet.caveats),
                "rendered_prompt_chars": len(packet.rendered_prompt),
            }, ensure_ascii=False, indent=2))
            return 0
        if not args.driver_cmd and not adapter.executable():
            print(f"{adapter.name} CLI is unavailable on PATH.", file=sys.stderr)
            return 2
        run_id, exec_dir = None, workdir
        if args.worktree:
            run_id, env = _prepare_worktree_run(ws, ws_dir, workdir, cid, args)
            exec_dir = env.workdir
        if any((args.verify, args.driver_cmd, args.report_html, args.json, args.audit_strict, args.capture_verified)):
            return run_loop_and_report(
                ws=ws, provider=provider, ws_dir=ws_dir, workdir=workdir, exec_dir=exec_dir,
                canvas_id=cid, adapter=adapter, packet=packet, ambient_hits=len(hits),
                working_budget=_DEFAULT_BUDGET, non_git=non_git, run_id=run_id, args=args,
            )
        argv, stdin_payload = adapter.build_command(
            exec_dir, packet.rendered_prompt, permission_mode=args.permission_mode, model=args.model
        )
        if non_git:
            argv = adapter.folder_command(argv)
        try:
            proc = subprocess.run(
                argv, input=stdin_payload, text=True, cwd=str(exec_dir), check=False,
                env=adapter.process_env(dict(os.environ)),
            )
        except Exception:
            if run_id is not None:
                ws.runs.update_run(run_id, status="failed", terminated_reason="driver_error")
            raise
        if run_id is not None:
            ws.runs.update_run(
                run_id, status="completed" if proc.returncode == 0 else "failed",
                terminated_reason="" if proc.returncode == 0 else f"exit_{proc.returncode}",
            )
        return proc.returncode


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="memharness",
        description="MemHarness — Local-First Agent Harness & Auditable Memory Control Plane",
    )
    sub = parser.add_subparsers(dest="subcommand", required=True)
    p_init = sub.add_parser("init", help="Initialize a .memcanvas workspace and bind repository.")
    p_init.add_argument("--cwd", default=".", help="Repository or directory to initialize.")
    p_init.add_argument("--workspace", default=None, help="Explicit workspace directory.")
    p_init.add_argument("--title", default=None, help="Optional initial canvas title.")
    p_init.add_argument("--rule", action="append", default=[], help='Seed verified rule "title::content".')
    p_status = sub.add_parser("status", help="Inspect dual-DB workspace and runtime harness status.")
    p_status.add_argument("--workspace", default=None, help="Path to workspace directory.")
    p_audit = sub.add_parser("audit", help="Audit changed files against invariants, drift, and guards.")
    p_audit.add_argument("--workspace", default=None, help="Workspace directory.")
    p_audit.add_argument("--cwd", default=".", help="Working repository directory.")
    p_audit.add_argument("--canvas-id", default=None, help="Target canvas ID.")
    p_audit.add_argument("--base", default=None, help="Optional git base ref for diffing.")
    p_audit.add_argument("--no-guards", action="store_true", help="Skip architecture guards.")
    p_audit.add_argument("--strict", action="store_true", help="Fail on drifted hard invariants.")
    p_audit.add_argument("--format", choices=["text", "json"], default="text")
    p_audit.add_argument("--report-html", default=None, help="Write standalone HTML report.")
    p_guards = sub.add_parser("guards", help="Run deterministic Repo Harness architecture ratchets.")
    p_guards.add_argument("--root", default=None, help="Repository root.")
    p_guards.add_argument("--prune", action="store_true")
    p_guards.add_argument("--require-dist", action="store_true")
    p_run = sub.add_parser("run", help="Compile MemCanvas task packet and run a headless CLI turn.")
    p_run.add_argument("--driver", default="codex", choices=list_dialects())
    p_run.add_argument("--driver-cmd", default=None, help="Custom driver command (prompt on stdin).")
    p_run.add_argument("--prompt", required=True, help="Task prompt.")
    p_run.add_argument("--workspace", default=None, help="Workspace directory containing memcanvas.db.")
    p_run.add_argument("--canvas-id", default=None, help="Target canvas ID.")
    p_run.add_argument("--cwd", default=".", help="Working repository directory.")
    p_run.add_argument("--model", default=None, help="Optional model override.")
    p_run.add_argument("--permission-mode", choices=["read-only", "ask", "auto"], default="read-only")
    p_run.add_argument("--worktree", action="store_true", help="Create an isolated managed git worktree.")
    p_run.add_argument("--dry-run", action="store_true", help="Compile packet without launching CLI.")
    p_run.add_argument("--verify", default=None, help="Verification shell command to run per attempt.")
    p_run.add_argument("--max-retries", type=int, default=0, help="Max self-repair retries.")
    p_run.add_argument("--audit-strict", action="store_true", help="Fail gate on strict audit FAIL.")
    p_run.add_argument("--capture-verified", action="store_true", help="Promote memory only on verified pass.")
    p_run.add_argument("--report-html", default=None, help="Write single-file HTML trace report.")
    p_run.add_argument("--json", action="store_true", help="Print structured JSON run trace.")
    sub.add_parser("server", help="Start the local MemHarness control plane daemon.")
    sub.add_parser("mcp", help="Start the built-in memharness-mcp stdio server.")
    register_temporal_subcommands(sub)
    return parser


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] in {"server", "mcp"}:
        dispatch = server_main if argv[0] == "server" else harness_mcp_main
        dispatch(argv[2:] if argv[1:2] == ["--"] else argv[1:])
        return
    args = _build_parser().parse_args(argv)
    if (temporal_rc := dispatch_temporal_command(args, _resolve_workspace)) is not None:
        raise SystemExit(temporal_rc)
    if args.subcommand == "init":
        raise SystemExit(_cmd_init(args))
    if args.subcommand == "status":
        raise SystemExit(_cmd_status(args))
    if args.subcommand == "audit":
        raise SystemExit(_cmd_audit(args))
    if args.subcommand == "guards":
        raise SystemExit(run_guards(Path(args.root) if args.root else None, prune=args.prune, require_dist=args.require_dist))
    if args.subcommand == "run":
        raise SystemExit(_cmd_run(args))


if __name__ == "__main__":
    main()
