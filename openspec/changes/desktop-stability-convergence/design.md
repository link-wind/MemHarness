## Context

动机与 22 项审查问题清单见 [proposal.md](./proposal.md)。本设计基于 `v0.8.0`（`8abf112`）现有架构与工程约束展开：

1. **双仓与双库架构**：记忆核心由外部仓库 `https://github.com/link-wind/MemCanvas.git`（当前 `pyproject.toml` 锁定 `tag = "v0.4.0"`）提供 `memcanvas-core` 与 `memcanvas-mcp`；`MemHarness` 的 `HarnessWorkspace`（`packages/memcanvas-server/src/memcanvas_server/harness/workspace.py`）将 `memcanvas.db` 与 `harness.db` 组合，锁顺序严格为 `memcanvas.db → harness.db`（`dual_transaction()` / `dual_read()`）。
2. **既有锁与进程管理原语**：仓库已具备跨进程文件锁 `file_lock.py:lock_exclusive`、实例活性租约 `ServerState._lease`、仓库锁 `coding/checkout.py:lock_repository`、SQLite `checkout_leases` 表、工作树归属校验 `coding/worktree.py:checkout_for` / `validate_checkout` 以及进程组登记器 `coding/process_group.py`（`_PROCESS_GROUPS`），但部分新路径（如 `verify_gate.py`、`workspace_transfer.py`）尚未复用这些原语。
3. **硬性架构棘轮（6 项 `scripts/ratchets/run_all.py`）**：
   - `check_max_lines.py`：`.py`/`.ts` 有效行数上限 **350**、`.tsx` 上限 **400**、生产代码 **0 豁免**。当前多个待改文件已贴近预算线（`projects.py`、`state.py`、`ThreadComposer.tsx`、`CanvasDispatchPane.tsx`、`App.tsx`、`useAgentThreadsStore.ts`、`useWorkspaceStore.ts`、`SettingsPanes.tsx`），因此新增逻辑**必须抽离为独立专注子模块**而非原地堆叠。
   - `check_frontend_boundaries.mjs`：严禁新增 `mc:` 自定义 DOM 事件，严禁对 `useAgentThreadsStore` 返回完整 `runsById` / `sessionsById` 映射。
   - `check_openapi_sync.py`：任何 FastAPI 请求/响应模型变更必须执行 `uv run --frozen python scripts/export_openapi.py && node scripts/gen_openapi_types.mjs` 保持 `openapi.json` 与 `schema.generated.ts` 零漂移。
   - `check_ui_design.py` & `check-chat-bundle.mjs`：禁止散落原始 hex 色值、冻结 CSS 清单并维护首屏分包懒加载边界。

## Goals / Non-Goals

**Goals:**

- 在上游 `MemCanvas` 与 `MemHarness` 之间建立清晰协同边界：通用备份归档协议、共享配额预检、双库一致快照钩子与任务包范围元数据落回上游 `MemCanvas` 新版本，工作区切换事务、覆盖锁、Verify Gate、子进程隔离、前端派发状态机与发布门禁落在 `MemHarness`。
- 最大限度复用已有正确设计（`worktree.checkout_for`、`coding/process_group.py`、`threadDelivery.ts:deliver`、`file_lock.py`、`dual_transaction`），消除「同一意图两套实现」导致的分叉缺陷。
- 将 22 项修复拆解为 5 个可独立合入、独立测试验证的阶段，每阶段结束时 6 项架构棘轮与对应测试集均保持全绿。

**Non-Goals:**

- 不在本变更中实现 `docs/production_roadmap.md` 中的 `v0.9` 新特性（Streamable HTTP MCP、跨平台迁移 CLI 工具、长会话虚拟化引擎）。
- 不在本变更中要求持有真实 Apple Developer ID / Windows Authenticode 商用签名证书，也不新增 Linux 安装包构建目标（仅完成仓库内可闭环的最低系统版本对齐、CI 发布门禁、签名配置脚手架与手动升级/回滚手册）。
- 不更改既有用户工作区兼容标识（`.memcanvas` 目录、`ai.memcanvas.desktop`、`MEMCANVAS_*` 环境变量前缀）。

## Decisions

### D1. 上游 `MemCanvas` 升级协同设计（对应 `01`、`02`、`16`）

