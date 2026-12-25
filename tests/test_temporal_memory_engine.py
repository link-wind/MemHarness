"""Comprehensive tests for the zero-Docker bi-temporal knowledge graph & hybrid retriever."""

from __future__ import annotations

from pathlib import Path

import pytest
from memharness_memory.temporal import (
    ExtractedFact,
    HybridRetriever,
    LLMFactExtractor,
    LocalHybridEmbedder,
    RetrievalWeights,
    RuleFactExtractor,
    TemporalMemoryStore,
    cosine_similarity,
    resolve_or_create_entity,
    resolve_relative_time,
    segment_for_fts,
)


def _open_store(tmp_path: Path) -> TemporalMemoryStore:
    return TemporalMemoryStore(tmp_path / "temporal.sqlite3")


def test_bitemporal_location_update_and_time_travel(tmp_path: Path) -> None:
    with _open_store(tmp_path) as store:
        ep1 = store.ingest_episode(
            "User lives in Beijing.",
            source_tool="claude_code",
            namespace="mem://user/profile",
            event_time="2026-01-10T09:00:00Z",
        )
        ep2 = store.ingest_episode(
            "User moved to Shanghai.",
            source_tool="codex",
            namespace="mem://user/profile",
            event_time="2026-06-01T10:00:00Z",
        )

        old_edge = ep1["created_edges"][0]
        new_edge = ep2["created_edges"][0]
        assert old_edge.predicate == "LIVES_IN"
        assert old_edge.target_name == "Beijing"
        assert new_edge.predicate == "LIVES_IN"
        assert new_edge.target_name == "Shanghai"
        assert ep2["invalidated_edge_ids"] == [old_edge.id]

        # Snapshot before the move: Beijing active, Shanghai hidden as future fact.
        feb = store.snapshot_as_of("2026-02-15T00:00:00Z")
        assert [e.target_name for e in feb["active_edges"]] == ["Beijing"]
        assert feb["invalidated_edges"] == []

        # Snapshot after the move: Shanghai active, Beijing softly invalidated with superseded_by.
        dec = store.snapshot_as_of("2026-12-01T00:00:00Z")
        assert [e.target_name for e in dec["active_edges"]] == ["Shanghai"]
        assert len(dec["invalidated_edges"]) == 1
        assert dec["invalidated_edges"][0].id == old_edge.id
        assert dec["invalidated_edges"][0].superseded_by == new_edge.id
        assert dec["invalidated_edges"][0].invalid_at == "2026-06-01T10:00:00Z"
        assert dec["invalidated_edges"][0].expired_at is not None

        retriever = HybridRetriever(store)
        hist = retriever.search("Where does user live?", as_of="2026-02-15")
        assert not hist.abstention
        assert hist.hits[0].edge.target_name == "Beijing"
        assert any(
            item.edge.id == new_edge.id and item.filtered_reason == "not_yet_valid_as_of"
            for item in hist.filtered_out
        )
        assert "Beijing" in hist.context_packet
        assert "Shanghai" not in hist.context_packet

        curr = retriever.search("Where does user live?", as_of="2026-12-01")
        assert not curr.abstention
        assert curr.hits[0].edge.target_name == "Shanghai"
        assert any(
            item.edge.id == old_edge.id and item.filtered_reason == "invalidated_as_of"
            for item in curr.filtered_out
        )
        assert "Shanghai" in curr.context_packet
        assert "Beijing" not in curr.context_packet


