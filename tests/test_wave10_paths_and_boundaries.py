"""Wave 10A tests: unified MEMHARNESS_HOME resolver and zero private memcanvas imports."""

from __future__ import annotations

import ast
import sqlite3
import subprocess
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest
from memcanvas.domain.errors import PermissionDeniedError
from memcanvas_server.coding.git_helpers import (
    GIT_DIFF_FLAGS,
    commit_ref,
    dirty_files,
    inspection_path,
    is_git_repo,
    run_git,
)
from memcanvas_server.coding.host_mcp import default_path as mcp_default_path
from memcanvas_server.coding.instances import config_dir as instances_config_dir
from memcanvas_server.harness.storage.connection import LockedSqliteConnection
from memcanvas_server.paths import default_workspace_dir, resolve_memharness_home
from memharness_cli.main import memharness_home as cli_memharness_home

REPO_ROOT = Path(__file__).resolve().parents[1]


def test_resolve_memharness_home_precedence(tmp_path: Path) -> None:
    home = tmp_path / "home"
    home.mkdir()
    override = tmp_path / "override"
    config = tmp_path / "config"

    # Empty home defaults to ~/.memharness
    assert resolve_memharness_home(env={}, home=home) == home / ".memharness"
    assert (
        resolve_memharness_home(env={}, home=home, legacy_rel="mcp_servers.json")
        == home / ".memharness"
    )
    assert default_workspace_dir(env={}, home=home) == home / ".memharness" / "default_workspace"

    # Only legacy exists -> smooth fallback to ~/.memcanvas
    legacy = home / ".memcanvas"
    legacy.mkdir()
    assert resolve_memharness_home(env={}, home=home) == legacy
    # legacy_rel checks specific entry rather than directory alone
    assert (
        resolve_memharness_home(env={}, home=home, legacy_rel="mcp_servers.json")
        == home / ".memharness"
    )
    (legacy / "mcp_servers.json").write_text("{}")
    assert resolve_memharness_home(env={}, home=home, legacy_rel="mcp_servers.json") == legacy
    (legacy / "default_workspace").mkdir()
    assert default_workspace_dir(env={}, home=home) == legacy / "default_workspace"

    # Both exist -> ~/.memharness wins
    primary = home / ".memharness"
    primary.mkdir()
    assert resolve_memharness_home(env={}, home=home) == primary
    assert resolve_memharness_home(env={}, home=home, legacy_rel="mcp_servers.json") == legacy
    (primary / "mcp_servers.json").write_text("{}")
    assert resolve_memharness_home(env={}, home=home, legacy_rel="mcp_servers.json") == primary
    (primary / "default_workspace").mkdir()
    assert default_workspace_dir(env={}, home=home) == primary / "default_workspace"

    # MEMHARNESS_HOME overrides directory probing (empty string ignored)
    assert resolve_memharness_home(env={"MEMHARNESS_HOME": ""}, home=home) == primary
    assert (
        resolve_memharness_home(env={"MEMHARNESS_HOME": str(override)}, home=home)
        == override.resolve()
    )

    # config_env_override wins over MEMHARNESS_HOME
    assert (
        resolve_memharness_home(
            env={"MEMHARNESS_HOME": str(override), "MEMCANVAS_CONFIG_DIR": str(config)},
            home=home,
            config_env_override="MEMCANVAS_CONFIG_DIR",
        )
        == config.resolve()
    )
    assert (
        resolve_memharness_home(
            env={"MEMHARNESS_HOME": str(override), "MEMCANVAS_CONFIG_DIR": ""},
            home=home,
            config_env_override="MEMCANVAS_CONFIG_DIR",
        )
        == override.resolve()
    )


def test_callers_use_unified_memharness_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    home = tmp_path / "home"
    home.mkdir()
    (home / ".memcanvas").mkdir()
    custom = tmp_path / "custom"

    # CLI memharness_home mirrors resolver precedence
    assert cli_memharness_home(env={}, home=home) == home / ".memcanvas"
    (home / ".memharness").mkdir()
    assert cli_memharness_home(env={}, home=home) == home / ".memharness"
    assert cli_memharness_home(env={"MEMHARNESS_HOME": str(custom)}, home=home) == custom.resolve()

    # host_mcp.default_path precedence
    reg = tmp_path / "explicit.json"
    assert (
        mcp_default_path(
            env={
                "MEMHARNESS_MCP_REGISTRY_PATH": str(reg),
                "MEMHARNESS_HOME": str(custom),
            },
            home=home,
        )
        == reg
    )
    assert (
        mcp_default_path(env={"MEMHARNESS_HOME": str(custom)}, home=home)
        == custom.resolve() / "mcp_servers.json"
    )

    # instances.config_dir precedence: state.config_dir > MEMCANVAS_CONFIG_DIR > MEMHARNESS_HOME
    state_dir = tmp_path / "state_cfg"
    monkeypatch.setenv("MEMHARNESS_HOME", str(custom))
    monkeypatch.delenv("MEMCANVAS_CONFIG_DIR", raising=False)
    assert instances_config_dir(SimpleNamespace(config_dir=state_dir)) == state_dir.resolve()
    assert instances_config_dir(None) == custom.resolve()
    cfg_dir = tmp_path / "env_cfg"
    monkeypatch.setenv("MEMCANVAS_CONFIG_DIR", str(cfg_dir))
    assert instances_config_dir(None) == cfg_dir.resolve()