- **方案**：在外部 `MemCanvas` 仓库发布新次/修订版本（规划为 `v0.4.1` 或 `v0.5.0`），并在 `MemHarness` 的 `pyproject.toml` 与 `uv.lock` 升级锁定该 tag：
  1. `memcanvas/engine/export_backup.py`：
     - 将默认项目根目录下的 `.memcanvas/attachments` 与 `verify_gate.json`（或通过可扩展参数 `extra_data_dirs` / `extra_root_files` 显式声明并写入 `backup_manifest.json`）纳入导出与恢复白名单，导出端和导入端复用同一份 `MAX_BACKUP_ENTRIES = 2000` / `MAX_BACKUP_BYTES = 100 MiB` 预检函数，超限时返回结构化超限路径列表。
     - 导出双库时接受一致性快照上下文/重试回调（由 `HarnessWorkspace` 在 `dual_transaction()` + `PRAGMA data_version` / 事件序号检测下驱动，若导出过程中 `memcanvas.db` 或 `harness.db` 发生并发写则自动重试直至双库快照版本匹配）。
  2. `memcanvas/compiler/task_packet.py` & `memcanvas/engine/ambient.py`：
     - 为任务包编译结果补充结构化范围摘要字段（`selected_node_ids`、`included_code_refs`、`source_node_by_ref`、`recalled_memory_ids`、`caveats`、`omitted_refs`），使 `MemCanvasProvider` 可以无副作用地向桌面端返回与实际发送完全同源的预览摘要。
- **替代方案及否决理由**：曾在 `MemHarness` 侧完全绕开 `MemCanvas` 重写一套 ZIP 备份与任务包统计逻辑，但会导致 `MemCanvas` 独立 CLI/MCP 与桌面端行为长期分叉，违背双仓职责分离；用户已明确选择同步演进上游 `MemCanvas` 后升级依赖。

### D2. 安全覆盖恢复、跨进程维护锁与非破坏导入切换（对应 `01`、`02`、`03`）

- **方案**：新建专注模块 `packages/memcanvas-server/src/memcanvas_server/workspace_safety.py`（避免 `projects.py` 超 350 行）：
  1. **维护锁与覆盖前置阻断**：在工作区根引入独立跨进程维护锁（复用 `file_lock.py` + 活跃连接探测），`overwrite_current=true` 前除检查活跃运行与待审外，还必须扫描受管 `checkouts/` 下是否存在未合并提交/未跟踪文件/脏工作树、检查当前默认及子项目附件是否被目标归档完整覆盖、检查是否存在其他活跃写入锁（如独立 MCP）。任一不满足返回 `409 Conflict` 并列出阻断清单。
  2. **可回退激活与恢复后验收**：`WorkspaceTransfer.activate_restored_workspace` 替换目录后**不再立即 `shutil.rmtree(previous)`**，而是先执行后验（双库打开、跨库引用一致性 `harness.db → memcanvas.db`、附件抽样可读、工作树注册状态及跨连接可见性）；失败则原子回滚至 `previous`，成功则将 `previous` 移至受控可回退归档位（带明确清理入口或保留期），同时前端 `SettingsPanes.tsx` 默认选项改为「恢复到新目录」并将覆盖恢复收进带风险摘要的显式确认区。
  3. **先校验后停机的导入/恢复与持久化 `TurnQueue`**：
     - `import_repo` 与 `restore_workspace` 均先完成路径/归档验证，再统一计算包含「运行中任务 + 活跃验证 + 待审项 + 排队指令 + 草稿提示」的 `workspace_activity()`；接口新增 `activate: bool = True`（区分仅导入/恢复与立即切换）及统一的 `confirmed_activity` 校验，任何校验失败或拒绝均在调用 `stop_workspace_runs()` 之前返回。
     - 在 `harness.db` 增量新增 `queued_turns` 表，按 `(project_id, session_id, position)` 持久化排队指令与附件引用；服务重启加载时自动标为 `paused=True` 待用户确认继续，跨项目切换不再内存清空。
- **替代方案**：前端仅靠 Toast 警示而不加后端锁与后验——无法防止独立 MCP 写入分裂或 API 误调用。

