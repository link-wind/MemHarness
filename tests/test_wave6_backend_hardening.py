"""Wave 6A backend hardening regression tests."""

from __future__ import annotations

import asyncio
import subprocess
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from memcanvas.domain.errors import InvalidReferenceError
from memcanvas.domain.models import EventRecord
from memcanvas.engine.repo_sync import bind_workspace_repo
from memcanvas.storage.sqlite_store import SQLiteStore
from memcanvas_server.app import create_app
from memcanvas_server.coding import checkpoints, integration, integration_merge
from memcanvas_server.coding.catalog.models import AgentModelCatalogEntry
from memcanvas_server.coding.catalog.service import AgentModelCatalog
from memcanvas_server.coding.dialects.dsh import DshAdapter
from memcanvas_server.coding.driver import NormalizedStreamEvent
from memcanvas_server.coding.output import _MAX_SPAN_OUTPUT_CHARS, _Output
from memcanvas_server.coding.worktree import create_worktree
from memcanvas_server.harness.storage.run_repo import AgentRunRecord
from memcanvas_server.runtime.launch_schedule import schedule_run_task
from memcanvas_server.runtime.session_runtime import ActiveRun
from memcanvas_server.runtime.turn_queue import QueueCreate
from memcanvas_server.state import ServerState


def _git(path: Path, *args: str) -> str:
    return subprocess.check_output(["git", "-C", str(path), *args], text=True).strip()


def test_dual_cursor_local_write_after_external_write_without_ws_clients(tmp_path: Path) -> None:
    ws_dir = tmp_path / "ws"
    state = ServerState(ws_dir)
    try:
        canvas = state.workspace.canvas.create_canvas("human", "Dual Cursor")
        with state.workspace.harness_store.transaction() as db:
            session = state.workspace.runs.create_session("sess_dc", canvas.id, title="S")
            db.execute(
                "UPDATE agent_sessions SET external_session_json='{\"codex\":\"t1\"}' WHERE id=?",
                (session.id,),
            )

        # Simulate an external MCP process committing directly to memcanvas.db.
        ext_store = SQLiteStore(ws_dir / "memcanvas.db")
        try:
            ext_event = ext_store.append_event(
                EventRecord(
                    canvas_id=canvas.id,
                    event_type="canvas.node_upserted",
                    actor_id="external_mcp",
                    payload={"node_id": "node_ext", "title": "External Fact"},
                )
            )
        finally:
            ext_store.close()

        # Poll with no WS clients: bridges external event, leaves _last_synced_seq behind.
        polled = state.poll_external_events(publish_ws=False)
        assert [ev.seq for ev in polled] == [ext_event.seq]
        assert state._last_bridged_seq == ext_event.seq
        assert state._last_synced_seq < state._last_bridged_seq

        rows = state.workspace.harness_store._conn.execute(
            "SELECT summary FROM session_ride_along WHERE session_id=?",
            (session.id,),
        ).fetchall()
        assert len(rows) == 1
        assert "外部工具更新了项目记忆" in rows[0]["summary"]

        # Now perform an in-process write while _last_synced_seq is still behind _last_bridged_seq.
        local_node, _ = state.workspace.canvas.upsert_node(
            "human",
            canvas.id,
            expected_rev=state.workspace.store.get_canvas(canvas.id).working_rev,
            kind="decision",
            title="Local Edit",
            content="written in-process",
        )
        assert local_node.id

        # Polling again with publish_ws=False must NOT misclassify the local write as external.
        state.poll_external_events(publish_ws=False)
        rows_after = state.workspace.harness_store._conn.execute(
            "SELECT summary FROM session_ride_along WHERE session_id=?",
            (session.id,),
        ).fetchall()
        assert len(rows_after) == 1

        # When WS later connects (publish_ws=True), BOTH earlier external & local events are delivered,
        # and neither is re-bridged.
        published: list[EventRecord] = []
        original_publish = state.hub.publish_sync
        state.hub.publish_sync = lambda ev: (published.append(ev), original_publish(ev))[1]  # type: ignore[method-assign]
        try:
            state.poll_external_events(publish_ws=True)
        finally:
            state.hub.publish_sync = original_publish  # type: ignore[method-assign]

        pub_types = [ev.event_type for ev in published]
        assert "canvas.node_upserted" in pub_types
        assert any(ev.seq == ext_event.seq for ev in published)
        rows_final = state.workspace.harness_store._conn.execute(
            "SELECT summary FROM session_ride_along WHERE session_id=?",
            (session.id,),
        ).fetchall()
        assert len(rows_final) == 1
        assert state._last_synced_seq == state._last_bridged_seq
        assert state._local_seqs == set()
    finally:
        state.close()


