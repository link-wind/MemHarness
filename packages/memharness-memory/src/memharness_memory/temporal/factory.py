"""Offline-first configuration and construction of the temporal engine."""

from __future__ import annotations

import json
import math
import os
import urllib.request
from array import array
from collections.abc import Sequence
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path

from .consolidator import ConflictJudge
from .embeddings import Embedder, LocalHybridEmbedder, OpenAICompatEmbedder
from .extractor import FactExtractor, LLMFactExtractor, RuleFactExtractor
from .schema import validate_temporal_database
from .store import TemporalMemoryStore

__all__ = ["FallbackEmbedder", "TemporalEngineConfig", "open_temporal_store", "validate_temporal_database"]


@dataclass(frozen=True, slots=True)
class TemporalEngineConfig:
    embedder_mode: str = "local"
    embedding_base_url: str = ""
    embedding_api_key: str = field(default="", repr=False)
    embedding_model: str = ""
    embedding_dim: int = 1536
    extractor_mode: str = "rule"
    llm_base_url: str = ""
    llm_api_key: str = field(default="", repr=False)
    llm_model: str = ""

    @classmethod
    def from_env(cls) -> TemporalEngineConfig:
        def read(key: str) -> str:
            return os.getenv(f"MEMHARNESS_{key}", "").strip()

        try:
            dim = int(read("EMBEDDING_DIM"))
        except ValueError:
            dim = 1536
        return cls(
            embedder_mode="openai" if read("TEMPORAL_EMBEDDER").lower() == "openai" else "local",
            embedding_base_url=read("EMBEDDING_BASE_URL"),
            embedding_api_key=read("EMBEDDING_API_KEY"),
            embedding_model=read("EMBEDDING_MODEL"),
            embedding_dim=dim if dim > 0 else 1536,
            extractor_mode="llm" if read("TEMPORAL_EXTRACTOR").lower() == "llm" else "rule",
            llm_base_url=read("LLM_BASE_URL"),
            llm_api_key=read("LLM_API_KEY"),
            llm_model=read("LLM_MODEL"),
        )


class FallbackEmbedder:
    """Keep native vector dimensions. Retry an unavailable service on the next store open."""

    def __init__(self, primary: Embedder, fallback: Embedder | None = None) -> None:
        self.primary = primary
        self.fallback = fallback or LocalHybridEmbedder()
        self._offline = False

    @property
    def dim(self) -> int:
        return self.fallback.dim if self._offline else self.primary.dim

    def embed_batch(self, texts: Sequence[str]) -> list[array[float]]:
        if not self._offline:
            try:
                vectors = self.primary.embed_batch(texts)
                if len(vectors) == len(texts) and all(
                    len(v) == self.primary.dim and v and all(map(math.isfinite, v)) for v in vectors
                ):
                    return vectors
            except Exception:
                # A single turn can require many entity and edge embeddings.
                pass
            self._offline = True
        return self.fallback.embed_batch(texts)

    def embed(self, text: str) -> array[float]:
        return self.embed_batch([text])[0]


def _complete(config: TemporalEngineConfig, prompt: str) -> str:
    body = {
        "model": config.llm_model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0,
    }
    headers = {"Content-Type": "application/json"}
    if config.llm_api_key:
        headers["Authorization"] = f"Bearer {config.llm_api_key}"
    request = urllib.request.Request(
        f"{config.llm_base_url.rstrip('/')}/chat/completions",
        data=json.dumps(body).encode(),
        headers=headers,
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.loads(response.read())["choices"][0]["message"]["content"]


def open_temporal_store(
    db_path: Path | str,
    *,
    config: TemporalEngineConfig | None = None,
    embedder: Embedder | None = None,
    extractor: FactExtractor | None = None,
    conflict_judge: ConflictJudge | None = None,
    read_only: bool = False,
) -> TemporalMemoryStore:
    cfg = config or TemporalEngineConfig.from_env()
    if embedder is None and cfg.embedder_mode == "openai" and cfg.embedding_base_url and cfg.embedding_model:
        embedder = FallbackEmbedder(
            OpenAICompatEmbedder(
                cfg.embedding_base_url, cfg.embedding_api_key, cfg.embedding_model, cfg.embedding_dim, timeout=5
            )
        )
    if extractor is None and cfg.extractor_mode == "llm" and cfg.llm_base_url and cfg.llm_model:
        extractor = LLMFactExtractor(partial(_complete, cfg), fallback=RuleFactExtractor())
    return TemporalMemoryStore(
        db_path, embedder=embedder, extractor=extractor, conflict_judge=conflict_judge, read_only=read_only
    )
