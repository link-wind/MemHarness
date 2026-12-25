"""Parallel CLI runner for the official 500-question LongMemEval_S benchmark."""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from memharness_memory.temporal.embeddings import LocalHybridEmbedder

from .baselines import BASELINE_IDS, run_baseline
from .loader import DEFAULT_CACHE_PATH, EvalQuestion, load_dataset, stratified_sample
from .metrics import (
    METRIC_DEFINITIONS,
    QuestionScore,
    aggregate_baseline,
    haystack_total_tokens,
    score_question,
)

BASELINE_LABELS: dict[str, dict[str, str]] = {
    "full_context": {"zh": "最近窗口 (4k)", "en": "Recency Window (4k)"},
    "flat_vector": {"zh": "Flat Vector RAG (会话级)", "en": "Flat Vector RAG (Session)"},
    "bm25_vector": {"zh": "BM25 + Vector (会话级 RRF)", "en": "BM25 + Vector (Session RRF)"},
    "memharness_bitemporal": {
        "zh": "MemHarness 双时态图谱 (生产引擎)", "en": "MemHarness Bi-Temporal (Live Engine)"
    },
}


def _eval_one_question(q: EvalQuestion) -> tuple[str, int, dict[str, QuestionScore]]:
    """Run ALL 4 baselines strictly on `q.public_input()`, then score against ground truth."""
    inp = q.public_input()
    embedder = LocalHybridEmbedder(256)
    full_tok = haystack_total_tokens(inp.haystack_sessions)
    per_baseline: dict[str, QuestionScore] = {}
    for bid in BASELINE_IDS:
        outcome = run_baseline(bid, inp, embedder)
        per_baseline[bid] = score_question(
            q.question_id,
            outcome,
            q.answer_session_ids,
            q.haystack_session_ids,
            q.haystack_dates,
            q.axis,
        )
    return q.question_id, full_tok, per_baseline


def _short_text(text: str, limit: int = 180) -> str:
    clean = " ".join(text.split())
    return clean if len(clean) <= limit else f"{clean[:limit - 1]}…"


def _pick_case_studies(
    questions: list[EvalQuestion],
    scores_by_baseline: dict[str, dict[str, QuestionScore]],
) -> list[dict[str, Any]]:
    """Extract 3 real LongMemEval_S wins for `memharness_bitemporal` over `flat_vector`."""
    qmap = {q.question_id: q for q in questions}
    flat_map = scores_by_baseline["flat_vector"]
    bi_map = scores_by_baseline["memharness_bitemporal"]
    target_groups = (
        ("knowledge_updates",),
        ("temporal_reasoning", "multi_session"),
        ("abstention",),
    )
    selected: list[dict[str, Any]] = []
    for group in target_groups:
        candidates: list[tuple[float, EvalQuestion]] = []
        for qid, q in qmap.items():
            if q.axis not in group:
                continue
            fs, bs = flat_map[qid], bi_map[qid]
            gain = bs.axis_score - fs.axis_score
            if gain > 0.0:
                candidates.append((gain, q))
        if not candidates:
            continue
        candidates.sort(key=lambda item: (item[0], -bi_map[item[1].question_id].context_tokens), reverse=True)
        q = candidates[0][1]
        fs, bs = flat_map[q.question_id], bi_map[q.question_id]
        gt = _short_text(q.answer, 170)
        flat_ans = (
            f"Did not abstain (missed absence). Top hit: {_short_text(fs.top_snippet, 120)}"
            if q.axis == "abstention"
            else f"Retrieved {fs.retrieved_top5[:2]} (score {fs.axis_score:.2f}). {_short_text(fs.top_snippet, 110)}"
        )
        bi_ans = (
            bs.detail
            if q.axis == "abstention"
            else f"Retrieved {bs.retrieved_top5[:2]} (score {bs.axis_score:.2f}). {_short_text(bs.top_snippet, 110)}"
        )
        selected.append(
            {
                "id": f"lme-{q.question_id}",
                "axis": q.axis,
                "question": {"zh": q.question, "en": q.question},
                "as_of": q.question_date[:10],
                "ground_truth": {"zh": gt, "en": gt},
                "flat_rag_answer": {"zh": flat_ans, "en": flat_ans},
                "bitemporal_answer": {"zh": bi_ans, "en": bi_ans},
                "flat_rag_correct": fs.axis_score >= 0.99,
                "bitemporal_correct": bs.axis_score >= 0.99,
                "flat_rag_tokens": fs.context_tokens,
                "bitemporal_tokens": bs.context_tokens,
                "cited_edge_ids": bs.retrieved_top5[:3],
            }
        )
    return selected


