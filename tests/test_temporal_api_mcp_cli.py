"""End-to-end tests for Phase 2: `/api/temporal/*` REST API, 6 MCP tools, session sync, and CLI."""

from __future__ import annotations

import json
import tomllib
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from memcanvas_server.app import create_app
from memcanvas_server.harness.mcp_server.server import HarnessMCPServer
from memcanvas_server.routers.temporal_tools_probe import probe_connected_tools
from memharness_cli.main import main as cli_main
from memharness_cli.temporal_cli import _render_codex_toml, _target_spec
from memharness_memory.temporal import TemporalMemoryStore, sync_local_sessions


def _write_fake_sessions(tmp_path: Path) -> tuple[Path, Path]:
    claude_dir = tmp_path / ".claude" / "projects" / "-Users-dev-memharness"
    claude_dir.mkdir(parents=True)
    claude_file = claude_dir / "session-001.jsonl"
    claude_rows = [
        {"type": "user", "timestamp": "2026-04-01T10:00:00Z", "message": {"role": "user", "content": "ok"}},
        {
            "type": "user",
            "timestamp": "2026-04-01T10:01:00Z",
            "message": {"role": "user", "content": "MemHarness uses single SQLite file for storage."},
        },
        {
            "type": "assistant",
            "timestamp": "2026-04-01T10:02:00Z",
            "message": {
                "role": "assistant",
                "content": [{"type": "text", "text": "WebSocket gateway uses URL query token auth."}],
            },
        },
    ]
    claude_file.write_text("\n".join(json.dumps(r) for r in claude_rows) + "\n", encoding="utf-8")

    codex_dir = tmp_path / ".codex" / "sessions" / "2026"
    codex_dir.mkdir(parents=True)
    codex_file = codex_dir / "rollout-2026-05.jsonl"
    codex_rows = [
        {
            "type": "response_item",
            "timestamp": "2026-05-12T12:00:00Z",
            "payload": {
                "role": "user",
                "cwd": "/Users/dev/memharness",
                "content": [{"type": "input_text", "text": "WebSocket gateway now uses first-frame JSON auth."}],
            },
        },
        {"type": "event_msg", "timestamp": "2026-05-12T12:01:00Z", "payload": {"type": "user_message", "message": "yes"}},
    ]
    codex_file.write_text("\n".join(json.dumps(r) for r in codex_rows) + "\n", encoding="utf-8")
    return tmp_path / ".claude" / "projects", tmp_path / ".codex" / "sessions"


def test_session_sync_is_idempotent_and_filters_noise(tmp_path: Path) -> None:
    claude_dir, codex_dir = _write_fake_sessions(tmp_path)
    with TemporalMemoryStore(tmp_path / "temporal_memory.db") as store:
        first = sync_local_sessions(store, claude_dir=claude_dir, codex_dir=codex_dir, limit=20)
        assert first.scanned_files == 2
        assert first.imported_episodes == 3
        assert first.deduplicated_episodes == 0
        assert first.skipped_turns >= 2
        assert first.by_tool == {"claude_code": 2, "codex": 1}
        assert all(ep.namespace == "mem://projects/memharness" for ep in store.list_episodes())

        second = sync_local_sessions(store, claude_dir=claude_dir, codex_dir=codex_dir, limit=20)
        assert second.imported_episodes == 0
        assert second.deduplicated_episodes == 3

        states = {s.tool_id: s for s in store.list_tool_sync_states()}
        assert states["claude_code"].episode_count == 2
        assert states["codex"].episode_count == 1


def test_session_sync_advances_past_imported_batches(tmp_path: Path) -> None:
    rows = [json.dumps({"role": "user", "content": f"Project {i} uses SQLite."}) for i in range(15)]
    (tmp_path / "session.jsonl").write_text("\n".join(rows), encoding="utf-8")
    with TemporalMemoryStore(tmp_path / "memory.db") as store:
        for new, duplicates in [(5, 0), (5, 5), (5, 10), (0, 15)]:
            result = sync_local_sessions(store, source="codex", codex_dir=tmp_path, max_turns_per_file=5)
            assert (result.imported_episodes, result.deduplicated_episodes) == (new, duplicates)
        assert {ep.metadata["line_idx"] for ep in store.list_episodes()} == set(range(15))


