"""Load visible SQLite evidence and score lexical, vector and graph channels."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from dataclasses import dataclass, field

from .consolidator import canonicalize_entity
from .embeddings import build_fts_query, cosine_similarity, unpack_vector
from .models import RetrievalWeights, TemporalEpisode, TemporalFactEdge
from .retrieval_helpers import filter_reason
from .retrieval_scoring import QuerySignals, date_anchor, entity_cues, predicate_terms
from .store import TemporalMemoryStore
from .store_queries import EDGE_SELECT, ns_matches, row_to_edge, row_to_episode


@dataclass
class Evidence:
    episode: TemporalEpisode
    edge: TemporalFactEdge | None = None
    bm25: float = 0.0
    vector: float = 0.0
    graph: float = 0.0
    hop: int = 0
    terms: set[str] = field(default_factory=set)

    @property
    def session(self) -> str:
        return str(self.episode.metadata.get("session_id") or self.episode.id)

    @property
    def role(self) -> str:
        return str(self.episode.metadata.get("role") or "")

    @property
    def text(self) -> str:
        return self.edge.fact_text if self.edge else self.episode.content

    @property
    def stamp(self) -> str:
        return self.edge.valid_at if self.edge else self.episode.event_time


def _bm25(conn: sqlite3.Connection, fts_query: str, table: str, allowed: set[str]) -> dict[str, float]:
    if not fts_query or not allowed:
        return {}
    if not conn.execute("SELECT 1 FROM sqlite_schema WHERE name = ?", (table,)).fetchone():
        return {}  # Read-only database predating the episode index.
    key = "episode_id" if table == "episode_fts" else "edge_id"
    rows = conn.execute(f"SELECT {key}, -bm25({table}) FROM {table} WHERE {table} MATCH ?", (fts_query,))
    scores = {key: score for key, score in rows if key in allowed}
    peak = max(scores.values(), default=1.0)
    return {key: score / peak for key, score in scores.items()}


def _expand_graph(query: str, facts: dict[str, Evidence], episodes: dict[str, Evidence]) -> None:
    """Seed from direct hits, then follow active endpoints and their source episodes."""
    adj: dict[str, list[str]] = defaultdict(list)
    names: dict[str, str] = {}
    seeds: dict[str, float] = {}
    for eid, item in facts.items():
        edge = item.edge
        assert edge is not None
        for entity, name in ((edge.source_id, edge.source_name), (edge.target_id, edge.target_name)):
            adj[entity].append(eid)
            names[entity] = canonicalize_entity(name)
        if item.bm25 or item.vector >= 0.24:
            seeds[eid] = max(item.bm25, item.vector)

    norm = canonicalize_entity(query)
    frontier = {key: 0.9 for key, name in names.items() if len(name) >= 2 and name in norm}
    direct = sorted(seeds, key=seeds.__getitem__, reverse=True)[:6]
    for eid in direct:
        edge = facts[eid].edge
        assert edge is not None
        for key in (edge.source_id, edge.target_id):
            frontier[key] = max(frontier.get(key, 0.0), seeds[eid])
    visited = set(frontier)
    for hop, decay in enumerate((0.75, 0.45), 1):
        following: dict[str, float] = {}
        for key, strength in frontier.items():
            for eid in adj[key]:
                item = facts[eid]
                edge = item.edge
                assert edge is not None
                score = strength * decay
                if score > item.graph:
                    item.graph = score
                    item.hop = 0 if eid in direct else hop
                for neighbor in (edge.source_id, edge.target_id):
                    if neighbor not in visited:
                        following[neighbor] = max(following.get(neighbor, 0.0), score)
        visited.update(following)
        frontier = following

    _expand_mentions(query, facts, episodes)


def _expand_mentions(query: str, facts: dict[str, Evidence], episodes: dict[str, Evidence]) -> None:
    # A named entity can also be mentioned in turns with no extracted edge.
    cues = entity_cues(query)
    for item in facts.values():
        if item.graph and item.edge:
            cues.update(entity_cues(item.edge.source_name + " " + item.edge.target_name))
    mentions: dict[str, set[str]] = defaultdict(set)
    for key, item in episodes.items():
        if item.role != "assistant":
            for cue in entity_cues(item.text):
                mentions[cue].add(key)
    for item in sorted(episodes.values(), key=lambda e: e.bm25, reverse=True)[:3]:
        if item.bm25 and item.role != "assistant":
            cues.update(entity_cues(item.text))
    for cue in cues:
        ids = mentions.get(cue, set())
        if 1 < len(ids) <= 12:
            for key in ids:
                episodes[key].graph = max(episodes[key].graph, 1 / len(ids) ** 0.5)


def collect_evidence(
    store: TemporalMemoryStore,
    query: str,
    signals: QuerySignals,
    as_of: str,
    namespace: str | None,
    weights: RetrievalWeights,
    *,
    sessions: bool,
) -> tuple[list[Evidence], list[tuple[TemporalFactEdge, str]]]:
    conn = store.conn
    episodes: dict[str, Evidence] = {}
    facts: dict[str, Evidence] = {}
    filtered: list[tuple[TemporalFactEdge, str]] = []
    blobs: dict[str, bytes | None] = {}
    for row in conn.execute("SELECT * FROM episodes WHERE event_time <= ?", (as_of,)):
        if ns_matches(row["namespace"], namespace):
            episodes[row["id"]] = Evidence(row_to_episode(row))
            blobs[row["id"]] = row["embedding"] if "embedding" in row.keys() else None

    blocked = set()
    for row in conn.execute(EDGE_SELECT):
        if not ns_matches(row["namespace"], namespace):
            continue
        edge = row_to_edge(row)
        source = episodes.get(edge.source_episode_id)
        reason = filter_reason(edge, as_of)
        if reason or source is None:
            filtered.append((edge, reason or "not_yet_valid_as_of"))
            blocked.add(edge.source_episode_id)
            continue
        facts[edge.id] = Evidence(source.episode, edge)
        blobs[edge.id] = row["embedding"]
    # Raw text could reintroduce an expired or future fact. In mixed episodes
    # expose only the still-active individual edges.
    for key in blocked:
        episodes.pop(key, None)

    fts = build_fts_query(" ".join(signals.tokens)) if weights.bm25 > 0 else ""
    vector = store.embedder.embed(query) if weights.vector > 0 and (episodes or facts) else None
    for table, candidates in (("episode_fts", episodes), ("fact_fts", facts)):
        lexical = _bm25(conn, fts, table, set(candidates))
        for key, item in candidates.items():
            role_weight = {"user": 1.15, "assistant": 0.90}.get(item.role, 1.0)
            item.bm25 = lexical.get(key, 0.0) * role_weight
            if vector is not None:
                item.vector = max(0.0, cosine_similarity(vector, unpack_vector(blobs[key])))
            if weights.bm25 > 0:
                text = item.text
                if e := item.edge:
                    text += f" {e.source_name} {predicate_terms(e.predicate)} {e.target_name}"
                item.terms = signals.matching_terms(f"{text} {date_anchor(item.episode.event_time)}")

    for item in facts.values():
        if source := episodes.get(item.episode.id):
            item.bm25 = max(item.bm25, source.bm25 * 0.9)
            item.vector = max(item.vector, source.vector * 0.9)
            if not sessions:
                item.terms.update(source.terms)
    if weights.graph > 0:
        _expand_graph(query, facts, episodes)
    items = list(facts.values())
    if sessions:
        items.extend(episodes.values())
    return items, filtered