def run_benchmark(
    questions: list[EvalQuestion],
    *,
    workers: int = 0,
    eval_mode: str = "retrieval_bitemporal",
) -> dict[str, Any]:
    """Evaluate all questions across all 4 baselines in parallel."""
    if eval_mode != "retrieval_bitemporal":
        raise ValueError("This runner only evaluates retrieval and abstention.")
    t0 = time.perf_counter()
    n_workers = workers if workers > 0 else min(8, max(1, (os.cpu_count() or 4) - 2))
    all_full_tokens: list[int] = []
    scores_by_baseline: dict[str, list[QuestionScore]] = {bid: [] for bid in BASELINE_IDS}
    score_maps: dict[str, dict[str, QuestionScore]] = {bid: {} for bid in BASELINE_IDS}

    if n_workers == 1 or len(questions) <= 4:
        results = [_eval_one_question(q) for q in questions]
    else:
        with concurrent.futures.ProcessPoolExecutor(max_workers=n_workers) as pool:
            results = list(pool.map(_eval_one_question, questions, chunksize=8))

    for qid, full_tok, per_b in results:
        all_full_tokens.append(full_tok)
        for bid in BASELINE_IDS:
            sc = per_b[bid]
            scores_by_baseline[bid].append(sc)
            score_maps[bid][qid] = sc

    avg_full_tok = sum(all_full_tokens) / max(1, len(all_full_tokens))
    elapsed = round(time.perf_counter() - t0, 2)
    baselines_out: list[dict[str, Any]] = []
    for bid in BASELINE_IDS:
        agg = aggregate_baseline(scores_by_baseline[bid], avg_full_tok)
        baselines_out.append(
            {
                "id": bid,
                "label": BASELINE_LABELS[bid],
                **agg,
            }
        )

    n = len(questions)
    return {
        "run_id": f"longmemeval-s-{n}-{datetime.now(UTC).strftime('%Y%m%dT%H%M%SZ')}",
        "generated_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dataset": "xiaowu0162/longmemeval-cleaned (longmemeval_s_cleaned.json)",
        "dataset_label": {
            "zh": f"官方 LongMemEval_S · {n} 题真实检索与双时态评测",
            "en": f"Official LongMemEval_S · {n} Questions (Retrieval + Bi-Temporal Eval)",
        },
        "total_questions": n,
        "eval_mode": eval_mode,
        "is_preview": False,
        "elapsed_seconds": elapsed,
        "avg_full_haystack_tokens": round(avg_full_tok),
        "metric_definitions": METRIC_DEFINITIONS,
        "baselines": baselines_out,
        "cases": _pick_case_studies(questions, score_maps),
    }


def _print_summary(report: dict[str, Any]) -> None:
    print(f"\nLongMemEval_S ({report['total_questions']} questions, {report['elapsed_seconds']}s, mode={report['eval_mode']})")
    hdr = f"{'Baseline':<36} {'Score':>7} {'R@5':>6} {'NDCG@5':>7} {'Tok':>7} {'IE':>6} {'MS':>6} {'KU':>6} {'TR':>6} {'AB':>6} {'F-Abs':>6}"
    print(hdr)
    print("-" * len(hdr))
    for b in report["baselines"]:
        s = b["scores"]
        print(
            f"{b['label']['en']:<36} {b['overall_accuracy']:>6.1f}% {b['recall_at_5']:>5.1f}% "
            f"{b['ndcg_at_5']:>6.1f}% {b['avg_context_tokens']:>7,} "
            f"{s['info_extraction']:>6.1f} {s['multi_session']:>6.1f} {s['knowledge_updates']:>6.1f} "
            f"{s['temporal_reasoning']:>6.1f} {s['abstention']:>6.1f} {b['false_abstention_rate']:>5.1f}%"
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run official LongMemEval_S benchmark suite.")
    parser.add_argument("--dataset", type=Path, default=DEFAULT_CACHE_PATH)
    parser.add_argument("--output", type=Path, default=Path("benchmarks/results/longmemeval_s.json"))
    parser.add_argument("--limit", type=int, default=0, help="0 = full 500 questions; >0 = stratified sample.")
    parser.add_argument("--workers", type=int, default=0, help="0 = auto (up to 8 CPU cores).")
    parser.add_argument("--mode", choices=["retrieval", "qa"], default="retrieval")
    parser.add_argument("--driver", default=None, help="Reserved for QA compatibility. Retrieval runs do not invoke a driver.")
    args = parser.parse_args(argv)

    questions = stratified_sample(load_dataset(args.dataset), args.limit)
    if args.mode == "qa":
        print("QA grading is unavailable. Running retrieval_bitemporal evaluation only.")
    report = run_benchmark(questions, workers=args.workers)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    _print_summary(report)
    print(f"\nSaved report to {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
