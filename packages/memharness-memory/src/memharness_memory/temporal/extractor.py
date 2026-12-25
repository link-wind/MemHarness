"""Bilingual relative-time resolution and deterministic/LLM fact extractors."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Protocol

from .models import EntityKind, ExtractedFact, normalize_iso

_ISO_DATE_RE = re.compile(r"\b(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?)?)\b")
_YEAR_MONTH_RE = re.compile(r"\b(\d{4}-\d{2})\b")
_ZH_DATE_RE = re.compile(r"(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?")
_EN_REL_RE = re.compile(r"\b(\d+)\s+(day|week|month|year)s?\s+ago\b", re.I)
_ZH_REL_RE = re.compile(r"(\d+)\s*(天|周|星期|个月|月|年)前")

_TRAIL_PUNCT = " .,;!?。，；！？\"'()（）"
_VALID_KINDS = frozenset({"user", "project", "module", "decision", "tool"})

_EN_LOC_RE = re.compile(
    r"^(?:(?P<subj>[A-Z][A-Za-z0-9_.-]*(?:\s+[A-Z][A-Za-z0-9_.-]*)?)|I|i|user|User)?\s*"
    r"(?:currently\s+|now\s+)?(?:lives?\s+in|moved\s+to|relocated\s+to|based\s+in)\s+(?P<target>[^.,;!?]+)",
    re.I,
)
_ZH_TIME_ADV = r"(?:(?:昨天|今天|上周|上个月|上月|去年|现在|目前|最近|刚刚|刚|已|已经|\d+(?:天|周|星期|个月|月|年)前)\s*)*"
_ZH_LOC_RE = re.compile(
    rf"^(?P<subj>我|用户|[A-Za-z][A-Za-z0-9_.-]*)?\s*{_ZH_TIME_ADV}(?:住在|居住在|搬到|搬去了|迁居到?|定居在?)\s*(?P<target>[^，。；！？]+)"
)
_EN_WORK_RE = re.compile(
    r"^(?:(?P<subj>[A-Z][A-Za-z0-9_.-]*(?:\s+[A-Z][A-Za-z0-9_.-]*)?)|I|i|user|User)?\s*"
    r"(?:currently\s+|now\s+)?(?:works?\s+at|joined|employed\s+at)\s+(?P<target>[^.,;!?]+)",
    re.I,
)
_ZH_WORK_RE = re.compile(
    rf"^(?P<subj>我|用户|[A-Za-z][A-Za-z0-9_.-]*)?\s*{_ZH_TIME_ADV}(?:就职于|加入|入职)\s*(?P<target>[^，。；！？]+)"
)
_EN_WORK_ON_RE = re.compile(
    r"^(?P<subj>[A-Z][A-Za-z0-9_.-]*(?:\s+[A-Z][A-Za-z0-9_.-]*)?)\s+(?:works?\s+on|is\s+working\s+on|owns|maintains)\s+(?P<target>[^.,;!?]+)",
    re.I,
)
_ZH_WORK_ON_RE = re.compile(
    r"^(?P<subj>[A-Za-z\u4e00-\u9fff][A-Za-z0-9_.-]*)\s*(?:负责|开发|维护)\s*(?P<target>[^，。；！？]+)"
)
_EN_PREF_RE = re.compile(
    r"^(?:(?:I|i|user|User)\s+)?(?:prefers?|likes?|favors?)\s+(?P<target>[^.,;!?]+)|"
    r"^(?:my\s+)?favorite\s+(?P<topic>[A-Za-z0-9_\s-]+?)\s+is\s+(?P<fav>[^.,;!?]+)",
    re.I,
)
_ZH_PREF_RE = re.compile(r"^(?:我|用户)?(?:更)?(?:偏好|喜欢)\s*(?P<target>[^，。；！？]+)")
_EN_SWITCH_RE = re.compile(
    r"^(?:(?P<subj>[A-Za-z][A-Za-z0-9_./-]*(?:\s+[A-Za-z][A-Za-z0-9_./-]*){0,2})\s+)?"
    r"(?:switched|migrated|changed|upgraded)\s+from\s+(?P<old>.+?)\s+(?:to|into)\s+(?P<new>[^.,;!?]+)",
    re.I,
)
_EN_REPLACE_RE = re.compile(
    r"^(?:(?P<subj>[A-Za-z][A-Za-z0-9_./-]*(?:\s+[A-Za-z][A-Za-z0-9_./-]*){0,2})\s+)?"
    r"replaced\s+(?P<old>.+?)\s+with\s+(?P<new>[^.,;!?]+)",
    re.I,
)
_EN_USES_RE = re.compile(
    r"^(?P<subj>[A-Z][A-Za-z0-9_./-]*(?:\s+[A-Z][A-Za-z0-9_./-]*){0,2})\s+"
    r"(?:uses?|adopted|chooses?|selected)\s+(?P<target>[^.,;!?]+)",
)
_ZH_SWITCH_RE = re.compile(
    r"^(?:(?P<subj>[A-Za-z][A-Za-z0-9_.-]*)\s*)?"
    r"(?:(?:放弃|弃用|从)\s*(?P<old>[^，。；！？]+?)\s*(?:改用|升级为|迁移到|改为|换成|替换为)\s*(?P<new>[^，。；！？]+)|"
    r"改用\s*(?P<only_new>[^，。；！？]+))"
)


def _clean_name(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip(_TRAIL_PUNCT)


def _namespace_subject(namespace: str) -> str:
    trimmed = namespace.removeprefix("mem://").strip("/")
    if not trimmed:
        return "General"
    parts = [part for part in trimmed.split("/") if part]
    if len(parts) >= 2 and parts[0] in {"projects", "project", "repos", "repo"}:
        return parts[1].replace("-", " ").replace("_", " ").title()
    return parts[-1].replace("-", " ").replace("_", " ").title()


def _parse_ref(reference_iso: str) -> datetime:
    norm = normalize_iso(reference_iso)
    return datetime.fromisoformat(norm.replace("Z", "+00:00")).astimezone(UTC)


def resolve_relative_time(text: str, reference_iso: str) -> str:
    """Resolve explicit dates or relative EN/ZH time phrases against `reference_iso`."""
    ref = _parse_ref(reference_iso)
    if match := _ISO_DATE_RE.search(text):
        return normalize_iso(match.group(1))
    if match := _ZH_DATE_RE.search(text):
        year, month = int(match.group(1)), int(match.group(2))
        day = int(match.group(3)) if match.group(3) else 1
        return datetime(year, month, day, tzinfo=UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    if match := _YEAR_MONTH_RE.search(text):
        return normalize_iso(match.group(1))
    lower = text.lower()
    if "yesterday" in lower or "昨天" in text:
        return (ref - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if match := _EN_REL_RE.search(text):
        amount, unit = int(match.group(1)), match.group(2).lower()
        days = {"day": 1, "week": 7, "month": 30, "year": 365}[unit] * amount
        return (ref - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if match := _ZH_REL_RE.search(text):
        amount, unit = int(match.group(1)), match.group(2)
        mult = {"天": 1, "周": 7, "星期": 7, "个月": 30, "月": 30, "年": 365}[unit]
        return (ref - timedelta(days=amount * mult)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if "last week" in lower or "上周" in text:
        return (ref - timedelta(days=7)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if "last month" in lower or "上个月" in text or "上月" in text:
        return (ref - timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if "last year" in lower or "去年" in text:
        return (ref - timedelta(days=365)).strftime("%Y-%m-%dT%H:%M:%SZ")
    return ref.strftime("%Y-%m-%dT%H:%M:%SZ")


def _norm_subject(raw: str | None, fallback: str = "User") -> tuple[str, EntityKind]:
    if not raw:
        return fallback, "user" if fallback == "User" else "project"
    cleaned = _clean_name(raw)
    if cleaned.lower() in {"i", "me", "user", "我", "用户"}:
        return "User", "user"
    if fallback != "User":
        return cleaned, "project"
    return cleaned, "user"


def _strip_time_clause(text: str) -> str:
    return _clean_name(
        re.sub(
            r"\s+(?:on|in|since|as of|yesterday|last week|last month|\d+\s+(?:day|week|month|year)s?\s+ago).*$",
            "",
            text,
            flags=re.I,
        )
    )


class FactExtractor(Protocol):
    def extract(self, content: str, *, namespace: str, event_time: str) -> list[ExtractedFact]: ...


class RuleFactExtractor:
    """Deterministic bilingual EN/ZH extractor with contextual fallback."""

    def extract(self, content: str, *, namespace: str, event_time: str) -> list[ExtractedFact]:
        text = content.strip()
        if not text:
            return []
        default_project = _namespace_subject(namespace)
        clauses = [c.strip() for c in re.split(r"(?<=[.!?。；！])\s+|[\n;；]+", text) if c.strip()]
        facts: list[ExtractedFact] = []
        for clause in clauses:
            valid_at = resolve_relative_time(clause, event_time)
            fact = self._extract_clause(clause, default_project, valid_at)
            if fact is not None:
                facts.append(fact)
        if not facts:
            facts.append(
                ExtractedFact(
                    source_name=default_project,
                    source_kind="project",
                    target_name=text[:48].strip(),
                    target_kind="decision",
                    predicate="RECORDED_NOTE",
                    fact_text=text,
                    valid_at=resolve_relative_time(text, event_time),
                    confidence=0.6,
                )
            )
        return facts

    def _extract_clause(
        self, clause: str, default_project: str, valid_at: str
    ) -> ExtractedFact | None:
        if m := _EN_LOC_RE.match(clause):
            subj, kind = _norm_subject(m.group("subj"))
            target = _strip_time_clause(m.group("target"))
            return ExtractedFact(subj, kind, target, "module", "LIVES_IN", clause, valid_at, 0.92, True)
        if m := _ZH_LOC_RE.match(clause):
            subj, kind = _norm_subject(m.group("subj"))
            return ExtractedFact(subj, kind, _clean_name(m.group("target")), "module", "LIVES_IN", clause, valid_at, 0.92, True)
        if m := _EN_WORK_RE.match(clause):
            subj, kind = _norm_subject(m.group("subj"))
            return ExtractedFact(subj, kind, _strip_time_clause(m.group("target")), "project", "WORKS_AT", clause, valid_at, 0.9, True)
        if m := _ZH_WORK_RE.match(clause):
            subj, kind = _norm_subject(m.group("subj"))
            return ExtractedFact(subj, kind, _clean_name(m.group("target")), "project", "WORKS_AT", clause, valid_at, 0.9, True)
        if m := _EN_WORK_ON_RE.match(clause):
            return ExtractedFact(_clean_name(m.group("subj")), "user", _strip_time_clause(m.group("target")), "module", "WORKS_ON", clause, valid_at, 0.9, False)
        if m := _ZH_WORK_ON_RE.match(clause):
            return ExtractedFact(_clean_name(m.group("subj")), "user", _clean_name(m.group("target")), "module", "WORKS_ON", clause, valid_at, 0.9, False)
        if m := _EN_PREF_RE.match(clause):
            target = _strip_time_clause(m.group("target") or m.group("fav") or "")
            return ExtractedFact("User", "user", target, "decision", "PREFERS", clause, valid_at, 0.88, False)
        if m := _ZH_PREF_RE.match(clause):
            return ExtractedFact("User", "user", _clean_name(m.group("target")), "decision", "PREFERS", clause, valid_at, 0.88, False)
        if m := _EN_SWITCH_RE.match(clause) or _EN_REPLACE_RE.match(clause):
            subj, kind = _norm_subject(m.group("subj"), fallback=default_project)
            target = _strip_time_clause(m.group("new"))
            return ExtractedFact(subj, kind, target, "decision", "USES", clause, valid_at, 0.93, True)
        if m := _ZH_SWITCH_RE.match(clause):
            subj, kind = _norm_subject(m.group("subj"), fallback=default_project)
            target = _clean_name(m.group("new") or m.group("only_new") or "")
            return ExtractedFact(subj, kind, target, "decision", "USES", clause, valid_at, 0.93, True)
        if m := _EN_USES_RE.match(clause):
            subj = _clean_name(m.group("subj"))
            target = _strip_time_clause(m.group("target"))
            return ExtractedFact(subj, "module", target, "tool", "USES", clause, valid_at, 0.86, False)
        return None


class LLMFactExtractor:
    """Pluggable JSON LLM extractor that falls back to RuleFactExtractor on error."""

    def __init__(self, complete_fn: Callable[[str], str], fallback: FactExtractor | None = None) -> None:
        self._complete_fn = complete_fn
        self._fallback = fallback or RuleFactExtractor()

    def extract(self, content: str, *, namespace: str, event_time: str) -> list[ExtractedFact]:
        prompt = (
            "Extract atomic bi-temporal facts as a JSON array. Each item requires: "
            "source_name, source_kind, target_name, target_kind, predicate, fact_text, "
            "valid_at (ISO or null), confidence (0..1), exclusive_predicate (bool). "
            f"Namespace: {namespace}\nEvent time: {event_time}\nContent: {content}"
        )
        try:
            raw = self._complete_fn(prompt).strip()
            if raw.startswith("```"):
                raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.S).strip()
            items = json.loads(raw)
            if not isinstance(items, list) or not items:
                raise ValueError("Expected non-empty JSON array")
            parsed: list[ExtractedFact] = []
            for item in items:
                if not isinstance(item, dict):
                    continue
                src_kind = item.get("source_kind", "project")
                tgt_kind = item.get("target_kind", "decision")
                parsed.append(
                    ExtractedFact(
                        source_name=_clean_name(str(item["source_name"])),
                        source_kind=src_kind if src_kind in _VALID_KINDS else "project",
                        target_name=_clean_name(str(item["target_name"])),
                        target_kind=tgt_kind if tgt_kind in _VALID_KINDS else "decision",
                        predicate=str(item["predicate"]).strip().upper().replace(" ", "_"),
                        fact_text=str(item.get("fact_text") or content).strip(),
                        valid_at=resolve_relative_time(
                            str(item["valid_at"]) if item.get("valid_at") else content,
                            event_time,
                        ),
                        confidence=float(item.get("confidence", 0.85)),
                        exclusive_predicate=bool(item.get("exclusive_predicate", False)),
                    )
                )
            if parsed:
                return parsed
        except Exception:
            pass
        return self._fallback.extract(content, namespace=namespace, event_time=event_time)