### D3. Verify Gate 归属校验、版本防漂移与原工作树修复闭环（对应 `04`、`05`、`06`）

- **方案**：拆分验证目标解析与修复逻辑至 `packages/memcanvas-server/src/memcanvas_server/coding/verify_target.py`：
  1. `_resolve_run_target` 必须复用 `worktree.checkout_for(...)` 与 `validate_checkout(...)` 校验 `checkout_id` 归属当前工作区、存在于 `git worktree list` 且符合租约边界，彻底阻断恢复出的跨工作区失联目录执行。
  2. 为 `verify_gate.json` 引入 `config_version`（内容 SHA-256 前 12 位）与 `VerifyRunOut` 绑定元信息（`project_id`、`run_id`、`checkout_id`、`cwd`、`executed_command`、`config_version`、`git_head`、`dirty_fingerprint`）。`VerifyRunRequest` 接受前端展示时的 `expected_command` / `expected_config_version`，不匹配时返回 `409` 并带最新配置供前端刷新确认；工作树 `HEAD`/脏状态变更后，前端自动将旧 `VerifyGateRow` 绿灯降级为「代码已变更，需重新验证」。
  3. 验证失败提供双动作：
     - 「只读分析失败」：保持 `permission_mode="read-only"`、`execution_location="direct"`。
     - 「在原工作树申请修复」：在 `CodingRunRequest` 新增可选 `target_checkout_id`，前端显式请求用户授权（`ask` / `edit`）并传入失败 `checkout_id`；`runtime/execution.py` 走校验已有工作树路径（校验归属、重新获取 `checkout_lease`、禁止静默扩权），修复结束后支持对同一 `target_checkout_id` 直接复验。
  4. `memharness-cli`（`verify_loop.py` & `main.py`）：将判定拆分为 `driver_status`、`audit_status`、`verify_status`（`not_configured` / `passed` / `failed` / `timed_out`）。仅当 `verify_status == "passed"` 且 `driver_ok and audit_ok` 时才输出 `VERIFIED`；使用 `--capture-verified` 但未传 `--verify` 时参数校验直接报错拒绝（或显式支持 `--capture-pending` 进入待审队列），确保未验代码写入已验证记忆数为 0。

### D4. 子进程凭据剥离与全生命周期进程组回收（对应 `07`、`08`）

- **方案**：
  1. **集中凭据剥离**：在 `memcanvas_server/main.py` 启动读取 `MEMCANVAS_AUTH_TOKEN` 后立即执行 `os.environ.pop("MEMCANVAS_AUTH_TOKEN", None)`；同时新增 `packages/memcanvas-server/src/memcanvas_server/coding/child_env.py`（提供 `sanitize_child_env(base_env)`，统一剔除 `MEMCANVAS_AUTH_TOKEN` 及桌面服务端私有鉴权前缀），在 `runner.py`、`verify_gate.py`、`checkout.py`、`git_helpers.py`、`driver.py`、`host_mcp_wire.py`、`look_around_cli.py`、`turn_diff.py` 全部子进程出口强制调用。
  2. **统一验证进程组回收**：将 `verify_gate.py` 的子进程启动与终止接入 `coding/process_group.py`（登记至 `_PROCESS_GROUPS` 并同步注册到 `RunManager` 活跃验证任务表）。修正 `_kill_process_group` 移除 `if proc.returncode is not None: return` 的过早退出分支，在 POSIX 下无论 leader 是否已退出均对 `-pgid` 执行 `SIGTERM → 宽限 → SIGKILL`，在 Windows 下采用进程树强杀（`taskkill /PID /T /F` 或 Job Object）。超时路径强制设置 `passed=False` 且不汇报误导性的 `exit_code=0`。引擎收到退出信号（`lifespan` shutdown）及 Tauri `sidecar.rs` 退出时先触发服务端优雅排空验证进程组，再兜底回收残留组。

### D5. 事务化画布派发、多入口统一、只读守卫与消息耐久（对应 `09`、`10`、`11`、`12`）

