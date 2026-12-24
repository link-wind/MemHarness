"""Wave 7C verification: demo split, dual_read(), dead route removal, and CLI --worktree."""

from __future__ import annotations

import importlib
import json
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from memcanvas_server import create_app
from memcanvas_server.demo import seed_media_app_demo, seed_scientific_demo
from memcanvas_server.demo_media_app import (
    seed_media_app_demo as seed_media_split,
)
from memcanvas_server.demo_scientific import (
    seed_scientific_demo as seed_scientific_split,
)
from memcanvas_server.harness.workspace import HarnessWorkspace
from memharness_cli.main import main as cli_main


def test_demo_split_and_facade(tmp_path: Path) -> None:
    assert seed_scientific_demo is seed_scientific_split
    assert seed_media_app_demo is seed_media_split

    with HarnessWorkspace(tmp_path / "sci" / "memcanvas.db") as ws:
        first = seed_scientific_demo(ws)
        second = seed_scientific_split(ws)
        assert first == {"status": "seeded", "default_canvas_id": "comp_retrieval_proposal"}
        assert second["status"] == "already_seeded"
        ids = {c.id for c in ws.store.list_canvases()}
        assert {"lit_indexing", "lit_protocol", "comp_retrieval_proposal"}.issubset(ids)

    media_dir = tmp_path / "media"
    with HarnessWorkspace(media_dir / "memcanvas.db") as ws:
        first = seed_media_app_demo(ws, media_dir)
        second = seed_media_split(ws, media_dir)
        assert first == {"status": "seeded", "default_canvas_id": "media_app_arch"}
        assert second["status"] == "already_seeded"
        ids = {c.id for c in ws.store.list_canvases()}
        assert {"media_playback_engine", "media_app_arch"}.issubset(ids)
        assert (media_dir / "artifacts" / "player_ui_mockup.svg").is_file()
        assert (media_dir / "artifacts" / "mini_player_preview.html").is_file()
        assert (media_dir / "artifacts" / "playback_controller.ts").is_file()


def test_memcanvas_server_does_not_eagerly_import_demo() -> None:
    code = (
        "import sys, memcanvas_server; "
        "assert 'memcanvas_server.demo' not in sys.modules; "
        "assert 'memcanvas_server.demo_scientific' not in sys.modules; "
        "assert 'memcanvas_server.demo_media_app' not in sys.modules"
    )
    proc = subprocess.run([sys.executable, "-c", code], check=False, capture_output=True, text=True)
    assert proc.returncode == 0, proc.stderr


def test_dual_read_does_not_start_write_transaction(tmp_path: Path) -> None:
    with HarnessWorkspace(tmp_path / "ws" / "memcanvas.db") as ws:
        with ws.dual_read() as (mem_db, harness_db):
            assert not mem_db.in_transaction
            assert not harness_db.in_transaction
            assert mem_db.execute("SELECT 1").fetchone()[0] == 1
            assert harness_db.execute("SELECT 1").fetchone()[0] == 1
            assert not mem_db.in_transaction
            assert not harness_db.in_transaction

        with ws.dual_transaction() as (mem_db, harness_db):
            assert mem_db.in_transaction
            assert harness_db.in_transaction


def test_removed_dead_routes_return_404(tmp_path: Path) -> None:
    app = create_app(tmp_path / "ws")
    with TestClient(app) as client:
        for method, path in (
            ("GET", "/api/checkouts/wt_dead/operations"),
            ("GET", "/api/canvases/c1/proposals"),
            ("POST", "/api/canvases/c1/proposals"),
            ("POST", "/api/canvases/c1/proposals/p1/review"),
            ("GET", "/api/canvases/c1/maintenance"),
            ("GET", "/api/projects/p1"),
            ("POST", "/api/projects/p1/memory"),
            ("POST", "/api/projects/p1/sessions"),
            ("POST", "/api/projects/p1/coding/runs"),
        ):
            resp = client.request(method, path)
            assert resp.status_code in (404, 405), f"{method} {path} returned {resp.status_code}"
            assert path not in app.openapi()["paths"] or method.lower() not in app.openapi()["paths"][path]


