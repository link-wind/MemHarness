"""Offline regressions for dual-store admission, CLI dispatch and project-scoped HTTP."""

import asyncio
import json
import sqlite3
import sys
from contextlib import closing
from importlib import import_module
from types import SimpleNamespace

import pytest
import test_p1_relay
from fastapi.testclient import TestClient
from memcanvas.domain.errors import InvalidReferenceError
from memcanvas.storage.project_repo import project_scope, register
from memcanvas.workspace import MemCanvasWorkspace
from memcanvas_server.app import create_app
from memcanvas_server.coding.events import read_json_frame
from memcanvas_server.coding.host_mcp import HostMcpResolution, default_path
from memcanvas_server.coding.host_mcp_wire import redactor
from memcanvas_server.harness.mcp_server.server import TOOL, HarnessMCPServer
from memcanvas_server.harness.storage.run_repo import AgentRunRecord
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.orchestration.drafting import Item
from memcanvas_server.routers import attachments
from test_m2_coordination import _wait_until

work = test_p1_relay.work
cli = import_module("memharness_cli.main")


def seed_run(ws, cid):
    ws.runs.create_session("s1", cid)
    ws.runs.create_run(
        AgentRunRecord(
            id="r1",
            canvas_id=cid,
            session_id="s1",
            actor_id="human",
            model="offline",
            prompt="hello",
            status="completed",
            final_answer="world",
            created_at="2026-01-01",
        )
    )


def test_thread_read_checks_memory_project_and_session_owner():
    with HarnessWorkspace(local_owner_id="human") as ws:
        with ws.store.transaction() as db:
            pid = register(db, "project", None, "virtual")
            other = register(db, "other", None, "virtual")
        with project_scope(pid):
            cid = ws.canvas.create_canvas("human", "History").id
            seed_run(ws, cid)
        mcp = HarnessMCPServer(ws)
        args = dict(session_id="s1", item_id="run:r1:assistant", project_id=pid)
        assert mcp.call_tool(TOOL, args)["text"] == "world"
        with pytest.raises(InvalidReferenceError, match="outside project"):
            mcp.call_tool(TOOL, {**args, "project_id": other})


def test_split_legacy_approved_view(tmp_path):
    path = tmp_path / "memcanvas.db"
    with MemCanvasWorkspace(path, local_owner_id="human") as ws:
        cid = ws.canvas.create_canvas("human", "Legacy").id
    with closing(sqlite3.connect(path)) as db:
        expected = db.execute("PRAGMA table_info(approved_memory_sources)").fetchall()
        db.executescript("""
            DROP TABLE approved_memory_sources;
            CREATE TABLE memory_candidates (
                id TEXT PRIMARY KEY, canvas_id TEXT, accepted_node_id TEXT, status TEXT,
                kind TEXT, title TEXT, content TEXT, created_at TEXT, updated_at TEXT
            );
            CREATE VIEW approved_memory_sources AS
                SELECT canvas_id, id, accepted_node_id FROM memory_candidates
                WHERE status='accepted';
        """)
        db.executemany(
            "INSERT INTO memory_candidates VALUES (?,?,?,?,'decision','abc','abc','1','1')",
            [("yes", cid, "n1", "accepted"), ("no", cid, None, "pending")],
        )
        db.commit()
    for _ in range(2):
        with HarnessWorkspace(path) as ws:
            assert ws.harness_store._conn.execute("SELECT count(*) FROM memory_candidates").fetchone()[0] == 2
        with closing(sqlite3.connect(path)) as db:
            assert db.execute("PRAGMA table_info(approved_memory_sources)").fetchall() == expected
            assert db.execute("PRAGMA foreign_key_list(approved_memory_sources)").fetchone()[6] == "CASCADE"
            assert db.execute("SELECT * FROM approved_memory_sources").fetchall() == [(cid, "yes", "n1")]


def test_cli_server_and_mcp_passthrough(monkeypatch, tmp_path, capsys):
    server = import_module("memcanvas_server.main")
    seen = []

    def stop_before_bind(directory, **kwargs):
        seen.append((directory, kwargs["auto_seed_demo"]))
        raise SystemExit(0)

    monkeypatch.setattr(server, "create_app", stop_before_bind)
    with pytest.raises(SystemExit) as exc:
        cli.main(["server", "--workspace", str(tmp_path), "--dev"])
    assert exc.value.code == 0 and seen == [(str(tmp_path), True)]
    monkeypatch.setattr(cli, "harness_mcp_main", seen.append)
    monkeypatch.setattr(sys, "argv", ["memharness", "mcp", "--workspace", str(tmp_path)])
    cli.main()
    assert seen[-1] == ["--workspace", str(tmp_path)]
    with pytest.raises(SystemExit) as exc:
        cli.main(["--help"])
    assert exc.value.code == 0
    assert "server" in capsys.readouterr().out


