"""Evaluate the production SQLite engine using only public question inputs."""

from __future__ import annotations

from memharness_memory.temporal import HybridRetriever, LocalHybridEmbedder, TemporalMemoryStore

from .loader import QuestionInput
from .metrics import BaselineOutcome

TOP_K = 5
BUDGET_TOKENS = 1500


def run_bitemporal(inp: QuestionInput, embedder: LocalHybridEmbedder) -> BaselineOutcome:
    items = [
        {
            "content": turn["content"],
            "event_time": date,
            "metadata": {"session_id": sid, "role": turn["role"]},
        }
        for sid, date, turns in zip(inp.haystack_session_ids, inp.haystack_dates, inp.haystack_sessions, strict=True)
        for turn in turns
    ]
    # LongMemEval_S uses calendar-day dates with synthetic HH:MM times on same-day sessions.
    as_of = f"{inp.question_date[:10]}T23:59:59Z" if len(inp.question_date) >= 10 else inp.question_date
    with TemporalMemoryStore(":memory:", embedder=embedder) as store:
        store.ingest_episodes_batch(items)
        result = HybridRetriever(store).search_sessions(
            inp.question, as_of=as_of, budget_tokens=BUDGET_TOKENS, top_k=TOP_K
        )
    return BaselineOutcome(
        retrieved_session_ids=result.retrieved_session_ids,
        context_tokens=result.used_tokens,
        abstained=result.abstention,
        top_snippet=result.top_snippet,
        detail=result.detail,
    )
