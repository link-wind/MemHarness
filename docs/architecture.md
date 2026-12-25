# MemHarness Architecture (v0.8+)

> Status: Production Active · `MemHarness v0.8.0`
> Memory Engines: External `MemCanvas@v0.4.0` (`memcanvas-core`, `memcanvas-mcp`) + Built-in Bi-Temporal Graph (`memharness_memory.temporal`)
> Surfaces: Tauri v2 + React 19 Desktop Workbench (incl. Temporal Memory Hub) · FastAPI Local Sidecar · Headless CLI · Dual MCP (`memcanvas-mcp` + `memharness-mcp`)

## 1. Dual-Repository, Unified Memory Architecture

MemHarness separates the **pure contractual memory engine** (`MemCanvas`) from the **local-first agent harness, cross-tool bi-temporal memory hub, and visual workbench**:

| Repository / Package | Role | Key Responsibilities |
| :--- | :--- | :--- |
| **`MemCanvas@v0.4.0`** (external Git pin) | Contractual memory engine | `memcanvas-core` (canvases, capsules, contracts, L1/L2 validation, stratified `ContextCompiler`, FTS5/BM25 retrieval, code drift detection) and `memcanvas-mcp` (stdio JSON-RPC 2.0 MCP server) |
| **`packages/memharness-memory`** | Memory adapter & bi-temporal engine | `MemoryProvider` / `MemCanvasProvider` lifecycle adapter (bridging turn recall & durable writeback across both memory stores) + zero-Docker SQLite WAL bi-temporal graph (`temporal_memory.db`), `HybridRetriever` (FTS5 `fact_fts`/`episode_fts` + vector + 1–2 hop graph + RRF + abstention guard), `open_temporal_store` factory (offline defaults with optional OpenAI-compatible Embeddings & LLM extraction + graceful fallback), and `sync_local_sessions` |
| **`packages/memcanvas-server`** | Local protocol edge & harness backend | FastAPI REST/SSE/WS daemon (including `/api/temporal/*`), `RunManager`, `CodingAgentRunner` (`codex`, `claude`, `agy`, `gemini`, `dsh`, custom CLI), multi-agent coordination, worktree checkout orchestration, provider instance profiles, and built-in `memharness-mcp` (`memharness_thread_read` + 6 cross-tool temporal memory tools) |
| **`packages/memharness-guards`** | Deterministic repo guards | Standalone CLI and library for monotonic static architecture ratchets |
| **`packages/memharness-cli`** | Headless CLI | Non-UI entrypoint (`init`, `audit`, `run --worktree --verify`, `guards`, `status`, `server`, `mcp`, `remember`, `recall`, `sync-sessions`, `mcp-install`) |
| **`apps/desktop`** | Desktop & web workbench | React 19 + Vite + Tailwind v4 + Zustand + `@xyflow/react` + `elkjs` UI hosted inside a thin Tauri v2 Rust shell, including Bot Home, Project Memory, Repo/Worktree Review, and Temporal Memory Hub |

```mermaid
flowchart TB
  subgraph Clients["Clients & Surfaces"]
    UI["apps/desktop\n(React 19 · TipTap · React Flow · Temporal Memory Hub)"]
    SHELL["Tauri v2 Rust Shell\n(Sidecar Handshake · Win32 Job Object · dialog:allow-open)"]
    CLI["memharness-cli & memharness-guards"]
    EXT["External Coding Agents\n(Claude Code / Codex / Cursor / T3 via MCP)"]
  end

  subgraph Server["packages/memcanvas-server (FastAPI Sidecar)"]
    API["REST · /api/temporal/* · SSE · WS (/ws/events)\n(Bearer-Only Auth · First-Frame WS Auth)"]
    RUNTIME["RunManager & CodingAgentRunner\n(Direct / Managed Worktrees · Host MCP Secret Proxy)"]
    HMCP["memharness-mcp\n(thread_read + 6 Temporal Tools)"]
    MEMADAPT["packages/memharness-memory\n(MemCanvasProvider + Temporal Bridge & Factory)"]
  end

  subgraph Engine["External MemCanvas@v0.4.0"]
    CORE["memcanvas-core\n(Contracts · ContextCompiler · Drift)"]
    MCP["memcanvas-mcp\n(stdio JSON-RPC 2.0)"]
  end

  subgraph Storage["Three-SQLite Isolated Workspace (WAL + EventBridge + Unified Backup)"]
    MEMDB[("memcanvas.db\n(Canvases · Capsules · Nodes · Edges · Corpus)")]
    HARDB[("harness.db\n(Runs · Spans · Sessions · Tasks · Checkouts)")]
    TMPDB[("temporal_memory.db (lazy)\n(Episodes · Entities · Fact Edges · FTS5)")]
    FS["workspace.json · MEMORY.md · artifacts/ · corpus/"]
  end

  UI <--> API
  SHELL -. supervises .-> API
  CLI --> MEMADAPT & API
  EXT <--> MCP & HMCP
  API --> RUNTIME & MEMADAPT
  RUNTIME --> MEMADAPT
  MEMADAPT --> CORE & TMPDB
  HMCP <--> HARDB & TMPDB
  CORE <--> MEMDB
  MCP <--> MEMDB
  RUNTIME <--> HARDB
  MEMDB -. "EventBridge (seq poll / dedup)" .-> HARDB
  Server <--> FS
```