def test_schedule_run_task_off_loop_failure_cleans_active_and_marks_failed(tmp_path: Path) -> None:
    state = ServerState(tmp_path / "ws")
    try:
        canvas = state.workspace.canvas.create_canvas("human", "OffLoop")
        ws = state.workspace
        session = ws.runs.create_session("sess_off", canvas.id, title="S")
        run_id = "run_offloop_fail"
        ws.runs.register_run(
            AgentRunRecord(
                id=run_id,
                canvas_id=canvas.id,
                session_id=session.id,
                actor_id="human",
                model="offline",
                prompt="hi",
                created_at="2026-01-01T00:00:00+00:00",
            )
        )
        runtime = state.run_manager
        active = ActiveRun(run_id=run_id, canvas_id=canvas.id, session_id=session.id)
        with runtime._active_lock:
            runtime._active[run_id] = active

        # Closed loop must pop ActiveRun and mark DB run failed without leaking.
        closed_loop = asyncio.new_event_loop()
        closed_loop.close()
        state.hub.bind_loop(closed_loop)

        async def noop() -> None:
            await asyncio.sleep(0)

        coro = noop()
        with pytest.raises(RuntimeError, match="unavailable"):
            schedule_run_task(runtime, state, ws, active, run_id, coro)
        assert runtime._get_active(run_id) is None
        run = ws.runs.get_run(run_id)
        assert run.status == "failed"
        assert run.terminated_reason == "server_loop_unavailable"

        # Timeout path: worker sets cancelled flag and loop thread closes coroutine later.
        run_id2 = "run_offloop_timeout"
        ws.runs.register_run(
            AgentRunRecord(
                id=run_id2,
                canvas_id=canvas.id,
                session_id=session.id,
                actor_id="human",
                model="offline",
                prompt="hi2",
                created_at="2026-01-01T00:00:00+00:00",
            )
        )
        active2 = ActiveRun(run_id=run_id2, canvas_id=canvas.id, session_id=session.id)
        with runtime._active_lock:
            runtime._active[run_id2] = active2

        queued: list = []

        class SlowLoop:
            def is_closed(self) -> bool:
                return False

            def call_soon_threadsafe(self, cb):
                queued.append(cb)

        state.hub._loop = SlowLoop()  # type: ignore[assignment]
        coro2 = noop()
        with pytest.raises(RuntimeError, match="Timed out"):
            schedule_run_task(runtime, state, ws, active2, run_id2, coro2, timeout=0.05)
        assert runtime._get_active(run_id2) is None
        assert ws.runs.get_run(run_id2).status == "failed"
        assert ws.runs.get_run(run_id2).terminated_reason == "schedule_timeout"
        # Invoking the queued callback closes the coroutine safely on loop side.
        queued[0]()
        assert coro2.cr_frame is None
    finally:
        state.close()


