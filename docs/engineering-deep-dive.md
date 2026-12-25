# MemHarness Engineering Deep-Dive

This document is a code-grounded reference for systems engineers reviewing MemHarness's core runtime and harness invariants (originally authored for `v0.7.1`, still applicable to `v0.8.0+`). Every module path, invariant, SQL constraint, and trade-off below matches the repository implementation directly.

For the high-level thesis, CLI quickstart, and `v0.8.0+` cross-tool bi-temporal memory hub (`temporal_memory.db` & live `LongMemEval_S` benchmark), see [README.md](../README.md) and [architecture.md](architecture.md).

### At-a-Glance Invariant Matrix

| Subsystem | Core Invariant | Enforcement Mechanism | Failure Mode Eliminated |
| --- | --- | --- | --- |
| Dual-SQLite + `EventBridge` | `memcanvas.db` lock acquired before `harness.db`; external writes bridged once | `dual_transaction()`, `_local_seqs`, `RevisionClock` 52-bit epoch | AB/BA deadlocks, self-echo loops, memory/runtime coupling |
| Contractual Memory & Drift | `code_ref` state ∈ `{ok, stale, missing, untracked}` within allowed roots | SHA-256 digest compare, `allowed_code_roots()`, capped Ride-Along | Stale `CLAUDE.md` rot, path traversal, prompt-budget blowup |
| Multi-CLI Sandbox | Single active writer per worktree; real Git index untouched; no secrets in `argv`/`env` | Partial unique SQL index, scratch `GIT_INDEX_FILE`, `127.0.0.1:0` proxy | Concurrent repo corruption, irreversible edits, credential leaks |
| WS Auth & Sidecar Watchdog | No `?token=` query auth; zero orphaned sidecars on crash/shutdown race | First-frame `hmac.compare_digest`, `Mutex+Condvar`, PGID / Win32 Job Object | Token leakage in logs, hung exits, lingering WAL lock holders |
| Repo Ratchets & UI Runtime | Monotonic complexity/boundary ceilings; O(active) token rendering | `memharness-guards` (6 checks), `rAF` coalescing + `idle` store, store DAG | Monolith creep, import cycles, whole-map React re-render storms |

---

## 1. Dual-SQLite Isolation, Lock-Order Discipline & Cross-Process `EventBridge`

**Sources:** [`workspace.py`](../packages/memcanvas-server/src/memcanvas_server/harness/workspace.py) · [`store.py`](../packages/memcanvas-server/src/memcanvas_server/harness/storage/store.py) · [`split_migration.py`](../packages/memcanvas-server/src/memcanvas_server/harness/storage/split_migration.py) · [`event_cursor.py`](../packages/memcanvas-server/src/memcanvas_server/runtime/event_cursor.py) · [`event_bridge.py`](../packages/memcanvas-server/src/memcanvas_server/harness/event_bridge.py) · [`event_bus.py`](../packages/memcanvas-server/src/memcanvas_server/runtime/event_bus.py)

### Problem
Long-horizon agent workspaces combine two workloads with incompatible lifecycles:
- **Portable project memory** (`memcanvas.db`, 18 tables + FTS5) must remain clean, shareable across external CLIs via standalone `memcanvas-mcp`, and safe to commit or archive.
- **Operational execution state** (`harness.db`, 25 tables in `HARNESS_TABLE_ORDER`) sees high-frequency churn: runs, spans, leases, checkouts, bot suggestions, and ride-along queues.

Co-locating them in a single SQLite file couples external MCP writers to runtime lock contention and leaks execution noise into portable memory.

### Invariant / Architecture
- **Strict Dual-DB Composition:** `HarnessWorkspace` subclasses `MemCanvasWorkspace` and opens a sibling `harness.db` via `HarnessSQLiteStore` (WAL mode, `busy_timeout = 5000`, `foreign_keys = ON`, `RLock`-wrapped `LockedSqliteConnection`). Cross-DB invariants are wired through explicit callbacks rather than cross-DB foreign keys:
  - `set_approval_checker(harness_store.is_candidate_approved)`
  - `register_before_canvas_delete(harness_store.check_canvas_delete_guards)`
  - `register_after_canvas_delete(harness_store.cascade_delete_canvas)`
  - `register_proposal_decision(harness_store.record_proposal_decision)`
