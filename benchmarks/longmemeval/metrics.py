"""Objective scoring and aggregation metrics for LongMemEval_S retrieval & abstention."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from memharness_memory.temporal.retrieval_helpers import estimate_tokens

AXES = (
    "info_extraction",
    "multi_session",
    "knowledge_updates",
    "temporal_reasoning",
    "abstention",
)

METRIC_DEFINITIONS: dict[str, str] = {
    "info_extraction": "Mean Recall@5 over single-session user/assistant/preference questions",
    "multi_session": "Mean All-Recall@5 (1.0 iff ALL gold sessions appear in top-5)",
    "knowledge_updates": "Mean latest-weighted NDCG@5 (latest gold session relevance=2, older=1)",
    "temporal_reasoning": "Mean Recall@5 over temporal-reasoning questions",
    "abstention": "Abstention Accuracy on _abs unanswerable questions (paired with false_abstention_rate)",
    "overall_accuracy": "Weighted mean retrieval/abstention score across all evaluated questions (0-100%; retrieval_bitemporal mode)",
}


@dataclass(frozen=True)
class BaselineOutcome:
    """Output returned by any baseline given ONLY `QuestionInput`."""

    retrieved_session_ids: list[str]
    context_tokens: int
    abstained: bool
    top_snippet: str
    detail: str
    window_tokens: int = 0


@dataclass(frozen=True)
class QuestionScore:
    question_id: str
    axis: str
    recall_at_5: float
    all_recall_at_5: float
    ndcg_at_5: float
    latest_hit_at_1: float
    abstention_score: float
    false_abstention: float
    axis_score: float
    context_tokens: int
    window_tokens: int
    abstained: bool
    retrieved_top5: list[str]
    top_snippet: str
    detail: str


def session_text(turns: list[dict[str, str]]) -> str:
    """Format a session into plain role-prefixed lines."""
    return "\n".join(f"{t['role']}: {t['content']}" for t in turns)


def haystack_total_tokens(sessions: list[list[dict[str, str]]]) -> int:
    """Compute exact estimated token count across all haystack sessions."""
    return sum(estimate_tokens(session_text(s)) for s in sessions)


def _compute_ndcg_at_5(
    top5: list[str],
    gold: list[str],
    date_map: dict[str, str],
    *,
    prioritize_latest: bool,
) -> tuple[float, float]:
    gold_set = set(gold)
    if not gold_set:
        return 0.0, 0.0
    latest_sid = max(gold_set, key=lambda sid: date_map.get(sid, ""))
    rel: dict[str, float] = {
        sid: (2.0 if prioritize_latest and sid == latest_sid and len(gold_set) > 1 else 1.0)
        for sid in gold_set
    }
    dcg = sum(
        (2.0 ** rel[sid] - 1.0) / math.log2(rank + 1)
        for rank, sid in enumerate(top5[:5], start=1)
        if sid in rel
    )
    ideal_rels = sorted(rel.values(), reverse=True)[:5]
    idcg = sum((2.0 ** r - 1.0) / math.log2(rank + 1) for rank, r in enumerate(ideal_rels, start=1))
    ndcg = (dcg / idcg) if idcg > 1e-12 else 0.0
    latest_top1 = 1.0 if (top5 and top5[0] == latest_sid) else 0.0
    return ndcg, latest_top1


def score_question(
    question_id: str,
    outcome: BaselineOutcome,
    answer_session_ids: list[str],
    haystack_session_ids: list[str],
    haystack_dates: list[str],
    axis: str,
) -> QuestionScore:
    """Score one baseline prediction against evaluation-only ground truth."""
    top5 = outcome.retrieved_session_ids[:5]
    dedup_top5 = list(dict.fromkeys(top5))
    gold = list(dict.fromkeys(answer_session_ids))
    date_map = dict(zip(haystack_session_ids, haystack_dates, strict=False))
    found = [sid for sid in gold if sid in dedup_top5]
    recall5 = (len(found) / len(gold)) if gold else 0.0
    all_recall5 = 1.0 if (gold and len(found) == len(gold)) else 0.0
    ndcg5, latest_top1 = _compute_ndcg_at_5(
        dedup_top5, gold, date_map, prioritize_latest=(axis == "knowledge_updates")
    )

    is_abs = axis == "abstention"
    abstention_score = (1.0 if outcome.abstained else 0.0) if is_abs else 0.0
    false_abstention = (1.0 if outcome.abstained else 0.0) if not is_abs else 0.0

    # If a baseline falsely abstains on an answerable question, its retrieval credit is 0.
    eff_recall = 0.0 if false_abstention else recall5
    eff_all_recall = 0.0 if false_abstention else all_recall5
    eff_ndcg = 0.0 if false_abstention else ndcg5
    eff_latest = 0.0 if false_abstention else latest_top1

    if is_abs:
        axis_score = abstention_score
    elif axis == "multi_session":
        axis_score = eff_all_recall
    elif axis == "knowledge_updates":
        axis_score = eff_ndcg
    else:
        axis_score = eff_recall

    return QuestionScore(
        question_id=question_id,
        axis=axis,
        recall_at_5=eff_recall,
        all_recall_at_5=eff_all_recall,
        ndcg_at_5=eff_ndcg,
        latest_hit_at_1=eff_latest,
        abstention_score=abstention_score,
        false_abstention=false_abstention,
        axis_score=axis_score,
        context_tokens=outcome.context_tokens,
        window_tokens=outcome.window_tokens or outcome.context_tokens,
        abstained=outcome.abstained,
        retrieved_top5=dedup_top5,
        top_snippet=outcome.top_snippet,
        detail=outcome.detail,
    )


def _pct(values: list[float]) -> float:
    return round((sum(values) / len(values)) * 100.0, 1) if values else 0.0


def aggregate_baseline(scores: list[QuestionScore], avg_full_tokens: float) -> dict[str, Any]:
    """Aggregate per-question scores into the report payload for one baseline."""
    by_axis: dict[str, list[QuestionScore]] = {axis: [] for axis in AXES}
    non_abs: list[QuestionScore] = []
    for s in scores:
        if s.axis in by_axis:
            by_axis[s.axis].append(s)
        if s.axis != "abstention":
            non_abs.append(s)

    axis_scores = {axis: _pct([s.axis_score for s in by_axis[axis]]) for axis in AXES}
    avg_ctx = round(sum(s.context_tokens for s in scores) / len(scores)) if scores else 0
    avg_win = round(sum(s.window_tokens for s in scores) / len(scores)) if scores else 0
    compression = round(avg_full_tokens / max(1.0, float(avg_ctx)), 1)
    ku_items = by_axis["knowledge_updates"]

    return {
        "overall_accuracy": _pct([s.axis_score for s in scores]),
        "recall_at_5": _pct([s.recall_at_5 for s in non_abs]),
        "all_recall_at_5": _pct([s.all_recall_at_5 for s in non_abs]),
        "ndcg_at_5": _pct([s.ndcg_at_5 for s in non_abs]),
        "ku_latest_top1": _pct([s.latest_hit_at_1 for s in ku_items]),
        "avg_context_tokens": int(avg_ctx),
        "window_tokens": int(avg_win),
        "compression_ratio": compression,
        "false_abstention_rate": _pct([s.false_abstention for s in non_abs]),
        "scores": axis_scores,
        "axis_counts": {axis: len(by_axis[axis]) for axis in AXES},
    }