def test_integration_merge_drift_error_preserves_committed_details(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "test@local")
    _git(repo, "config", "user.name", "Test")
    (repo / "a.txt").write_text("base\n")
    _git(repo, "add", "a.txt")
    _git(repo, "commit", "-q", "-m", "init")

    ws_dir = tmp_path / "ws"
    state = ServerState(ws_dir, allow_any_workspace=True)
    try:
        bind_workspace_repo(ws_dir, repo, allow_any_repo=True)
        canvas = state.workspace.canvas.create_canvas("human", "Merge")
        session = state.workspace.runs.create_session("sess_m", canvas.id, title="S")
        run = state.workspace.runs.register_run(
            AgentRunRecord(
                id="run_m",
                canvas_id=canvas.id,
                session_id=session.id,
                actor_id="human",
                model="offline",
                prompt="edit",
                created_at="2026-01-01T00:00:00+00:00",
            )
        )
        env = create_worktree(state.workspace, ws_dir, repo, run.id)
        assert env.checkout_id is not None
        with state.workspace.harness_store.transaction():
            state.workspace.runs.update_run(run.id, status="completed")
        wt_path = Path(env.workdir)
        (wt_path / "a.txt").write_text("updated\n")
        _git(wt_path, "add", "a.txt")
        _git(wt_path, "commit", "-q", "-m", "update a")
        new_sha = _git(wt_path, "rev-parse", "HEAD")

        class BrokenProvider:
            def __init__(self, *_args, **_kwargs) -> None:
                pass

            def analyze_drift(self, **_kwargs):
                raise RuntimeError("drift boom")

        monkeypatch.setattr(integration_merge, "MemCanvasProvider", BrokenProvider)
        result = integration.merge_checkout_safe(state.workspace, ws_dir, env.checkout_id)
        assert result["status"] == "merged"
        assert result["drift_report"] == {"error": "drift boom"}

        ops = state.workspace.runs.list_git_operations(env.checkout_id)
        assert len(ops) == 1
        details = ops[0]["details"]
        assert ops[0]["status"] == "needs_review"
        assert ops[0]["drift_status"] == "error"
        assert details["drift_error"] == "drift boom"
        assert details["git_merged"] is True
        assert details["receipt_chain"] == [new_sha]
        assert details["auto_cleaned"] is False
        assert details["auto_pushed"] is False
        assert details["memory_adopted"] is False
        assert "parent_checkout_id" in details
        assert "origin_sha" in details
    finally:
        state.close()


def test_output_truncates_large_tool_output_in_span_attributes() -> None:
    spans = []
    out = _Output("run_cap", spans.append)
    big = "HEAD_MARKER_" + ("A" * _MAX_SPAN_OUTPUT_CHARS) + "TAIL_MARKER_" + ("Z" * 5000)
    out.consume(NormalizedStreamEvent(kind="tool_called", call_id="c1", tool_name="bash"))
    out.consume(
        NormalizedStreamEvent(kind="tool_completed", call_id="c1", tool_name="bash", ok=True, output=big)
    )
    assert len(spans) == 1
    stored = spans[0].attributes["output"]
    assert stored.startswith("HEAD_MARKER_")
    assert "\n...[truncated " in stored
    assert stored.endswith("TAIL_MARKER_" + ("Z" * 5000))
    assert len(stored) < len(big)


def test_checkpoints_prune_refs_past_retention_cap(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "test@local")
    _git(repo, "config", "user.name", "Test")
    (repo / "f.txt").write_text("v0\n")
    _git(repo, "add", "f.txt")
    _git(repo, "commit", "-q", "-m", "init")

    scope = "sess_prune"
    for ordinal in range(1, 8):
        (repo / "f.txt").write_text(f"v{ordinal}\n")
        checkpoints.snapshot(
            repo,
            f"refs/memcanvas/checkpoints/{scope}/ordinal/{ordinal}",
            f"cp {ordinal}",
            save_index=(ordinal % 2 == 0),
        )
    deleted = checkpoints.prune_scope_checkpoints(repo, scope, keep=3)
    assert deleted == 4

    cp_refs = _git(repo, "for-each-ref", "--format=%(refname)", f"refs/memcanvas/checkpoints/{scope}/ordinal/")
    assert sorted(cp_refs.splitlines()) == [
        f"refs/memcanvas/checkpoints/{scope}/ordinal/5",
        f"refs/memcanvas/checkpoints/{scope}/ordinal/6",
        f"refs/memcanvas/checkpoints/{scope}/ordinal/7",
    ]
    idx_refs = _git(repo, "for-each-ref", "--format=%(refname)", f"refs/memcanvas/indexes/{scope}/ordinal/")
    assert idx_refs.splitlines() == [f"refs/memcanvas/indexes/{scope}/ordinal/6"]