- **Total Lock Order:** `dual_transaction()` and `dual_read()` always acquire `memcanvas.db` first, then `harness.db`, eliminating AB/BA deadlocks across threads.
- **Dual-Cursor `EventBridge`:** `ServerState` tracks three pieces of state: `_last_synced_seq` (for WebSocket delivery), `_last_bridged_seq` (for Ride-Along injection), and `_local_seqs` (in-process writes recorded by `record_local_event`). On `lifespan` polls (`poll_workspace_events`), the server queries `since_seq = min(_last_synced_seq, _last_bridged_seq)` when WS clients are connected (otherwise `_last_bridged_seq`). Any committed event in `memcanvas.db` with `seq > _last_bridged_seq` and `seq ∉ _local_seqs` is treated as an external process write (e.g., standalone Claude Code / Codex MCP edit) and bridged via `bridge_external_memory_events` for the five mutation types in `_BRIDGED_MEMORY_EVENTS`:
  `canvas.node_upserted`, `canvas.snapshot_committed`, `capsule.packed`, `capsule.imported`, `memory.proposal_accepted`.
- **Epoch-Scoped WS Replay:** `WebSocketEventHub` seeds its `RevisionClock` with `secrets.randbits(52)` and maintains a bounded ring (`capacity = 512`). Cursors outside `[current - len(history), current]` or across a `workspace.switched` event emit `sync.reset`, forcing an authoritative read instead of replaying stale state.

### Failure Modes Handled
- **Pre-split legacy workspaces:** `split_legacy_memory_db()` creates a WAL-consistent `.pre-split.bak` before touching the DB, drops `workbench_run`/`workbench_event` triggers during bulk copy to avoid duplicate timeline rows, preserves `rowid`/`cursor`/`number` primary keys and `sqlite_sequence` high-water marks, materializes accepted candidates into `approved_memory_sources`, then drops harness tables from `memcanvas.db`.
- **Partial open failures:** If `HarnessSQLiteStore` initialization or migration throws, `HarnessWorkspace.__init__` closes both stores so no leaked WAL handle blocks retries.
- **Self-echo & slow WS clients:** `_local_seqs` prevents in-process mutations from re-bridging to active agents. If a client's `asyncio.Queue` fills, `_deliver` drains it and enqueues a single `sync.reset` rather than blocking producer threads.
- **Corrupt restored backups:** `validate_harness_database()` verifies the SQLite magic header, required core tables/columns, absence of unexpected views, exact normalized trigger DDL, and `PRAGMA integrity_check(1)` before activating an uploaded `harness.db`.

### Verification
- `tests/` dual-DB, split-migration, and event-bridge suites exercise row-parity migration, delete guards, concurrent `dual_transaction` ordering, and external write bridging.

---

## 2. Code-Anchored Contractual Memory & Line-Level SHA-256 Drift Detection

**Sources:** [`memcanvas_provider.py`](../packages/memharness-memory/src/memharness_memory/memcanvas_provider.py) · [`corpus.py`](../packages/memcanvas-server/src/memcanvas_server/routers/corpus.py) · [`memory_items.py`](../packages/memcanvas-server/src/memcanvas_server/routers/memory_items.py) · [`canvas.py`](../packages/memcanvas-server/src/memcanvas_server/routers/canvas.py) · [`ride_along.py`](../packages/memcanvas-server/src/memcanvas_server/coding/ride_along.py)

### Problem
Flat Markdown instruction files (`CLAUDE.md`) have no binding to the lines of code they constrain. When a refactor moves or alters a referenced function, stale rules stay silently injected until an agent obeys obsolete instructions or ignores the entire file due to prompt fatigue.

