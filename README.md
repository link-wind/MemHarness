# MemHarness

**Flat `CLAUDE.md` files rot as codebases evolve, and unisolated coding agents lose cross-tool memory or silently regress invariants.** MemHarness (`v0.8`) combines a **cross-tool bi-temporal memory hub** (`temporal_memory.db` with 3-way hybrid retrieval, soft-invalidation, and MCP integration for Claude Code, Codex CLI, Cursor, and T3 Code), **code-anchored contractual memory** ([MemCanvas](https://github.com/link-wind/MemCanvas)), a **deterministic verification harness** (`init` / `audit` / `run --verify` / `memharness-guards`), and an **isolated multi-CLI execution runtime**.

> **Version:** `v0.8.0` · **Memory Engine:** Bi-Temporal Graph (`temporal_memory.db`) + `MemCanvas@v0.4.0` · **License:** Local-first / source-available workspace · **Deep-Dive:** [docs/engineering-deep-dive.md](docs/engineering-deep-dive.md)

---

## Architecture

Three strictly separated layers keep portable project memory independent from execution state and optional GUI chrome:

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Layer 1 — Closed-Loop Execution & Verification Harness                     │
│  ├── packages/memharness-cli/     `memharness init|audit|run|guards|status`│
│  │                                 `run --worktree --verify <cmd>` loop    │
│  ├── packages/memharness-guards/  Monotonic static architecture ratchets   │
│  ├── Execution Sandbox            Exclusive Git Worktree leases, hidden-   │
│  │                                ref turn checkpoints, McpHttpSecretProxy │
│  └── harness.db (SQLite WAL)      25 operational/coordination tables       │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ embeds MemoryProvider -> MemCanvasProvider
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Layer 2 — Contractual Memory Plane (MemCanvas@v0.4.0)                      │
│  ├── packages/memharness-memory/  `MemCanvasProvider` lifecycle adapter    │
│  ├── .memcanvas/memcanvas.db      Portable memory (18 tables + FTS5)       │
│  ├── .memcanvas/temporal_memory.db  Optional cross-tool fact graph         │
│  ├── Drift & Validation           Line-level SHA-256 `code_ref` drift,     │
│  │                                L1/L2 contract validation, TaskPacket    │
│  └── Cross-Process EventBridge    Dual-cursor polling -> Ride-Along queue  │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ localhost FastAPI + first-frame auth WS
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Layer 3 — Optional Visual Control Plane (apps/desktop)                     │
│  ├── Tauri v2 (Rust) Sidecar      Mutex+Condvar watchdog, PGID/Win32 Job   │
│  └── React 19 + Zustand           O(active) rAF streaming, acyclic store   │
│                                   DAG, graph/diff/worktree workbench       │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## Official `LongMemEval_S` Benchmark (500 Questions)

The runner evaluates retrieval and abstention on [LongMemEval_S](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned). Each retriever sees only the sessions, dates, session IDs, question and question date. The scorer alone sees the answers, gold session IDs, question type, question ID and other evaluation metadata. The loader drops turn-level `has_answer` flags.

`memharness_bitemporal` writes every turn to a fresh in-memory `TemporalMemoryStore` and calls `HybridRetriever.search_sessions` at the end of the question's calendar date (`YYYY-MM-DDT23:59:59Z`, matching the dataset's day-granularity timestamps with synthetic same-day HH:MM times; later-day memories remain ineligible). The session-level cosine and BM25 + vector baselines rank the supplied haystack. `full_context` measures the latest sessions in a 4,096-token window. The report lists the average full history cost separately under `avg_full_haystack_tokens`.

The retrieval score (`overall_accuracy` in JSON) averages per-question scores. IE and TR use Recall@5, MS uses All-Recall@5, KU uses latest-weighted NDCG@5 and AB measures abstention on unanswerable questions. The runner also reports false abstention on answerable questions. It does not grade generated answers.

*Reproduced report: [`benchmarks/results/longmemeval_s.json`](benchmarks/results/longmemeval_s.json) · Run ID: `longmemeval-s-500-20261225T101324Z` · Mode: `retrieval_bitemporal` (500 questions, `21.49s`, avg full haystack: `130,019` tokens)*

| Baseline | Retrieval Score | R@5 | NDCG@5 | Avg Ctx Tokens | IE | MS | KU | TR | AB | F-Abs |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `Recency Window (4k)` | 3.1% | 3.3% | 3.5% | 3,074 | 6.0 | 0.0 | 4.6 | 2.6 | 0.0 | 0.0% |
| `Flat Vector RAG (Session)` | 48.0% | 58.2% | 51.1% | 1,500 | 64.0 | 28.9 | 56.4 | 53.7 | 0.0 | 0.0% |
| `BM25 + Vector (Session RRF)` | 69.3% | 79.7% | 72.9% | 1,500 | 86.0 | 55.4 | 76.6 | 75.1 | 0.0 | 0.0% |
| **`MemHarness Bi-Temporal (Live Engine)`** | **83.3%** | **91.7%** | **87.6%** | **550** (`236.4×` vs 130k) | **92.0** | **76.9** | **88.2** | **89.9** | **26.7** | **2.8%** |

```bash
# Full run for the desktop evaluation view
uv run python -m benchmarks.longmemeval.runner --output benchmarks/results/longmemeval_s.json

# Keep a stratified smoke test separate from the full report
uv run python -m benchmarks.longmemeval.runner --limit 50 --output /tmp/longmemeval-smoke.json
```

---

## Cross-Tool Bi-Temporal Memory Hub CLI

Share one isolated SQLite WAL bi-temporal graph (`temporal_memory.db`) across Claude Code, Codex CLI, Cursor, and T3 Code:

```bash
# Print or apply MCP server config for your coding tools (dry-run by default)
uv run memharness mcp-install --target claude --apply
uv run memharness mcp-install --target codex

# Incrementally import local Claude Code & Codex CLI JSONL sessions (idempotent)
uv run memharness sync-sessions --source all --limit 20

# Ingest & recall bi-temporal memories from the terminal
uv run memharness remember "WebSocket gateway switched from query token auth to first-frame JSON auth." --namespace mem://projects/memharness/auth
uv run memharness recall "WebSocket auth" --as-of 2026-12-25 --budget 1024
```

Coding turns recall up to five relevant facts from an existing graph within a 360-token budget. Completed server turns and successful `run --capture-verified` turns mirror durable MemCanvas updates under `mem://projects/<slug>`. Replaying the same run and update index leaves the graph unchanged. Ambient recall and workspace backup never create a missing graph. Backups include the graph when present, and restore validates it before activation.

Both services run locally by default. To opt into an OpenAI-compatible service, set its mode, base URL (including any `/v1` prefix), and model in the environment of the server, CLI, or MCP process.

| Feature | Mode | Connection settings |
| --- | --- | --- |
| Embeddings | `MEMHARNESS_TEMPORAL_EMBEDDER=local` or `openai` | `MEMHARNESS_EMBEDDING_BASE_URL`, `MEMHARNESS_EMBEDDING_MODEL`, optional `MEMHARNESS_EMBEDDING_API_KEY` and `MEMHARNESS_EMBEDDING_DIM` (default 1536) |
| Fact extraction | `MEMHARNESS_TEMPORAL_EXTRACTOR=rule` or `llm` | `MEMHARNESS_LLM_BASE_URL`, `MEMHARNESS_LLM_MODEL`, optional `MEMHARNESS_LLM_API_KEY` |

Remote embeddings send search prompts, newly ingested episode text, entity names, and fact text to `/embeddings`. Remote extraction sends episode text, namespace, and event time to `/chat/completions`. If a request fails, the engine uses local embeddings or bilingual rules. Vectors of different lengths contribute zero cosine similarity, while text and graph search remain available.

---

## Multi-Session Coding Benchmark & Ablation

![Multi-Session Ablation](docs/assets/benchmark-ablation.svg)

<!-- BENCHMARK_TABLE_START -->
*Mode: `replay` (deterministic context-visibility & verify-repair ablation) · Budget: `450` tokens · 5 repos × 4 sequential sessions = `20` tasks/baseline · Full trace: [`benchmarks/results/latest.json`](benchmarks/results/latest.json)*

| Baseline | Pass@1 | Final Pass | Inv. Regr. (A1) | Inv. Regr. (Final) | Stale-Rule Catch | Avg Ctx Tokens | Tokens / Solved |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `no_memory` | 75% | 75% | 100% | 100% | 0% | 118 | 157 |
| `flat_markdown` (`AGENTS.md`/`CLAUDE.md`) | 75% | 75% | 80% | 80% | 0% | 228 | 304 |
| `lexical_rag` (top-k BM25 chunks) | 90% | 90% | 20% | 20% | 0% | 96 | 107 |
| **`memharness`** (`MemCanvas` + verify-repair) | **95%** | **100%** | **0%** | **0%** | **100%** | **248** | **250** |
<!-- BENCHMARK_TABLE_END -->

Reproduce locally:

```bash
# Deterministic offline replay ablation (no API keys required)
uv run python -m benchmarks.runner --mode replay

# Live coding-CLI benchmark against configured local agents
uv run python -m benchmarks.runner --mode live
```

---

## The Closed-Loop Workflow (60-Second CLI Demo)

Anchor an architectural rule to real code, catch drift before running an agent, and execute in an isolated Git worktree gated by deterministic verification:

```bash
# 1. Initialize workspace and record a contractual rule anchored to code
uv run memharness init --rule "WS First-Frame Auth::Auth middleware must reject query-string tokens on WebSocket upgrades"

# 2. Audit contracts & SHA-256 code_ref drift before spending tokens
uv run memharness audit --strict --report-html audit.html

# 3. Run inside an isolated worktree, verify with pytest, retry on failure,
#    capture verified lessons back into memory, and emit an execution trace
uv run memharness run \
  --worktree \
  --verify "pytest -q" \
  --max-retries 2 \
  --capture-verified \
  --report-html trace.html \
  --prompt "Enforce first-frame WS auth without breaking existing reconnect tests"
```

---

## Engineering Highlights (5 Systems Deep-Dives)

Full **Problem → Invariant / Architecture → Failure Modes Handled → Verification** write-ups live in [docs/engineering-deep-dive.md](docs/engineering-deep-dive.md).

1. **Dual-SQLite Isolation, Lock-Order Discipline & Cross-Process `EventBridge`**
   Portable memory (`memcanvas.db`) and high-churn runtime state (`harness.db`) live in separate WAL databases with strict lock ordering (`memory.db` → `harness.db`), lossless legacy split migration (`.pre-split.bak`), and dual-cursor event deduplication that bridges external MCP edits into active sessions' Ride-Along queues.
   *Code:* [`workspace.py`](packages/memcanvas-server/src/memcanvas_server/harness/workspace.py) · [`store.py`](packages/memcanvas-server/src/memcanvas_server/harness/storage/store.py) · [`split_migration.py`](packages/memcanvas-server/src/memcanvas_server/harness/storage/split_migration.py) · [`event_cursor.py`](packages/memcanvas-server/src/memcanvas_server/runtime/event_cursor.py) · [`event_bridge.py`](packages/memcanvas-server/src/memcanvas_server/harness/event_bridge.py)

2. **Code-Anchored Contractual Memory & Line-Level SHA-256 Drift Detection**
   Rules bind to `code_ref` attachments (`uri`, `line_start`, `line_end`, `sha256`). Deterministic checks classify refs as `ok`, `stale`, `missing`, or `untracked` under `allowed_code_roots` enforcement, and `code_drift` notices ride safely into resumed sessions with bounded token budgets.
   *Code:* [`memcanvas_provider.py`](packages/memharness-memory/src/memharness_memory/memcanvas_provider.py) · [`corpus.py`](packages/memcanvas-server/src/memcanvas_server/routers/corpus.py) · [`memory_items.py`](packages/memcanvas-server/src/memcanvas_server/routers/memory_items.py) · [`ride_along.py`](packages/memcanvas-server/src/memcanvas_server/coding/ride_along.py)

3. **Isolated Multi-CLI Sandbox: Worktree Leases, Hidden-Ref Checkpoints & `McpHttpSecretProxy`**
   Parallel agent runs execute inside registered `wt_<hex>` Git worktrees guarded by a partial unique SQLite writer lease and repo-level lock, bracketed by scratch-index hidden-ref checkpoints (`refs/memcanvas/checkpoints/...`) with atomic `pre-rewind` rollback, while an ephemeral `127.0.0.1:0` proxy injects secret MCP HTTP headers outside CLI `argv`/`env`.
   *Code:* [`worktree.py`](packages/memcanvas-server/src/memcanvas_server/coding/worktree.py) · [`checkpoints.py`](packages/memcanvas-server/src/memcanvas_server/coding/checkpoints.py) · [`run_schema.py`](packages/memcanvas-server/src/memcanvas_server/harness/storage/run_schema.py) · [`host_mcp_http_proxy.py`](packages/memcanvas-server/src/memcanvas_server/coding/host_mcp_http_proxy.py) · [`host_mcp_wire.py`](packages/memcanvas-server/src/memcanvas_server/coding/host_mcp_wire.py)

4. **Zero-Query-Token First-Frame WS Auth & Native Tauri v2 Sidecar Watchdog**
   `/ws/events` rejects `?token=` query strings (`4401`) and validates bearer credentials via first-frame JSON auth within 5 s using constant-time comparison. The Rust sidecar manager coordinates startup/restart/shutdown with `Mutex` + `Condvar`, drains stdout to prevent `SIGPIPE`, rotates logs at 5 MiB, and reaps orphan trees via POSIX process groups and Win32 kill-on-close Job Objects.
   *Code:* [`event_stream.py`](packages/memcanvas-server/src/memcanvas_server/routers/event_stream.py) · [`sessionApi.ts`](apps/desktop/src/api/sessionApi.ts) · [`sidecar.rs`](apps/desktop/src-tauri/src/sidecar.rs) · [`main.py`](packages/memcanvas-server/src/memcanvas_server/main.py)

5. **Self-Contained `memharness-guards` Ratchets & O(active) Frontend Architecture**
   Monotonic static checks enforce line budgets across 709 scoped source files (0 production monolith exemptions), AST package boundaries (198 Python files), UI tokens/CSS allowlists, frontend store/DOM-event boundaries, OpenAPI sync, and lazy-chunk import closures. Streaming deltas coalesce via `requestAnimationFrame` with detached idle subscribers and an acyclic store DAG.
   *Code:* [`runner.py`](packages/memharness-guards/src/memharness_guards/runner.py) · [`max_lines.py`](packages/memharness-guards/src/memharness_guards/max_lines.py) · [`package_boundaries.py`](packages/memharness-guards/src/memharness_guards/package_boundaries.py) · [`check_frontend_boundaries.mjs`](scripts/ratchets/check_frontend_boundaries.mjs) · [`useStreamingTextStore.ts`](apps/desktop/src/stores/useStreamingTextStore.ts) · [`storeEvents.ts`](apps/desktop/src/stores/storeEvents.ts)

*Verified baseline:* 645+ Pytest · 406 Vitest · 56 Playwright E2E · native macOS `.app`/`.dmg` packaging.

---

## Optional Desktop Workbench

MemHarness runs fully headless from the CLI, or launches the local-first Tauri v2 + React 19 workbench on top of the same `memcanvas-server` daemon:

![MemHarness Desktop Workbench](docs/assets/workbench-showcase.png)

---

## Quickstart & Verification

```bash
# Install workspace dependencies (pins MemCanvas@v0.4.0 via uv.lock)
uv sync --dev

# Inspect workspace status & supported CLI drivers
uv run memharness status

# Dry-run packet compilation (no CLI invocation)
uv run memharness run --driver codex --prompt "Inspect auth module" --dry-run

# Start the local control plane daemon + optional Desktop Workbench
uv run memharness server --workspace /path/to/repo/.memcanvas --dev
cd apps/desktop && npm install && npm run dev
```

### Verification Suite

```bash
# Static architecture ratchets (5/5 without dist; 6/6 with --require-dist after desktop build)
uv run memharness guards
uv run memharness guards --require-dist

# Parallel backend, dual-DB, sandbox, and harness tests
uv run pytest -n auto --dist loadscope

# Frontend unit tests & lazy-bundle gate
cd apps/desktop && npm test && npm run build
cd .. && uv run memharness guards --require-dist
```
