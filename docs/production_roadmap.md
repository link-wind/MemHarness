# MemHarness Roadmap (v0.8+ → v1.0)

> Status: Active · Current Baseline: **v0.8.0+**
> Architecture Reference: [architecture.md](architecture.md)

---

## 1. v0.7.x – v0.8.x Completed Baseline

The following production foundations are implemented and verified in the current repository:

| Area | Delivered through v0.8.0+ |
| :--- | :--- |
| **Dual-Repo Separation** | Extracted pure memory engine into external `MemCanvas@v0.4.0` (`memcanvas-core`, `memcanvas-mcp`); established `MemHarness` monorepo with `memcanvas-server`, `memharness-memory`, `memharness-guards`, and `memharness-cli`. |
| **Three-SQLite Memory Plane** | Split `memcanvas.db` (18 tables + FTS5) and `harness.db` (25 operational tables) with lossless legacy migration (`split_legacy_memory_db`), WAL concurrency, crash-recovery, and cross-process `EventBridge`; added optional lazy `temporal_memory.db` bi-temporal knowledge graph integrated into ZIP backup/restore validation, `ServerState._switch_lock`, and `temporal.updated` WebSocket broadcasts. |
| **Cross-Tool Bi-Temporal Memory Hub** | Unified `open_temporal_store` factory (offline local 256-dim embeddings & bilingual EN/ZH rules by default, opt-in OpenAI-compatible `/embeddings` and `/chat/completions` with graceful fallback), atomic `ingest_episodes_batch` + `episode_fts`, 3-way hybrid retrieval (`HybridRetriever.search` / `search_sessions` with abstention guard), 6 cross-tool MCP tools, `remember`/`recall`/`sync-sessions`/`mcp-install` CLI (with `CODEX_HOME`/`CLAUDE_CONFIG_DIR` discovery and Windows-safe TOML), and main execution-loop ambient recall & idempotent writeback. |
| **Headless CLI Verification Harness** | Delivered `memharness init`, `audit --strict`, `run --worktree --verify --max-retries --capture-verified --report-html`, `guards --require-dist`, and `status` so coding agents execute in isolated worktrees and only promote verified rules back to durable memory. |
| **Coding Agent Orchestration** | Unified `CodingAgentRunner`, direct & managed Git worktree checkouts (preflight, diff, candidate reconciliation, merge/discard), multi-account isolated provider instances (`codex`, `claude`, `agy`, `gemini`), and multi-agent task coordination (`drafts`, `plans`, `confirmations`, `decisions`, `relay`, `reviews`, `follow-ups`). |
| **Tauri v2 Desktop Shell & Temporal Hub** | Bundled sidecar (`scripts/build_sidecar.py`), 256-bit Bearer token handshake, `Mutex + Condvar` lifecycle guard, Win32 Job Object orphan prevention, React 19 + TipTap workbench, and the `Temporal Memory Hub` (time-travel graph with full predicate fidelity, workspace-switch & live WS refresh, Cross-Tool MCP hub, Retrieval X-Ray, and live `LongMemEval_S` dashboard). |
| **Security Hardening & Ratchets** | Bearer-only HTTP auth, first-frame WebSocket auth, ephemeral loopback `McpHttpSecretProxy`, workspace root allowlists, symlink/regular-file guards, SSRF protections, zero-dependency `storeEvents.ts` DAG, OpenAPI/TS zero-drift contracts, and 6/6 architecture ratchets passing with **0 production `max-lines` exemptions**. |
| **Benchmarks & CI Verification** | 20-task multi-session coding ablation (`benchmarks/runner.py`: 100% final pass, 0% invariant regression) and 500-question official `LongMemEval_S` evaluated directly on the live production SQLite engine (`83.3%` retrieval score, `91.7%` R@5, `550` avg context tokens / `236.4×` vs 130k haystack); full Ruff, `pytest-xdist` (695 tests with `CODEX_HOME` isolation), Vitest (71 files / 418 tests), and Rust `cargo test` coverage. |

---

## 2. v0.9 Next Milestones

| Milestone | Scope & Exit Criteria |
| :--- | :--- |
| **Native Signed Installer Verification** | Complete notarized macOS (`.dmg` / `.app`) foreground AX/UI interaction verification and signed Windows (`.msi` / NSIS) installer build & cold-start verification, validating Win32 Job Object cleanup, auto-update metadata, and zero-dependency sidecar startup on clean hosts. |
| **Optional End-to-End QA Judge Mode for `LongMemEval_S`** | Add an optional LLM answer-generation + judge stage alongside `retrieval_bitemporal` mode so teams with API keys can benchmark end-to-end QA accuracy in addition to retrieval/abstention scores. |
| **Retire Legacy Test Aliases & `410` Tombstones** | Remove deprecated `/api/projects/{project_id}/...` compatibility aliases once tests and clients target canonical `/api/canvases/{canvas_id}/...` routes exclusively, and drop obsolete `410 Gone` tombstone handlers. |
| **Optional Streamable HTTP MCP Transport** | Add opt-in Streamable HTTP transport alongside stdio `memharness mcp` / `memcanvas-mcp` so multiple local clients/agents can share one authenticated server session cleanly. |
| **Cross-Platform Workspace Migration Tooling** | Provide deterministic export/import and path-remapping utilities in `memharness-cli` for moving workspaces and bound repo metadata smoothly between macOS, Windows, and Linux machines. |
| **Long-Session Transcript Virtualization** | Virtualize extended multi-turn transcripts and tool-call timelines inside the chat surface to keep scroll/memory overhead flat across very long sessions. |

---

## 3. v1.0 General Availability Criteria

MemHarness reaches **v1.0** when:

1. Signed macOS and Windows installers pass clean-machine install, foreground native window interaction, upgrade, backup/restore (including `temporal_memory.db`), and zero-orphan shutdown checks.
2. Legacy compatibility aliases and `410` tombstones are retired with a single canonical API contract (`check_openapi_sync.py` green).
3. All 6 architecture ratchets remain green with 0 production `max-lines` exemptions and full backend/frontend/Rust/Playwright CI coverage.
4. Long-session transcript virtualization and cross-platform workspace migration tooling are validated on real multi-day agent workflows.
