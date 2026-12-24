"""Wave 4A P1 concurrency, thread safety, resource leak, and cleanup tests."""

from __future__ import annotations

import asyncio
import json
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from memcanvas.domain.errors import RunConflictError
from memcanvas.domain.models import EventRecord, utc_now
from memcanvas.engine.repo_sync import bind_workspace_repo
from memcanvas.storage.sqlite_store import SQLiteStore
from memcanvas_server.app import create_app
from memcanvas_server.coding import integration, process_group
from memcanvas_server.coding.worktree import create_worktree
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.runtime.event_bus import WebSocketEventHub
from memcanvas_server.runtime.session_runtime import ActiveRun, SessionRuntime


def _make_event(seq: int, canvas_id: str = "cvs_1") -> EventRecord:
    return EventRecord(
        seq=seq,
        canvas_id=canvas_id,
        event_type="canvas.node_upserted",
        actor_id="mcp",
        payload={"node_id": f"n_{seq}", "title": f"Node {seq}"},
    )


def test_event_hub_connect_overflow_enqueues_sync_reset() -> None:
    hub = WebSocketEventHub(capacity=16)
    replay = [_make_event(i) for i in range(1, 600)]
    sent: list[dict] = []

    class FakeWebSocket:
        query_params: dict[str, str] = {}

        def __init__(self) -> None:
            self.accepted = False

        async def accept(self) -> None:
            self.accepted = True

        async def send_text(self, text: str) -> None:
            sent.append(json.loads(text))

    async def run() -> None:
        ws = FakeWebSocket()
        await hub.connect(ws, replay_events=replay)  # type: ignore[arg-type]
        await asyncio.sleep(0.05)
        hub.disconnect(ws)  # type: ignore[arg-type]

    asyncio.run(run())
    assert len(sent) == 1
    assert sent[0]["event_type"] == "sync.reset"
    assert sent[0]["rev"] == hub.current_rev


def test_session_runtime_cancel_from_worker_thread_and_scratch_cleanup() -> None:
    runtime = SessionRuntime()
    scratch = tempfile.TemporaryDirectory(prefix="memcanvas-chat-test-")
    scratch_path = Path(scratch.name)
    runtime._scratch[Path("/fake/ws")] = scratch
    assert scratch_path.exists()

    async def run() -> None:
        loop = asyncio.get_running_loop()
        approval_fut = loop.create_future()
        question_fut = loop.create_future()
        gate = asyncio.Event()

        async def sleeper() -> None:
            await gate.wait()

        task = asyncio.create_task(sleeper())
        active = ActiveRun(
            run_id="run_thread_cancel",
            canvas_id="cvs_1",
            session_id="sess_1",
            task=task,
            pending_approvals={"ap_1": approval_fut},
            pending_questions={"q_1": question_fut},
        )
        with runtime._active_lock:
            runtime._active[active.run_id] = active

        errors: list[BaseException] = []
        result: list[bool] = []

        def cancel_from_thread() -> None:
            try:
                result.append(runtime.cancel_run(active.run_id))
            except BaseException as exc:  # pragma: no cover - asserted empty
                errors.append(exc)

        worker = threading.Thread(target=cancel_from_thread)
        worker.start()
        worker.join(timeout=5)
        assert not worker.is_alive()
        assert not errors
        assert result == [True]

        # Yield to let call_soon_threadsafe callbacks run on this loop.
        await asyncio.sleep(0.05)
        assert active.cancel_event.is_set()
        assert approval_fut.cancelled()
        assert question_fut.cancelled()

        gate.set()
        await task
        await runtime.stop_workspace_runs()

    asyncio.run(run())
    assert not scratch_path.exists()
    assert runtime._scratch == {}


