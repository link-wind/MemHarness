"""Tests for PDF/Markdown corpus ingestion, provenance resolution, and hybrid search."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
from memcanvas_server import create_app
from memcanvas_server.ingestion import ingest_markdown_text, normalize_arxiv_id


def test_corpus_ingestion_search_and_provenance_endpoints(tmp_path: Path) -> None:
    assert normalize_arxiv_id("https://arxiv.org/abs/2502.12110v2") == "2502.12110v2"
    assert normalize_arxiv_id("2401.18059") == "2401.18059"

    app = create_app(tmp_path / "ws_corpus", auto_seed_demo=True)
    with TestClient(app) as client:
        # Demo seeds provenance documents for P-ALG-3#sec5.2!
        resolved = client.get("/api/corpus/resolve", params={"source_ref": "P-ALG-3#sec5.2"})
        assert resolved.status_code == 200
        payload = resolved.json()
        assert payload["document"]["id"] == "P-ALG-3"
        assert "64GB" in payload["target_chunk"]["text"]

        # Upload a Markdown paper via multipart upload endpoint and search it via FTS5.
        md_bytes = (
            b"# Recursive Memory Contracts\n\n"
            b"## 3. Method\n"
            b"Capsule contracts expose explicit hard constraints and detail_index triggers.\n"
        )
        up = client.post(
            "/api/corpus/upload",
            files={"file": ("recursive_contracts.md", md_bytes, "text/markdown")},
        )
        assert up.status_code == 200
        doc_id = up.json()["document"]["id"]

        hits = client.post("/api/corpus/search", json={"query": "detail_index constraints"}).json()
        assert any(h["document"]["id"] == doc_id for h in hits["hits"])

        # Direct helper test
        store = app.state.memcanvas.workspace.store
        doc, chunks = ingest_markdown_text(
            store, tmp_path / "ws_corpus" / "corpus", title="Extra Note", text="Quantum graph note."
        )
        assert doc.id.startswith("doc_")
        assert len(chunks) == 1


def test_hybrid_search_ranks_with_an_injected_embedder(tmp_path: Path) -> None:
    class LocalEmbedder:
        def embed(self, texts):
            return [(1.0, 0.0) if "other" not in text else (0.0, 1.0) for text in texts]

    app = create_app(tmp_path / "ws", auto_seed_demo=False)
    with TestClient(app) as client:
        state = app.state.memcanvas
        for title in ("primary", "other"):
            ingest_markdown_text(
                state.workspace.store, tmp_path / "corpus", title=title, text=f"needle {title}"
            )
        state._hybrid_embedder = LocalEmbedder()
        result = client.post("/api/corpus/search", json={"query": "needle", "mode": "hybrid"})
        assert result.status_code == 200
        assert result.json()["mode"] == "hybrid_rrf"
        assert len(result.json()["hits"]) == 2