---

## 2. Three-SQLite Persistence, Unified Backup & `EventBridge`

Each local workspace cleanly isolates contractual project memory, high-frequency execution state, and optional cross-tool bi-temporal memory across WAL-mode SQLite databases:

- **`memcanvas.db`** (owned by `memcanvas-core` & `memcanvas-mcp`):
  - Working tree (`canvases`, `working_nodes`, `working_edges`), immutable snapshots & capsules (`snapshots`, `capsule_imports`), corpus/FTS5 indexes, `approved_memory_sources`, `scope_grants`, transactional `events` outbox, and UI layout state (`canvas_view_state`).
- **`harness.db`** (owned by `memcanvas-server`):
  - Agent execution & observability (`agent_runs`, `agent_spans`, sessions, drafts), multi-agent task coordination (`coordination_tasks`, `task_drafts`, `task_confirmations`, `orchestration_plans`, `plan_items`, `plan_item_attempts`, `coordination_events`, `coordination_decisions`), `workbench_bots`, `workbench_timeline`, and managed worktrees (`execution_checkouts`).
- **`temporal_memory.db`** (lazily initialized; owned by `memharness-memory`):
  - Bi-temporal episodes (`episodes` + `episode_fts`), canonicalized entities (`entities`), versioned & soft-invalidated fact edges (`fact_edges` + `fact_fts`), and cross-tool sync metadata (`tool_sync_state`).
  - Constructed everywhere via `open_temporal_store` (offline `LocalHybridEmbedder` + `RuleFactExtractor` by default; opt-in OpenAI-compatible Embeddings & LLM extraction via `MEMHARNESS_TEMPORAL_*` env vars with automatic fallback).
  - Integrated into the main turn lifecycle via `MemCanvasProvider`: `recall_ambient` lazily recalls up to 5 active bi-temporal facts (bounded to 360 tokens) without creating missing DBs, and `capture_turn` idempotently mirrors durable verified memory updates into `temporal_memory.db`.
  - Included in workspace ZIP backups whenever present on disk, validated on restore by `validate_temporal_database`, cleaned of stale WAL/SHM sidecars on activation, and guarded under `ServerState._switch_lock` with `temporal.updated` WS notifications on mutations.
- **Lossless Legacy Split & `EventBridge`:**
  - `split_legacy_memory_db` migrates legacy harness tables out of `memcanvas.db` into `harness.db` while converting legacy `approved_memory_sources` views cleanly and preserving accepted memory candidates.
  - Cross-process writes from `memcanvas-mcp` into `memcanvas.db` are observed by `EventBridge` via monotonic `events.seq` polling and forwarded through `WebSocketEventHub` with local event deduplication.
- **Crash Recovery:** On startup and workspace switch, orphaned `running` runs are transitioned to `interrupted`, and backup restores validate both `harness.db` and optional `temporal_memory.db` before activation.

---

## 3. Tauri v2 Thin Shell & Sidecar Lifecycle

- **Zero-Hardcoded-Port Handshake:** Rust generates a 256-bit `MEMCANVAS_AUTH_TOKEN` (passed via environment variable, never CLI args) and spawns the bundled `memcanvas-sidecar` on `127.0.0.1:0`, waiting for a structured ready line on stdout.
- **`Mutex + Condvar` Lifecycle Synchronization:** Sidecar startup, shutdown, and restart state transitions coordinate through a `Mutex + Condvar` guard to eliminate exit deadlocks.
- **Process Supervision & Zero Orphans:**
  - Cross-platform stdin EOF + `parent_pid` watchdog inside the sidecar triggers clean shutdown and WAL checkpointing.
  - On Windows, a **Win32 Job Object** binds child sidecar processes so termination cannot leave orphaned daemons.
- **Minimal Capabilities:** `apps/desktop/src-tauri/capabilities/default.json` grants only:
  - `core:default`
  - `core:window:allow-start-dragging`
  - `dialog:allow-open` (native workspace directory picker)

