"""Pure-stdlib bilingual tokenization, feature-hash embeddings, and vector math."""

from __future__ import annotations

import hashlib
import json
import math
import re
import urllib.request
from array import array
from collections.abc import Sequence
from functools import lru_cache
from typing import Protocol

_TOKEN_RE = re.compile(r"[A-Za-z0-9_]+|[\u4e00-\u9fff]+")

_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "did",
        "do",
        "does",
        "for",
        "from",
        "how",
        "in",
        "is",
        "it",
        "of",
        "on",
        "or",
        "that",
        "the",
        "this",
        "to",
        "was",
        "were",
        "what",
        "when",
        "where",
        "which",
        "who",
        "will",
        "with",
        "的",
        "了",
        "吗",
        "呢",
        "是",
        "在",
        "和",
        "有",
        "就",
        "也",
        "都",
        "什么",
        "哪里",
        "怎么",
        "为什么",
        "哪个",
        "多少",
    }
)


class Embedder(Protocol):
    dim: int

    def embed(self, text: str) -> array[float]: ...

    def embed_batch(self, texts: Sequence[str]) -> list[array[float]]: ...


def tokenize_bilingual(text: str) -> list[str]:
    """Extract lowercase Latin/digit words and overlapping CJK unigrams + bigrams."""
    tokens: list[str] = []
    for chunk in _TOKEN_RE.findall(text):
        if chunk.isascii():
            tokens.append(chunk.lower())
        else:
            chars = list(chunk)
            tokens.extend(chars)
            for idx in range(len(chars) - 1):
                tokens.append(chars[idx] + chars[idx + 1])
    return tokens


def content_tokens(text: str) -> list[str]:
    """Return bilingual tokens filtered to exclude common English/Chinese stopwords."""
    raw = tokenize_bilingual(text)
    filtered = [tok for tok in raw if tok not in _STOPWORDS and (len(tok) > 1 or not tok.isascii())]
    return filtered or [tok for tok in raw if tok not in _STOPWORDS]


def segment_for_fts(text: str) -> str:
    """Space-join bilingual tokens for reliable English + Chinese SQLite FTS5 indexing."""
    if text.isascii():
        return " ".join(_TOKEN_RE.findall(text.lower()))
    return " ".join(tokenize_bilingual(text))


def build_fts_query(text: str) -> str:
    """Build a safe FTS5 OR query favoring non-stopword Latin words and CJK bigrams."""
    toks = content_tokens(text)
    if not toks:
        return ""
    # Prefer CJK bigrams over standalone unigrams when bigrams are present to reduce noise.
    has_cjk_bigram = any(len(t) == 2 and not t.isascii() for t in toks)
    selected: list[str] = []
    seen: set[str] = set()
    for tok in toks:
        if has_cjk_bigram and len(tok) == 1 and not tok.isascii():
            continue
        if tok in seen:
            continue
        seen.add(tok)
        selected.append(tok)
    if not selected:
        selected = list(dict.fromkeys(toks))
    return " OR ".join(f'"{tok}"' for tok in selected)


def _signed_hash(feature: str, dim: int) -> tuple[int, float]:
    digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
    value = int.from_bytes(digest, "little")
    bucket = value % dim
    sign = 1.0 if ((value >> 63) & 1) == 0 else -1.0
    return bucket, sign


def _l2_normalize(vec: array[float]) -> array[float]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm <= 1e-12:
        return vec
    inv = 1.0 / norm
    return array("f", (v * inv for v in vec))


@lru_cache(maxsize=32768)
def _word_features(word: str, dim: int) -> tuple[tuple[int, float], ...]:
    """Reuse signed word and trigram projections across turns, regardless of corpus."""
    idx, sign = _signed_hash(f"w:{word}", dim)
    features = [(idx, sign * (0.12 if word in _STOPWORDS else 1.4))]
    if len(word) >= 4 and word not in _STOPWORDS:
        padded = f"<{word}>"
        for i in range(len(word)):
            idx, sign = _signed_hash(f"g:{padded[i : i + 3]}", dim)
            features.append((idx, sign * 0.45))
    return tuple(features)


class LocalHybridEmbedder:
    """Zero-dependency signed feature-hashing embedder over words, n-grams, and CJK bigrams."""

    def __init__(self, dim: int = 256) -> None:
        if dim <= 0:
            raise ValueError("dim must be positive")
        self.dim = dim

    def embed(self, text: str) -> array[float]:
        vec = array("f", [0.0]) * self.dim
        for chunk in _TOKEN_RE.findall(text):
            if chunk.isascii():
                for idx, weight in _word_features(chunk.lower(), self.dim):
                    vec[idx] += weight
            else:
                for ch in chunk:
                    w = 0.12 if ch in _STOPWORDS else 0.75
                    idx, sign = _signed_hash(f"c:{ch}", self.dim)
                    vec[idx] += sign * w
                for i in range(len(chunk) - 1):
                    bg = chunk[i : i + 2]
                    w = 0.18 if bg in _STOPWORDS else 1.65
                    idx, sign = _signed_hash(f"b:{bg}", self.dim)
                    vec[idx] += sign * w
        return _l2_normalize(vec)

    def embed_batch(self, texts: Sequence[str]) -> list[array[float]]:
        return [self.embed(text) for text in texts]


class OpenAICompatEmbedder:
    """Optional stdlib urllib client for OpenAI-compatible /embeddings endpoints."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        dim: int = 1536,
        *,
        timeout: float = 30.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.dim = dim
        self.timeout = timeout

    def embed_batch(self, texts: Sequence[str]) -> list[array[float]]:
        if not texts:
            return []
        payload = json.dumps({"model": self.model, "input": list(texts)}).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        req = urllib.request.Request(
            f"{self.base_url}/embeddings",
            data=payload,
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        items = sorted(data["data"], key=lambda item: item.get("index", 0))
        vectors = [_l2_normalize(array("f", item["embedding"])) for item in items]
        if vectors:
            self.dim = len(vectors[0])
        return vectors

    def embed(self, text: str) -> array[float]:
        return self.embed_batch([text])[0]


def pack_vector(vec: array[float] | Sequence[float]) -> bytes:
    """Serialize a float vector as compact little-endian float32 bytes."""
    arr = vec if isinstance(vec, array) and vec.typecode == "f" else array("f", vec)
    return arr.tobytes()


def unpack_vector(blob: bytes | memoryview | None) -> array[float]:
    """Deserialize compact float32 bytes into an array('f')."""
    arr = array("f")
    if blob:
        arr.frombytes(bytes(blob))
    return arr


def cosine_similarity(a: Sequence[float] | array[float], b: Sequence[float] | array[float]) -> float:
    """Compute cosine similarity between two equal-length float vectors."""
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = 0.0
    norm_a = 0.0
    norm_b = 0.0
    for x, y in zip(a, b, strict=False):
        dot += x * y
        norm_a += x * x
        norm_b += y * y
    if norm_a <= 1e-12 or norm_b <= 1e-12:
        return 0.0
    return max(-1.0, min(1.0, dot / math.sqrt(norm_a * norm_b)))