def test_architecture_decision_conflict_audit_trail(tmp_path: Path) -> None:
    with _open_store(tmp_path) as store:
        ep1 = store.ingest_episode(
            "MemHarness uses URL query token for auth.",
            source_tool="claude_code",
            namespace="mem://projects/memharness/auth",
            event_time="2026-03-01",
            facts=[
                ExtractedFact(
                    source_name="MemHarness",
                    source_kind="project",
                    target_name="Auth Gateway",
                    target_kind="module",
                    predicate="USES_AUTH",
                    fact_text="MemHarness authenticates with URL query token.",
                    valid_at="2026-03-01",
                    exclusive_predicate=True,
                )
            ],
        )
        ep2 = store.ingest_episode(
            "MemHarness switched from URL query token to WebSocket first-frame JSON auth.",
            source_tool="codex",
            namespace="mem://projects/memharness/auth",
            event_time="2026-08-15",
            facts=[
                ExtractedFact(
                    source_name="MemHarness",
                    source_kind="project",
                    target_name="Auth Gateway",
                    target_kind="module",
                    predicate="USES_AUTH",
                    fact_text="MemHarness authenticates with WebSocket first-frame JSON auth.",
                    valid_at="2026-08-15",
                    exclusive_predicate=True,
                )
            ],
        )

        old_id = ep1["created_edges"][0].id
        new_id = ep2["created_edges"][0].id
        assert ep2["invalidated_edge_ids"] == [old_id]

        conflicts = store.list_conflicts()
        assert len(conflicts) == 1
        audit = conflicts[0]
        assert audit.old_edge.id == old_id
        assert audit.new_edge.id == new_id
        assert audit.old_edge.superseded_by == new_id
        assert audit.source_tool == "codex"
        assert audit.episode_id == ep2["episode"].id

        # Also test RuleFactExtractor switch extraction end-to-end.
        extracted = RuleFactExtractor().extract(
            "MemHarness switched from URL query token to WebSocket first-frame JSON auth.",
            namespace="mem://projects/memharness/auth",
            event_time="2026-08-15T00:00:00Z",
        )
        assert len(extracted) == 1
        assert extracted[0].exclusive_predicate is True
        assert extracted[0].predicate == "USES"
        assert "WebSocket first-frame JSON auth" in extracted[0].target_name


def test_multi_session_two_hop_graph_retrieval(tmp_path: Path) -> None:
    with _open_store(tmp_path) as store:
        store.ingest_episode(
            "Alice works on Auth Gateway.",
            source_tool="claude_code",
            namespace="mem://projects/memharness/team",
            event_time="2026-04-01",
            facts=[
                ExtractedFact("Alice", "user", "Auth Gateway", "module", "WORKS_ON", "Alice works on Auth Gateway."),
            ],
        )
        store.ingest_episode(
            "Auth Gateway uses First-Frame WS Auth.",
            source_tool="cursor",
            namespace="mem://projects/memharness/auth",
            event_time="2026-04-05",
            facts=[
                ExtractedFact("Auth Gateway", "module", "First-Frame WS Auth", "decision", "USES", "Auth Gateway uses First-Frame WS Auth."),
            ],
        )
        store.ingest_episode(
            "First-Frame WS Auth requires Ed25519 Nonce challenge.",
            source_tool="codex",
            namespace="mem://projects/memharness/security",
            event_time="2026-04-10",
            facts=[
                ExtractedFact(
                    "First-Frame WS Auth",
                    "decision",
                    "Ed25519 Nonce",
                    "decision",
                    "REQUIRES",
                    "First-Frame WS Auth requires Ed25519 Nonce challenge.",
                ),
            ],
        )

        retriever = HybridRetriever(store)
        res = retriever.search("Alice", as_of="2026-12-01", top_k=10)
        assert not res.abstention
        hit_facts = {item.edge.target_name: item for item in res.hits}
        assert "Auth Gateway" in hit_facts
        assert "First-Frame WS Auth" in hit_facts
        assert hit_facts["First-Frame WS Auth"].graph_score > 0.0
        assert hit_facts["First-Frame WS Auth"].hop_distance == 1
        assert "Ed25519 Nonce" in hit_facts
        assert hit_facts["Ed25519 Nonce"].graph_score > 0.0
        assert hit_facts["Ed25519 Nonce"].hop_distance == 2

        # Disabling graph channel removes the pure 2-hop Ed25519 Nonce link.
        no_graph = retriever.search(
            "Alice",
            as_of="2026-12-01",
            weights=RetrievalWeights(bm25=1.0, vector=1.0, graph=0.0),
        )
        assert "Ed25519 Nonce" not in {item.edge.target_name for item in no_graph.hits}


