"""Phase 2 dual-SQLite (memcanvas.db + harness.db), EventBridge, and legacy split verification."""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from memcanvas.domain.errors import RunConflictError
from memcanvas_mcp import MemCanvasMCPServer
from memcanvas_server.harness.storage.run_repo import AgentRunRecord
from memcanvas_server.harness.storage.schema import HARNESS_TABLE_ORDER
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.state import ServerState
from r4_fixture import copy_v05, hashes


def _tables(db_path: Path) -> set[str]:
    with closing(sqlite3.connect(db_path)) as conn:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        return {name for (name,) in rows}


def test_external_mcp_write_syncs_ws_seq_and_bridges_ride_along(tmp_path: Path) -> None:
    ws_dir = tmp_path / "workspace"
    state = ServerState(ws_dir, workspaces_root=tmp_path, allow_any_workspace=True)
    try:
        ws = state.workspace
        cid = ws.canvas.create_canvas("human", "Shared Project").id
        ws.runs.create_session("sess_live", cid, title="Live Coder")
        ws.runs.update_session("sess_live", external_session={"codex": "thr_123"})

        received = []
        state.hub.publish_sync = received.append  # type: ignore[method-assign]
        baseline_seq = ws.store.latest_event_seq()

        # Simulate an external Claude/Codex agent writing directly via standalone memcanvas-mcp.
        external_mcp = MemCanvasMCPServer.from_workspace_dir(ws_dir)
        try:
            res = external_mcp.call_tool(
                "memcanvas_mutate",
                {
                    "canvas_id": cid,
                    "upsert_nodes": [
                        {
                            "node_id": "dec_ext",
                            "kind": "decision",
                            "title": "Use SQLite WAL",
                            "content": "External agent recorded WAL decision.",
                        }
                    ],
                },
            )
            assert res["working_rev"] >= 1
        finally:
            external_mcp.workspace.close()

        polled = state.poll_external_events()
        assert polled, "Expected external memcanvas-mcp write to be polled"
        seqs = [ev.seq for ev in polled]
        assert seqs == list(range(baseline_seq + 1, baseline_seq + 1 + len(polled)))
        assert received == polled

        # Verify EventBridge enqueued a ride-along entry in harness.db for the active session!
        rows = ws.harness_store._conn.execute(
            "SELECT kind, summary, payload_json FROM session_ride_along "
            "WHERE session_id='sess_live' AND delivered_run_id IS NULL"
        ).fetchall()
        assert len(rows) >= 1
        assert rows[0]["kind"] == "memory_updated"
        assert "外部工具更新了项目记忆" in rows[0]["summary"]
        payload = json.loads(rows[0]["payload_json"])
        assert payload["source_seq"] == polled[0].seq
    finally:
        state.close()


def test_separate_harness_db_path_and_canvas_cascade(tmp_path: Path) -> None:
    mem_db = tmp_path / "project" / ".memcanvas" / "memcanvas.db"
    harness_db = tmp_path / "home" / ".memharness" / "workspaces" / "proj1" / "harness.db"

    with HarnessWorkspace(mem_db, harness_db_path=harness_db, local_owner_id="human") as ws:
        c1 = ws.canvas.create_canvas("human", "Main").id
        c2 = ws.canvas.create_canvas("human", "Temp").id
        ws.runs.create_session("s_temp", c2, title="Temp chat")
        ws.runs.create_run(
            AgentRunRecord(
                id="r_running",
                canvas_id=c2,
                session_id="s_temp",
                actor_id="human",
                model="m",
                prompt="working",
                status="running",
                created_at="2026-01-01",
            )
        )
        # Running job in harness.db blocks deleting canvas in memory.db
        with pytest.raises(RunConflictError):
            ws.canvas.delete_canvas("human", c2)
        assert ws.store.get_canvas(c2).id == c2

        # Once settled, deleting c2 in memory.db cascades clean deletion in harness.db
        ws.runs.update_run("r_running", status="completed")
        ws.canvas.delete_canvas("human", c2)
        assert ws.harness_store._conn.execute(
            "SELECT count(*) FROM agent_sessions WHERE canvas_id=?", (c2,)
        ).fetchone()[0] == 0
        assert ws.harness_store._conn.execute(
            "SELECT count(*) FROM agent_runs WHERE canvas_id=?", (c2,)
        ).fetchone()[0] == 0
        assert ws.store.get_canvas(c1).id == c1

    assert mem_db.is_file() and harness_db.is_file()
    assert not (set(HARNESS_TABLE_ORDER) & _tables(mem_db))
    assert {"agent_sessions", "agent_runs", "session_ride_along"} <= _tables(harness_db)


def test_legacy_v05_split_purifies_memory_db_and_creates_backup(tmp_path: Path) -> None:
    directory = tmp_path / "legacy_v05"
    mem_path = copy_v05(directory)
    before = hashes(mem_path)
    assert set(HARNESS_TABLE_ORDER) & _tables(mem_path)

    with HarnessWorkspace(mem_path) as ws:
        assert ws.runs.is_migration_applied("legacy_split_v1")
        assert hashes(mem_path) == before

    # Backup created, memcanvas.db purified, harness.db populated, idempotent reopen
    assert (directory / "memcanvas.db.pre-split.bak").is_file()
    assert (directory / "harness.db").is_file()
    assert not (set(HARNESS_TABLE_ORDER) & _tables(mem_path))
    assert {"agent_runs", "agent_sessions", "execution_checkouts"} <= _tables(
        directory / "harness.db"
    )
    with HarnessWorkspace(mem_path) as ws:
        assert ws.runs.is_migration_applied("legacy_split_v1")
        assert hashes(mem_path) == before