def _seed_cli_ws(ws_dir: Path) -> None:
    with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        ws.canvas.create_canvas("human", "CLI Test", canvas_id="cvs_cli")


def test_cli_run_worktree_dry_run_and_non_git(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    ws_dir = tmp_path / "ws"
    _seed_cli_ws(ws_dir)
    plain_dir = tmp_path / "plain"
    plain_dir.mkdir()

    # Non-git --worktree exits 2 cleanly
    with pytest.raises(SystemExit) as exc:
        cli_main([
            "run", "--driver", "codex", "--workspace", str(ws_dir),
            "--canvas-id", "cvs_cli", "--cwd", str(plain_dir),
            "--worktree", "--dry-run", "--prompt", "check",
        ])
    assert exc.value.code == 2
    assert "Git repository" in capsys.readouterr().err

    # Inside git repo, --worktree --dry-run emits "worktree": true
    repo = tmp_path / "repo"
    repo.mkdir()
    subprocess.run(["git", "init", "-q", "-b", "main", str(repo)], check=True)
    with pytest.raises(SystemExit) as exc:
        cli_main([
            "run", "--driver", "codex", "--workspace", str(ws_dir),
            "--canvas-id", "cvs_cli", "--cwd", str(repo),
            "--worktree", "--dry-run", "--prompt", "check",
        ])
    assert exc.value.code == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["worktree"] is True
    assert payload["non_git"] is False
    assert payload["canvas_id"] == "cvs_cli"


def test_cli_run_worktree_executes_in_isolated_checkout(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    ws_dir = tmp_path / "ws"
    _seed_cli_ws(ws_dir)
    repo = tmp_path / "repo"
    repo.mkdir()
    subprocess.run(["git", "init", "-q", "-b", "main", str(repo)], check=True)
    subprocess.run(["git", "-C", str(repo), "config", "user.email", "t@example.com"], check=True)
    subprocess.run(["git", "-C", str(repo), "config", "user.name", "Test"], check=True)
    (repo / "README.md").write_text("hi\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(repo), "add", "README.md"], check=True)
    subprocess.run(["git", "-C", str(repo), "commit", "-q", "-m", "init"], check=True)

    seen_cwds: list[str] = []

    class FakeAdapter:
        id = "codex"
        name = "Codex"
        capabilities = SimpleNamespace(folder_read_only=True)

        def executable(self) -> str:
            return "/usr/bin/true"

        def build_command(self, workdir, prompt, *, permission_mode, model=None):
            return (["fake-codex", str(workdir)], prompt)

        def folder_command(self, argv):
            return argv

        def process_env(self, env):
            return env

    real_run = subprocess.run

    def fake_run(argv, **kwargs):
        if argv and argv[0] == "fake-codex":
            seen_cwds.append(kwargs["cwd"])
            return subprocess.CompletedProcess(argv, 0)
        return real_run(argv, **kwargs)

    cli_mod = importlib.import_module("memharness_cli.main")
    monkeypatch.setattr(cli_mod, "get_coding_adapter", lambda _d: FakeAdapter())
    monkeypatch.setattr(cli_mod.subprocess, "run", fake_run)

    with pytest.raises(SystemExit) as exc:
        cli_main([
            "run", "--driver", "codex", "--workspace", str(ws_dir),
            "--canvas-id", "cvs_cli", "--cwd", str(repo),
            "--worktree", "--prompt", "do work",
        ])
    assert exc.value.code == 0
    err = capsys.readouterr().err
    assert "Worktree checkout:" in err
    assert "branch: memcanvas/wt_" in err
    assert len(seen_cwds) == 1
    assert Path(seen_cwds[0]).parent == (ws_dir / "checkouts").resolve()

    with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        rows = ws.harness_store._conn.execute(
            "SELECT id, status, checkout_id FROM agent_runs"
        ).fetchall()
        assert len(rows) == 1
        assert rows[0]["status"] == "completed"
        assert rows[0]["checkout_id"].startswith("wt_")