### Invariant / Architecture
- **Provider Abstraction:** `MemCanvasProvider` adapts independent `memcanvas-core` operations (`compile_task_packet`, `recall_ambient`, `capture_turn`, `analyze_drift`, `trace_impact`, `preview_tidy` / `apply_tidy` / `undo_tidy`, `scan_salvage`) into a clean lifecycle contract consumed by both the headless CLI and server runtime.
- **Anchored `code_ref` State Machine:** Memory nodes attach `code_ref` records carrying `uri`, optional `line_start`/`line_end`, and expected `sha256`. On preview (`POST /api/attachments/code-preview`), item inspection (`memory_items._item`), and deterministic lint (`canvas.py`), each ref is classified into exactly one state:
  - `missing` — target file no longer exists
  - `untracked` — exists but lacks an expected `sha256`
  - `ok` — live digest matches `expected_sha256`
  - `stale` — live digest diverged from `expected_sha256`
- **Bounded Ride-Along Injection:** Resumed native CLI sessions receive incremental updates inside `<project-memory-updates>...</project-memory-updates>` blocks instead of rebuilding full context from scratch. `enqueue_turn_updates()` records `memory_updated`, `code_drift`, and `handoff` deltas inside the caller's `harness.db` transaction.

### Failure Modes Handled
- **Path traversal & oversized reads:** `read_code_ref_preview()` enforces `state.allowed_code_roots()` (HTTP `403` on escape) and file size limits (HTTP `413`).
- **Prompt-injection & unbounded queue growth:** `enqueue_ride_along()` rejects unsafe payloads (over 2048 bytes or flagged by `auto_memory.unsafe`), neutralizes XML-like delimiters (`<` → `‹`, `>` → `›`), caps each summary at 240 chars, deduplicates identical pending summaries, and prunes pending rows to the newest 20 per session. `claim_ride_along()` atomically marks at most 5 entries per run within a 1200-char total budget.
- **Out-of-context undo notifications:** `undo_tidy_notifications()` deletes undelivered tidy notices and only notifies sessions that had *already* received the undone tidy run.

### Verification
- Deterministic drift checks run via `/api/attachments/code-preview`, `memory_items`, and `memharness audit --strict`, with unit coverage across drift classification, root confinement, and ride-along caps.

---

## 3. Isolated Multi-CLI Sandbox: Worktree Leases, Hidden-Ref Checkpoints & `McpHttpSecretProxy`

**Sources:** [`worktree.py`](../packages/memcanvas-server/src/memcanvas_server/coding/worktree.py) · [`worktree_cleanup.py`](../packages/memcanvas-server/src/memcanvas_server/coding/worktree_cleanup.py) · [`checkpoints.py`](../packages/memcanvas-server/src/memcanvas_server/coding/checkpoints.py) · [`checkout.py`](../packages/memcanvas-server/src/memcanvas_server/coding/checkout.py) · [`run_schema.py`](../packages/memcanvas-server/src/memcanvas_server/harness/storage/run_schema.py) · [`run_checkouts.py`](../packages/memcanvas-server/src/memcanvas_server/harness/storage/run_checkouts.py) · [`host_mcp_http_proxy.py`](../packages/memcanvas-server/src/memcanvas_server/coding/host_mcp_http_proxy.py) · [`host_mcp_wire.py`](../packages/memcanvas-server/src/memcanvas_server/coding/host_mcp_wire.py)

### Problem
Running multiple Coding CLIs concurrently against a developer's repo introduces three failure classes: (1) overlapping writes corrupting the working tree or staging area, (2) irreversible edits when an agent goes off-rails, and (3) secret MCP credentials leaking into process lists (`ps`), CLI arguments, or child environments.