---

## 4. Security Boundaries

| Boundary | Enforcement |
| :--- | :--- |
| **HTTP Authentication** | Bearer-only `Authorization: Bearer <token>` on API endpoints; zero query-token authentication on HTTP/media routes. Non-loopback bindings refuse to start without `MEMCANVAS_AUTH_TOKEN`. |
| **WebSocket Authentication** | First-frame authentication handshake rather than URL query parameters. |
| **Codex HTTP MCP Secret Isolation** | `McpHttpSecretProxy` runs on an ephemeral loopback socket so upstream MCP headers/secrets are never passed directly to or logged by child Codex CLI processes. |
| **Filesystem, Symlink & SSRF Guards** | Regular-file and symlink-escape checks (`read_text_file` & workspace/repo root allowlists), `MEMCANVAS_WORKSPACES_ROOT` enforcement on `/api/workspace/open`, strict SSRF validation, and `no-store` headers on account/login responses. |
| **Content & Renderer Sandboxing** | Tightened Tauri CSP in `tauri.conf.json`, sandboxed HTML previews, and authenticated blob/fetch handling for media and artifacts. |
| **Multi-Account CLI Isolation** | Provider instance profiles (`packages/memcanvas-server/src/memcanvas_server/coding/instances.py`) isolate auth/cache directories with `0700`/`0600` permissions while preserving per-agent native config boundaries and stripping inherited API keys where required. |

---

## 5. Frontend Architecture (`apps/desktop`)

- **Core Stack:** React 19, TypeScript, Tailwind CSS v4, `@base-ui/react`, Zustand, `@xyflow/react`, `elkjs`, `shiki`, `react-markdown` + `remark-gfm`, `motion`, `sonner`.
- **Rich Composer & Streaming Performance:**
  - **TipTap** composer with inline stop control, draft attachments, and Continue-in-Chat bridge.
  - **RAF streaming batching** (`useStreamingTextStore`) decouples per-token updates from heavy component trees.
  - **Offscreen canvas unmount** avoids retaining active React Flow DOM work when viewing non-canvas surfaces.
  - **Virtual diff viewer** renders large Git diffs smoothly without layout thrashing.
  - **Lazy chunks** split heavy editors/viewers out of the initial chat bundle (verified by `e2e/check-chat-bundle.mjs`).
- **Unified Workbench Surfaces:**
  - **Unified Project Memory workbench** spanning memory items, candidates, modules, and `MEMORY.md`.
  - **Unified `CommandPalette`** consolidating navigation, BotHome actions, and session switching.
  - **Unified `ResizablePaneShell` / `ResizeHandle`** shells with persisted sidebar widths and narrow-window responsive collapse.
- **Strict Store DAG (Cycle-Free):**
  - `storeEvents.ts` acts as a zero-dependency typed coordinator bridge breaking the former 3-way cycle between `useWorkspaceStore`, `useCanvasStore`, and `useRepoStore`.
  - Dependency direction: `storeEvents` ← `useWorkspaceStore` / `workspaceView` ← `useCanvasStore` ← `useRepoStore`.
- **Typed OpenAPI Contract:**
  - `packages/memcanvas-server/openapi.json` and `apps/desktop/src/api/schema.generated.ts` are generated from FastAPI routes and checked for zero drift on every ratchet run. Only genuine binary/SSE streams (and `204 No Content` deletes) omit a `200` JSON schema.

---

## 6. Architecture Ratchets (6/6 Enforced)

`scripts/ratchets/run_all.py` enforces 6 automated checks across the monorepo:

1. **`check_max_lines.py`** — Effective line ceilings: `350` lines for `.py`/`.ts`, `400` for `.tsx`, `800` for test/spec files. `config/ratchets/max-lines.baseline` holds **0 production exemptions** (only 3 legacy test files remain allowlisted).
2. **`check_frontend_boundaries.mjs`** — Module and layer import boundaries across `apps/desktop/src`.
3. **`check_package_boundaries.py`** — Dependency isolation across `memcanvas-server`, `memharness-memory`, `memharness-guards`, and `memharness-cli`.
4. **`check_ui_design.py`** — UI design token and component conventions.
5. **`check_openapi_sync.py`** — Zero drift between live FastAPI OpenAPI output, `packages/memcanvas-server/openapi.json`, and `apps/desktop/src/api/schema.generated.ts`.
6. **`e2e/check-chat-bundle.mjs`** — Initial desktop bundle audit ensuring lazy chunk isolation (when `apps/desktop/dist` is built).
