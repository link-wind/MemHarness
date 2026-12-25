"""Temporal memory lifecycle through workspace, runtime, REST, MCP and verified CLI turns."""

from __future__ import annotations

import io
import json
import sqlite3
import threading
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from memcanvas.engine.export_backup import create_workspace_backup_zip
from memcanvas_server.app import create_app
from memcanvas_server.harness.mcp_server.server import HarnessMCPServer
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.orchestration.ambient import turn_memory
from memharness_cli.main import main as cli_main
from memharness_memory import MemCanvasProvider
from memharness_memory.temporal import (
    ExtractedFact,
    FallbackEmbedder,
    HybridRetriever,
    LLMFactExtractor,
    LocalHybridEmbedder,
    RuleFactExtractor,
    TemporalEngineConfig,
    TemporalMemoryStore,
    cosine_similarity,
    now_iso,
    open_temporal_store,
    validate_temporal_database,
)
from memharness_memory.temporal.bridge import recall_temporal_context, record_temporal_turn
from memharness_memory.temporal.retrieval_helpers import estimate_tokens
from test_codex_app_server import desk as desk
from test_codex_app_server import launch, wait

DB = "temporal_memory.db"


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    for prefix, keys in {
        "TEMPORAL": ["EMBEDDER", "EXTRACTOR"],
        "EMBEDDING": ["BASE_URL", "API_KEY", "MODEL", "DIM"],
        "LLM": ["BASE_URL", "API_KEY", "MODEL"],
    }.items():
        for key in keys:
            monkeypatch.delenv(f"MEMHARNESS_{prefix}_{key}", raising=False)


def test_defaults_and_incomplete_environment(monkeypatch):
    assert TemporalEngineConfig.from_env() == TemporalEngineConfig()
    for mode in ("EMBEDDER", "EXTRACTOR"):
        monkeypatch.setenv(f"MEMHARNESS_TEMPORAL_{mode}", "openai" if mode == "EMBEDDER" else "llm")
    monkeypatch.setenv("MEMHARNESS_EMBEDDING_DIM", "oops")
    assert TemporalEngineConfig.from_env().embedding_dim == 1536
    for config in (TemporalEngineConfig(), None):
        with open_temporal_store(":memory:", config=config) as store:
            assert isinstance(store.embedder, LocalHybridEmbedder)
            assert isinstance(store.extractor, RuleFactExtractor)
            assert store.check_integrity()


def test_compatible_http_clients_and_offline_recovery(tmp_path, monkeypatch):
    monkeypatch.setenv("MEMHARNESS_TEMPORAL_EMBEDDER", "openai")
    monkeypatch.setenv("MEMHARNESS_TEMPORAL_EXTRACTOR", "llm")
    monkeypatch.setenv("MEMHARNESS_EMBEDDING_DIM", "3")
    for service in ("LLM", "EMBEDDING"):
        monkeypatch.setenv(f"MEMHARNESS_{service}_MODEL", service)
        monkeypatch.setenv(f"MEMHARNESS_{service}_BASE_URL", "https://mock.invalid/v1/")
        monkeypatch.setenv(f"MEMHARNESS_{service}_API_KEY", f"private-{service}")
    calls = []

    def respond(request, timeout):
        body = json.loads(request.data)
        calls.append((request.full_url, request.get_header("Authorization"), body, timeout))
        if body["model"] == "LLM":
            facts = [{"source_name": "Router", "predicate": "delegates", "target_name": "JetStream"}]
            result = {"choices": [{"message": {"content": json.dumps(facts)}}]}
        else:
            result = {"data": [{"embedding": [1, 0, 0], "index": i} for i in range(len(body["input"]))]}
        return io.BytesIO(json.dumps(result).encode())

    monkeypatch.setattr(urllib.request, "urlopen", respond)
    cfg = TemporalEngineConfig.from_env()
    assert cfg.embedding_dim == 3 and "private-" not in repr(cfg)
    with open_temporal_store(tmp_path / DB) as store:
        assert isinstance(store.embedder, FallbackEmbedder)
        assert isinstance(store.extractor, LLMFactExtractor)
        edge = store.ingest_episode("Router chooses JetStream.")["created_edges"][0]
        assert edge.predicate == "DELEGATES"
        assert len(store.embedder.embed_batch(["a", "b"])) == 2
        remote = store.embedder.embed("Router")
        assert list(remote) == [1, 0, 0]
    assert calls[0][:2] == ("https://mock.invalid/v1/chat/completions", "Bearer private-LLM")
    assert "Router chooses" in calls[0][2]["messages"][0]["content"]
    assert all(c[:2] == ("https://mock.invalid/v1/embeddings", "Bearer private-EMBEDDING") for c in calls[1:])
    assert all(0 < c[3] <= 30 for c in calls)

    def unavailable(request, timeout):
        if request.full_url.endswith("/embeddings"):
            raise TimeoutError
        raise urllib.error.HTTPError(request.full_url, 503, "Unavailable", {}, None)

    monkeypatch.setattr(urllib.request, "urlopen", unavailable)
    with open_temporal_store(tmp_path / DB) as store:
        assert store.ingest_episode("Router requires SQLite.")["created_edges"][0].predicate == "REQUIRES"
        local = store.embedder.embed("Router")
        assert local == LocalHybridEmbedder().embed("Router")
        assert store.embedder.dim == len(local) and cosine_similarity(local, remote) == 0
        assert edge.id in {h.edge.id for h in HybridRetriever(store).search("JetStream").hits}


