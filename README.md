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

Evaluated across all **500 real multi-session questions** from [`xiaowu0162/longmemeval-cleaned`](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned) (`longmemeval_s_cleaned.json`, avg 47.7 sessions / ~130k tokens per question) under a **strict information barrier** (retrievers see only `(haystack_sessions, haystack_dates, haystack_session_ids, question, question_date)`; `answer`, `answer_session_ids`, `question_type`, `question_id`, and turn-level `has_answer` are stripped before retrieval).

*Mode: `retrieval_bitemporal` (offline Retrieval + Bi-Temporal Evaluation; optional `--mode qa --driver <cmd>` hook for end-to-end LLM grading) · Axes: `IE`=Recall@5 (150), `MS`=All-Recall@5 (121), `KU`=latest-weighted NDCG@5 (72), `TR`=Recall@5 (127), `AB`=Abstention Accuracy (30) · Full report: [`benchmarks/results/longmemeval_s.json`](benchmarks/results/longmemeval_s.json)*

| Baseline | Overall | Recall@5 | NDCG@5 | Avg Tokens | IE | MS | KU | TR | AB | False Abst. |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `full_context` (4k recency window / full ref) | 3.1% | 3.3% | 3.5% | 130,019 | 6.0 | 0.0 | 4.6 | 2.6 | 0.0 | 0.0% |
| `flat_vector` (session cosine top-5) | 48.0% | 58.2% | 51.1% | 1,500 | 64.0 | 28.9 | 56.4 | 53.7 | 0.0 | 0.0% |
| `bm25_vector` (session FTS5 + cosine RRF) | 69.3% | 79.7% | 72.9% | 1,500 | 86.0 | 55.4 | 76.6 | 75.1 | 0.0 | 0.0% |
| **`memharness_bitemporal`** (turn-level 3-way + guard) | **80.8%** | **88.3%** | **83.4%** | **542** | **92.0** | **71.9** | **86.1** | **85.1** | **30.0** | **7.0%** |

> **Compression & Ordering:** `memharness_bitemporal` compresses avg context from `130,019` full-haystack tokens down to **`542` tokens (`239.9x` compression)** while ranking the latest gold session #1 on **`59.7%`** of `knowledge-update` questions (vs `44.4%` BM25+Vector, `29.2%` Flat Vector).

Reproduce locally:

```bash
# Full 500-question official LongMemEval_S evaluation (auto-downloads with hf-mirror fallback)
uv run python -m benchmarks.longmemeval.runner --output benchmarks/results/longmemeval_s.json

# Stratified mini-sample or optional live LLM QA hook
uv run python -m benchmarks.longmemeval.runner --limit 50
uv run python -m benchmarks.longmemeval.runner --mode qa --driver codex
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
