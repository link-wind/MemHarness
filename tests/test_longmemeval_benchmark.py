"""Tests for the LongMemEval_S benchmark suite and `/api/temporal/eval` endpoint."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient
from memcanvas_server.app import create_app

from benchmarks.longmemeval.baselines import BASELINE_IDS, run_baseline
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