def test_coding_decisions_in_both_languages():
    facts = RuleFactExtractor().extract(
        "Gateway must reject stale writes. Builder requires Python 3.12. We decided to use SQLite.\n"
        "前端采用 React。决定使用 WAL。写入必须串行化。网关依赖 Redis。",
        namespace="mem://projects/demo",
        event_time=now_iso(),
    )
    assert [(f.source_name, f.predicate, f.target_name) for f in facts] == [
        ("Gateway", "ENFORCES", "reject stale writes"),
        ("Builder", "REQUIRES", "Python 3.12"),
        ("Demo", "DECIDED", "SQLite"),
        ("前端", "USES", "React"),
        ("Demo", "DECIDED", "WAL"),
        ("写入", "ENFORCES", "串行化"),
        ("网关", "REQUIRES", "Redis"),
    ]


def test_concurrent_store_writes_backup_rollback_and_integrity(tmp_path):
    path = tmp_path / DB
    snapshot = tmp_path / "snapshot.db"
    with open_temporal_store(path) as store, open_temporal_store(path) as peer:

        def ingest(i):
            return (store if i % 2 else peer).ingest_episode("Queue uses NATS.", external_id="shared")

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(ingest, range(16)))
        assert sum(not res["deduplicated"] for res in results) == 1
        with pytest.raises(ValueError):
            store.ingest_episode(
                "Gateway requires checks.",
                external_id="bad",
                facts=[ExtractedFact("Gateway", "service", "checks", "policy", "REQUIRES", "Gateway requires checks.", valid_at="2026-13-40")],
            )
        assert len(store.list_episodes()) == 1
        store.backup_to(snapshot)
        assert store.check_integrity()
    validate_temporal_database(snapshot)
    with open_temporal_store(snapshot) as store:
        assert store.list_episodes()[0].external_id == "shared"


@pytest.mark.parametrize(
    "sql",
    [
        "DROP TABLE tool_sync_state",
        "CREATE VIEW fact_fts_view AS SELECT * FROM episodes",
        "CREATE TRIGGER fact_fts_ai AFTER INSERT ON episodes BEGIN DELETE FROM fact_edges; END",
    ],
)
def test_invalid_schema_is_rejected_even_with_fts_names(tmp_path, sql):
    with open_temporal_store(tmp_path / DB) as store:
        store.conn.execute(sql)
    with pytest.raises(ValueError):
        validate_temporal_database(tmp_path / DB)


def _restore(client, data, name):
    return client.post(
        "/api/workspace/restore",
        files={"file": ("backup.zip", data, "application/zip")},
        data={"target_name": name},
    )


