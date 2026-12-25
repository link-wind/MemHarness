"""Tests for the LongMemEval_S benchmark suite and `/api/temporal/eval` endpoint."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from xml.etree import ElementTree

import pytest
from fastapi.testclient import TestClient
from memcanvas_server.app import create_app
from memharness_memory.temporal import (
    ExtractedFact,
    HybridRetriever,
    LocalHybridEmbedder,
    RetrievalWeights,
    TemporalMemoryStore,
    validate_temporal_database,
)
from memharness_memory.temporal.retrieval_helpers import estimate_tokens

from benchmarks.longmemeval.baselines import BASELINE_IDS, RECENCY_WINDOW_TOKENS, run_baseline, run_full_context_recency
from benchmarks.longmemeval.bitemporal_engine import run_bitemporal
from benchmarks.longmemeval.loader import (
    QuestionInput,
    map_taxonomy_axis,
    parse_longmemeval_date,
    parse_raw_items,
    stratified_sample,
)
from benchmarks.longmemeval.metrics import BaselineOutcome, score_question
from benchmarks.longmemeval.runner import run_benchmark


def _synthetic_raw_items() -> list[dict]:
    sessions = [
        [
            {"role": "user", "content": "I moved to Kyoto in January and started learning pottery.", "has_answer": False},
            {"role": "assistant", "content": "Kyoto has wonderful pottery studios!", "has_answer": False},
        ],
        [
            {"role": "user", "content": "I adopted a golden retriever named Mochi last month.", "has_answer": True},
            {"role": "assistant", "content": "Mochi sounds adorable!", "has_answer": False},
        ],
        [
            {"role": "user", "content": "My favorite database engine was PostgreSQL in March.", "has_answer": True},
            {"role": "assistant", "content": "PostgreSQL is rock solid.", "has_answer": False},
        ],
        [
            {"role": "user", "content": "Update: I switched from PostgreSQL to SQLite WAL for local apps.", "has_answer": True},
            {"role": "assistant", "content": "SQLite WAL is great for zero-Docker apps.", "has_answer": False},
        ],
        [
            {"role": "user", "content": "Yesterday I bought a Japanese espresso machine from Osaka.", "has_answer": True},
            {"role": "assistant", "content": "Enjoy brewing espresso!", "has_answer": False},
        ],
    ]
    dates = [
        "2023/01/10 (Tue) 09:00",
        "2023/02/14 (Tue) 12:30",
        "2023/03/05 (Sun) 16:45",
        "2023/06/20 (Tue) 18:10",
        "2023/07/01 (Sat) 08:15",
    ]
    sids = ["s1", "s2", "s3", "s4", "s5"]
    return [
        {
            "question_id": "q_ie",
            "question_type": "single-session-user",
            "question": "What is the name of my golden retriever?",
            "question_date": "2023/07/10 (Mon) 10:00",
            "answer": "Mochi",
            "answer_session_ids": ["s2"],
            "haystack_dates": dates,
            "haystack_session_ids": sids,
            "haystack_sessions": sessions,
        },
        {
            "question_id": "q_ku",
            "question_type": "knowledge-update",
            "question": "What is my current favorite database engine?",
            "question_date": "2023/07/10 (Mon) 10:00",
            "answer": "SQLite WAL",
            "answer_session_ids": ["s3", "s4"],
            "haystack_dates": dates,
            "haystack_session_ids": sids,
            "haystack_sessions": sessions,
        },
        {
            "question_id": "q_ms",
            "question_type": "multi-session",
            "question": "Which two Japanese cities did I mention moving to or buying espresso gear from?",
            "question_date": "2023/07/10 (Mon) 10:00",
            "answer": "Kyoto and Osaka",
            "answer_session_ids": ["s1", "s5"],
            "haystack_dates": dates,
            "haystack_session_ids": sids,
            "haystack_sessions": sessions,
        },
        {
            "question_id": "q_abs",
            "question_type": "single-session-user",
            "question": "What is the name of my pet iguana?",
            "question_date": "2023/07/10 (Mon) 10:00",
            "answer": "You did not mention an iguana.",
            "answer_session_ids": ["s2"],
            "haystack_dates": dates,
            "haystack_session_ids": sids,
            "haystack_sessions": sessions,
        },
    ]


def test_loader_date_parsing_taxonomy_and_barrier() -> None:
    assert parse_longmemeval_date("2023/05/20 (Sat) 02:21") == "2023-05-20T02:21:00Z"
    assert parse_longmemeval_date("2023/01/03 (Tue) 09:05:30") == "2023-01-03T09:05:30Z"
    assert map_taxonomy_axis("abc_abs", "multi-session") == "abstention"
    assert map_taxonomy_axis("abc", "single-session-user") == "info_extraction"
    assert map_taxonomy_axis("abc", "single-session-assistant") == "info_extraction"
    assert map_taxonomy_axis("abc", "single-session-preference") == "info_extraction"
    assert map_taxonomy_axis("abc", "multi-session") == "multi_session"
    assert map_taxonomy_axis("abc", "knowledge-update") == "knowledge_updates"
    assert map_taxonomy_axis("abc", "temporal-reasoning") == "temporal_reasoning"

    questions = parse_raw_items(_synthetic_raw_items())
    pub = questions[0].public_input()
    assert isinstance(pub, QuestionInput)
    assert not hasattr(pub, "answer")
    assert not hasattr(pub, "answer_session_ids")
    assert not hasattr(pub, "question_type")
    assert not hasattr(pub, "question_id")
    for sess in pub.haystack_sessions:
        for turn in sess:
            assert set(turn.keys()) == {"role", "content"}

    sampled = stratified_sample(questions, 2, seed=7)
    assert len(sampled) == 2
    assert len(stratified_sample(questions, 0)) == len(questions)


def test_all_baselines_respect_information_barrier_and_metrics() -> None:
    questions = parse_raw_items(_synthetic_raw_items())
    for q in questions:
        pub = q.public_input()
        for bid in BASELINE_IDS:
            out = run_baseline(bid, pub)
            assert isinstance(out, BaselineOutcome)
            assert out.context_tokens >= 0
            assert len(out.retrieved_session_ids) <= 5

    # Knowledge update NDCG@5 must reward ranking the latest gold session #1.
    s_new_first = score_question(
        "ku",
        BaselineOutcome(["s4", "s3"], 200, False, "", ""),
        ["s3", "s4"],
        ["s3", "s4"],
        ["2023-03-05T16:45:00Z", "2023-06-20T18:10:00Z"],
        "knowledge_updates",
    )
    s_old_first = score_question(
        "ku",
        BaselineOutcome(["s3", "s4"], 200, False, "", ""),
        ["s3", "s4"],
        ["s3", "s4"],
        ["2023-03-05T16:45:00Z", "2023-06-20T18:10:00Z"],
        "knowledge_updates",
    )
    assert s_new_first.ndcg_at_5 == 1.0
    assert s_old_first.ndcg_at_5 < 1.0
    assert s_new_first.latest_hit_at_1 == 1.0
    assert s_old_first.latest_hit_at_1 == 0.0

    # Mini end-to-end benchmark run across synthetic dataset.
    report = run_benchmark(questions, workers=1)
    assert report["total_questions"] == 4
    assert report["is_preview"] is False
    assert {b["id"] for b in report["baselines"]} == set(BASELINE_IDS)
    bi = next(b for b in report["baselines"] if b["id"] == "memharness_bitemporal")
    assert bi["scores"]["abstention"] == 100.0
    assert bi["scores"]["info_extraction"] == 100.0


def test_api_temporal_eval_endpoint(tmp_path: Path) -> None:
    ws_dir = tmp_path / "ws"
    questions = parse_raw_items(_synthetic_raw_items())
    report = run_benchmark(questions, workers=1)
    eval_dir = ws_dir / "eval"
    eval_dir.mkdir(parents=True)
    (eval_dir / "longmemeval_s.json").write_text(json.dumps(report), encoding="utf-8")

    app = create_app(ws_dir)
    with TestClient(app) as client:
        resp = client.get("/api/temporal/eval")
        assert resp.status_code == 200
        body = resp.json()
        assert body["is_preview"] is False
        assert body["total_questions"] == 4
        assert len(body["baselines"]) == 4
        assert {b["id"] for b in body["baselines"]} == set(BASELINE_IDS)


def test_bitemporal_uses_live_store_and_only_public_turns(monkeypatch):
    ingest = TemporalMemoryStore.ingest_episodes_batch
    search = HybridRetriever.search_sessions
    embedder = LocalHybridEmbedder()
    questions = parse_raw_items(_synthetic_raw_items())
    calls = []

    def spy_ingest(store, items, **kwargs):
        assert store.db_path == ":memory:" and store.embedder is embedder
        assert len(items) == 10
        assert all(set(i["metadata"]) == {"role", "session_id"} for i in items)
        calls.append(store)
        return ingest(store, items, **kwargs)

    def spy_search(retriever, query, **kwargs):
        store = calls[-1]
        assert retriever.store is store
        assert store.conn.execute("SELECT count(*) FROM episode_fts").fetchone()[0] == 10
        assert store.conn.execute("SELECT count(*) FROM fact_fts").fetchone()[0] > 0
        assert kwargs == {"as_of": f"{questions[0].question_date[:10]}T23:59:59Z", "budget_tokens": 1500, "top_k": 5}
        result = search(retriever, query, **kwargs)
        calls.append(result)
        return result

    monkeypatch.setattr(TemporalMemoryStore, "ingest_episodes_batch", spy_ingest)
    monkeypatch.setattr(HybridRetriever, "search_sessions", spy_search)
    outcomes = [run_bitemporal(q.public_input(), embedder) for q in questions]
    assert len(calls) == 8
    for out, result in zip(outcomes, calls[1::2], strict=True):
        assert out == BaselineOutcome(result.retrieved_session_ids, result.used_tokens, result.abstention,
                                      result.top_snippet, result.detail)
    ie, ku, ms, absent = outcomes
    assert ie.retrieved_session_ids[0] == "s2" and "Mochi" in ie.top_snippet
    assert ku.retrieved_session_ids[:2] == ["s4", "s3"]
    assert {"s1", "s5"} <= set(ms.retrieved_session_ids)
    assert absent.abstained and absent.retrieved_session_ids == []


@pytest.mark.parametrize("size", [10000, 18000])
def test_recency_cost_is_actual_window(size):
    raw = _synthetic_raw_items()[0]
    raw["haystack_sessions"] = [[{"role": "user", "content": "x " * (size // 2)}] for _ in range(5)]
    question = parse_raw_items([raw])[0]
    out = run_full_context_recency(question.public_input())
    assert out.retrieved_session_ids == ["s5"]
    assert out.context_tokens == out.window_tokens == min(RECENCY_WINDOW_TOKENS, estimate_tokens("user: " + "x " * (size // 2)))
    report = run_benchmark([question], workers=1)
    window = report["baselines"][0]
    assert report["avg_full_haystack_tokens"] > window["avg_context_tokens"] == out.context_tokens
    assert window["label"] == {"zh": "最近窗口 (4k)", "en": "Recency Window (4k)"}
    assert "retrieval/abstention" in report["metric_definitions"]["overall_accuracy"]


def test_batch_atomicity_indexing_and_temporal_visibility():
    with TemporalMemoryStore(":memory:") as store:
        items = [
            {"content": "User moved to Kyoto.", "event_time": "2023-06-10", "metadata": {"session_id": "new"}},
            {"content": "User lives in Tokyo.", "event_time": "2023-05-20", "external_id": "tokyo"},
        ]
        with pytest.raises(TypeError):
            store.ingest_episodes_batch([*items, {"content": "bad", "metadata": {"bad": object()}}])
        for table in ("episodes", "episode_fts", "fact_edges", "entities", "fact_fts"):
            assert store.conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == 0
        sql = []
        store.conn.set_trace_callback(sql.append)
        batch = store.ingest_episodes_batch(items)
        assert sql.count("BEGIN IMMEDIATE") == sql.count("COMMIT") == 1
        assert len(batch["invalidated_edge_ids"]) == 1
        assert store.ingest_episodes_batch(items[1:])["deduplicated"] == 1
        assert store.conn.execute("SELECT count(embedding) FROM episodes").fetchone()[0] == 2
        assert store.conn.execute("SELECT count(*) FROM episode_fts").fetchone()[0] == 2
        assert store.conn.execute("SELECT date_anchor FROM episode_fts WHERE episode_fts MATCH 'Tokyo'").fetchone()[0] == "2023 May Saturday Sat 2023-05-20"
        retriever = HybridRetriever(store)
        old = retriever.search_sessions("Where does user live?", as_of="2023-05-31")
        assert old.retrieved_session_ids == [batch["episodes"][1].id]
        assert "Kyoto" not in old.context_packet
        latest = retriever.search_sessions("Where does user live now?", as_of="2023-07-01")
        assert latest.retrieved_session_ids == ["new"] and "Tokyo" not in latest.context_packet
        assert retriever.search("Kyoto", as_of="2023-05-31").abstention
        assert retriever.search_sessions("Tokyo", as_of="2023-07-01").abstention


def test_session_graph_and_episode_only_evidence():
    with TemporalMemoryStore(":memory:") as store:
        links = [("Alice", "Orchid"), ("Orchid", "Juniper"), ("Juniper", "Quartz")]
        store.ingest_episodes_batch([
            {"content": "Imported.", "metadata": {"session_id": src}, "event_time": "2023-05-01",
             "facts": [ExtractedFact(src, "module", dst, "module", "USES", f"{src} uses {dst}.")]}
            for src, dst in links
        ])
        retriever = HybridRetriever(store)
        facts = retriever.search("Alice")
        assert any(h.edge.target_name == "Quartz" and h.hop_distance == 2 for h in facts.hits)
        result = retriever.search_sessions("Alice")
        assert "Juniper" in result.retrieved_session_ids and "Quartz" in result.context_packet
        assert "Juniper" not in retriever.search_sessions("Alice", weights=RetrievalWeights(graph=0)).retrieved_session_ids
        store.ingest_episodes_batch([
            {"content": "Nimbus <kite> & balloons", "event_time": f"2023-{month}-01", "namespace": "mem://log",
             "metadata": {"session_id": month, "role": "user"}}
            for month in ("05", "05", "06", "07")
        ], extract_facts=False)
        scoped = retriever.search_sessions("Nimbus in May", as_of="2023-06-15", namespace="mem://log")
        assert scoped.retrieved_session_ids == ["05", "06"]
        assert len(ElementTree.fromstring(scoped.context_packet)) == 2
        assert scoped.used_tokens == estimate_tokens(scoped.context_packet) <= 1500
        assert retriever.search_sessions("Nimbus", budget_tokens=8).used_tokens <= 8
        assert retriever.search_sessions("Nimbus", namespace="mem://other").abstention
        assert retriever.search_sessions("Nimbus iguana").abstention
        assert retriever.search_sessions("Compare Nimbus and Atlantis").abstention


def test_legacy_read_only_and_idempotent_writable_migration(tmp_path):
    path = tmp_path / "temporal_memory.db"
    with TemporalMemoryStore(path) as store:
        store.ingest_episode("Alice uses Quartz.", event_time="2023-05-20")
        store.conn.execute("DROP TABLE episode_fts")
        store.conn.execute("ALTER TABLE episodes DROP COLUMN embedding")
    validate_temporal_database(path)
    with TemporalMemoryStore(path, read_only=True) as store:
        assert HybridRetriever(store).search("Quartz").hits
        assert HybridRetriever(store).search_sessions("Quartz").retrieved_session_ids
        with pytest.raises(sqlite3.OperationalError, match="no such table"):
            store.conn.execute("SELECT * FROM episode_fts")
    for _ in range(2):
        with TemporalMemoryStore(path) as store:
            assert store.conn.execute("SELECT count(*) FROM episode_fts WHERE episode_fts MATCH 'Quartz'").fetchone()[0] == 1
            assert store.conn.execute("SELECT embedding FROM episodes").fetchone()[0] is None
        validate_temporal_database(path)


def test_live_episode_vectors_role_weighting_and_source_time():
    with TemporalMemoryStore(":memory:") as store:
        for role in ("assistant", "user"):
            store.ingest_episode("Opal pendant", event_time="2023-01-01", facts=[],
                                 metadata={"role": role, "session_id": role})
        retriever = HybridRetriever(store)
        lexical = RetrievalWeights(vector=0, graph=0)
        assert retriever.search_sessions("Opal", weights=lexical).retrieved_session_ids == ["user", "assistant"]
        vector = RetrievalWeights(bm25=0, graph=0)
        assert len(retriever.search_sessions("Opal pendant", weights=vector).retrieved_session_ids) == 2
        store.conn.execute("UPDATE episodes SET embedding = NULL")
        assert retriever.search_sessions("Opal pendant", weights=vector).abstention
        store.ingest_episode("Future", event_time="2023-09-01", facts=[
            ExtractedFact("Ruby", "module", "Garnet", "tool", "USES", "Ruby uses Garnet.", valid_at="2023-01-01")
        ])
        assert not store.snapshot_as_of("2023-03-01")["active_edges"]
        assert retriever.search("Garnet", as_of="2023-03-01").abstention
        assert retriever.search_sessions("Garnet", as_of="2023-03-01").abstention


def test_same_day_visibility_and_weekday_ordering_grounding():
    embedder = LocalHybridEmbedder()
    raw = _synthetic_raw_items()[0]
    raw["question"] = "What did I buy last Saturday? List events in chronological order from earliest to latest."
    raw["question_date"] = "2023/07/01 (Sat) 06:00"
    raw["haystack_dates"] = [*raw["haystack_dates"], "2023/07/02 (Sun) 09:00"]
    raw["haystack_session_ids"] = [*raw["haystack_session_ids"], "s_future"]
    raw["haystack_sessions"] = [
        *raw["haystack_sessions"],
        [{"role": "user", "content": "I bought an espresso grinder from Sapporo on Sunday."}],
    ]
    q = parse_raw_items([raw])[0]
    out = run_bitemporal(q.public_input(), embedder)
    assert not out.abstained
    assert "s5" in out.retrieved_session_ids
    assert "s_future" not in out.retrieved_session_ids