### Invariant / Architecture
- **Registered Worktrees & Exclusive Writer Leases:**
  - Managed checkouts live exclusively under `<workspace>/checkouts/wt_<32-hex>`. `validate_checkout()` rejects symlinks, junctions, redirected `.git` files, mismatched `--git-dir` vs `--git-common-dir/worktrees/<id>`, missing porcelain registrations, or wrong branches.
  - All Git lifecycle operations run under `lock_repository(root, wait_seconds=10)` with hardened flags (`safe.bareRepository=explicit`, `gc.auto=0`, `core.fsmonitor=false`, `core.hooksPath=/dev/null`, `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `GIT_NO_LAZY_FETCH=1`).
  - Exclusivity is enforced at the database layer via a partial unique index in `run_schema.py`:
    `CREATE UNIQUE INDEX idx_checkout_exclusive_writer ON checkout_leases(checkout_id) WHERE status = 'active' AND role = 'writer'`.
- **Hidden-Ref Scratch-Index Checkpoints:** `snapshot()` creates commits under `refs/memcanvas/checkpoints/<scope>/ordinal/<n>` (and paired staged-tree refs under `refs/memcanvas/indexes/...`) using a disposable `GIT_INDEX_FILE` inside `TemporaryDirectory`, publishing both refs atomically in a single `git update-ref --stdin` transaction. The user's real index, staging area, and branches are never touched. Each scope prunes to `MAX_CHECKPOINTS_PER_SCOPE = 50`.
- **Ephemeral Loopback `McpHttpSecretProxy`:** When launching CLIs like Codex with authenticated HTTP/HTTPS MCP servers, `_codex_exec()` starts a context-managed `ThreadingHTTPServer` bound to `127.0.0.1:0` and hands the CLI only `http://127.0.0.1:<port>/<24-byte-urlsafe-token>`. For stdio MCP servers with custom `env`, it writes a private temp config and wraps execution via `--mcp-stdio` (`os.execvpe`) so keys never leak into the coding CLI's own environment or `argv`.

### Failure Modes Handled
- **Rewind safety & DB-commit failures:** `restore_files()` is a context manager that stays armed *through* the SQLite commit. Before modifying files it snapshots `refs/memcanvas/pre-rewind/<uuid>`, copies the live index to `index.backup`, refuses nested Git repos (`160000`), and aborts if any ignored file overlaps restored paths (`_check_paths`). On exception, it applies the reverse tree transition and restores `index.backup` (or saves an `index.pre-rewind-*` rescue file if recovery fails).
- **Safe worktree removal:** `remove_staged()` renames the checkout directory to `.removing-<id>-<uuid>` on the same filesystem, runs `git worktree prune --expire=now`, and rolls the rename back if pruning fails before deleting the ref or tree.
- **Proxy SSRF / header spoofing / secret leaks:** `_ProxyHandler` requires exactly one loopback `Host` header matching `server_port`, validates route tokens with `secrets.compare_digest`, suppresses `log_message` completely, strips hop-by-hop headers + `proxy-*` + any caller-supplied header colliding with secret names, and relays SSE (`text/event-stream`) and chunked responses incrementally.

### Verification
- Covered by checkout/lease conflict tests, hidden-ref checkpoint & rewind recovery tests, and `McpHttpSecretProxy` header-isolation tests under `tests/`.

---

## 4. Zero-Query-Token First-Frame WS Auth & Native Tauri v2 Sidecar Watchdog

**Sources:** [`event_stream.py`](../packages/memcanvas-server/src/memcanvas_server/routers/event_stream.py) · [`common.py`](../packages/memcanvas-server/src/memcanvas_server/routers/common.py) · [`sessionApi.ts`](../apps/desktop/src/api/sessionApi.ts) · [`sidecar.rs`](../apps/desktop/src-tauri/src/sidecar.rs) · [`main.py`](../packages/memcanvas-server/src/memcanvas_server/main.py)

### Problem
Local desktop control planes face two classic security/reliability bugs: passing bearer tokens in WebSocket query strings (`/ws/events?token=...`, which leak into logs, proxies, and devtools histories), and leaving orphaned Python sidecar processes holding SQLite WAL locks after the desktop shell crashes or shuts down during startup.

### Invariant / Architecture
- **First-Frame WebSocket Authentication:**
  1. `_is_allowed_ws_origin()` checks `Origin` against the explicit allowlist or same-host match; rejects with close code `4403`.
  2. Any presence of `?token=` in `websocket.query_params` is unconditionally rejected with close code `4401`.
  3. Clients without a valid `Authorization: Bearer` header are accepted into a restricted pre-auth state for `_AUTH_TIMEOUT_SECONDS = 5.0` and must send `{"type": "auth", "token": "..."}`. Validation uses `hmac.compare_digest`; success emits `{"event_type": "auth.ok"}` before attaching to `state.hub.connect(..., already_accepted=True)`.
  4. On the frontend, `sessionApi.ts` sends the auth frame inside `ws.onopen`, tracks a 25 s ping/pong watchdog, reconnects with exponential backoff (1 s → 15 s), and appends `?since_rev=<rev>` only on reconnect.
- **State-Machine Sidecar Manager (`sidecar.rs`):** `SidecarState` coordinates `New → Starting → Running(Sidecar) | Failed(String)` using `Mutex<SidecarSlot>`, `Condvar`, and an `AtomicBool shutting_down` flag.
  - Lock discipline: `connection_with()` and `restart_with()` release the mutex before spawning or dropping the child process so concurrent callers wait on `ready` and `shutdown()` never blocks behind a slow startup.
  - Handshake: the Python `HandshakeServer` binds an OS-assigned port (`--port 0`) and prints one JSON frame (`{"event":"ready","host":"127.0.0.1","port":<p>,"protocol":1}`) once Uvicorn is live. Rust enforces `STARTUP_TIMEOUT = 30s` and keeps a background stdout drain thread alive afterwards so Python never hits `BrokenPipeError`/`SIGPIPE`.
- **Cross-Platform Orphan Termination:**
  - *Graceful path:* dropping `Sidecar.stdin_guard` closes stdin EOF, waking Python's `stdin-watchdog` thread for a clean shutdown and WAL checkpoint within `GRACEFUL_SHUTDOWN_TIMEOUT = 5s`. A secondary `pid-watchdog` thread polls parent liveness every 2 s (using `os.kill(pid, 0)` on POSIX and non-destructive `OpenProcess` + `GetExitCodeProcess` on Windows, avoiding Python's destructive `os.kill` on `nt`).
  - *Hard path:* POSIX spawns with `process_group(0)` and terminates the whole group via `kill(-pid, SIGKILL)`. Windows spawns with `CREATE_NO_WINDOW`, assigns the child to a kernel Job Object configured with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, and falls back to `taskkill /PID <pid> /T /F`.

