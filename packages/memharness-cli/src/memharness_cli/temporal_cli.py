"""CLI subcommands for cross-tool bi-temporal memory (`remember`, `recall`, `sync-sessions`, `mcp-install`)."""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

from memharness_memory.temporal import HybridRetriever, TemporalMemoryStore, open_temporal_store, sync_local_sessions

_TARGETS = ("claude", "codex", "cursor", "t3")


def register_temporal_subcommands(sub: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    p_rem = sub.add_parser("remember", help="Ingest a memory episode into temporal_memory.db.")
    p_rem.add_argument("text", help="Fact or episode text to remember.")
    p_rem.add_argument("--namespace", default="mem://general", help="OpenViking memory namespace.")
    p_rem.add_argument(
        "--source",
        default="manual",
        choices=["claude_code", "codex", "cursor", "t3_code", "manual"],
    )
    p_rem.add_argument("--event-time", default=None, help="Optional ISO-8601 world event timestamp.")
    p_rem.add_argument("--external-id", default=None, help="Optional idempotency key.")
    p_rem.add_argument("--workspace", default=None, help="Path to workspace directory.")

    p_rec = sub.add_parser("recall", help="Query temporal_memory.db using 3-way hybrid retrieval.")
    p_rec.add_argument("query", help="Search query text.")
    p_rec.add_argument("--as-of", default=None, help="Point-in-time ISO-8601 date/timestamp.")
    p_rec.add_argument("--namespace", default=None, help="Optional namespace prefix filter.")
    p_rec.add_argument("--budget", type=int, default=1024, help="Token budget for context packet.")
    p_rec.add_argument("--json", action="store_true", help="Emit raw JSON retrieval breakdown.")
    p_rec.add_argument("--workspace", default=None, help="Path to workspace directory.")

    p_sync = sub.add_parser(
        "sync-sessions", help="Incrementally import local Claude Code / Codex CLI JSONL sessions."
    )
    p_sync.add_argument("--source", default="all", choices=["all", "claude", "codex"])
    p_sync.add_argument("--limit", type=int, default=20, help="Max new turns to import per source.")
    p_sync.add_argument("--workspace", default=None, help="Path to workspace directory.")
    p_sync.add_argument("--json", action="store_true", help="Emit JSON summary.")

    p_inst = sub.add_parser(
        "mcp-install", help="Print or apply MemHarness MCP server config for an AI coding tool."
    )
    p_inst.add_argument("--target", required=True, choices=list(_TARGETS))
    p_inst.add_argument("--workspace", default=None, help="Path to workspace directory.")
    p_inst.add_argument(
        "--apply",
        action="store_true",
        help="Safely merge MCP entry into target JSON config (defaults to dry-run).",
    )


def _store(ws_dir: Path) -> TemporalMemoryStore:
    return open_temporal_store(ws_dir / "temporal_memory.db")


def _cmd_remember(args: argparse.Namespace, resolve_ws: Callable[[str | None], Path]) -> int:
    ws_dir = resolve_ws(args.workspace)
    with _store(ws_dir) as store:
        res = store.ingest_episode(
            args.text,
            source_tool=args.source,
            namespace=args.namespace,
            event_time=args.event_time,
            external_id=args.external_id,
        )
    payload = {
        "episode_id": res["episode"].id,
        "namespace": res["episode"].namespace,
        "deduplicated": bool(res["deduplicated"]),
        "created_edges": [e.to_dict() for e in res["created_edges"]],
        "invalidated_edge_ids": list(res["invalidated_edge_ids"]),
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


def _cmd_recall(args: argparse.Namespace, resolve_ws: Callable[[str | None], Path]) -> int:
    ws_dir = resolve_ws(args.workspace)
    with _store(ws_dir) as store:
        res = HybridRetriever(store).search(
            args.query,
            as_of=args.as_of,
            namespace=args.namespace,
            budget_tokens=args.budget,
        )
    if args.json:
        print(json.dumps(res.to_dict(), ensure_ascii=False, indent=2))
    else:
        print(res.context_packet)
        if res.abstention and res.abstention_reason:
            print(f"[ABSTENTION] {res.abstention_reason}", file=sys.stderr)
    return 0


def _cmd_sync_sessions(args: argparse.Namespace, resolve_ws: Callable[[str | None], Path]) -> int:
    ws_dir = resolve_ws(args.workspace)
    with _store(ws_dir) as store:
        summary = sync_local_sessions(store, source=args.source, limit=args.limit)
    if args.json:
        print(json.dumps(summary.to_dict(), ensure_ascii=False, indent=2))
    else:
        print(
            f"Synced {summary.imported_episodes} new episode(s) "
            f"({summary.created_edges} edge(s), {summary.deduplicated_episodes} deduplicated, "
            f"{summary.skipped_turns} skipped) across {summary.scanned_files} file(s)."
        )
    return 0


def _target_spec(target: str, ws_dir: Path, home: Path | None = None) -> tuple[Path, str, dict[str, Any]]:
    base = home or Path.home()
    entry = {"command": "memharness", "args": ["mcp", "--workspace", str(ws_dir)]}
    if target == "claude":
        if home is None and (config := (os.getenv("CLAUDE_CONFIG_DIR") or "").strip()):
            return Path(config).expanduser() / "settings.json", "json", entry
        return base / ".claude.json", "json", entry
    if target == "cursor":
        return base / ".cursor" / "mcp.json", "json", entry
    if target == "t3":
        return base / ".t3" / "mcp.json", "json", entry
    override = (os.getenv("CODEX_HOME") or "").strip() if home is None else ""
    codex_home = Path(override).expanduser() if override else base / ".codex"
    return codex_home / "config.toml", "toml", entry


def _render_codex_toml(ws_dir: Path) -> str:
    path = json.dumps(str(ws_dir), ensure_ascii=False).replace("\x7f", "\\u007f")
    return (
        "[mcp_servers.memharness]\n"
        'command = "memharness"\n'
        f'args = ["mcp", "--workspace", {path}]\n'
    )


def _cmd_mcp_install(args: argparse.Namespace, resolve_ws: Callable[[str | None], Path]) -> int:
    ws_dir = resolve_ws(args.workspace)
    target_path, fmt, entry = _target_spec(args.target, ws_dir)
    if fmt == "toml":
        snippet = _render_codex_toml(ws_dir)
        out: dict[str, Any] = {
            "target": args.target,
            "config_path": str(target_path),
            "format": "toml",
            "applied": False,
            "snippet": snippet,
            "note": "TOML configs are not auto-overwritten; append this block manually to config.toml.",
        }
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0

    snippet = json.dumps({"mcpServers": {"memharness": entry}}, indent=2)
    applied = False
    if args.apply:
        existing: dict[str, Any] = {}
        if target_path.is_file():
            try:
                loaded = json.loads(target_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    existing = loaded
            except json.JSONDecodeError as exc:
                print(f"Refusing to overwrite invalid JSON at {target_path}: {exc}", file=sys.stderr)
                return 2
        servers = existing.get("mcpServers")
        if not isinstance(servers, dict):
            servers = {}
        servers["memharness"] = entry
        existing["mcpServers"] = servers
        target_path.parent.mkdir(parents=True, exist_ok=True)
        target_path.write_text(json.dumps(existing, indent=2) + "\n", encoding="utf-8")
        applied = True

    print(
        json.dumps(
            {
                "target": args.target,
                "config_path": str(target_path),
                "format": "json",
                "applied": applied,
                "mode": "apply" if applied else "dry-run",
                "snippet": snippet,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


def dispatch_temporal_command(
    args: argparse.Namespace, resolve_ws: Callable[[str | None], Path]
) -> int | None:
    if args.subcommand == "remember":
        return _cmd_remember(args, resolve_ws)
    if args.subcommand == "recall":
        return _cmd_recall(args, resolve_ws)
    if args.subcommand == "sync-sessions":
        return _cmd_sync_sessions(args, resolve_ws)
    if args.subcommand == "mcp-install":
        return _cmd_mcp_install(args, resolve_ws)
    return None
