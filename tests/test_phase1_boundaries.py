"""Phase 1 ownership and single-file interoperability across package entry points."""

import io
import json
from importlib.util import find_spec

import pytest
from memcanvas.compiler.task_packet import build_coding_task_packet
from memcanvas.domain.errors import ConflictError, InvalidReferenceError, NotFoundError
from memcanvas.engine.ambient import project_memory
from memcanvas.engine.auto_memory import capture_turn_memory, save_node
from memcanvas.engine.export_backup import create_workspace_backup_zip, restore_workspace_backup_zip
from memcanvas.engine.memory_ops import apply_tidy_ops, memory_snapshot, undo_tidy_run
from memcanvas.engine.memory_salvage import (
    SalvageTurn,
    dismiss_salvage_candidate,
    restore_salvage_candidate,
    scan_salvage_candidates,
)
from memcanvas.workspace import MemCanvasWorkspace
from memcanvas_mcp import MemCanvasMCPServer
from memcanvas_server.harness.mcp_server import HarnessMCPServer
from memcanvas_server.harness.storage.run_repo import AgentRunRecord
from memcanvas_server.harness.storage.store import validate_harness_database
from memcanvas_server.harness.workspace import HarnessWorkspace

MEMORY_TABLES = {
    "projects", "canvases", "working_nodes", "working_edges", "snapshots", "snapshot_nodes",
    "snapshot_edges", "capsules", "capsule_imports", "scope_grants", "canvas_view_state",
    "events", "documents", "doc_chunks", "forgotten_memories", "memory_tidy_runs",
    "memory_salvage_state", "approved_memory_sources", "fts_nodes", "fts_chunks",
}


def tables(ws):
    return {
        row["name"] for row in ws.store._conn.execute("PRAGMA table_list")
        if row["type"] in ("table", "virtual") and not row["name"].startswith("sqlite_")
    }


def test_memory_package_and_tool_surface():
    for module in (
        "memcanvas.runtime", "memcanvas.storage.run_repo", "memcanvas.storage.run_schema",
        "memcanvas.storage.coordination_repo", "memcanvas.storage.transcript",
        "memcanvas.storage.automation_schema", "memcanvas_mcp.thread_read",
    ):
        assert find_spec(module) is None
    with MemCanvasWorkspace() as ws:
        assert not hasattr(ws, "runs") and not hasattr(ws, "coordination")
        assert tables(ws) == MEMORY_TABLES
        full = MemCanvasMCPServer(ws).tool_definitions()
        slim = MemCanvasMCPServer(ws, profile="slim").tool_definitions()
        assert len(full) == 10 and all("thread_read" not in t["name"] for t in full)
        assert {t["name"] for t in slim} == {
            "memcanvas_compile", "memcanvas_overview", "memcanvas_expand",
            "memcanvas_mutate", "memcanvas_sync_drift",
        }


def test_memory_without_harness(tmp_path):
    with MemCanvasWorkspace(tmp_path / "memcanvas.db") as ws:
        cid = ws.canvas.create_canvas("human", "Project").id
        receipt, = capture_turn_memory(
            ws, tmp_path, canvas_id=cid, actor_id="human", run_id="external",
            prompt="以后都统一使用 ruff 格式化。", final_answer="已完成",
        )
        rev = ws.store.get_canvas(cid).working_rev
        ws.canvas.commit_snapshot("human", cid, expected_rev=rev)
        hits, text = project_memory(ws, tmp_path, cid, "ruff")
        assert hits[0]["node_id"] == receipt["node_id"] and hits[0]["version"] == 1
        assert "ruff" in text
        packet = build_coding_task_packet(
            ws, tmp_path, "human", cid, prompt="ruff", read_only_folder=tmp_path,
        )
        assert "ruff" in packet.rendered_prompt

        node, rev = save_node(ws, "human", cid, title="Old note", content="Legacy setting")
        snapshot = memory_snapshot(ws.store.list_working_nodes(cid))
        ref = next(key for key, item in snapshot.items() if item.id == node.id)
        ops = [{"op": "retire", "ref": ref, "reason": "done"}]
        with pytest.raises(ConflictError):
            apply_tidy_ops(ws, tmp_path, cid, ops, expected_rev=-1)
        events = []
        result = apply_tidy_ops(ws, tmp_path, cid, ops, expected_rev=rev, on_change=events.append)
        assert ws.store.get_working_node(cid, node.id).status == "archived"
        undo_tidy_run(ws, cid, result["run_id"])
        assert ws.store.get_working_node(cid, node.id).status == "active"

        turns = [
            SalvageTurn("a", "2026-01-01", "Owner decided to keep SQLite.", ""),
            SalvageTurn("b", "2026-01-02", "Owner decided to adopt Redis.", "", False),
        ]
        assert not scan_salvage_candidates(ws, cid)
        item, = scan_salvage_candidates(ws, cid, external_turns=turns)
        assert item["source_id"] == "a"
        key = item["candidate_hash"]
        restore_salvage_candidate(ws, cid, key, external_turns=turns, on_change=events.append)
        assert [event.kind for event in events] == ["tidy", "restore"]
        with pytest.raises(NotFoundError):
            dismiss_salvage_candidate(ws, cid, key, external_turns=turns)
        assert tables(ws) == MEMORY_TABLES


def test_shared_file_and_harness_stdio(tmp_path):
    directory = tmp_path / "workspace"
    path = directory / "memcanvas.db"
    with MemCanvasWorkspace(path) as ws:
        cid = ws.canvas.create_canvas("human", "Project").id
        assert tables(ws) == MEMORY_TABLES
    with HarnessWorkspace(path) as ws:
        assert ws.harness_store is not ws.store
        assert tables(ws) == MEMORY_TABLES
        ws.runs.create_session("session", cid)
        ws.runs.create_run(AgentRunRecord(
            id="turn", canvas_id=cid, session_id="session", actor_id="human", model="m",
            prompt="a🚀b", created_at="2026-01-01", status="completed",
        ))
        archive = create_workspace_backup_zip(ws, directory)
    with pytest.raises(InvalidReferenceError):
        restore_workspace_backup_zip(archive, tmp_path / "untrusted")
    target = tmp_path / "restored"
    restore_workspace_backup_zip(
        archive,
        target,
        extra_root_validators={"harness.db": validate_harness_database},
    )
    server = HarnessMCPServer.from_workspace_dir(target)
    with server.workspace:
        tools = {t["name"]: t for t in server.tool_definitions()}
        assert "memharness_thread_read" in tools
        assert {"memory_search", "memory_remember", "memory_timeline"}.issubset(tools)
        tool = tools["memharness_thread_read"]
        args = {"session_id": "session", "item_id": "run:turn:user", "text_offset": 2,
                "max_chars": 1}
        request = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                   "params": {"name": tool["name"], "arguments": args}}
        output = io.StringIO()
        server.run_stdio(io.StringIO(json.dumps(request) + "\n"), output)
        result = json.loads(output.getvalue())["result"]
        page = json.loads(result["content"][0]["text"])
        assert page["text"] == "🚀" and page["next_text_offset"] == 3
    assert sorted(target.glob("*.db")) == [target / "harness.db", target / "memcanvas.db"]