### Failure Modes Handled
- **Shutdown racing in-flight startup:** Because `shutting_down` is set atomically before `finish_start()` reacquires the lock, a late-finishing child is dropped and killed immediately, returning `SHUTDOWN_ERROR` without stalling app exit.
- **Unbounded sidecar logs:** `open_sidecar_log_at()` rotates `sidecar.log` to `sidecar.log.old` once it exceeds `MAX_SIDECAR_LOG_BYTES` (5 MiB).
- **Unexpected child crash:** `connection_with()` runs `child.try_wait()` on every call, transitioning `Running` → `Failed(EXITED_ERROR)` and waking waiting threads immediately.
- **Non-loopback server exposure:** `validate_server_security()` refuses non-loopback binds without `MEMCANVAS_AUTH_TOKEN` unless explicitly opted out via `--allow-insecure-no-auth`.

### Verification
- Rust unit tests embedded in `sidecar.rs` verify handshake parsing, restart reaping, shutdown-during-start termination, child-exit state transitions, 5 MiB log rotation, targeted bundle lookup, and `~/.memharness` legacy fallback.
- Python/Vitest tests verify `4401`/`4403` rejection, first-frame auth, and token rotation on reconnect (`apps/desktop/src/App.test.tsx`).

---

## 5. Self-Contained `memharness-guards` Monotonic Ratchets & O(active) Frontend Architecture

**Sources:** [`runner.py`](../packages/memharness-guards/src/memharness_guards/runner.py) · [`max_lines.py`](../packages/memharness-guards/src/memharness_guards/max_lines.py) · [`package_boundaries.py`](../packages/memharness-guards/src/memharness_guards/package_boundaries.py) · [`ui_design.py`](../packages/memharness-guards/src/memharness_guards/ui_design.py) · [`check_frontend_boundaries.mjs`](../scripts/ratchets/check_frontend_boundaries.mjs) · [`check-chat-bundle.mjs`](../apps/desktop/e2e/check-chat-bundle.mjs) · [`useStreamingTextStore.ts`](../apps/desktop/src/stores/useStreamingTextStore.ts) · [`storeEvents.ts`](../apps/desktop/src/stores/storeEvents.ts) · [`wave10StoreDag.test.ts`](../apps/desktop/src/stores/wave10StoreDag.test.ts)

