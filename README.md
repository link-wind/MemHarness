# MemHarness — Local-First Agent Harness & Auditable Memory Control Plane

**MemHarness** is a local-first **Agent Harness** and **Memory Control Plane** that unifies heterogeneous Coding CLIs (**Codex**, **Claude Code**, **Gemini CLI**, **Antigravity**) behind deterministic execution guardrails, isolated Git Worktrees, hidden-ref turn checkpoints, quiet multi-bot orchestration, and auditable contractual memory powered by the independent **[MemCanvas](https://github.com/link-wind/MemCanvas)** engine.

---

## Architecture: Harness × Memory

MemHarness explicitly separates **Execution Harness** from **Auditable Memory** across both code packages and storage:

```text
External Coding CLIs (Claude Code / Codex / Cursor / Antigravity)
        │  MCP + Skill + Lifecycle Hooks (direct shared .memcanvas/memcanvas.db)
        ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ MemHarness (Control Plane + Execution Harness + Desktop Workbench)       │
│  ├── packages/memharness-cli/     Headless CLI (`memharness run|guards|status|server|mcp`)
│  ├── packages/memharness-memory/  `MemoryProvider` protocol + `MemCanvasProvider` adapter
│  ├── packages/memharness-guards/  Deterministic Repo Harness static architecture ratchets
│  ├── packages/memcanvas-server/   Multi-CLI drivers, Catalog probe, Worktrees, Checkpoints,
│  │                                Queue/Steer, HITL, Host MCP, Role Bots, Look Around,
│  │                                EventBridge, FastAPI + WS `?since_seq=` daemon
│  ├── apps/desktop/                Tauri v2 (Rust) + React 19 + Zustand quiet workbench
│  └── harness.db (SQLite WAL)      25 operational/coordination tables (runs, checkouts, bots)
└───────────────────────────────────┬──────────────────────────────────────┘
                                    │ embeds `memcanvas-core` + `memcanvas-mcp` (>=0.4.0)
                                    ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ MemCanvas (Independent Memory Engine: github.com/link-wind/MemCanvas)    │
│  └── .memcanvas/memcanvas.db      Portable project memory (18 tables + FTS5)
│      Versioned Semantic Graph · CapsuleContract L1/L2/L3 Validator       │
│      Stratified ContextCompiler · Safe Auto-Memory · Hash Tidy · Drift   │
└──────────────────────────────────────────────────────────────────────────┘
```

### Core Capabilities

1. **Execution Harness (Multi-CLI Control Plane)**
   - **Unified Multi-CLI Drivers**: Codex (`app-server` / `exec`), Claude Code (bidirectional `stream-json` control protocol with live tool approvals, questions, and interrupts), Gemini CLI & Antigravity (`ACP`).
   - **Zero-Conversation Real Model Catalog**: empty-dir minimal-env probing with SQLite cache and protocol-grounded `context_tokens / context_window` telemetry (zero hardcoded fake windows).
   - **Managed Git Worktrees & Hidden-Ref Turn Checkpoints**: isolated parallel checkouts plus `refs/memcanvas/checkpoints/...` scratch-index snapshots enabling atomic file+chat rewind without mutating user branches or staging areas.
   - **Zero-LLM Cross-CLI Context Handoff & `memharness_thread_read`**: deterministic 7-priority transcript packing when switching providers (`A -> B -> A` safe) paired with UTF-16 surrogate-safe paginated recovery via built-in `memharness-mcp`.
   - **Host MCP Delivery**: automatically delivers both `memcanvas` (5-tool slim memory profile) and `memharness` (`memharness_thread_read`) alongside user-configured MCP servers from `~/.memharness/mcp_servers.json` (with automatic fallback to legacy `~/.memcanvas/mcp_servers.json`), strictly honoring each CLI's native `ownNames` precedence.

2. **Memory Orchestration Plane (Powered by MemCanvas)**
   - **Pluggable `MemoryProvider` Contract**: `MemCanvasProvider` embeds independent `memcanvas-core` to weave contractual memory into every turn lifecycle.
   - **Dual-SQLite Isolation + `EventBridge`**: `memcanvas.db` holds pure portable memory while `harness.db` holds high-frequency execution state. External Claude Code / Codex edits via standalone `memcanvas-mcp` are polled into contiguous WS `seq` updates and bridged into active sessions' **Ride-Along** queues.
   - **Lossless Legacy Split Migration**: opening pre-split single-DB workspaces automatically backs up `.pre-split.bak` and migrates all 25 harness tables to `harness.db` with 100% row parity.

3. **Engineering Harness (`memharness-guards`)**
   - 6 monotonic static architecture ratchets enforcing single-file line budgets, package & frontend boundaries, UI token discipline, OpenAPI-to-TypeScript schema sync, and initial bundle budgets.

---

## Quickstart

```bash
# 1. Install workspace dependencies (automatically pulls MemCanvas@v0.4.0 from GitHub)
uv sync --dev

# 2. Run headless CLI checks
uv run memharness status
uv run memharness guards
uv run memharness run --driver codex --prompt "Inspect auth module" --dry-run

# 3. Start the local Control Plane daemon + Desktop Workbench
uv run memharness server --workspace /path/to/repo/.memcanvas --dev
cd apps/desktop && npm install && npm run dev
```

## Verification

```bash
# Architecture ratchets (5/5 without apps/desktop/dist; 6/6 with --require-dist after building apps/desktop)
uv run memharness guards
uv run memharness guards --require-dist

# Backend + Dual-DB + Harness test suite
uv run pytest -q

# Frontend unit tests
cd apps/desktop && npm test
```