def test_workspace_optional_backup_live_wal_and_restore(tmp_path):
    live = tmp_path / "live"
    with HarnessWorkspace() as virtual:
        assert virtual.temporal_db_path == ":memory:"
        assert set(virtual.extra_backup_databases) == {"harness.db"}
    with TestClient(create_app(live)) as client:
        state = client.app.state.memcanvas
        assert state.workspace.temporal_db_path == live / DB
        legacy = client.get("/api/workspace/backup").content
        with zipfile.ZipFile(io.BytesIO(legacy)) as archive:
            assert sorted(n for n in archive.namelist() if n.endswith(".db")) == ["harness.db", "memcanvas.db"]
        assert not (live / DB).exists()
        with open_temporal_store(live / DB) as store:
            edge = store.ingest_episode("Gateway requires Quartz.")["created_edges"][0]
            assert (live / f"{DB}-wal").stat().st_size > 0
            direct = create_workspace_backup_zip(state.workspace, live)
            response = client.get("/api/workspace/backup")
            response.raise_for_status()
        for data in (direct, response.content):
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                assert DB in archive.namelist()
                assert not any(n.endswith(("-wal", "-shm")) for n in archive.namelist())
                snapshot = tmp_path / "snapshot.db"
                snapshot.write_bytes(archive.read(DB))
                validate_temporal_database(snapshot)
                with open_temporal_store(snapshot) as store:
                    assert store.snapshot_as_of()["active_edges"][0].id == edge.id

        broken = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(direct)) as src, zipfile.ZipFile(broken, "w") as dest:
            for name in src.namelist():
                dest.writestr(name, b"not sqlite" if name == DB else src.read(name))
        assert _restore(client, broken.getvalue(), "broken").status_code == 422
        assert state.workspace_dir == live and not (tmp_path / "broken").exists()
        _restore(client, response.content, "restored").raise_for_status()
        assert state.workspace_dir == tmp_path / "restored"
        assert not any((state.workspace_dir / f"{DB}-{suffix}").exists() for suffix in ("wal", "shm"))
        data = client.post("/api/temporal/search", json={"query": "Quartz"}).json()
        assert data["hits"][0]["edge"]["id"] == edge.id
        _restore(client, legacy, "legacy").raise_for_status()
        assert sorted(p.name for p in state.workspace_dir.glob("*.db")) == ["harness.db", "memcanvas.db"]


def test_stale_backup_adapter_does_not_create_missing_database(tmp_path):
    with HarnessWorkspace(tmp_path / "memcanvas.db") as ws:
        with open_temporal_store(tmp_path / DB):
            pass
        adapter = ws.extra_backup_databases[DB]
        (tmp_path / DB).unlink()
        with pytest.raises(sqlite3.OperationalError):
            adapter.backup_to(tmp_path / "copy.db")
        assert not (tmp_path / DB).exists()


def test_lazy_bridge_skips_virtual_missing_empty_and_note_only_turns(tmp_path):
    kwargs = dict(run_id="one", prompt="Check storage", final_answer="Queue requires LanceDB.")
    assert recall_temporal_context(tmp_path, "Queue") == ([], "")
    assert record_temporal_turn(tmp_path, **kwargs) == []
    updates = [{"content": "Queue requires LanceDB."}]
    for absent in (Path(":memory:"), tmp_path / "missing"):
        assert record_temporal_turn(absent, **kwargs, captured_updates=updates) == []
        assert not absent.exists()
    assert record_temporal_turn(tmp_path, **kwargs, captured_updates=[{"title": " "}]) == []
    assert not (tmp_path / DB).exists()
    with open_temporal_store(tmp_path / DB):
        pass
    assert record_temporal_turn(tmp_path, run_id="noop", prompt="Hello", final_answer="OK") == []
    assert record_temporal_turn(tmp_path, run_id="blank", prompt="", final_answer="") == []
    created = record_temporal_turn(tmp_path, **kwargs)
    assert len(created) == 1 and record_temporal_turn(tmp_path, **kwargs) == []
    with open_temporal_store(tmp_path / DB) as store:
        assert [e.content for e in store.list_episodes()] == ["Queue requires LanceDB."]
    assert recall_temporal_context(tmp_path, "Queue", namespace="mem://other") == ([], "")
    assert recall_temporal_context(tmp_path, "qzxy kaleidoscope") == ([], "")