### Problem
Coding agents excel at local feature delivery while quietly eroding repo-wide invariants: files balloon past reviewable size, packages leak private/research imports, React components subscribe to whole Zustand maps causing O(transcript) re-renders, and lazy-loaded chunks sneak back into the initial bundle.

### Invariant / Architecture
`memharness guards` runs 6 monotonic static checks (5 without `apps/desktop/dist`, 6/6 with `--require-dist`):
1. **Effective Line Budgets (`max_lines.py`):** Strips comments via Python `tokenize` or the TypeScript helper (`typescript_lines.mjs`, with pure-Python fallback) across 709 scoped files (`packages`, `apps/desktop/src`, `apps/desktop/e2e`, `tests`). Budgets: `350` lines (`.py`/`.ts`), `400` (`.tsx`), `800` (tests). `config/ratchets/max-lines.baseline` holds **0 production exemptions** (only 3 legacy test files).
2. **Package Boundaries (`package_boundaries.py`):** AST-scans 198 product Python files (including literal `importlib.import_module(...)` and `__import__(...)`), forbidding research deps (`numpy`, `fastembed`, `sklearn`, etc.), reverse edges (e.g., `memcanvas-server` importing `memharness_cli`), and private `memcanvas._*` submodule or symbol imports.
3. **UI Design Tokens (`ui_design.py`):** Freezes stylesheets to 6 allowlisted CSS files and enforces a monotonic raw `#hex` ceiling (currently 0 entries in `ui-design.baseline`).
4. **Frontend Store & Event Boundaries (`check_frontend_boundaries.mjs`):** TypeScript AST walk banning `mc:*` DOM `CustomEvent` buses and whole-map `useAgentThreadsStore` selectors for hot maps (`runsById`, `sessionsById`)—currently 0 entries in `frontend-boundaries.baseline`.
5. **OpenAPI Sync (`check_openapi_sync.py`):** Guarantees generated frontend types stay in sync with FastAPI's OpenAPI schema.
6. **Lazy Bundle Closure (`check-chat-bundle.mjs`):** Parses real ESM static/re-export import edges in `apps/desktop/dist/assets` to assert that `RepoPage`, `vendor-flow`, `vendor-elk`, and `TaskPlanWorkbench` are reachable dynamically but absent from the initial entry closure.

On the frontend runtime:
- **O(active) Streaming (`useStreamingTextStore.ts`):** Buffers `llm.delta` chunks and flushes once per animation frame (`requestAnimationFrame`, 16 ms fallback), capped at `MAX_TEXT = 128_000` and `MAX_REASONING = 32_768`. Completed rows pass `active = false` to `useLiveStream()`, subscribing to a static `idle` no-op store so per-token cost stays independent of transcript length.
- **Acyclic Store DAG (`storeEvents.ts`):** A zero-dependency coordinator registry breaks the `workspace ↔ canvas ↔ repo` import cycle into a strict DAG:
  `storeEvents ← useWorkspaceStore / workspaceView ← useCanvasStore ← useRepoStore`.

### Failure Modes Handled
- **Suppression comments:** `max_lines.py` rejects `ratchet-disable` and `eslint-disable max-lines` / `oxlint-disable max-lines` bypass comments outright.
- **Aliased or destructured selector leaks:** `check_frontend_boundaries.mjs` tracks aliased `useAgentThreadsStore` / `useShallow` imports, `as`/`satisfies` wrappers, and object destructuring so hot-map subscriptions cannot bypass the check syntactically.
- **Standalone store imports:** When `useWorkspaceStore` is imported without registering canvas/repo coordinators, `storeEvents` degrades cleanly to no-ops (`wave10StoreDag.test.ts`).

### Verification
```bash
uv run memharness guards --require-dist   # 6/6 architecture ratchets
uv run pytest -n auto --dist loadscope    # 645+ backend/harness tests
cd apps/desktop && npm test               # 406 Vitest tests (incl. wave10StoreDag.test.ts)
# + 56 Playwright E2E specs & native macOS .app/.dmg bundle checks
```