def test_lifespan_polls_and_bridges_external_events_without_ws_clients(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    ws_dir = tmp_path / "ws"
    app = create_app(ws_dir, event_poll_interval=0.05)
    with TestClient(app):
        state = app.state.memcanvas
        assert not state.hub.has_clients
        canvas = state.workspace.canvas.create_canvas("human", "Bridge Test")
        with state.workspace.harness_store.transaction() as db:
            session = state.workspace.runs.create_session("sess_bridge", canvas.id, title="S")
            db.execute(
                "UPDATE agent_sessions SET external_session_json='{\"codex\":\"t1\"}' WHERE id=?",
                (session.id,),
            )

        # Simulate an external MCP process committing directly to memcanvas.db.
        ext_store = SQLiteStore(ws_dir / "memcanvas.db")
        try:
            ext_store.append_event(
                EventRecord(
                    canvas_id=canvas.id,
                    event_type="canvas.node_upserted",
                    actor_id="external_mcp",
                    payload={"node_id": "node_ext_1", "title": "External Insight"},
                )
            )
        finally:
            ext_store.close()

        deadline = time.monotonic() + 3.0
        rows = []
        while time.monotonic() < deadline:
            rows = state.workspace.harness_store._conn.execute(
                "SELECT kind, summary FROM session_ride_along WHERE session_id=?",
                (session.id,),
            ).fetchall()
            if rows:
                break
            time.sleep(0.05)
        assert not state.hub.has_clients
        assert rows
        assert rows[0][0] == "memory_updated"
        assert "External Insight" in rows[0][1]


def test_cascade_delete_canvas_removes_git_operations(tmp_path: Path) -> None:
    ws = HarnessWorkspace(tmp_path / "memcanvas.db", local_owner_id="human")
    try:
        c1 = ws.canvas.create_canvas("human", "C1")
        c2 = ws.canvas.create_canvas("human", "C2")
        ws.runs.create_git_operation(
            {
                "id": "gitop_1",
                "checkout_id": "wt_1",
                "canvas_id": c1.id,
                "op_type": "local_commit",
                "status": "committed",
            }
        )
        ws.runs.create_git_operation(
            {
                "id": "gitop_2",
                "checkout_id": "wt_2",
                "canvas_id": c2.id,
                "op_type": "local_commit",
                "status": "committed",
            }
        )
        ws.harness_store.cascade_delete_canvas(c1.id)
        remaining = [
            row[0]
            for row in ws.harness_store._conn.execute(
                "SELECT id FROM git_operations ORDER BY id"
            ).fetchall()
        ]
        assert remaining == ["gitop_2"]
    finally:
        ws.close()


def _init_git_repo(repo: Path) -> None:
    repo.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-b", "main"], cwd=repo, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=repo, check=True)
    subprocess.run(["git", "config", "user.name", "Test User"], cwd=repo, check=True)
    (repo / "a.txt").write_text("base a\n")
    (repo / "b.txt").write_text("base b\n")
    subprocess.run(["git", "add", "."], cwd=repo, check=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=repo, check=True, capture_output=True)


def test_commit_selected_files_unstages_on_commit_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo = tmp_path / "repo"
    ws_dir = tmp_path / "ws"
    _init_git_repo(repo)
    ws = HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human")
    try:
        bind_workspace_repo(ws_dir, repo, allowed_repo_root=tmp_path, allow_any_repo=True)
        canvas = ws.canvas.create_canvas("human", "Git Test")
        session = ws.runs.create_session("sess_git", canvas.id, title="G")
        from memcanvas_server.harness.storage.run_repo import AgentRunRecord

        ws.runs.register_run(
            AgentRunRecord(
                id="run_git_1",
                canvas_id=canvas.id,
                session_id=session.id,
                actor_id="human",
                model="test",
                prompt="edit",
                created_at=utc_now().isoformat(),
            )
        )
        env = create_worktree(ws, ws_dir, repo, "run_git_1")
        ws.runs.update_run("run_git_1", status="completed")
        assert env.checkout_id is not None and env.worktree_path is not None
        (env.worktree_path / "a.txt").write_text("modified a\n")
        (env.worktree_path / "b.txt").write_text("modified b\n")

        real_git_result = integration._git_result

        def fail_commit(root: Path, *args: str, **kwargs):
            if args and args[0] == "commit":
                return subprocess.CompletedProcess(
                    args=["git", *args], returncode=1, stdout="", stderr="simulated commit failure"
                )
            return real_git_result(root, *args, **kwargs)

        monkeypatch.setattr(integration, "_git_result", fail_commit)
        with pytest.raises(RunConflictError):
            integration.commit_selected_files(
                ws,
                ws_dir,
                env.checkout_id,
                integration.SelectedCommitRequest(files=["a.txt"], message="test fail"),
            )

        staged = subprocess.run(
            ["git", "diff", "--cached", "--name-only"],
            cwd=env.worktree_path,
            check=True,
            capture_output=True,
            text=True,
        ).stdout.strip()
        assert staged == ""

        # Retrying with a different selection must NOT be blocked by other_staged_changes.
        monkeypatch.setattr(integration, "_git_result", real_git_result)
        res = integration.commit_selected_files(
            ws,
            ws_dir,
            env.checkout_id,
            integration.SelectedCommitRequest(files=["b.txt"], message="commit b"),
        )
        assert res["selected_files"] == ["b.txt"]
        assert res["commit_sha"]
    finally:
        ws.close()


def test_process_group_finish_falls_back_on_eperm(monkeypatch: pytest.MonkeyPatch) -> None:
    async def read_eof(_size: int = -1) -> bytes:
        return b""

    process = SimpleNamespace(
        pid=99999,
        returncode=None,
        stdout=SimpleNamespace(read=read_eof),
        stdin=Mock(close=Mock(), wait_closed=AsyncMock()),
        terminate=Mock(),
        kill=Mock(),
        wait=AsyncMock(return_value=0),
    )

    async def fail_eperm(_proc) -> None:
        raise PermissionError("Operation not permitted")

    monkeypatch.setattr(process_group, "_terminate_group", fail_eperm)

    async def run() -> str:
        stderr_task = asyncio.create_task(asyncio.sleep(0, result=""))
        return await process_group._finish_process(
            process, None, stderr_task, graceful=False  # type: ignore[arg-type]
        )

    assert asyncio.run(run()) == ""
    process.terminate.assert_called_once()
    process.wait.assert_awaited_once()
