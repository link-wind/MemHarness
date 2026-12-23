"""End-to-end verification of MemHarness modules, CLI, ~/.memharness, and cross-repo interop."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from memcanvas import cli as memcanvas_cli
from memcanvas.workspace import MemCanvasWorkspace
from memcanvas_mcp import MemCanvasMCPServer
from memcanvas_server.coding.host_mcp import default_path as mcp_default_path
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.state import ServerState
from memharness_cli import main as memharness_cli_main
from memharness_memory import MemCanvasProvider, MemoryProvider


def _init_git_repo(repo: Path) -> None:
    repo.mkdir(parents=True, exist_ok=True)
    (repo / "app.py").write_text("VALUE = 1\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(repo), "init", "-q", "-b", "main"], check=True)
    subprocess.run(["git", "-C", str(repo), "add", "-A"], check=True)
    subprocess.run(
        [
            "git",
            "-C",
            str(repo),
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "init",
        ],
        check=True,
    )


def test_memory_provider_protocol_and_memcanvas_adapter(tmp_path: Path) -> None:
    ws_dir = tmp_path / ".memcanvas"
    ws_dir.mkdir()
    with MemCanvasWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        cid = ws.canvas.create_canvas("human", "Platform").id
        provider = MemCanvasProvider(ws, ws_dir)
        assert isinstance(provider, MemoryProvider)
        assert provider.name == "memcanvas"

        captured = provider.capture_turn(
            canvas_id=cid,
            actor_id="human",
            run_id="run_1",
            prompt="以后都统一采用 WAL 模式。",
            final_answer="已记录。",
        )
        assert len(captured) == 1

        hits, rules = provider.recall_ambient(canvas_id=cid, prompt="WAL 模式")
        assert hits and "WAL" in rules

        packet = provider.compile_task_packet(
            canvas_id=cid,
            actor_id="human",
            prompt="检查 WAL 配置",
            ambient_rules=rules,
            read_only=True,
            read_only_folder=tmp_path,
        )
        assert "WAL" in packet.rendered_prompt


def test_memharness_home_registry_with_legacy_fallback(tmp_path: Path) -> None:
    # Fresh home defaults to ~/.memharness/mcp_servers.json
    fresh = mcp_default_path(home=tmp_path, env={})
    assert fresh == tmp_path / ".memharness/mcp_servers.json"

    # Existing legacy ~/.memcanvas/mcp_servers.json is preserved until ~/.memharness exists
    legacy = tmp_path / ".memcanvas/mcp_servers.json"
    legacy.parent.mkdir(parents=True)
    legacy.write_text('{"builtin_memcanvas_enabled": true, "servers": []}', encoding="utf-8")
    assert mcp_default_path(home=tmp_path, env={}) == legacy

    # Once ~/.memharness/mcp_servers.json exists, it takes precedence
    fresh.parent.mkdir(parents=True)
    fresh.write_text('{"builtin_memcanvas_enabled": true, "servers": []}', encoding="utf-8")
    assert mcp_default_path(home=tmp_path, env={}) == fresh

    # Explicit MEMHARNESS_MCP_REGISTRY_PATH overrides everything
    custom = tmp_path / "custom.json"
    assert (
        mcp_default_path(home=tmp_path, env={"MEMHARNESS_MCP_REGISTRY_PATH": str(custom)}) == custom
    )


def test_headless_cli_and_cross_repo_shared_memory_interop(tmp_path: Path, capsys) -> None:
    repo = tmp_path / "shared_repo"
    _init_git_repo(repo)

    # 1. Initialize & capture memory using the standalone MemCanvas CLI
    memcanvas_cli.main(["init", str(repo), "--json"])
    init_info = json.loads(capsys.readouterr().out)
    ws_dir = Path(init_info["workspace_dir"])
    cid = init_info["canvas_id"]

    memcanvas_cli.main(
        [
            "extract",
            str(repo),
            "--json",
            "--prompt",
            "以后都统一使用 Pydantic v2 严格校验。",
            "--answer",
            "明白。",
        ]
    )
    capsys.readouterr()

    # 2. MemHarness headless CLI inspects and compiles a dry-run task packet from that exact DB
    try:
        memharness_cli_main(["status", "--workspace", str(ws_dir)])
    except SystemExit as exc:
        assert exc.code == 0
    status_out = json.loads(capsys.readouterr().out)
    assert status_out["memory_db_exists"] is True
    assert status_out["canvases"][0]["id"] == cid

    try:
        memharness_cli_main(
            [
                "run",
                "--driver",
                "codex",
                "--workspace",
                str(ws_dir),
                "--cwd",
                str(repo),
                "--prompt",
                "检查 Pydantic 校验",
                "--dry-run",
            ]
        )
    except SystemExit as exc:
        assert exc.code == 0
    run_out = json.loads(capsys.readouterr().out)
    assert run_out["memory_provider"] == "memcanvas"
    assert run_out["ambient_hits"] >= 1
    assert run_out["rendered_prompt_chars"] > 100

    # 3. Live MemHarness ServerState shares .memcanvas/memcanvas.db with standalone memcanvas-mcp
    state = ServerState(ws_dir, workspaces_root=tmp_path, allow_any_workspace=True)
    try:
        ws = state.workspace
        assert isinstance(ws, HarnessWorkspace)
        ws.runs.create_session("sess_mh", cid, title="MemHarness Worker")
        ws.runs.update_session("sess_mh", external_session={"claude": "c_ext"})
        received = []
        state.hub.publish_sync = received.append  # type: ignore[method-assign]

        mcp = MemCanvasMCPServer.from_workspace_dir(ws_dir, profile="slim")
        try:
            mcp.call_tool(
                "memcanvas_mutate",
                {
                    "canvas_id": cid,
                    "upsert_nodes": [
                        {
                            "node_id": "dec_shared",
                            "kind": "decision",
                            "title": "Shared Memory Rule",
                            "content": "Both standalone CLI and MemHarness see this decision.",
                        }
                    ],
                },
            )
        finally:
            mcp.workspace.close()

        polled = state.poll_external_events()
        assert polled and received == polled
        pending = ws.harness_store._conn.execute(
            "SELECT summary FROM session_ride_along "
            "WHERE session_id='sess_mh' AND delivered_run_id IS NULL"
        ).fetchall()
        assert len(pending) >= 1
    finally:
        state.close()

    # 4. Headless guards CLI invokes repo ratchets cleanly
    guards_script = (
        Path(__file__).resolve().parents[1] / "scripts" / "ratchets" / "check_package_boundaries.py"
    )
    proc = subprocess.run(
        [sys.executable, str(guards_script)], capture_output=True, text=True, check=False
    )
    assert proc.returncode == 0, proc.stderr