def test_archiving_session_clears_turn_queue_and_steer_rejects_attachments(tmp_path: Path) -> None:
    app = create_app(tmp_path / "ws")
    with TestClient(app) as client:
        state = app.state.memcanvas
        canvas = state.workspace.canvas.create_canvas("human", "Archive Queue")
        sess = client.post(f"/api/canvases/{canvas.id}/sessions", json={"title": "Q"}).json()
        sid = sess["id"]

        queued = client.post(
            f"/api/agent/sessions/{sid}/queue",
            json={"prompt": "wait for turn"},
        )
        assert queued.is_success, queued.text
        assert len(state.run_manager.turn_queue.items(sid)) == 1

        # Archiving the session must clear its queued turns.
        patched = client.patch(f"/api/agent/sessions/{sid}", json={"archived": True})
        assert patched.is_success, patched.text
        assert state.run_manager.turn_queue.items(sid) == []

        # Also verify TurnQueue.send_now(..., steer=True) rejects queued attachments.
        sess2 = client.post(f"/api/canvases/{canvas.id}/sessions", json={"title": "Att"}).json()
        sid2 = sess2["id"]
        session_obj = state.workspace.runs.get_session(sid2)
        att_item = state.run_manager.turn_queue.enqueue(
            session_obj,
            QueueCreate(
                prompt="with file",
                attachments=[{"id": "att_1"}],
            ),
        )
        fake_active = SimpleNamespace(run_id="r_busy", turn=SimpleNamespace(turn_id="t1"))
        state.run_manager.active_for_session = lambda _sid: fake_active  # type: ignore[method-assign]
        with pytest.raises(InvalidReferenceError, match="attachments"):
            asyncio.run(state.run_manager.turn_queue.send_now(sid2, att_item.id, True))


def test_dsh_uses_double_dash_and_artifact_upload_symlink_guards(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MEMCANVAS_DSH_BIN", "/usr/bin/true")
    cmd, payload = DshAdapter().build_command(tmp_path, "--flag-like-prompt", permission_mode="auto")
    assert payload is None
    assert cmd[-2:] == ["--", "--flag-like-prompt"]

    ws_dir = tmp_path / "ws"
    app = create_app(ws_dir)
    with TestClient(app) as client:
        r1 = client.post("/api/artifacts/upload", files={"file": ("dup.txt", b"first", "text/plain")})
        r2 = client.post("/api/artifacts/upload", files={"file": ("dup.txt", b"second", "text/plain")})
        assert r1.is_success and r2.is_success
        assert r1.json()["name"] != r2.json()["name"]

        outside = tmp_path / "secret.txt"
        outside.write_text("top-secret")
        link = ws_dir / "artifacts" / "leak.txt"
        link.symlink_to(outside)
        assert client.get("/api/artifacts/raw/leak.txt").status_code == 404


def test_catalog_commit_purges_expired_observed_entries() -> None:
    catalog = AgentModelCatalog(ttl=10)
    entry = AgentModelCatalogEntry(
        agent_id="codex",
        provider_instance_id="codex",
        available=True,
        status="ready",
        source="live",
        catalog_epoch=catalog.epoch,
        revision=1,
        models=[],
        supports_custom_model=True,
        updated_at="2026-01-01T00:00:00+00:00",
        error=None,
    )
    stale_scope = ("ws", "p_old", "codex", "k", None)
    catalog._observed[stale_scope] = (time.monotonic() - 1.0, entry)
    catalog._commit(entry, observation=("ws", "p_new", "codex", "k", None))
    assert stale_scope not in catalog._observed
    assert ("ws", "p_new", "codex", "k", None) in catalog._observed