def test_bounded_redacted_recall_and_turn_packet(tmp_path):
    project = tmp_path / "projects" / "prj_demo"
    project.mkdir(parents=True)
    with HarnessWorkspace(tmp_path / "memcanvas.db", local_owner_id="human") as ws:
        cid = ws.canvas.create_canvas("human", "Graph").id
        provider = MemCanvasProvider(ws, project)
        prompt = "Gateway checks"
        assert provider.recall_ambient(canvas_id=cid, prompt=prompt) == ([], "")
        assert not (tmp_path / DB).exists()
        with open_temporal_store(tmp_path / DB) as store:
            edge = store.ingest_episode("Gateway must validate signatures.")["created_edges"][0]
            store.ingest_episode("Vault requires token=private " + "中文" * 500, namespace="mem://vault")
        hits, block = recall_temporal_context(
            tmp_path,
            "Vault",
            namespace="mem://vault",
            budget_tokens=48,
            redact=lambda s: s.replace("private", "[redacted]"),
        )
        assert "private" not in str(hits) + block and "[redacted]" in block
        assert estimate_tokens(block) <= 48
        hits, rules = turn_memory(ws, project, cid, prompt, None, None, None)
        hit = next(h for h in hits if h["node_id"] == edge.id)
        assert hit["source"] == "temporal" and hit["kind"] == "temporal_fact"
        assert hit["version"] == 1 and hit["stale"] is False
        assert hit["title"] == "Gateway ENFORCES validate signatures"
        assert hit["valid_at"] == edge.valid_at and hit["rrf_score"] > 0
        packet = provider.compile_task_packet(
            canvas_id=cid,
            actor_id="human",
            prompt=prompt,
            ambient_rules=rules,
            read_only=True,
            read_only_folder=tmp_path,
        )
        assert "## Bi-Temporal Memory\n- Gateway must validate signatures." in packet.rendered_prompt
        assert not (project / DB).exists()
        with open_temporal_store(tmp_path / DB, read_only=True) as store:
            with pytest.raises(sqlite3.OperationalError, match="readonly"):
                store.ingest_episode("Gateway requires Kafka.")


def test_capture_mirrors_only_receipts_idempotently_and_mcp_can_retrieve(tmp_path):
    with HarnessWorkspace(tmp_path / "memcanvas.db", local_owner_id="human") as ws:
        cid = ws.canvas.create_canvas("human", "Worker").id
        provider = MemCanvasProvider(ws, tmp_path)
        args = dict(
            run_id="r42",
            prompt="Review storage",
            changed_files=["worker.py"],
            final_answer="Decision: Worker requires RocksDB.\nConstraint: Cache must flush.\npassword=hidden",
            source_tool="claude_code",
            namespace="mem://projects/worker",
        )
        updates = provider.capture_turn(canvas_id=cid, actor_id="human", **args)
        assert len(updates) == 2
        assert provider.capture_turn(canvas_id=cid, actor_id="human", **args) == []
        assert record_temporal_turn(tmp_path, captured_updates=updates, **args) == []
        with open_temporal_store(tmp_path / DB) as store:
            episodes = store.list_episodes()
            assert {ep.external_id for ep in episodes} == {"turn:r42:0", "turn:r42:1"}
            assert all(
                ep.source_tool == "claude_code" and ep.metadata["changed_files"] == ["worker.py"] for ep in episodes
            )
            assert "hidden" not in str(episodes)
            edge = HybridRetriever(store).search("RocksDB").hits[0].edge
            assert edge.predicate == "REQUIRES"
        result = HarnessMCPServer(ws).call_tool("memory_search", {"query": "RocksDB", "namespace": args["namespace"]})
        assert result["hits"][0]["edge"]["id"] == edge.id
        hits, rules = provider.recall_ambient(canvas_id=cid, prompt="RocksDB")
        assert hits[0]["node_id"] == updates[0]["node_id"]
        assert "\n\n## Bi-Temporal Memory" in rules


def test_failed_graph_does_not_block_canvas_capture_or_recall(tmp_path, caplog):
    with HarnessWorkspace(tmp_path / "memcanvas.db", local_owner_id="human") as ws:
        cid = ws.canvas.create_canvas("human", "Fallback").id
        provider = MemCanvasProvider(ws, tmp_path)
        (tmp_path / DB).write_bytes(b"not a database")
        updates = provider.capture_turn(
            canvas_id=cid,
            actor_id="human",
            run_id="r",
            prompt="Review",
            final_answer="Decision: Worker requires CosmosDB.",
        )
        hits, rules = provider.recall_ambient(canvas_id=cid, prompt="CosmosDB")
        assert hits[0]["node_id"] == updates[0]["node_id"] and "CosmosDB" in rules
        assert "Temporal memory write failed" in caplog.text
        assert "Temporal memory recall failed" in caplog.text


