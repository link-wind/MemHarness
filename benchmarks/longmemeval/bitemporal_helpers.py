"""Tokenization, date-anchor, entity-extraction, and indexing helpers for `bitemporal_engine`."""

from __future__ import annotations

import math
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime

from memharness_memory.temporal.embeddings import content_tokens
from memharness_memory.temporal.extractor import RuleFactExtractor

from .loader import QuestionInput

ENTITY_RE = re.compile(r"\b(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*|[A-Z]{2,}\d*)\b")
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
    }
)
HIST_RE = re.compile(
    r"\b(before|earlier|first|originally|previously|used\s+to|initially|prior\s+to|in\s+20\d\d|on\s+\w+\s+\d{1,2})\b",
    re.I,
)
MONTHS = (
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
)
MULTI_RE = re.compile(
    r"\b(how\s+many|total|all\s+the|altogether|combined|in\s+total|both|sum|list\s+all|different|each|compare|difference)\b",
    re.I,
)
RECENCY_RE = re.compile(
    r"\b(now|current|currently|latest|most\s+recent|new|updated|personal\s+best|still)\b",
    re.I,
)
_EXTRACTOR = RuleFactExtractor()


@dataclass(frozen=True)
class TurnUnit:
    uid: int
    sid: str
    role: str
    event_time: str
    text: str
    date_anchor: str
    entities: frozenset[str]
    exclusive_key: str | None


def stem_token(tok: str) -> str:
    if len(tok) > 5 and tok.endswith("ies"):
        return f"{tok[:-3]}y"
    if len(tok) > 5 and tok.endswith(("ing", "ers")):
        return tok[:-3]
    if len(tok) > 4 and tok.endswith(("ed", "es")):
        return tok[:-2]
    if len(tok) > 3 and tok.endswith("s") and not tok.endswith("ss"):
        return tok[:-1]
    return tok


def date_anchor(iso: str) -> str:
    try:
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        return f"{dt.year} {dt.strftime('%B')} {dt.strftime('%b')} {dt.strftime('%A')} {iso[:10]}"
    except ValueError:
        return iso[:10]


def extract_entities(text: str, event_time: str) -> tuple[frozenset[str], str | None]:
    ents: set[str] = set()
    excl_key: str | None = None
    if len(text) <= 420:
        for fact in _EXTRACTOR.extract(text, namespace="mem://eval", event_time=event_time):
            if fact.predicate != "RECORDED_NOTE":
                src = fact.source_name.lower().strip()
                tgt = fact.target_name.lower().strip()
                if len(src) >= 3 and src != "eval":
                    ents.add(src)
                if len(tgt) >= 3:
                    ents.add(tgt)
                if fact.exclusive_predicate:
                    excl_key = f"{src}:{fact.predicate}"
    for match in ENTITY_RE.findall(text[:800]):
        low = match.lower()
        if len(low) >= 3 and low not in QUERY_FILLER and low not in MONTHS:
            ents.add(low)
    return frozenset(list(ents)[:12]), excl_key


def salient_query_tokens(question: str) -> list[str]:
    raw = content_tokens(question)
    filtered = [t for t in raw if len(t) >= 3 and t not in QUERY_FILLER and not t.isdigit()]
    return list(dict.fromkeys(filtered)) or list(dict.fromkeys(t for t in raw if len(t) >= 2))


def query_month_mentions(question: str) -> set[str]:
    low = question.lower()
    return {m for m in MONTHS if re.search(rf"\b{m}\b", low)}


def recency_norm(sid: str, sid_dates: dict[str, str], oldest_ts: str, newest_ts: str) -> float:
    d = sid_dates.get(sid, "")
    if not d or newest_ts <= oldest_ts:
        return 0.5
    t_cur = datetime.fromisoformat(d.replace("Z", "+00:00")).timestamp()
    t_min = datetime.fromisoformat(oldest_ts.replace("Z", "+00:00")).timestamp()
    t_max = datetime.fromisoformat(newest_ts.replace("Z", "+00:00")).timestamp()
    return max(0.0, min(1.0, (t_cur - t_min) / max(1.0, t_max - t_min)))


def build_turn_index(
    inp: QuestionInput,
) -> tuple[list[TurnUnit], dict[str, str], dict[str, set[str]], dict[str, float]]:
    units: list[TurnUnit] = []
    entity_to_sids: dict[str, set[str]] = defaultdict(set)
    sid_dates: dict[str, str] = {}
    sess_token_sets: list[set[str]] = []

    for sid, iso, turns in zip(
        inp.haystack_session_ids, inp.haystack_dates, inp.haystack_sessions, strict=False
    ):
        sid_dates[sid] = iso
        anchor = date_anchor(iso)
        sess_stems: set[str] = set()
        for turn in turns:
            content = turn["content"].strip()
            if not content:
                continue
            role = turn["role"]
            clip = content[:900] if role == "user" else content[:600]
            ents, excl_key = extract_entities(clip, iso) if role == "user" else (frozenset(), None)
            units.append(TurnUnit(len(units), sid, role, iso, clip, anchor, ents, excl_key))
            for ent in ents:
                entity_to_sids[ent].add(sid)
            tok_src = content if role == "user" else clip
            for tok in content_tokens(tok_src):
                sess_stems.add(tok)
                sess_stems.add(stem_token(tok))
        sess_token_sets.append(sess_stems)

    n_sess = max(1, len(inp.haystack_session_ids))
    df: dict[str, int] = defaultdict(int)
    for st in sess_token_sets:
        for tok in st:
            df[tok] += 1
    idf = {tok: math.log((n_sess + 1.0) / (cnt + 0.5)) + 0.5 for tok, cnt in df.items()}
    return units, sid_dates, entity_to_sids, idf
