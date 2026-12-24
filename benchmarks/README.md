# MemHarness Multi-Session Coding & Memory Ablation Benchmark

A reproducible, zero-dependency evaluation suite comparing four memory and harness strategies across **5 realistic multi-session codebase evolution tracks (20 sequential tasks)** under a shared context budget.

![MemHarness Benchmark Summary](../docs/assets/benchmark-ablation.svg)

## Latest Replay Results

Run `uv run python -m benchmarks.runner --mode replay` to reproduce exact metrics in `results/latest.json` and `docs/assets/benchmark-ablation.svg`.

| Baseline | Pass@1 | Final Pass | Inv. Regr. (A1) | Inv. Regr. (Final) | Stale-Rule Catch | Avg Ctx Tokens | Tokens/Solved |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `no_memory` | 75% | 75% | 100% | 100% | 0% | 118 | 157 |
| `flat_markdown` | 75% | 75% | 80% | 80% | 0% | 228 | 304 |
| `lexical_rag` | 90% | 90% | 20% | 20% | 0% | 96 | 107 |
| `memharness` | 95% | 100% | 0% | 0% | 100% | 248 | 250 |

> **Transparency Note — Replay vs Live Mode**
> - **`--mode replay` (default, zero-cost, deterministic)** measures **context-visibility under a strict shared token budget, real SHA-256 `code_ref` drift detection, real `trace_impact` graph propagation, and the verify-repair gate**. Every baseline creates real temporary Git repos, executes real Python verification scripts, and runs real memory storage (`AGENTS.md`, TF-IDF chunks, or the real `MemCanvasWorkspace` SQLite DB + `ContextCompiler`). The synthesis actor is a deterministic information-barrier function that only inspects the exact compiled context text delivered by that baseline (plus real test traceback feedback on repair retries). It does **not** claim to benchmark LLM reasoning quality.
> - **`--mode live --driver codex|claude|gemini|custom`** executes the exact same 20 tasks, repositories, context packets, and real verification suites against a live coding CLI and records real wall-clock latency and reported token usage.

## Fair Comparison Controls

All 4 baselines run on the **same 5 tracks × 4 sessions (20 tasks)** with the **exact same `token_budget` (default: `450` tokens)** measured by `memcanvas.compiler.context_compiler.estimate_tokens`:

| Baseline | Context Mechanism | Drift Detection | Verify-Repair Loop |
| --- | --- | --- | --- |
| `no_memory` | Task prompt + target file excerpt clipped to budget | None | No |
| `flat_markdown` | Append-only `AGENTS.md` clipped from the tail to budget | None | No |
| `lexical_rag` | Stopword-filtered TF-IDF cosine retrieval over unanchored chunks within budget | None | No |
| `memharness` | Real `MemCanvasWorkspace` + `Capsule` auto-rescued `system_caveat_refs` + `build_coding_task_packet` + `analyze_canvas_drift` + `trace_impact` allocated inside budget | Real SHA-256 line-level `code_ref` drift check | Real tests + `memharness-guards` (`<= 1` retry) |

## Evolution Tracks (S1 → S2 → S3 → S4)

1. **`lock_order` (Concurrency):** Dual-DB AB-BA deadlock invariant (`memcanvas.db` before `harness.db` in `storage.py`). S2–S3 add telemetry/pagination and shift line offsets; S4 implements `batch_sync.py` tested by a lock-order deadlock detector.
2. **`auth_cache` (Security):** Tenant-scoped cache key invariant (`(project_id, resource_id)` in `cache.py`). S2–S3 add audit formatting and hit/miss counters; S4 implements `batch_cache.py` tested for cross-tenant IDOR isolation.
3. **`upload_security` (Security):** Streaming byte-cap abort (`413`) and `Content-Security-Policy: sandbox` header (`uploads.py`). S2–S3 add MIME helpers and filename sanitization; S4 implements `reupload.py` tested with a lazy chunk generator.
4. **`git_checkpoints` (Tooling):** Scratch `GIT_INDEX_FILE` invariant (`checkpoints.py`) so snapshots never mutate the user's `.git/index`. S2–S3 add CLI formatting and `short_sha`; S4 implements `prune_checkpoints.py` tested via `git diff --cached --name-only`.
5. **`schema_migration` (Database):** `DROP VIEW IF EXISTS approved_memory_sources` before `CREATE TABLE` (`migrate.py`). S2–S3 add audit tables and `schema_version`; S4 implements `migrate_v3.py` tested against a legacy SQLite VIEW **plus** an unmentioned `PRAGMA user_version == 3` edge assertion exercised by the verify-repair gate.

## Reproducing

```bash
# Deterministic zero-cost replay ablation (JSON + SVG chart)
uv run python -m benchmarks.runner --mode replay

# Custom token budget / output paths
uv run python -m benchmarks.runner --mode replay --token-budget 400 \
  --output benchmarks/results/latest.json \
  --chart docs/assets/benchmark-ablation.svg

# Live coding CLI evaluation
uv run python -m benchmarks.runner --mode live --driver codex
uv run python -m benchmarks.runner --mode live --driver custom --driver-cmd "my-agent --prompt"
```

## Metrics

- **`pass_at_1`**: Fraction of all 20 tasks passing real verification on attempt 1.
- **`pass_final`**: Fraction passing after optional harness verify-repair retry (`<= 1`).
- **`invariant_regression_rate`**: Fraction of invariant-guarded S4 tasks that violated S1's invariant (attempt 1 and final).
- **`stale_rule_catch_rate`**: Fraction of post-refactor tasks with drifted SHA-256 `code_ref` anchors flagged **before** editing.
- **`avg_context_tokens`**: Mean delivered context tokens per task (always `<= token_budget`).
- **`tokens_per_solved_task`**: Total delivered tokens (including repair feedback) divided by solved tasks.