def test_bilingual_chinese_and_english_retrieval(tmp_path: Path) -> None:
    assert "北京" in segment_for_fts("用户搬到北京")
    assert "上海" in segment_for_fts("用户搬到上海")

    embedder = LocalHybridEmbedder(dim=256)
    sim_zh = cosine_similarity(embedder.embed("双时态图谱检索"), embedder.embed("双时态知识图谱"))
    sim_unrelated = cosine_similarity(embedder.embed("双时态图谱检索"), embedder.embed("火星液氦沸点"))
    assert sim_zh > sim_unrelated

    with _open_store(tmp_path) as store:
        store.ingest_episode(
            "我昨天住在杭州。",
            source_tool="t3_code",
            namespace="mem://user/zh",
            event_time="2026-05-10T12:00:00Z",
        )
        store.ingest_episode(
            "MemHarness 放弃 旧版查询令牌 改用 首帧握手鉴权。",
            source_tool="codex",
            namespace="mem://projects/memharness/auth",
            event_time="2026-06-01T12:00:00Z",
        )
        store.ingest_episode(
            "MemHarness uses SQLite WAL for offline desktop persistence.",
            source_tool="claude_code",
            namespace="mem://projects/memharness/storage",
            event_time="2026-06-02T12:00:00Z",
        )

        retriever = HybridRetriever(store)
        zh_loc = retriever.search("我住在杭州吗", as_of="2026-12-01")
        assert not zh_loc.abstention
        assert zh_loc.hits[0].edge.target_name == "杭州"
        assert zh_loc.hits[0].edge.valid_at.startswith("2026-05-09")

        zh_auth = retriever.search("首帧握手鉴权", as_of="2026-12-01")
        assert not zh_auth.abstention
        assert "首帧握手鉴权" in zh_auth.hits[0].edge.fact_text

        en_wal = retriever.search("SQLite WAL offline persistence", as_of="2026-12-01")
        assert not en_wal.abstention
        assert "SQLite WAL" in en_wal.hits[0].edge.fact_text


def test_abstention_guard_on_unrelated_query(tmp_path: Path) -> None:
    with _open_store(tmp_path) as store:
        store.ingest_episode(
            "User lives in Shanghai.",
            source_tool="manual",
            namespace="mem://user/profile",
            event_time="2026-06-01",
        )
        store.ingest_episode(
            "MemHarness uses SQLite FTS5 for BM25 lexical search.",
            source_tool="claude_code",
            namespace="mem://projects/memharness/retrieval",
            event_time="2026-06-02",
        )

        retriever = HybridRetriever(store)
        res = retriever.search(
            "What is the boiling point of liquid helium on Mars?",
            as_of="2026-12-01",
        )
        assert res.abstention is True
        assert res.abstention_reason is not None
        assert res.hits == []
        assert res.used_tokens == 0
        assert 'abstention="true"' in res.context_packet


def test_idempotent_ingestion_alias_resolution_invalidation_and_namespaces(tmp_path: Path) -> None:
    with _open_store(tmp_path) as store:
        first = store.ingest_episode(
            "User prefers TypeScript.",
            source_tool="cursor",
            namespace="mem://user/prefs",
            event_time="2026-05-01",
            external_id="cursor-session-001",
        )
        second = store.ingest_episode(
            "User prefers TypeScript (duplicate replay).",
            source_tool="cursor",
            namespace="mem://user/prefs",
            event_time="2026-05-01",
            external_id="cursor-session-001",
        )
        assert first["deduplicated"] is False
        assert second["deduplicated"] is True
        assert second["episode"].id == first["episode"].id
        assert len(store.list_episodes()) == 1

        # Entity alias resolution merges identical canonical key and alias strings.
        e1 = resolve_or_create_entity(store.conn, "Auth-Gateway", "module", store.embedder, "2026-05-01T00:00:00Z")
        e2 = resolve_or_create_entity(store.conn, "auth gateway", "module", store.embedder, "2026-05-02T00:00:00Z")
        assert e1.id == e2.id
        store.conn.execute(
            "UPDATE entities SET aliases_json = ? WHERE id = ?",
            ('["Auth-Gateway", "WS Auth Service"]', e1.id),
        )
        e3 = resolve_or_create_entity(store.conn, "ws auth service", "module", store.embedder, "2026-05-03T00:00:00Z")
        assert e3.id == e1.id

        # Manual soft invalidation and restoration.
        edge_id = first["created_edges"][0].id
        inv = store.soft_invalidate_edge(edge_id, reason="user changed preference")
        assert inv.invalid_at is not None
        assert inv.expired_at is not None
        restored = store.restore_edge(edge_id)
        assert restored.invalid_at is None
        assert restored.expired_at is None

        # Deep namespace hierarchy aggregation.
        store.ingest_episode(
            "MemHarness uses FastAPI for local API.",
            source_tool="claude_code",
            namespace="mem://projects/memharness/api",
            event_time="2026-05-05",
        )
        store.ingest_episode(
            "MemHarness uses React for desktop canvas.",
            source_tool="codex",
            namespace="mem://projects/memharness/ui",
            event_time="2026-05-06",
        )
        ns_tree = store.list_namespaces()
        by_uri = {node.uri: node for node in ns_tree}
        assert "mem://projects" in by_uri
        assert by_uri["mem://projects"].count == 2
        mh_node = by_uri["mem://projects"].children[0]
        assert mh_node.uri == "mem://projects/memharness"
        assert {c.uri for c in mh_node.children} == {
            "mem://projects/memharness/api",
            "mem://projects/memharness/ui",
        }

        # Tool sync state upsert & timeline.
        store.record_tool_sync("claude_code", "connected", 12, "~/.claude/projects")
        store.record_tool_sync("claude_code", "connected", 15, "~/.claude/projects")
        states = store.list_tool_sync_states()
        assert len(states) == 1
        assert states[0].episode_count == 15

        timeline = store.entity_timeline("MemHarness")
        assert len(timeline["edges"]) == 2
        assert timeline["edges"][0].valid_at <= timeline["edges"][1].valid_at