- **方案**：
  1. **单一事务投递路径（`09`）**：抽取 `apps/desktop/src/features/agents/canvasDispatchFlow.ts`，让 `dispatchFromCanvas` 复用 `threadDelivery.ts:deliver(...)` 状态机与幂等键。创建会话成功后状态仍为 `launching`，仅在 `client.launchRun` 返回 `run_id` 后才标记成功并 Toast「已派发」；若 `launchRun` 拒绝（如 409）则保留用户输入、节点绑定与幂等键进入失败可编辑/重试态，若网络超时/结果不明则先按 `idempotency_key` 查证服务端会话运行列表再决定恢复或重发。
  2. **跨视图统一派发宿主与子画布往返（`10`）**：将 `CanvasDispatchPane` / `CanvasAgentPeek` 宿主提升为嵌入式画布（`BotHome`）与完整画布编辑器（`App.tsx` `page === "canvas"`）共享的渲染插槽，并调整 `useCanvasMissionStore` 订阅逻辑使其在完整画布编辑器中不被误重置。五类入口统一调用 `openDispatch(nodeIds, { sourceSelection })`，未提交不调用 `createSession`，取消时还原 `sourceSelection`。`CanvasAgentPeek` 点击「在主对话全屏打开」时传递 `{ sessionId, canvasId, returnBoardId }`，`useDeskTabs.openSession` 按会话真实 `canvas_id` 切换上下文而非硬校验根画布 ID。
  3. **单一可写性守卫（`11`）**：在 `canvasState.ts` 导出统一纯函数 `getDispatchWriteGuard(state)`，综合校验 `isCanvasReadOnly`（回放、加载回放、展开只读胶囊）、项目/画布匹配与归档态；`CanvasDispatchPane` 的按钮 `disabled`、`⌘↵` 处理器、提交函数及 `dispatchFromCanvas` 共用此守卫，只读时冻结提交且保留草稿。
  4. **未送达记录持久化与防乱序覆盖（`12`）**：扩展 `draftPersistence.ts`（或新增伴生模块 `deliveryPersistence.ts`）按 `(workspaceDir, projectId, sessionId)` 在 `localStorage` 持久化 `PendingDelivery`（正文、附件引用、执行参数、错误原因、幂等键、状态）。`ThreadComposer.send` 在 `updateSession` 期间遇切页不再直接清空草稿/静默 return，而是保持 `pending`/`failed` 记录可查证恢复；`useAgentThreadsStore.reset()` 切换项目时不销毁持久化记录，切回原项目时恢复。`useCanvasMissionStore` 为每次异步派发分配单调 `requestToken`，过期响应直接丢弃不得覆盖新草稿。

### D6. 引擎重启保项目上下文与防抖动健康检查（对应 `13`）

- **方案**：
  1. 在 `useWorkspaceStore.ts` 中持久化当前会话内存快照 `{ workspaceDir, projectId, canvasId }`（并通过新建小模块 `runtime/reconnectContext.ts` 管理），`bootstrap(true)` 重连后携带前一次 `projectId` 调用项目校验与 `switchProject` / `client.forProject(previousProjectId)`，仅在工作区目录、项目 ID 与画布归属全部确认匹配后才解除发送锁；若原项目已消失，进入 `projectMissing` 受保护态阻塞一切发送与审批，提示用户显式重选项目。
  2. 在 `setWsConnected(false)` 路径引入有界退避探活（例如 2–3 次重试 + 退避间隔），避免单次 2 秒健康检查偶发超时直接触发侧车强制重启。

### D7. 角色发现、抽屉焦点/小窗适配、任务包透明与前端性能索引（对应 `14`、`15`、`16`、`17`）

