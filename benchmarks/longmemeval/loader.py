"""Dataset loader, date parser, and strict information-barrier types for LongMemEval_S."""

from __future__ import annotations

import json
import random
import re
import urllib.request
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from memharness_memory.temporal.models import ISO_FMT, normalize_iso

DEFAULT_CACHE_PATH = Path.home() / ".cache" / "memharness" / "longmemeval" / "longmemeval_s_cleaned.json"
HF_URLS = (
    "https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json",
    "https://hf-mirror.com/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json",
)

_LME_DATE_RE = re.compile(
    r"^(\d{4})/(\d{2})/(\d{2})(?:\s*\([A-Za-z]+\))?\s+(\d{2}):(\d{2})(?::(\d{2}))?$"
)


def parse_longmemeval_date(raw: str | None) -> str:
    """Convert official LongMemEval date strings like '2023/05/20 (Sat) 02:21' to UTC ISO-8601."""
    if not raw or not raw.strip():
        return "2023-01-01T00:00:00Z"
    text = raw.strip()
    if match := _LME_DATE_RE.match(text):
        year, month, day, hour, minute, second = match.groups()
        dt = datetime(
            int(year), int(month), int(day), int(hour), int(minute), int(second or 0), tzinfo=UTC
        )
        return dt.strftime(ISO_FMT)
    return normalize_iso(text)


def map_taxonomy_axis(question_id: str, question_type: str) -> str:
    """Map official LongMemEval metadata to the 5 evaluation axes (SCORING ONLY)."""
    if question_id.endswith("_abs"):
        return "abstention"
    if question_type in {
        "single-session-user",
        "single-session-assistant",
        "single-session-preference",
    }:
        return "info_extraction"
    if question_type == "multi-session":
        return "multi_session"
    if question_type == "knowledge-update":
        return "knowledge_updates"
    if question_type == "temporal-reasoning":
        return "temporal_reasoning"
    return question_type


@dataclass(frozen=True)
class QuestionInput:
    """Strict information-barrier input visible to retrievers/baselines.

    Contains ZERO ground-truth or metadata fields (`answer`, `answer_session_ids`,
    `question_type`, `question_id`, or per-turn `has_answer`).
    """

    haystack_sessions: list[list[dict[str, str]]]
    haystack_dates: list[str]
    haystack_session_ids: list[str]
    question: str
    question_date: str


@dataclass(frozen=True)
class EvalQuestion:
    """Full LongMemEval item including evaluation-only ground truth."""

    question_id: str
    question_type: str
    axis: str
    question: str
    question_date: str
    answer: str
    answer_session_ids: list[str]
    haystack_dates: list[str]
    haystack_session_ids: list[str]
    haystack_sessions: list[list[dict[str, str]]]

    def public_input(self) -> QuestionInput:
        """Return a stripped copy with strictly no answer or taxonomy leakage."""
        return QuestionInput(
            haystack_sessions=self.haystack_sessions,
            haystack_dates=self.haystack_dates,
            haystack_session_ids=self.haystack_session_ids,
            question=self.question,
            question_date=self.question_date,
        )


def _strip_turns(raw_sessions: list[list[dict[str, Any]]]) -> list[list[dict[str, str]]]:
    """Strip every turn down to ONLY {'role', 'content'} (drops `has_answer`!)."""
    cleaned: list[list[dict[str, str]]] = []
    for session in raw_sessions:
        turns = [
            {"role": str(t.get("role", "user")), "content": str(t.get("content", ""))}
            for t in session
        ]
        cleaned.append(turns)
    return cleaned


def ensure_dataset_file(path: Path = DEFAULT_CACHE_PATH, *, auto_download: bool = True) -> Path:
    """Return path to `longmemeval_s_cleaned.json`, downloading with mirror fallback if missing."""
    if path.is_file():
        return path
    if not auto_download:
        raise FileNotFoundError(f"LongMemEval dataset not found at {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    last_err: Exception | None = None
    tmp_path = path.with_suffix(".tmp")
    for url in HF_URLS:
        try:
            urllib.request.urlretrieve(url, tmp_path)
            tmp_path.replace(path)
            return path
        except Exception as exc:  # pragma: no cover - network fallback
            last_err = exc
            if tmp_path.exists():
                tmp_path.unlink()
    raise RuntimeError(f"Failed to download LongMemEval_S from HuggingFace/mirror: {last_err}")


def parse_raw_items(raw_items: list[dict[str, Any]]) -> list[EvalQuestion]:
    """Parse raw JSON rows into strictly sanitized `EvalQuestion` objects."""
    parsed: list[EvalQuestion] = []
    for row in raw_items:
        qid = str(row["question_id"])
        qtype = str(row["question_type"])
        raw_dates = [str(d) for d in row["haystack_dates"]]
        parsed.append(
            EvalQuestion(
                question_id=qid,
                question_type=qtype,
                axis=map_taxonomy_axis(qid, qtype),
                question=str(row["question"]),
                question_date=parse_longmemeval_date(str(row.get("question_date", ""))),
                answer=str(row.get("answer", "")),
                answer_session_ids=[str(sid) for sid in row.get("answer_session_ids", [])],
                haystack_dates=[parse_longmemeval_date(d) for d in raw_dates],
                haystack_session_ids=[str(sid) for sid in row["haystack_session_ids"]],
                haystack_sessions=_strip_turns(row["haystack_sessions"]),
            )
        )
    return parsed


def load_dataset(path: Path | str | None = None, *, auto_download: bool = True) -> list[EvalQuestion]:
    """Load and sanitize the official LongMemEval_S dataset."""
    target = ensure_dataset_file(Path(path) if path else DEFAULT_CACHE_PATH, auto_download=auto_download)
    with target.open("r", encoding="utf-8") as fh:
        raw_items = json.load(fh)
    return parse_raw_items(raw_items)


def stratified_sample(
    questions: list[EvalQuestion], limit: int, *, seed: int = 42
) -> list[EvalQuestion]:
    """Return all questions when limit <= 0, otherwise a deterministic stratified sample."""
    if limit <= 0 or limit >= len(questions):
        return list(questions)
    rng = random.Random(seed)
    by_axis: dict[str, list[EvalQuestion]] = defaultdict(list)
    for q in questions:
        by_axis[q.axis].append(q)
    total = len(questions)
    sampled: list[EvalQuestion] = []
    remainders: list[tuple[float, str, list[EvalQuestion]]] = []
    for axis, items in sorted(by_axis.items()):
        pool = list(items)
        rng.shuffle(pool)
        exact = limit * len(pool) / total
        take = max(1, int(exact))
        take = min(take, len(pool))
        sampled.extend(pool[:take])
        remainders.append((exact - take, axis, pool[take:]))
    if len(sampled) < limit:
        for _, _, leftover in sorted(remainders, key=lambda x: x[0], reverse=True):
            need = limit - len(sampled)
            if need <= 0:
                break
            sampled.extend(leftover[:need])
    elif len(sampled) > limit:
        rng.shuffle(sampled)
        sampled = sampled[:limit]
    return sampled
