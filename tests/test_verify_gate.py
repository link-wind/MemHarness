"""Tests for the Desktop Verify Gate REST API router."""

from __future__ import annotations

import json
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

from fastapi.testclient import TestClient
from memcanvas_server.app import create_app
from memcanvas_server.harness.storage.run_checkouts import ExecutionCheckout


def _make_client(
    tmp_path: Path, *, auth_token: str | None = None
) -> tuple[TestClient, Path, Path]:
    ws_dir = tmp_path / "workspace"
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir(parents=True)
    app = create_app(ws_dir, auth_token=auth_token, allow_any_workspace=True)
    return TestClient(app), ws_dir, repo_dir


def test_verify_config_defaults_and_auth(tmp_path: Path) -> None:
    client, _ws_dir, _repo_dir = _make_client(tmp_path, auth_token="secret-token")
    try:
        assert client.get("/api/verify/config").status_code == 401
        headers = {"Authorization": "Bearer secret-token"}
        res = client.get("/api/verify/config", headers=headers)
        assert res.status_code == 200
        assert res.json() == {
            "command": "",
            "timeout_seconds": 120,
            "repo_bound": False,
            "suggested_command": "",
        }
    finally:
        client.app.state.memcanvas.close()


def test_verify_config_suggests_command_and_persists(tmp_path: Path) -> None:
    client, ws_dir, repo_dir = _make_client(tmp_path)
    try:
        state = client.app.state.memcanvas
        (repo_dir / "pyproject.toml").write_text("[project]\nname = 'demo'\n", encoding="utf-8")
        state.bind_repo(repo_dir)

        res = client.get("/api/verify/config")
        assert res.status_code == 200
        assert res.json() == {
            "command": "",
            "timeout_seconds": 120,
            "repo_bound": True,
            "suggested_command": "uv run pytest",
        }

        put_res = client.put(
            "/api/verify/config",
            json={"command": "  echo ok  ", "timeout_seconds": 45},
        )
        assert put_res.status_code == 200
        assert put_res.json() == {
            "command": "echo ok",
            "timeout_seconds": 45,
            "repo_bound": True,
            "suggested_command": "",
        }
        stored = json.loads((ws_dir / "verify_gate.json").read_text(encoding="utf-8"))
        assert stored == {"command": "echo ok", "timeout_seconds": 45}
    finally:
        client.app.state.memcanvas.close()


def test_verify_config_detects_npm_and_cargo(tmp_path: Path) -> None:
    client, _ws_dir, repo_dir = _make_client(tmp_path)
    try:
        state = client.app.state.memcanvas
        (repo_dir / "package.json").write_text(
            json.dumps({"scripts": {"test": "vitest run"}}),
            encoding="utf-8",
        )
        state.bind_repo(repo_dir)
        assert client.get("/api/verify/config").json()["suggested_command"] == "npm test"

        (repo_dir / "package.json").unlink()
        (repo_dir / "Cargo.toml").write_text('[package]\nname = "demo"\n', encoding="utf-8")
        assert client.get("/api/verify/config").json()["suggested_command"] == "cargo test"
    finally:
        client.app.state.memcanvas.close()


def test_verify_config_validation(tmp_path: Path) -> None:
    client, _ws_dir, _repo_dir = _make_client(tmp_path)
    try:
        assert (
            client.put("/api/verify/config", json={"command": "ok", "timeout_seconds": 4}).status_code
            == 422
        )
        assert (
            client.put("/api/verify/config", json={"command": "ok", "timeout_seconds": 601}).status_code
            == 422
        )
        assert (
            client.put(
                "/api/verify/config", json={"command": "x" * 501, "timeout_seconds": 30}
            ).status_code
            == 422
        )
        # Whitespace around a max-length command should be trimmed before validating length.
        assert (
            client.put(
                "/api/verify/config",
                json={"command": f"  {'x' * 500}  ", "timeout_seconds": 30},
            ).status_code
            == 200
        )
    finally:
        client.app.state.memcanvas.close()