- **方案**：
  1. **角色与并发可见性（`14`）**：`WorkspaceRail.tsx` 移除 `activeBots.length > 1` 才显示「新建角色」的门控（单默认 Bot 时在侧栏常驻轻量的「新建角色」动作）；`CanvasDispatchPane.tsx` 引入提供商实例选择器并在发送前显式展示所选 `provider_instance_id` 账号标签；`CanvasActiveAgentsBar.tsx` 与 `CanvasNodeAgentStrip.tsx` 的 `+N` 溢出徽章改为 Base UI Popover 可键盘选择的完整会话列表。
  2. **焦点、小窗与无歧义导航（`15`）**：打开抽屉时记录 `openerRef` 并在 `Escape`/关闭时把焦点归还至原触发器，未发草稿暂存在 `useCanvasMissionStore`（按节点集/画布关联）；监听窗口/容器尺寸变化（含 `1024×680` 缩窗与抽屉展开），当选中节点卡片或浮条被视口裁切时仅执行温和的平移（`setCenter`/pan）保持用户当前 `zoom` 不变；区分画布工具栏两处重名「项目记忆」为明确语义标签（如「记忆清单」与「侧栏记忆面板」）；提取 `platformKeys.ts` 按平台渲染 `Ctrl` / `⌘`。
  3. **同源任务包预览（`16`）**：新增只读接口 `POST /api/canvases/{canvas_id}/dispatch-preview`（复用 `MemCanvasProvider.compile_task_packet` 与 `recall_ambient` 返回上游 `MemCanvas` 新版本的结构化范围摘要），`CanvasDispatchPane` 以折叠/分组形式清晰区分「当前选择范围」与「实际任务包生效范围（代码路径、召回记忆、约束、省略项）」。
  4. **派生索引与会话级恢复等待（`17`）**：新增 `apps/desktop/src/features/canvas/nodeAgentIndex.ts`，仅在 `sessionsById` / `runsById` / `inboxById` 引用变化时（绝不在草稿编辑时）增量构建 `Map<canvasId, Map<nodeId, Activity[]>>` 派生索引，各 `CanvasNodeCard` 仅订阅自身 `(canvasId, nodeId)` 槽位（满足 `check_frontend_boundaries.mjs` 禁止整表订阅规则）；将 `threadStream.ts` 的全局 `launching: Set<Promise>` 改为 `launchingBySession: Map<string, Promise<void>>`，使 `recoverRun(sessionId)` 仅等待该会话自己的启动请求。

### D8. 离线外部记忆变更水位线持久化（对应 `18`）

- **方案**：在 `harness.db` 增量新增/复用键值表记录 `last_bridged_seq`（键控维度绑定当前工作区实例/库标识）。`ServerState._open_workspace` 不再把 `_last_bridged_seq` 无条件覆盖为 `ws.store.latest_event_seq()`，而是优先读取持久化水位：
  - 首次新建工作区：初始化为当前 `latest_event_seq()`；
  - 正常重启：保持上次持久化水位，首次 `poll_workspace_events` 自动补拉离线期间增量，并在 `event_bridge.py` 按 `source_seq` 幂等去重后推进并持久化新水位；
  - 恢复旧备份导致 `latest_event_seq() < persisted_seq`：自动将水位安全重置/校正为 `latest_event_seq()` 并记审计日志。

### D9. 动态诊断控制、E2E 门禁、仓库内发布基线与命名统一（对应 `19`、`20`、`21`、`22`）

- **方案**：
  1. **诊断与本机数据控制（`19`）**：`sidecar.rs` 错误信息改为格式化实际解析路径 `resolve_memharness_home_from(...)`，并新增 Tauri 命令 `get_diagnostics_info` / `open_sidecar_log`；前端 `SettingsPanes.tsx` 与 `ErrorBoundary.tsx` 增加「打开本次日志」「预览并复制脱敏诊断」（正则脱敏令牌、路径前缀与禁用源码正文）与「清除本机草稿」，备份页明确披露 ZIP 排除项。
  2. **E2E 门禁与 CI-Release 联动（`20`）**：在 `apps/desktop/e2e/helpers/workbench.ts` 抽象意图级 helper（`openMemoryCanvas`、`toggleSidebar`、`openCreateRole`、`dispatchNodes` 等），先修复全部 37 个失效用例并补写覆盖 `01–19` 的端到端/集成回归，并在 `.github/workflows/ci.yml` 扩大默认 E2E 覆盖，在 `.github/workflows/release.yml` 增加前置 `verify-ci` 作业核验同一 `GITHUB_SHA` 的 CI 检查全部通过后才放行构建与发布。
  3. **仓库内发布基线（`21`）**：在 `tauri.conf.json`、`tauri.sidecar.macos.conf.json`、`scripts/build_sidecar.py` 与 `.github/workflows/release.yml` 统一声明最低 macOS 版本（如 `MACOSX_DEPLOYMENT_TARGET=12.0` 或经实测选定的兼容基线，且在打包后用 `otool -l` / `plutil` 自动化校验 `Info.plist`、主程序、sidecar 与内置 `Python.framework` 版本基线一致）；在 `release.yml` 补齐按 Secret 条件启用的 Apple 公证与 Windows 代码签名脚手架（缺失凭据时自动标注内测未签名），并在 `docs/` 增加《升级、备份边界与回滚验证手册》。
  4. **命名统一（`22`）**：梳理 `PRODUCT.md`、`README.md`、`App.tsx`、`ErrorBoundary.tsx`、`sidecar.rs`、`lib.rs` 中面向用户的文案为 `MemHarness`（产品）与 `MemCanvas`（记忆引擎），修复 `PRODUCT.md` 失效相对链接，保持所有内部存储/协议兼容标识不变。