def test_status_leaves_legacy_db_untouched(tmp_path, capsys):
    path = tmp_path / "memcanvas.db"
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            CREATE TABLE canvases(id, title, working_rev);
            INSERT INTO canvases VALUES('c1','Legacy',3);
            CREATE TABLE agent_sessions(id,canvas_id);
            INSERT INTO agent_sessions VALUES('s1','c1');
        """)
    before = path.read_bytes(), path.stat().st_mtime_ns
    with pytest.raises(SystemExit) as exc:
        cli.main(["status", "--workspace", str(tmp_path)])
    assert exc.value.code == 0
    info = json.loads(capsys.readouterr().out)
    assert not info["harness_db_exists"] and info["sessions"] == 1
    assert info["canvases"] == [{"id": "c1", "title": "Legacy", "working_rev": 3}]
    assert list(tmp_path.iterdir()) == [path]
    assert (path.read_bytes(), path.stat().st_mtime_ns) == before


def test_run_driver_environment_and_invalid_reference(tmp_path, monkeypatch, capsys):
    with HarnessWorkspace(tmp_path / "memcanvas.db", local_owner_id="human") as ws:
        ws.canvas.create_canvas("human", "CLI")
    packets = []
    launched = []
    adapter = SimpleNamespace(
        executable=lambda: True,
        build_command=lambda *args, **kwargs: (["offline"], "prompt"),
        process_env=lambda env: {**env, "TEST_DRIVER": "bound"},
    )
    monkeypatch.setattr(cli, "get_coding_adapter", lambda driver: adapter)
    monkeypatch.setattr(
        cli.MemCanvasProvider,
        "compile_task_packet",
        lambda self, **kw: packets.append(kw) or SimpleNamespace(rendered_prompt="ok"),
    )
    monkeypatch.setattr(
        cli, "subprocess", SimpleNamespace(run=lambda argv, **kw: launched.append(kw) or SimpleNamespace(returncode=0))
    )
    args = ["run", "--workspace", str(tmp_path), "--driver", "dsh", "--prompt", "task"]
    with pytest.raises(SystemExit) as exc:
        cli.main([*args, "--permission-mode", "ask"])
    assert exc.value.code == 0 and "read_only_folder" not in packets[0]
    assert launched[0]["env"]["TEST_DRIVER"] == "bound"

    def invalid(*args, **kwargs):
        raise InvalidReferenceError("unsupported mode")

    adapter.build_command = invalid
    with pytest.raises(SystemExit) as exc:
        cli.main(args)
    assert exc.value.code == 2 and "unsupported mode" in capsys.readouterr().err
    assert packets[-1]["read_only_folder"]


def test_scoped_attachments(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    repo.mkdir()
    directory = tmp_path / "ws"
    with TestClient(create_app(directory)) as client:
        project = client.post("/api/projects", json={"root_path": str(repo)}).json()
        pid, cid = project["id"], project["default_canvas_id"]
        assert pid.startswith("prj_")
        other = client.post("/api/canvases", headers={"X-MemCanvas-Project": pid}, json={"title": "Other"}).json()["id"]
        url = f"/api/canvases/{cid}/composer-attachments"
        body = b'{"hello":1}'
        file = {"file": ("test.json", body, "application/json")}
        item = client.post(url, files=file).json()
        path = directory / "projects" / pid / ".memcanvas" / "attachments" / (item["id"] + ".json")
        meta = json.loads(path.read_text())
        assert meta["canvas_id"] == cid
        assert not (directory / ".memcanvas" / "attachments").exists()
        wrong = item["url"].replace(cid, other)
        assert client.get(wrong).status_code == 404
        assert client.delete(wrong).status_code == 404
        response = client.get(item["url"])
        assert response.content == body
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["content-security-policy"] == "sandbox"
        assert client.delete(item["url"]).json()["deleted"]
        assert client.get(item["url"]).status_code == 404
        legacy = client.post(url, files=file).json()
        old = path.with_name(legacy["id"] + ".json")
        meta = json.loads(old.read_text())
        del meta["canvas_id"]
        old.write_text(json.dumps(meta))
        assert client.get(legacy["url"]).content == body
        assert client.delete(legacy["url"]).json()["deleted"]
        monkeypatch.setattr(attachments, "MAX_ATTACHMENT_BYTES", 65536)
        assert client.post(url, files={"file": ("a", b"x" * 65537)}).status_code == 413
        assert not list(path.parent.iterdir())


def test_mcp_redaction_and_home(tmp_path):
    resolved = HostMcpResolution(
        deliverable={
            "demo": {
                "env": {"DEBUG": "1", "MODE": "dev", "KEY": "12345678"},
                "headers": {"Authorization": "Bearer 12345678"},
            }
        }
    )
    assert redactor(resolved)({"log": ["dev 1 12345678", "Bearer 12345678"]}) == {
        "log": ["dev 1 [redacted]", "[redacted]"]
    }
    assert default_path(env={"MEMHARNESS_HOME": str(tmp_path)}) == tmp_path / "mcp_servers.json"


def test_capsule_detail_and_acp(tmp_path, monkeypatch):
    assert Item(item_key="test", prompt="ok", transport="acp").transport == "acp"
    with TestClient(create_app(tmp_path / "ws")) as client:
        cid = client.post("/api/canvases", json={"title": "Source"}).json()["id"]
        base = f"/api/canvases/{cid}"
        rev = 0
        for key in ["claim", "limit"]:
            node = client.post(
                base + "/nodes",
                json={
                    "expected_rev": rev,
                    "node_id": key,
                    "kind": "claim",
                    "title": key,
                    "content": "original",
                },
            ).json()
            rev = node["working_rev"]
        edge = client.post(
            base + "/edges",
            json={
                "expected_rev": rev,
                "edges": [
                    {
                        "src_ref": f"{cid}@HEAD:limit",
                        "dst_ref": f"{cid}@HEAD:claim",
                        "relation": "qualifies",
                    }
                ],
            },
        ).json()
        packed = client.post(
            base + "/pack",
            json={
                "expected_rev": edge["working_rev"],
                "contract": {"purpose": "test", "exported_node_ids": ["claim"]},
            },
        ).json()["capsule"]
        detail = client.get("/api/capsules/" + packed["id"]).json()
        assert detail["capsule"] == packed
        assert {n["id"] for n in detail["snapshot"]["nodes"]} == {"claim", "limit"}
        assert detail["caveat_titles"] == {f"{cid}@v1:limit": "limit"}
        assert client.get("/api/capsules/missing").status_code == 404
        ws = client.app.state.memcanvas.workspace
        monkeypatch.setattr(ws.scope, "has_role", lambda *args: False)
        assert client.get("/api/capsules/" + packed["id"]).status_code == 403


def test_protocol_skips_noisy_stdout():
    async def check():
        reader = asyncio.StreamReader()
        reader.feed_data(b'banner\nnot-json\n{"id":4}\n')
        reader.feed_eof()
        assert await read_json_frame(reader) == {"id": 4}
        assert await read_json_frame(reader) is None

    asyncio.run(check())


def test_canvas_roles_before_reads_and_mutations(tmp_path, monkeypatch):
    app = create_app(tmp_path / "ws")
    with TestClient(app) as client:
        ws = app.state.memcanvas.workspace
        cid = ws.canvas.create_canvas("human", "Private").id
        seed_run(ws, cid)
        canvas = f"/api/canvases/{cid}"
        session = "/api/agent/sessions/s1"
        run = "/api/agent/runs/r1"
        uploads = canvas + "/composer-attachments"
        files = {"file": ("note.txt", b"private", "text/plain")}
        url = client.post(uploads, files=files).json()["url"]
        # Simulate a non-owner with read access only, then revoke that access too.
        monkeypatch.setattr(ws.scope, "has_role", lambda actor, target, role: role == "read")
        assert client.get(url).status_code == 200
        assert client.post(uploads, files=files).status_code == 403
        assert client.delete(url).status_code == 403
        assert client.put(canvas + "/view-state", json={"items": []}).status_code == 403
        assert client.post(run + "/cancel").status_code == 403
        assert client.post(run + "/approve", json={"approval_id": "a", "approved": True}).status_code == 403
        assert client.post(run + "/answer", json={"question_id": "q"}).status_code == 403
        monkeypatch.setattr(ws.scope, "has_role", lambda *args: False)
        for path in (
            url,
            canvas + "/events",
            session,
            session + "/mcp-status",
            run + "/events",
            run + "/otlp",
            "/api/repo/git/status",
            "/api/repo/git/diff",
            "/api/repo/git/diff?run_id=r1",
            "/api/repo/git/status?canvas_id=" + cid,
        ):
            assert client.get(path).status_code == 403, path


def test_windows_mcp_stdio_preserves_env_cwd_and_exit_status(tmp_path, monkeypatch):
    wire = import_module("memcanvas_server.coding.host_mcp_wire")
    config = tmp_path / "stdio.json"
    config.write_text(json.dumps(dict(command="demo", args=["--stdio"], cwd=str(tmp_path), env={"CHILD": "yes"})))
    calls = []
    monkeypatch.setattr(wire, "os", SimpleNamespace(name="nt", environ={"PARENT": "yes"}))
    monkeypatch.setattr(
        wire,
        "subprocess",
        SimpleNamespace(run=lambda argv, **kw: calls.append((argv, kw)) or SimpleNamespace(returncode=17)),
    )
    with pytest.raises(SystemExit) as exc:
        cli.server_main(["--mcp-stdio", str(config)])
    assert exc.value.code == 17
    assert calls == [(["demo", "--stdio"], dict(cwd=str(tmp_path), check=False, env={"PARENT": "yes", "CHILD": "yes"}))]


def test_project_resolution_precedes_checkout_transaction(tmp_path, monkeypatch):
    from memcanvas_server.harness.storage.run_checkouts import ExecutionCheckout

    with HarnessWorkspace(local_owner_id="human") as ws:
        cid = ws.canvas.create_canvas("human", "Lock order").id
        ws.runs.create_session("s1", cid)
        resolver = ws.harness_store.resolve_project_id

        def checked(cid):
            assert not ws.harness_store._in_tx
            return resolver(cid)

        monkeypatch.setattr(ws.harness_store, "resolve_project_id", checked)
        ws.runs.create_checkout(
            ExecutionCheckout(
                id="checkout",
                session_id="s1",
                canvas_id=cid,
                repo_root=str(tmp_path),
                worktree_path=str(tmp_path / "wt"),
                branch_name="demo",
                base_sha="base",
                target_branch="main",
                created_at="now",
                updated_at="now",
            )
        )
        row = ws.harness_store._conn.execute("SELECT project_id FROM execution_checkouts").fetchone()
        assert row[0] == resolver(cid)


def test_follow_up_admits_without_harness_lock_and_rolls_back(work, monkeypatch):
    client, start, _, state, *_ = work
    url = start("history")

    def delivered():
        row = client.get(url + "/snapshot").json()["attempts"][0]
        return row if row["status"] == "awaiting_verification" else None

    attempt = _wait_until(delivered)
    ws = state.workspace
    launch = state.run_manager.start_coding_run
    seen = []

    def fail_before_commit(**options):
        assert not ws.harness_store._in_tx
        record = options["on_registered"]

        def fail():
            record()
            assert ws.harness_store._in_tx
            seen.append(ws.runs.get_run(options["reserved_run_id"]).id)
            raise InvalidReferenceError("registration aborted")

        options["on_registered"] = fail
        return launch(**options)

    monkeypatch.setattr(state.run_manager, "start_coding_run", fail_before_commit)
    response = client.post(
        f"{url}/attempts/{attempt['id']}/follow-up", json=dict(question="which?", idempotency_key="abort")
    )
    assert response.status_code == 422
    assert len(seen) == 1
    assert not ws.coordination.one("SELECT id FROM agent_runs WHERE id=?", seen[0])
    assert not client.get(url + "/snapshot").json()["follow_ups"]


def test_follow_up_uses_named_provider_continuation_key(work, tmp_path, monkeypatch):
    from memcanvas_server.coding.instances import CreateInstance, Registry

    client, start, _, state, *_ = work
    url = start("history")

    def delivered():
        row = client.get(url + "/snapshot").json()["attempts"][0]
        return row if row["status"] == "awaiting_verification" else None

    attempt = _wait_until(delivered)
    ws = state.workspace
    repo = tmp_path / "bound"
    repo.mkdir()
    state.bind_repo(repo)
    monkeypatch.setattr(state, "config_dir", tmp_path / "profiles", raising=False)
    instance = "claude:review"
    Registry(state).change(instance, CreateInstance(driver_id="claude", slug="review", label="Review"))
    # Model a worker delivered by a named Claude profile without launching an external CLI.
    get = ws.coordination.get

    def worker(table, key):
        row = get(table, key)
        return {**row, "executor": "claude"} if table == "plan_items" else row

    monkeypatch.setattr(ws.coordination, "get", worker)
    ws.runs.update_run(
        attempt["run_id"],
        config={"coding_agent": "claude", "provider_instance_id": instance, "transport": "stream-json"},
    )
    ws.runs.update_session(
        attempt["session_id"],
        executor="claude",
        provider_instance_id=instance,
        external_session={json.dumps([instance, str(repo), None]): "native-123"},
    )

    def inspect_launch(**options):
        assert options["provider_instance_id"] == instance
        assert options["resume_session_id"] == "native-123"
        raise InvalidReferenceError("checked launch")

    monkeypatch.setattr(state.run_manager, "start_coding_run", inspect_launch)
    response = client.post(f"{url}/attempts/{attempt['id']}/follow-up", json={"question": "why?"})
    assert response.status_code == 422 and "checked launch" in response.text
