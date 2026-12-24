# MemHarness Roadmap (v0.7+ → v1.0)

> Status: Active · Current Baseline: **v0.7.0+**
> Architecture Reference: [architecture.md](architecture.md)

---

## 1. v0.7.x Completed Baseline

The following production foundations are implemented and verified in the current repository:

| Area | Delivered in v0.7.x |
| :--- | :--- |
| **Dual-Repo Separation** | Extracted pure memory engine into external `MemCanvas@v0.4.0` (`memcanvas-core`, `memcanvas-mcp`); established `MemHarness` monorepo with `memcanvas-server`, `memharness-memory`, `memharness-guards`, and `memharness-cli`. |
| **Dual-SQLite & Sync** | Split `memcanvas.db` and `harness.db` with lossless legacy migration (`split_legacy_memory_db`), WAL concurrency, crash-recovery of orphaned `running` runs, and cross-process `EventBridge` forwarding to WebSocket clients. |
| **Coding Agent Orchestration** | Unified `CodingAgentRunner`, direct & managed Git worktree checkouts (preflight, diff, candidate reconciliation, merge/discard), multi-account isolated provider instances (`codex`, `claude`, `agy`, `gemini`), and multi-agent task coordination (`drafts`, `plans`, `confirmations`, `decisions`, `relay`, `reviews`, `follow-ups`). |
| **Tauri v2 Desktop Shell** | Bundled sidecar build script (`scripts/build_sidecar.py`), 256-bit Bearer token handshake, `Mutex + Condvar` lifecycle guard (eliminating exit deadlock), Win32 Job Object orphan prevention, and minimal capability allowlist (`core:default`, `core:window:allow-start-dragging`, `dialog:allow-open`). |
| **Security Hardening** | Bearer-only HTTP auth (zero query-token endpoints), first-frame WebSocket auth, ephemeral loopback `McpHttpSecretProxy` isolating Codex HTTP MCP secrets, workspace root allowlists, symlink/regular-file guards, SSRF protections, tightened Tauri CSP, and `no-store` account/login responses. |
| **Frontend Workbench & Perf** | React 19 + TipTap composer (with inline stop & Continue-in-Chat bridge), RAF streaming batching, offscreen canvas unmount, virtual diff viewer, unified Project Memory workbench (items, candidates, modules, `MEMORY.md`), unified `CommandPalette`, unified `ResizablePaneShell`, and lazy bundle splitting. |
| **Store DAG & OpenAPI Contracts** | Zero-dependency `storeEvents.ts` bridge breaking the `useWorkspaceStore ↔ useCanvasStore ↔ useRepoStore` cycle into a strict DAG; typed OpenAPI response models for coordination endpoints synced across `openapi.json` and `schema.generated.ts`. |
| **CI, E2E & Ratchets** | 6/6 architecture ratchets passing with **0 production `max-lines` exemptions**; `pytest-xdist` parallelized backend tests; Vitest store/component suites; Rust `cargo test`; Playwright E2E smoke suite running against real sidecar builds. |

---

## 2. v0.8 Next Milestones

| Milestone | Scope & Exit Criteria |
| :--- | :--- |
| **Native Signed Installer Verification** | Complete notarized macOS (`.dmg` / `.app`) and signed Windows (`.msi` / NSIS) installer build & cold-start verification, validating Win32 Job Object cleanup, auto-update metadata, and zero-dependency sidecar startup on clean hosts. |
| **Retire Legacy Test Aliases & `410` Tombstones** | Remove deprecated `/api/projects/{project_id}/...` compatibility aliases once tests and clients target canonical `/api/canvases/{canvas_id}/...` routes exclusively, and drop obsolete `410 Gone` tombstone handlers. |
| **Optional Streamable HTTP MCP Transport** | Add opt-in Streamable HTTP transport alongside stdio `memcanvas-mcp` so multiple local clients/agents can share one authenticated server session cleanly. |
| **Cross-Platform Workspace Migration Tooling** | Provide deterministic export/import and path-remapping utilities in `memharness-cli` for moving workspaces and bound repo metadata smoothly between macOS, Windows, and Linux machines. |
| **Long-Session Transcript Virtualization** | Virtualize extended multi-turn transcripts and tool-call timelines inside the chat surface to keep scroll/memory overhead flat across very long sessions. |

---

## 3. v1.0 General Availability Criteria

MemHarness reaches **v1.0** when:

1. Signed macOS and Windows installers pass clean-machine install, upgrade, backup/restore, and zero-orphan shutdown checks.
2. Legacy compatibility aliases and `410` tombstones are retired with a single canonical API contract (`check_openapi_sync.py` green).
3. All 6 architecture ratchets remain green with 0 production `max-lines` exemptions and full backend/frontend/Rust/Playwright CI coverage.
4. Long-session transcript virtualization and cross-platform workspace migration tooling are validated on real multi-day agent workflows.