## Risks / Trade-offs

- **[双仓协同发版阻塞]** 上游 `MemCanvas` 未打新标签前，`MemHarness` 无法直接锁定新远端 tag → **缓解**：开发期按 `pyproject.toml` 注释约定使用本地 editable source 验证联调，Phase 1/Phase 4 分别以最小干净提交合入并发布上游 `MemCanvas` 新标签后再切回 `git + tag` 锁定与 `uv.lock` 校验。
- **[单文件行数棘轮超限]** `projects.py`、`state.py`、`ThreadComposer.tsx`、`CanvasDispatchPane.tsx`、`useWorkspaceStore.ts` 等核心文件已逼近 350/400 行上限 → **缓解**：本设计明确将新增逻辑拆入 `workspace_safety.py`、`verify_target.py`、`child_env.py`、`canvasDispatchFlow.ts`、`deliveryPersistence.ts`、`reconnectContext.ts`、`nodeAgentIndex.ts` 等专注子模块，每个 Phase 结束强制跑 `run_all.py`。
- **[macOS 内置 Python.framework 版本基线]** GitHub `macos-15` runner 预装或 Homebrew Python 的 `LC_BUILD_VERSION` 可能高于声明的 `minimumSystemVersion` → **缓解**：在 `scripts/build_sidecar.py` 与 `release.yml` 固定使用具备明确 `MACOSX_DEPLOYMENT_TARGET` 兼容基线的可移植 Python（如 `python-build-standalone` / `uv python` 受控版本），并在构建末尾自动用 `otool`/`plutil` 校验失败即阻断。
- **[覆盖恢复严格阻断带来的操作摩擦]** 存在未合并工作树时拒绝覆盖可能让习惯强刷的测试者感到步骤变多 → **缓解**：界面默认前置「恢复到新目录」作为零风险推荐路径，覆盖阻断时直接列出具体未合并工作树路径与处理建议。
- **[Windows 进程树与未签名真机差距]** 本机研发环境为 macOS arm64，无法直接实测 Windows 进程树与安装体验 → **缓解**：为 Windows 进程清理抽象可单测适配层并在 `release.yml` / `ci.yml` 的 Windows runner 跑对应验证用例，在文档中明确标注未实机验证边界。

## Migration Plan

1. **前置（上游 `MemCanvas`）**：在 `MemCanvas` 仓库实现备份白名单/配额预检/双库快照钩子（`01`/`02`）与任务包生效范围元数据（`16`），补齐单元测试并发布新 tag（如 `v0.4.1`）；在 `MemHarness` 更新 `pyproject.toml` 与 `uv.lock`。
2. **数据库零破坏增量迁移**：在 `harness.db` 启动迁移中以纯增量 `CREATE TABLE IF NOT EXISTS` 新增 `queued_turns`（`03`）与 `workspace_event_cursors`（`18`），不修改既有表结构或历史数据，降级旧版本时旧代码自动忽略新表，具备零破坏回滚能力。
3. **API 与前端契约同步**：Phase 1、Phase 2、Phase 4 涉及的 FastAPI Schema 变更均在对应阶段运行 `uv run --frozen python scripts/export_openapi.py && node scripts/gen_openapi_types.mjs` 并通过 `check_openapi_sync.py`。
4. **分阶段验收与回滚**：按 `Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5` 顺序推进，每个 Phase 独立形成可验证提交；Phase 1–2 完成后即具备内部真实仓库安全自用条件，Phase 3 + Phase 5（E2E）完成后恢复完整回归保护网，最后收口发布基线与文档。
