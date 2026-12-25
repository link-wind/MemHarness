"""Formatting, temporal-cue inference, and RRF fusion helpers for HybridRetriever."""

from __future__ import annotations

import calendar
import math
import re
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING
from xml.sax.saxutils import escape, quoteattr

from .models import (
    RetrievalBreakdownItem,
    RetrievalWeights,
    SessionRetrievalResult,
    TemporalFactEdge,
    is_edge_active_at,
    normalize_iso,
)
from .retrieval_scoring import excerpt

if TYPE_CHECKING:
    from .retrieval_channels import Evidence

_HIST_CUE_RE = re.compile(
    r"\b(in|on|as\s+of|before|prior\s+to|previously|back\s+in|during|until)\b|当时|之前|以前|去年|截至|在",
    re.I,
)
_FULL_DATE_RE = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")
_YEAR_MONTH_RE = re.compile(r"\b(\d{4})-(\d{2})\b")
_ZH_DATE_RE = re.compile(r"(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?")
_RRF_K = 60.0


def estimate_tokens(text: str) -> int:
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = len(text) - cjk
    return max(8, math.ceil(cjk + other / 3.8))


def filter_reason(edge: TemporalFactEdge, as_of: str) -> str | None:
    if edge.valid_at > as_of:
        return "not_yet_valid_as_of"
    if not is_edge_active_at(edge.valid_at, edge.invalid_at, edge.expired_at, as_of):
        return "invalidated_as_of"
    return None


def infer_as_of_from_query(query: str, explicit_as_of: str | None) -> str | None:
    """Resolve explicit or historical-cue dates inside a query into UTC ISO-8601."""
    if explicit_as_of:
        return normalize_iso(explicit_as_of)
    if not _HIST_CUE_RE.search(query):
        return None
    lower = query.lower()
    is_before = "before" in lower or "prior to" in lower or "之前" in query
    if m := _FULL_DATE_RE.search(query):
        dt = datetime.fromisoformat(m.group(1)).replace(tzinfo=UTC)
        if is_before:
            return (dt - timedelta(seconds=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        return f"{m.group(1)}T23:59:59Z"
    if m := _ZH_DATE_RE.search(query):
        year, month = int(m.group(1)), int(m.group(2))
        if m.group(3):
            day = int(m.group(3))
            dt = datetime(year, month, day, tzinfo=UTC)
            return (
                (dt - timedelta(seconds=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
                if is_before
                else f"{year:04d}-{month:02d}-{day:02d}T23:59:59Z"
            )
        last_day = calendar.monthrange(year, month)[1]
        return (
            f"{year:04d}-{month:02d}-01T00:00:00Z" if is_before else f"{year:04d}-{month:02d}-{last_day:02d}T23:59:59Z"
        )
    if m := _YEAR_MONTH_RE.search(query):
        year, month = int(m.group(1)), int(m.group(2))
        if is_before:
            return f"{year:04d}-{month:02d}-01T00:00:00Z"
        last_day = calendar.monthrange(year, month)[1]
        return f"{year:04d}-{month:02d}-{last_day:02d}T23:59:59Z"
    return None


def fuse_rrf(
    bm25_scores: dict[str, float],
    vec_scores: dict[str, float],
    graph_scores: dict[str, float],
    weights: RetrievalWeights,
    lexical: dict[str, float] | None = None,
) -> dict[str, float]:
    """Compute weighted Reciprocal Rank Fusion (k=60) over active retrieval channels."""
    rrf: dict[str, float] = defaultdict(float)
    channels = (
        (bm25_scores, weights.bm25),
        (vec_scores, weights.vector),
        (graph_scores, weights.graph),
        (lexical or {}, weights.bm25 * 1.35),
    )
    for scores, weight in channels:
        if weight <= 0.0 or not scores:
            continue
        ranked = sorted(
            ((eid, s) for eid, s in scores.items() if s > 0.0),
            key=lambda item: item[1],
            reverse=True,
        )
        for rank, (eid, _) in enumerate(ranked, start=1):
            rrf[eid] += weight / (_RRF_K + rank)
    return dict(rrf)


def build_context_packet(
    as_of: str,
    budget_tokens: int,
    used_tokens: int,
    abstention: bool,
    hits: list[RetrievalBreakdownItem],
) -> str:
    """Compile a compact XML context packet ready for injection into agent prompts."""
    header = (
        f'<memharness_context as_of="{escape(as_of)}" '
        f'budget="{budget_tokens}" used="{used_tokens}" '
        f'abstention="{str(abstention).lower()}">'
    )
    if abstention or not hits:
        return f"{header}\n</memharness_context>"
    lines = [header]
    for item in hits:
        e = item.edge
        lines.append(
            f'  <fact id="{escape(e.id)}" ns="{escape(e.namespace)}" '
            f'source="{escape(e.source_tool)}" valid_at="{escape(e.valid_at)}" '
            f'hop="{item.hop_distance}" rrf="{item.rrf_score:.4f}">'
            f"{escape(e.source_name)} --{escape(e.predicate)}--> {escape(e.target_name)}: "
            f"{escape(e.fact_text)}</fact>"
        )
    lines.append("</memharness_context>")
    return "\n".join(lines)


def pack_sessions(as_of: str, budget: int, items: list[Evidence], reason: str | None) -> SessionRetrievalResult:
    """Count the rendered XML, including escaping and wrapper, within the caller's budget."""
    header = f'<memharness_context as_of={quoteattr(as_of)} budget="{budget}" abstention="false">'
    footer = "</memharness_context>"
    lines = [header]
    ids: list[str] = []
    snippet = ""
    for item in items:
        prefix = (
            f"  <episode sid={quoteattr(item.session)} event_time={quoteattr(item.episode.event_time)} "
            f"role={quoteattr(item.role)}>"
        )
        text = excerpt(item.text, item.terms)
        remaining = budget - estimate_tokens("\n".join([*lines, prefix + "</episode>", footer]))
        while text and estimate_tokens(escape(text)) > remaining:
            text = text[: int(len(text) * 0.85)]
        if not text:
            break
        if not ids:
            snippet = " ".join(text.split())[:220]
        ids.append(item.session)
        lines.append(f"{prefix}{escape(text)}</episode>")
    if not ids:
        reason = reason or "No session fits the requested budget and top_k."
        lines = [header.replace('abstention="false"', 'abstention="true"')]
    packet = "\n".join([*lines, footer])
    used = estimate_tokens(packet)
    if used > budget:
        packet, used = "", 0
    detail = reason or f"SQLite hybrid retrieval returned {len(ids)} sessions using {used} tokens."
    return SessionRetrievalResult(ids, used, not ids, reason, snippet, detail, packet)
