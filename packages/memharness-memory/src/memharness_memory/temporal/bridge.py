"""Lazy recall and durable turn mirroring for the optional workspace graph."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from memcanvas.engine.auto_memory import unsafe

from .factory import open_temporal_store
from .models import ToolSource, now_iso
from .retrieval import HybridRetriever
from .retrieval_helpers import estimate_tokens


def _bounded(text: str, tokens: int) -> str:
    """Limit even a retriever's oversized first hit and expanding redactions."""
    if tokens < 8:
        return ""
    text = text[: tokens * 4]
    if estimate_tokens(text) <= tokens:
        return text
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if estimate_tokens(text[:mid]) <= tokens:
            lo = mid
        else:
            hi = mid - 1
    return text[:lo].rstrip()


def recall_temporal_context(
    workspace_dir: Path,
    prompt: str,
    *,
    namespace: str | None = None,
    budget_tokens: int = 360,
    top_k: int = 5,
    redact: Callable[[str], str] | None = None,
) -> tuple[list[dict[str, Any]], str]:
    path = workspace_dir / "temporal_memory.db"
    if not path.is_file() or path.is_symlink() or not prompt.strip() or budget_tokens <= 0 or top_k <= 0:
        return [], ""
    with open_temporal_store(path, read_only=True) as store:
        result = HybridRetriever(store).search(prompt, namespace=namespace, budget_tokens=budget_tokens, top_k=top_k)
    if result.abstention or not result.hits:
        return [], ""

    clean = redact or str
    lines = ["## Bi-Temporal Memory"]
    remaining = budget_tokens - estimate_tokens(lines[0])
    hits = []
    for item in result.hits:
        edge = item.edge
        summary = _bounded(" ".join(clean(edge.fact_text).split()), remaining - 1)
        if not summary:
            continue
        title = clean(f"{edge.source_name} {edge.predicate} {edge.target_name}")
        lines.append(f"- {summary}")
        remaining -= estimate_tokens(lines[-1] + "\n")
        hits.append(
            {
                "source": "temporal",
                "edge_id": edge.id,
                "namespace": clean(edge.namespace),
                "valid_at": edge.valid_at,
                "predicate": edge.predicate,
                "summary": summary,
                "rrf_score": item.rrf_score,
                "title": title[:240],
            }
        )
    return (hits, "\n".join(lines)) if hits else ([], "")


def record_temporal_turn(
    workspace_dir: Path,
    *,
    run_id: str,
    prompt: str,
    final_answer: str,
    captured_updates: Sequence[dict[str, Any]] = (),
    source_tool: ToolSource = "manual",
    namespace: str = "mem://general",
    changed_files: Sequence[str] = (),
) -> list[str]:
    """Persist only captured prose, or typed facts when a graph is already in use."""
    if str(workspace_dir) == ":memory:" or not workspace_dir.is_dir():
        return []
    path = workspace_dir / "temporal_memory.db"
    if path.is_symlink():
        return []
    items = []
    for idx, update in enumerate(captured_updates):
        text = str(update.get("content") or update.get("title") or "").strip()
        if text and not update.get("forgotten") and not unsafe(text):
            items.append((idx, text, update))
    if captured_updates and not items:
        return []
    if not captured_updates:
        if not path.is_file():
            return []
        text = "\n".join(part.strip() for part in (prompt, final_answer) if part.strip())
        if not text or unsafe(text):
            return []
        items.append((0, text, {}))

    created = []
    stamp = now_iso()
    with open_temporal_store(path) as store:
        for idx, text, update in items:
            facts = None
            if not captured_updates:
                facts = [
                    fact
                    for fact in store.extractor.extract(text, namespace=namespace, event_time=stamp)
                    if fact.predicate != "RECORDED_NOTE"
                ]
                if not facts:
                    continue
                text = "\n".join(fact.fact_text for fact in facts)
            result = store.ingest_episode(
                text,
                namespace=namespace,
                source_tool=source_tool,
                event_time=stamp,
                external_id=f"turn:{run_id}:{idx}",
                facts=facts,
                metadata={
                    "run_id": run_id,
                    "node_id": update.get("node_id"),
                    "category": update.get("category"),
                    "changed_files": list(changed_files),
                },
            )
            if not result["deduplicated"]:
                created.extend(edge.id for edge in result["created_edges"])
    return created