def test_completed_codex_turn_records_tool_and_project(desk):
    client, _ = desk
    run = wait(client, launch(desk, "basic", prompt="Remember that Gateway requires SQLite."))
    assert run["status"] == "completed"
    assert run["cost"]["coding_summary"]["memory_updates"]
    with open_temporal_store(client.app.state.memcanvas.workspace_dir / DB) as store:
        episode = store.list_episodes()[0]
        assert episode.source_tool == "codex" and episode.namespace == "mem://projects/repo"
        assert episode.external_id == f"turn:{run['id']}:0"


def test_cli_writes_only_after_verification(desk, tmp_path):
    client, _ = desk
    directory = client.app.state.memcanvas.workspace_dir
    for command, expected in (("false", 1), ("true", 0)):
        with pytest.raises(SystemExit) as exc:
            cli_main(
                [
                    "run",
                    "--workspace",
                    str(directory),
                    "--cwd",
                    str(tmp_path / "repo"),
                    "--prompt",
                    "Check the worker",
                    "--driver",
                    "claude",
                    "--driver-cmd",
                    "echo 'Decision: Worker requires Quartz.'",
                    "--capture-verified",
                    "--verify",
                    command,
                    "--json",
                ]
            )
        assert exc.value.code == expected
        assert (directory / DB).exists() == (expected == 0)
    with open_temporal_store(directory / DB) as store:
        assert [ep.source_tool for ep in store.list_episodes()] == ["claude_code"]


def test_rest_websocket_mutations_only_after_success(tmp_path, monkeypatch):
    monkeypatch.delenv("CODEX_HOME", raising=False)
    monkeypatch.delenv("CLAUDE_CONFIG_DIR", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    with TestClient(create_app(tmp_path / "ws")) as client:
        hub = client.app.state.memcanvas.hub
        cursor = hub.current_rev
        episode = client.post("/api/temporal/episodes", json={"content": "API requires Zstd."}).json()
        edge = episode["created_edges"][0]["id"]
        for action in ("invalidate", "restore"):
            client.post(f"/api/temporal/edges/{edge}/{action}", json={}).raise_for_status()
        client.post("/api/temporal/sync-sessions", json={}).raise_for_status()
        client.get("/api/temporal/snapshot").raise_for_status()
        assert client.post("/api/temporal/edges/missing/restore").status_code == 404
        events = [e for e in hub.replay(cursor) if e.event_type == "temporal.updated"]
        assert [e.payload["action"] for e in events] == ["episode", "invalidate_edge", "restore_edge", "sync_sessions"]
        with client.websocket_connect(f"/ws/events?since_rev={cursor}") as socket:
            for event in events:
                frame = socket.receive_json()
                assert frame["event_type"] == "temporal.updated" and frame["payload"] == event.payload


def test_switch_waits_for_inflight_temporal_mutation(tmp_path, monkeypatch):
    old, new = tmp_path / "old", tmp_path / "new"
    entered, resume = threading.Event(), threading.Event()
    original = TemporalMemoryStore.ingest_episode

    def paused(store, *args, **kwargs):
        entered.set()
        assert resume.wait(10)
        return original(store, *args, **kwargs)

    monkeypatch.setattr(TemporalMemoryStore, "ingest_episode", paused)
    with TestClient(create_app(old)) as client, ThreadPoolExecutor(max_workers=2) as pool:
        state = client.app.state.memcanvas
        pending = pool.submit(client.post, "/api/temporal/episodes", json={"content": "Worker requires Hazelcast."})
        try:
            assert entered.wait(5)
            acquired = state._switch_lock.acquire(blocking=False)
            if acquired:
                state._switch_lock.release()
            assert not acquired
            switched = pool.submit(state.switch_workspace, new)
        finally:
            resume.set()
        pending.result(timeout=10).raise_for_status()
        switched.result(timeout=10)
        assert state.workspace_dir == new and not (new / DB).exists()
        assert client.get("/api/temporal/snapshot").json()["episodes"] == []
        with open_temporal_store(old / DB) as store:
            assert store.list_episodes()[0].content == "Worker requires Hazelcast."