def test_relative_time_infer_as_of_budget_and_llm_fallback(tmp_path: Path) -> None:
    ref = "2026-05-15T12:00:00Z"
    assert resolve_relative_time("moved yesterday", ref).startswith("2026-05-14")
    assert resolve_relative_time("3 days ago", ref).startswith("2026-05-12")
    assert resolve_relative_time("2 weeks ago", ref).startswith("2026-05-01")
    assert resolve_relative_time("上个月", ref).startswith("2026-04-15")
    assert resolve_relative_time("2026-03-08 meeting", ref).startswith("2026-03-08")
    # Extreme historical spans or invalid calendar dates must never overflow/crash.
    assert resolve_relative_time("Dinosaurs lived 65000000 years ago", ref) == ref
    assert resolve_relative_time("999999999 days ago", ref) == ref
    assert resolve_relative_time("2026年2月30日 meeting", ref) == ref

    # LLM extractor handles fenced JSON and falls back cleanly on malformed output.
    good_llm = LLMFactExtractor(
        lambda _p: '```json\n[{"source_name":"Bob","source_kind":"user","target_name":"Rust","target_kind":"tool","predicate":"PREFERS","fact_text":"Bob prefers Rust.","valid_at":"2026-04-01","confidence":0.95,"exclusive_predicate":false}]\n```'
    )
    facts = good_llm.extract("Bob prefers Rust.", namespace="mem://team", event_time=ref)
    assert len(facts) == 1 and facts[0].source_name == "Bob" and facts[0].target_name == "Rust"

    bad_llm = LLMFactExtractor(lambda _p: "{not valid json!!!")
    fallback_facts = bad_llm.extract("User moved to Tokyo.", namespace="mem://user", event_time=ref)
    assert len(fallback_facts) == 1 and fallback_facts[0].target_name == "Tokyo"

    with _open_store(tmp_path) as store:
        topics = [
            ("SQLite WAL Storage", "USES_STORAGE", "MemHarness uses SQLite WAL Storage for crash-safe offline indexing."),
            ("FTS5 BM25 Engine", "USES_LEXICAL", "MemHarness uses FTS5 BM25 Engine for bilingual Chinese English indexing."),
            ("Hash Vector Embedder", "USES_VECTOR", "MemHarness uses Hash Vector Embedder for zero-Docker semantic indexing."),
            ("Graph Hop Expander", "USES_GRAPH", "MemHarness uses Graph Hop Expander for multi-session hop indexing."),
            ("RRF Fusion Ranker", "USES_RANKER", "MemHarness uses RRF Fusion Ranker for weighted hybrid score indexing."),
        ]
        for idx, (target, pred, desc) in enumerate(topics):
            store.ingest_episode(
                desc,
                source_tool="claude_code",
                namespace="mem://projects/memharness",
                event_time=f"2026-05-0{idx + 1}",
                facts=[ExtractedFact("MemHarness", "project", target, "module", pred, desc)],
            )
        retriever = HybridRetriever(store)
        assert retriever.infer_as_of("Where did I live in 2026-03?", None) == "2026-03-31T23:59:59Z"
        assert retriever.infer_as_of("Before 2026-05-12", None) == "2026-05-11T23:59:59Z"
        assert retriever.infer_as_of("2026年3月之前", None) == "2026-03-01T00:00:00Z"

        budgeted = retriever.search("MemHarness indexing", as_of="2026-12-01", budget_tokens=60)
        assert not budgeted.abstention
        assert budgeted.used_tokens <= 60
        assert any(item.filtered_reason == "over_budget" for item in budgeted.filtered_out)


@pytest.mark.parametrize("bad_dim", [0, -16])
def test_local_embedder_rejects_non_positive_dim(bad_dim: int) -> None:
    with pytest.raises(ValueError):
        LocalHybridEmbedder(dim=bad_dim)
