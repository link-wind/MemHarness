"""Bilingual lexical and temporal signals shared by fact and session retrieval."""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache

from .embeddings import content_tokens

ENTITY_RE = re.compile(r"\b[A-Z][A-Za-z0-9_]{2,}\b")
QUERY_FILLER = frozenset(
    {
        "about", "after", "again", "also", "been", "before", "both", "can", "could", "days",
        "did", "does", "done", "each", "earlier", "ever", "find", "first", "from", "gave",
        "get", "give", "got", "had", "has", "have", "help", "here", "into", "just", "last",
        "latest", "list", "long", "made", "make", "many", "mention", "mentioned", "more",
        "most", "much", "name", "need", "next", "now", "once", "only", "other", "over",
        "part", "past", "please", "previously", "recent", "recently", "remember", "said",
        "same", "say", "several", "should", "since", "some", "still", "such", "take", "tell",
        "than", "that", "their", "them", "then", "there", "these", "they", "thing", "things",
        "this", "those", "three", "time", "times", "told", "total", "tried", "two", "used",
        "using", "very", "want", "well", "went", "were", "where", "which", "while", "will",
        "with", "would", "year", "years", "month", "months", "week", "weeks", "day", "yesterday",
        "today", "tomorrow", "current", "currently", "originally", "number", "often", "always",
        "never", "between", "during", "your", "mine", "myself", "kind", "type", "sort",
        "recommend", "recommended", "suggest", "suggested", "advice", "tips", "know", "think",
        "thought", "really", "actually", "going", "bought", "look", "looking",
        "ago", "check", "checks", "different", "related", "details", "information", "compare", "her", "his", "new",
        "earliest", "order", "chronological", "chronologically", "starting", "ending",
        "event", "events", "happened",
    }
)
HIST_RE = re.compile(
    r"\b(before|earlier|earliest|first|originally|previously|ago|yesterday|used\s+to|initially|prior\s+to|in\s+20\d\d|on\s+\w+\s+\d{1,2})\b|以前|之前|当时|最初",
    re.I,
)
MONTHS = (
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
)
WEEKDAYS = (
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
)
MULTI_RE = re.compile(
    r"\b(how\s+many|total|all\s+the|altogether|combined|in\s+total|both|sum|list\s+all|different|each|compare|difference|which two|how much)\b|总共|多少|分别|所有|比较",
    re.I,
)
RECENCY_RE = re.compile(
    r"\b(now|current|currently|latest|most\s+recent|new|updated|personal\s+best|still)\b|现在|最新|目前",
    re.I,
)


@lru_cache(maxsize=16384)
def stem_token(tok: str) -> str:
    if len(tok) > 4 and tok.endswith("ies"):
        return f"{tok[:-3]}y"
    if len(tok) > 5 and tok.endswith("ing"):
        return tok[:-3]
    if len(tok) > 4 and tok.endswith(("ed", "ches", "shes", "sses", "xes")):
        return tok[:-2]
    if len(tok) > 3 and tok.endswith("s") and not tok.endswith("ss"):
        return tok[:-1]
    return tok


@lru_cache(maxsize=1024)
def date_anchor(iso: str) -> str:
    try:
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        weekday = WEEKDAYS[dt.weekday()].title()
        return f"{dt.year} {MONTHS[dt.month - 1].title()} {weekday} {weekday[:3]} {iso[:10]}"
    except ValueError:
        return iso[:10]


def salient_query_tokens(query: str) -> list[str]:
    # Keep meaningful CJK bigrams while removing question and time particles.
    stripped = re.sub(r"现在|目前|最新|哪里|什么|哪个|之前|以前|多少|如何", " ", query)
    tokens = content_tokens(stripped) or content_tokens(query)
    salient = [
        t for t in tokens if (len(t) >= 3 or (not t.isascii() and len(t) == 2))
        and t not in QUERY_FILLER and not t.isdigit()
    ]
    return list(dict.fromkeys(salient or tokens))


