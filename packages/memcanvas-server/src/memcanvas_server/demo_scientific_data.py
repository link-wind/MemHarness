"""Static fixture data (layouts and literature provenance chunks) for the scientific demo."""

from __future__ import annotations

from memcanvas.domain.models import NodeViewState

SCIENTIFIC_LAYOUTS: tuple[NodeViewState, ...] = (
    NodeViewState(canvas_id="comp_retrieval_proposal", node_id="imp_indexing", x=60, y=60),
    NodeViewState(canvas_id="comp_retrieval_proposal", node_id="imp_protocol", x=460, y=60),
    NodeViewState(canvas_id="comp_retrieval_proposal", node_id="q_design", x=260, y=310),
    NodeViewState(canvas_id="comp_retrieval_proposal", node_id="d_vortex", x=260, y=520),
    NodeViewState(canvas_id="lit_indexing", node_id="n_helios", x=60, y=60),
    NodeViewState(canvas_id="lit_indexing", node_id="n_helios_caveat", x=60, y=270),
    NodeViewState(canvas_id="lit_indexing", node_id="n_vortex", x=420, y=60),
    NodeViewState(canvas_id="lit_indexing", node_id="n_chrono_old", x=760, y=60),
    NodeViewState(canvas_id="lit_indexing", node_id="n_chrono_refute", x=760, y=270),
    NodeViewState(canvas_id="lit_protocol", node_id="n_sla", x=60, y=80),
    NodeViewState(canvas_id="lit_protocol", node_id="n_kestrel_v1", x=420, y=80),
    NodeViewState(canvas_id="lit_protocol", node_id="n_kestrel_leak", x=420, y=290),
)

SCIENTIFIC_DEMO_DOCS: tuple[tuple[str, str, list[str], str, str], ...] = (
    (
        "P-ALG-1",
        "HeliosIndex: Spectral Sparse-Graph Indexing for Multi-Hop Retrieval",
        ["L. Chen", "M. Park"],
        "sec4",
        (
            "Section 4. Main Results: HeliosIndex achieves 93.4% recall@10 on static "
            "multi-hop scientific citation graphs (5k-node benchmark), outperforming BM25 "
            "and flat dense retrieval by +8.2 points."
        ),
    ),
    (
        "P-ALG-2",
        "VortexTree: Logarithmic Streaming Updates for Dynamic Research Graphs",
        ["S. Patel", "Y. Wu"],
        "table2",
        (
            "Table 2. Dynamic Scaling Results: Up to 200k streaming nodes, VortexTree "
            "maintains 89.1% recall@10 with O(log N) incremental inserts, 11ms p99 update "
            "latency, and 14GB single-GPU VRAM footprint."
        ),
    ),
    (
        "P-ALG-3",
        "Spectral Conditioning Bottlenecks in Growing Graph Indexes",
        ["A. Novak", "H. Lin"],
        "sec5.2",
        (
            "Section 5.2 Scalability Limits: Once corpus size exceeds 8,000 nodes under "
            "continuous insertion, HeliosIndex must run full-corpus spectral "
            "re-orthogonalization, spiking p99 latency to 4.2s and VRAM above 64GB."
        ),
    ),
    (
        "P-ALG-4",
        "Stress-Testing Hash-Based Citation Indexes under Temporal Drift",
        ["K. Sato"],
        "sec3.4",
        (
            "Section 3.4 Refutation of ChronoHash: Contrary to static benchmarks (P-ALG-0), "
            "ChronoHash recall collapses from 95.0% to 41.2% under realistic streaming "
            "citation drift. Dynamic workloads should migrate to VortexTree."
        ),
    ),
    (
        "P-SYS-2",
        "Production Hardware SLAs for Local-First Scientific Memory",
        ["Systems Working Group"],
        "sec3",
        (
            "Section 3. Operational Envelope: Production research corpora scale continuously "
            "between 50k and 120k nodes with daily streaming additions. Deployments must fit "
            "within a single 24GB VRAM GPU and sustain <50ms p99 incremental update latency."
        ),
    ),
    (
        "P-SYS-3",
        "Template Leakage Audit of the Kestrel Temporal Benchmark",
        ["R. Gomez", "Z. Zhou"],
        "sec4.1",
        (
            "Section 4.1 Audit Findings: Kestrel-v1 leaks 27% of query templates between "
            "training and test folds, invalidating leaderboard comparisons. All reproducible "
            "evaluations must strictly adopt the leakage-free Kestrel-v2 split."
        ),
    ),
)