def test_verify_run_validation_and_execution(tmp_path: Path) -> None:
    client, _ws_dir, repo_dir = _make_client(tmp_path)
    try:
        # Blank command -> 400
        assert client.post("/api/verify/run", json={}).status_code == 400

        # No repo bound -> 400
        res_no_repo = client.post("/api/verify/run", json={"command": "echo hi"})
        assert res_no_repo.status_code == 400

        state = client.app.state.memcanvas
        state.bind_repo(repo_dir)
        client.put("/api/verify/config", json={"command": "echo saved-check", "timeout_seconds": 30})

        passed = client.post("/api/verify/run", json={})
        assert passed.status_code == 200
        body = passed.json()
        assert body["passed"] is True
        assert body["exit_code"] == 0
        assert body["timed_out"] is False
        assert body["command"] == "echo saved-check"
        assert Path(body["cwd"]) == repo_dir.resolve()
        assert "saved-check" in body["output_tail"]
        assert body["duration_ms"] >= 0

        # Failing command with combined stdout/stderr
        py = sys.executable
        fail_cmd = f'"{py}" -c "import sys; print(\'out\'); print(\'err\', file=sys.stderr); sys.exit(3)"'
        failed = client.post("/api/verify/run", json={"command": fail_cmd})
        assert failed.status_code == 200
        fbody = failed.json()
        assert fbody["passed"] is False
        assert fbody["exit_code"] == 3
        assert fbody["timed_out"] is False
        assert "out" in fbody["output_tail"]
        assert "err" in fbody["output_tail"]

        # Output truncation to last 8,000 characters
        big_cmd = f'"{py}" -c "print(\'A\' * 5000 + \'B\' * 5000)"'
        big = client.post("/api/verify/run", json={"command": big_cmd})
        assert big.status_code == 200
        tail = big.json()["output_tail"]
        assert len(tail) == 8000
        assert tail.endswith("B\n")
        assert tail.startswith("A")
    finally:
        client.app.state.memcanvas.close()


def test_verify_run_timeout_kills_process_group(tmp_path: Path) -> None:
    client, _ws_dir, repo_dir = _make_client(tmp_path)
    try:
        state = client.app.state.memcanvas
        state.bind_repo(repo_dir)
        py = sys.executable
        child_script = repo_dir / "spawn_child.py"
        child_pid_file = repo_dir / "child.pid"
        marker_file = repo_dir / "orphan_wrote.txt"
        child_script.write_text(
            "import subprocess, sys, time\n"
            "from pathlib import Path\n"
            f"child_code = \"import time; from pathlib import Path; time.sleep(6); Path({str(marker_file)!r}).write_text('leaked')\"\n"
            "p = subprocess.Popen([sys.executable, '-c', child_code])\n"
            f"Path({str(child_pid_file)!r}).write_text(str(p.pid))\n"
            "print('started', flush=True)\n"
            "time.sleep(30)\n",
            encoding="utf-8",
        )
        res = client.post(
            "/api/verify/run",
            json={"command": f'"{py}" "{child_script}"', "timeout_seconds": 5},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["passed"] is False
        assert body["timed_out"] is True
        assert body["exit_code"] != 0
        assert body["duration_ms"] >= 4500
        assert "started" in body["output_tail"]
        if sys.platform != "win32":
            import os

            child_pid = int(child_pid_file.read_text(encoding="utf-8"))
            try:
                os.kill(child_pid, 0)
            except ProcessLookupError:
                pass
            else:
                raise AssertionError(f"Orphan child process {child_pid} survived timeout")
        assert not marker_file.exists()
    finally:
        client.app.state.memcanvas.close()


def test_verify_run_checkout_directory_and_missing_cases(tmp_path: Path) -> None:
    client, _ws_dir, repo_dir = _make_client(tmp_path)
    try:
        state = client.app.state.memcanvas
        state.bind_repo(repo_dir)
        ws = state.workspace
        canvas = ws.canvas.create_canvas("human", "Verify Gate")
        session = ws.runs.create_session(
            f"sess_{uuid.uuid4().hex}", canvas.id, title="Check", executor="codex"
        )
        wt_dir = tmp_path / "wt_dir"
        wt_dir.mkdir()
        (wt_dir / "marker.txt").write_text("from-worktree", encoding="utf-8")
        now = datetime.now(UTC).isoformat()
        checkout_id = f"wt_{uuid.uuid4().hex}"
        ws.runs.create_checkout(
            ExecutionCheckout(
                id=checkout_id,
                canvas_id=canvas.id,
                session_id=session.id,
                repo_root=str(repo_dir.resolve()),
                worktree_path=str(wt_dir.resolve()),
                branch_name=f"memcanvas/{checkout_id}",
                base_sha="0" * 40,
                target_branch="main",
                status="ready",
                created_at=now,
                updated_at=now,
            )
        )

        # Unknown checkout -> 404
        missing = client.post(
            "/api/verify/run",
            json={"command": "echo hi", "checkout_id": "wt_does_not_exist"},
        )
        assert missing.status_code == 404

        # Valid checkout runs in worktree directory
        py = sys.executable
        cmd = f'"{py}" -c "from pathlib import Path; print(Path(\'marker.txt\').read_text())"'
        res = client.post("/api/verify/run", json={"command": cmd, "checkout_id": checkout_id})
        assert res.status_code == 200
        body = res.json()
        assert body["passed"] is True
        assert Path(body["cwd"]) == wt_dir.resolve()
        assert "from-worktree" in body["output_tail"]

        # Removed worktree directory -> 404
        (wt_dir / "marker.txt").unlink()
        wt_dir.rmdir()
        gone = client.post("/api/verify/run", json={"command": "echo hi", "checkout_id": checkout_id})
        assert gone.status_code == 404
    finally:
        client.app.state.memcanvas.close()