def query_month_mentions(query: str) -> set[int]:
    words = set(re.findall(r"[a-z]+", query.lower()))
    months = {i for i, name in enumerate(MONTHS, 1) if name in words or name[:3] in words}
    months.update(int(m) for m in re.findall(r"(?<!\d)(1[0-2]|0?[1-9])月", query))
    return months


def entity_cues(text: str) -> set[str]:
    return {name.lower() for name in ENTITY_RE.findall(text[:1000])} - QUERY_FILLER - set(MONTHS) - set(WEEKDAYS)


def predicate_terms(predicate: str) -> str:
    aliases = {
        "LIVES_IN": "住在 居住 搬到",
        "WORKS_AT": "就职 工作 入职",
        "WORKS_ON": "负责 维护",
        "USES": "使用 采用",
        "PREFERS": "偏好 喜欢",
        "REQUIRES": "需要 依赖",
    }
    return predicate.replace("_", " ") + " " + aliases.get(predicate, "")


def excerpt(text: str, terms: set[str], limit: int = 480) -> str:
    """Retain evidence near a match even when the relevant turn spans many paragraphs."""
    if len(text) <= limit:
        return text
    lower = text.lower()
    positions = (lower.find(term) for term in terms)
    first = min((pos for pos in positions if pos >= 0), default=0)
    start = max(0, first - 80)
    return text[start:start + limit]


def recency_norm(stamp: str, oldest: str, newest: str) -> float:
    if newest <= oldest:
        return 0.0
    start = datetime.fromisoformat(oldest)
    return (datetime.fromisoformat(stamp) - start) / (datetime.fromisoformat(newest) - start)


@dataclass
class QuerySignals:
    tokens: list[str]
    stems: set[str]
    months: set[int]
    multi: bool
    named: set[str]
    recency: float

    @classmethod
    def parse(cls, query: str) -> QuerySignals:
        tokens = salient_query_tokens(query)
        months = query_month_mentions(query)
        multi = bool(MULTI_RE.search(query))
        recency = 0.0
        if not (months or multi or HIST_RE.search(query)):
            recency = 0.009 if RECENCY_RE.search(query) else 0.0045
        named = {stem_token(t) for t in entity_cues(query)}
        return cls(tokens, {stem_token(t) for t in tokens}, months, multi, named, recency)

    def matching_terms(self, text: str) -> set[str]:
        words = set(content_tokens(text))
        return self.stems.intersection(words) | self.stems.intersection(map(stem_token, words))


@dataclass
class Grounding:
    """IDF is computed at the unit being ranked, so long sessions count only once."""

    idf: dict[str, float]
    total: float
    missing: list[str]

    @classmethod
    def from_corpus(cls, query: QuerySignals, documents: list[set[str]]) -> Grounding:
        df = Counter(term for doc in documents for term in doc)
        idf = {term: math.log((len(documents) + 1) / (df[term] + 0.5)) + 0.5 for term in query.stems}
        missing = sorted(term for term in query.stems if not df[term] and (len(term) >= 4 or term in query.named))
        return cls(idf, sum(idf.values()) or 1.0, missing)

    def coverage(self, terms: set[str]) -> float:
        return sum(self.idf[term] for term in terms) / self.total

    def abstention_reason(
        self, query: QuerySignals, coverage: float, similarity: float, *, grounded: bool
    ) -> str | None:
        if not grounded:
            return "Insufficient lexical, semantic or graph evidence."
        absent_names = sorted(query.named.intersection(self.missing))
        if absent_names and coverage < 0.60 and similarity < 0.50:
            return f"Named terms absent from visible memories: {', '.join(absent_names[:2])}."
        if similarity >= 0.65:
            return None
        # A multi-part question may spread its evidence across several sessions.
        if self.missing and len(self.missing) >= len(query.stems) * 0.25 and coverage < 0.78:
            if not (query.multi and coverage >= 0.25):
                return f"Distinctive terms absent from visible memories: {', '.join(self.missing[:2])}."
        if coverage < 0.20 and similarity < 0.42:
            return "Low term coverage and semantic similarity."
        return None