def test_session_and_config_overrides(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    claude, codex = _write_fake_sessions(tmp_path / "custom")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", "~/custom/.claude")
    monkeypatch.setenv("CODEX_HOME", "~/custom/.codex")
    settings = claude.parent / "settings.json"
    config = codex.parent / "config.toml"
    settings.write_text('{"mcpServers": {"memharness": {}}}', encoding="utf-8")
    config.write_text("[mcp_servers.memharness]", encoding="utf-8")
    with TemporalMemoryStore(tmp_path / "memory.db") as store:
        tools = {t.tool: t for t in probe_connected_tools(store, tmp_path)}
        for target, tool, path in [("claude", "claude_code", settings), ("codex", "codex", config)]:
            assert _target_spec(target, tmp_path)[0] == path
            assert tools[tool].config_detected and tools[tool].config_path == str(path)
        assert _target_spec("claude", tmp_path, home=tmp_path)[0] == tmp_path / ".claude.json"
        assert _target_spec("codex", tmp_path, home=tmp_path)[0] == tmp_path / ".codex" / "config.toml"
        assert not any(t.config_detected for t in probe_connected_tools(store, tmp_path, home=tmp_path))
        assert sync_local_sessions(store, claude_dir=tmp_path / "empty", codex_dir=tmp_path / "empty").scanned_files == 0
        assert sync_local_sessions(store).by_tool == {"claude_code": 2, "codex": 1}
        # CLAUDE_CONFIG_DIR isolates probing from $HOME/.claude.json and detects .claude.json inside the override.
        (tmp_path / ".claude.json").write_text('{"mcpServers": {"memharness": {}}}', encoding="utf-8")
        settings.unlink()
        isolated = {t.tool: t for t in probe_connected_tools(store, tmp_path)}
        assert not isolated["claude_code"].config_detected
        alt_claude_json = claude.parent / ".claude.json"
        alt_claude_json.write_text('{"mcpServers": {"memharness": {}}}', encoding="utf-8")
        detected = {t.tool: t for t in probe_connected_tools(store, tmp_path)}
        assert detected["claude_code"].config_detected and detected["claude_code"].config_path == str(alt_claude_json)
        for blank in ("", "   "):
            monkeypatch.setenv("CLAUDE_CONFIG_DIR", blank)
            monkeypatch.setenv("CODEX_HOME", blank)
            assert sync_local_sessions(store).scanned_files == 0
            assert _target_spec("claude", tmp_path)[0] == tmp_path / ".claude.json"
            assert _target_spec("codex", tmp_path)[0] == tmp_path / ".codex" / "config.toml"


@pytest.mark.parametrize("workspace", [r"C:\Users\dev\.memcanvas", r'C:\My Files\"项目" 🧠', "tabs\tand\ncontrols\x7f"])
def test_codex_toml_round_trip(tmp_path: Path, workspace: str) -> None:
    ws = Path(workspace)
    with TemporalMemoryStore(tmp_path / "memory.db") as store:
        tools = probe_connected_tools(store, ws, home=tmp_path)
    snippet = next(t.mcp_snippet for t in tools if t.tool == "codex")
    for block in (_render_codex_toml(ws), snippet):
        server = tomllib.loads(block)["mcp_servers"]["memharness"]
        assert server["args"] == ["mcp", "--workspace", workspace]


def test_temporal_rest_api_full_lifecycle(tmp_path: Path, monkeypatch: Any) -> None:
    claude_dir, codex_dir = _write_fake_sessions(tmp_path)
    monkeypatch.delenv("CODEX_HOME", raising=False)
    monkeypatch.delenv("CLAUDE_CONFIG_DIR", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    ws_dir = tmp_path / "ws"
    app = create_app(ws_dir)

    with TestClient(app) as client:
        empty = client.get("/api/temporal/snapshot")
        assert empty.status_code == 200
        assert empty.json()["is_live"] is True
        assert empty.json()["edges"] == []
        assert (ws_dir / "temporal_memory.db").is_file()

        r1 = client.post(
            "/api/temporal/episodes",
            json={
                "content": "AuthGateway uses URL query token auth.",
                "source_tool": "claude_code",
                "namespace": "mem://projects/memharness/auth",
                "event_time": "2026-03-01T10:00:00Z",
                "external_id": "ep-auth-1",
            },
        )
        assert r1.status_code == 200
        old_edge_id = r1.json()["created_edges"][0]["id"]

        r2 = client.post(
            "/api/temporal/episodes",
            json={
                "content": "AuthGateway switched from URL query token auth to first-frame JSON auth.",
                "source_tool": "codex",
                "namespace": "mem://projects/memharness/auth",
                "event_time": "2026-05-12T10:00:00Z",
                "external_id": "ep-auth-2",
            },
        )
        assert r2.status_code == 200
        new_edge_id = r2.json()["created_edges"][0]["id"]
        assert old_edge_id in r2.json()["invalidated_edge_ids"]

        early = client.get("/api/temporal/snapshot", params={"as_of": "2026-04-01T00:00:00Z"}).json()
        assert [e["id"] for e in early["active_edges"]] == [old_edge_id]

        latest = client.get("/api/temporal/snapshot").json()
        assert [e["id"] for e in latest["active_edges"]] == [new_edge_id]
        assert len(latest["invalidated_edges"]) == 1

        search = client.post(
            "/api/temporal/search",
            json={"query": "AuthGateway JSON auth", "budget_tokens": 1024},
        )
        assert search.status_code == 200
        s_body = search.json()
        assert s_body["abstention"] is False
        assert any(h["edge"]["id"] == new_edge_id for h in s_body["hits"])
        assert "context_packet" in s_body

        abstain = client.post("/api/temporal/search", json={"query": "quantum flux capacitor password"})
        assert abstain.status_code == 200
        assert abstain.json()["abstention"] is True

        timeline = client.get("/api/temporal/timeline", params={"entity": "AuthGateway"})
        assert timeline.status_code == 200
        assert len(timeline.json()["edges"]) >= 2

        namespaces = client.get("/api/temporal/namespaces")
        assert namespaces.status_code == 200
        assert namespaces.json()[0]["uri"] == "mem://projects"

        conflicts = client.get("/api/temporal/conflicts")
        assert conflicts.status_code == 200
        assert len(conflicts.json()) >= 1
        assert conflicts.json()[0]["old_edge"]["id"] == old_edge_id

        inv = client.post(f"/api/temporal/edges/{new_edge_id}/invalidate", json={"reason": "manual test"})
        assert inv.status_code == 200
        assert inv.json()["invalid_at"] is not None

        res = client.post(f"/api/temporal/edges/{new_edge_id}/restore")
        assert res.status_code == 200
        assert res.json()["invalid_at"] is None

        missing = client.post("/api/temporal/edges/does-not-exist/restore")
        assert missing.status_code == 404

        tools = client.get("/api/temporal/tools")
        assert tools.status_code == 200
        assert {t["tool"] for t in tools.json()} == {"claude_code", "codex", "cursor", "t3_code"}

        sync = client.post("/api/temporal/sync-sessions", json={"source": "all", "limit": 10})
        assert sync.status_code == 200
        assert sync.json()["imported_episodes"] == 3
        assert claude_dir.is_dir() and codex_dir.is_dir()


def test_mcp_server_exposes_seven_tools_and_executes_all_temporal_ops(tmp_path: Path) -> None:
    server = HarnessMCPServer.from_workspace_dir(tmp_path / "ws")
    with server.workspace:
        listed = server.handle_message({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        tool_names = {t["name"] for t in listed["result"]["tools"]}
        assert tool_names == {
            "memharness_thread_read",
            "memory_search",
            "memory_remember",
            "memory_timeline",
            "memory_namespaces",
            "memory_conflicts",
            "memory_forget",
        }

        def call(name: str, args: dict[str, Any]) -> dict[str, Any]:
            resp = server.handle_message({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": name, "arguments": args},
            })
            assert resp["result"]["isError"] is False
            return json.loads(resp["result"]["content"][0]["text"])

        r1 = call(
            "memory_remember",
            {
                "content": "Storage engine uses single SQLite file.",
                "source_tool": "claude_code",
                "namespace": "mem://projects/demo/storage",
                "event_time": "2026-02-01T00:00:00Z",
            },
        )
        old_id = r1["created_edges"][0]["id"]

        r2 = call(
            "memory_remember",
            {
                "content": "Storage engine now uses isolated SQLite WAL files.",
                "source_tool": "codex",
                "namespace": "mem://projects/demo/storage",
                "event_time": "2026-08-01T00:00:00Z",
            },
        )
        new_id = r2["created_edges"][0]["id"]
        assert old_id in r2["invalidated_edge_ids"]

        sr = call("memory_search", {"query": "Storage engine SQLite"})
        assert sr["abstention"] is False
        assert any(h["edge"]["id"] == new_id for h in sr["hits"])

        tl = call("memory_timeline", {"entity": "Storage engine"})
        assert len(tl["edges"]) >= 2

        ns = call("memory_namespaces", {})
        assert ns["namespaces"][0]["uri"] == "mem://projects"

        cf = call("memory_conflicts", {"limit": 10})
        assert len(cf["conflicts"]) >= 1

        fg = call("memory_forget", {"edge_id": new_id, "reason": "mcp forget test"})
        assert fg["edge"]["invalid_at"] is not None

        # Existing memharness_thread_read remains callable (returns structured error on missing item).
        legacy = server.handle_message({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "memharness_thread_read", "arguments": {"item_id": "missing"}},
        })
        assert "content" in legacy["result"]


def test_cli_remember_recall_sync_and_mcp_install(tmp_path: Path, capsys: Any, monkeypatch: Any) -> None:
    _write_fake_sessions(tmp_path)
    monkeypatch.delenv("CODEX_HOME", raising=False)
    monkeypatch.delenv("CLAUDE_CONFIG_DIR", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    ws_dir = tmp_path / "cli_ws"

    try:
        cli_main([
            "remember",
            "AuthService uses JWT bearer tokens.",
            "--namespace",
            "mem://projects/demo/auth",
            "--workspace",
            str(ws_dir),
        ])
    except SystemExit as exc:
        assert exc.code == 0
    rem_out = json.loads(capsys.readouterr().out)
    assert len(rem_out["created_edges"]) == 1

    try:
        cli_main(["recall", "AuthService JWT", "--json", "--workspace", str(ws_dir)])
    except SystemExit as exc:
        assert exc.code == 0
    rec_out = json.loads(capsys.readouterr().out)
    assert rec_out["abstention"] is False
    assert len(rec_out["hits"]) >= 1

    try:
        cli_main(["sync-sessions", "--source", "all", "--limit", "10", "--json", "--workspace", str(ws_dir)])
    except SystemExit as exc:
        assert exc.code == 0
    sync_out = json.loads(capsys.readouterr().out)
    assert sync_out["imported_episodes"] == 3

    try:
        cli_main(["mcp-install", "--target", "claude", "--workspace", str(ws_dir)])
    except SystemExit as exc:
        assert exc.code == 0
    dry_out = json.loads(capsys.readouterr().out)
    assert dry_out["applied"] is False
    assert not (tmp_path / ".claude.json").exists()

    try:
        cli_main(["mcp-install", "--target", "claude", "--workspace", str(ws_dir), "--apply"])
    except SystemExit as exc:
        assert exc.code == 0
    apply_out = json.loads(capsys.readouterr().out)
    assert apply_out["applied"] is True
    written = json.loads((tmp_path / ".claude.json").read_text(encoding="utf-8"))
    assert written["mcpServers"]["memharness"]["command"] == "memharness"

    try:
        cli_main(["mcp-install", "--target", "codex", "--workspace", str(ws_dir)])
    except SystemExit as exc:
        assert exc.code == 0
    codex_out = json.loads(capsys.readouterr().out)
    assert codex_out["format"] == "toml"
    assert "[mcp_servers.memharness]" in codex_out["snippet"]