def _init_git_repo(repo: Path) -> None:
    repo.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-b", "main"], cwd=repo, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "t@example.com"], cwd=repo, check=True)
    subprocess.run(["git", "config", "user.name", "Test"], cwd=repo, check=True)
    (repo / "README.md").write_text("hello\n", encoding="utf-8")
    subprocess.run(["git", "add", "README.md"], cwd=repo, check=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=repo, check=True, capture_output=True)


def test_git_helpers_and_inspection_path(tmp_path: Path) -> None:
    non_repo = tmp_path / "plain"
    non_repo.mkdir()
    assert not is_git_repo(non_repo)
    assert commit_ref(non_repo, "HEAD") is None
    assert "--no-ext-diff" in GIT_DIFF_FLAGS

    repo = tmp_path / "repo"
    _init_git_repo(repo)
    assert is_git_repo(repo)
    sub = repo / "sub"
    sub.mkdir()
    assert not is_git_repo(sub)

    head = commit_ref(repo, "HEAD")
    assert head is not None and len(head) == 40
    assert commit_ref(repo, "nonexistent-ref") is None
    assert run_git(repo, "rev-parse", "--abbrev-ref", "HEAD") == "main\n"

    # Dirty files: untracked + modified
    (repo / "README.md").write_text("changed\n", encoding="utf-8")
    (repo / "new.txt").write_text("new\n", encoding="utf-8")
    dirty = dirty_files(repo, required=True)
    paths = {item["path"] for item in dirty}
    assert {"README.md", "new.txt"} <= paths

    # Rename entry carries previous_path
    subprocess.run(["git", "add", "new.txt"], cwd=repo, check=True)
    subprocess.run(["git", "commit", "-m", "add new"], cwd=repo, check=True, capture_output=True)
    subprocess.run(["git", "mv", "new.txt", "renamed.txt"], cwd=repo, check=True)
    renamed = [item for item in dirty_files(repo) if item["path"] == "renamed.txt"]
    assert renamed and renamed[0]["previous_path"] == "new.txt"

    # inspection_path accepts normal relative paths and rejects traversal / internals / symlinks
    resolved_readme = inspection_path(repo, "README.md")
    assert resolved_readme == (repo / "README.md").resolve()

    for bad in (
        "",
        "/etc/passwd",
        "../outside",
        "a/../b",
        "a\\b",
        "a\0b",
        "C:file",
        ".git/config",
        ".memcanvas/memcanvas.db",
    ):
        with pytest.raises(PermissionDeniedError):
            inspection_path(repo, bad)

    outside = tmp_path / "secret.txt"
    outside.write_text("nope", encoding="utf-8")
    escape = repo / "escape.txt"
    escape.symlink_to(outside)
    with pytest.raises(PermissionDeniedError):
        inspection_path(repo, "escape.txt")

    git_link = repo / "git_link"
    git_link.symlink_to(repo / ".git" / "config")
    with pytest.raises(PermissionDeniedError):
        inspection_path(repo, "git_link")


def test_locked_sqlite_connection_thread_safety_and_context_manager() -> None:
    raw = sqlite3.connect(":memory:", check_same_thread=False)
    raw.row_factory = sqlite3.Row
    conn = LockedSqliteConnection(raw, threading.RLock())
    conn.executescript("CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT NOT NULL);")

    # Context manager commits on normal exit
    with conn:
        conn.execute("INSERT INTO items (val) VALUES (?)", ("committed",))
    assert [r["val"] for r in conn.execute("SELECT val FROM items").fetchall()] == ["committed"]

    # Context manager rolls back on exception
    with pytest.raises(RuntimeError, match="boom"):
        with conn:
            conn.execute("INSERT INTO items (val) VALUES (?)", ("rolled_back",))
            raise RuntimeError("boom")
    assert [r["val"] for r in conn.execute("SELECT val FROM items").fetchall()] == ["committed"]

    # Materialized cursor survives subsequent queries from another thread
    cur = conn.execute("SELECT val FROM items")
    conn.execute("DELETE FROM items")
    assert [r["val"] for r in cur] == ["committed"]

    # Concurrent writers using executemany and execute stay serialized without errors
    errors: list[BaseException] = []

    def writer(worker: int) -> None:
        try:
            conn.executemany(
                "INSERT INTO items (val) VALUES (?)",
                [(f"w{worker}-{i}",) for i in range(25)],
            )
            conn.commit()
            rows = conn.execute("SELECT count(*) AS c FROM items").fetchone()
            assert rows is not None and rows["c"] > 0
        except BaseException as exc:  # pragma: no cover - surfaced below
            errors.append(exc)

    threads = [threading.Thread(target=writer, args=(w,)) for w in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors
    assert conn.execute("SELECT count(*) AS c FROM items").fetchone()["c"] == 200
    conn.close()


def test_no_private_memcanvas_imports_in_server() -> None:
    server_src = REPO_ROOT / "packages" / "memcanvas-server" / "src"
    offenders: list[str] = []
    for py_file in sorted(server_src.rglob("*.py")):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module:
                if node.module == "memcanvas" or node.module.startswith("memcanvas."):
                    for alias in node.names:
                        if alias.name.startswith("_"):
                            rel = py_file.relative_to(REPO_ROOT)
                            offenders.append(
                                f"{rel}:{node.lineno}: from {node.module} import {alias.name}"
                            )
    assert not offenders, "Private memcanvas imports found:\n" + "\n".join(offenders)
