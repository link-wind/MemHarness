## 1. Phase 1：上游 MemCanvas 协同升级与数据恢复安全（审查 01–03）

- [ ] 1.1 [01][02][16] 在上游 `MemCanvas` 仓库升级备份与编译契约并发布新版本标签：扩展 `memcanvas/engine/export_backup.py`（支持纳入默认项目 `.memcanvas/attachments` 与 `verify_gate.json`、导出/导入共享 2,000 条目与 100 MiB 配额预检并报告超限路径、支持双库一致快照协作钩子）及 `memcanvas/compiler/task_packet.py` / `memcanvas/engine/ambient.py`（输出结构化任务包生效范围与省略项摘要）；随后在 `MemHarness` 更新 `pyproject.toml` 与 `uv.lock` 锁定新标签
- [ ] 1.2 [01][02] 新增 `packages/memcanvas-server/src/memcanvas_server/workspace_safety.py` 并在 `harness/workspace.py`、`workspace_transfer.py`、`routers/projects.py` 落地：实现双库一致性快照（`dual_transaction` / `PRAGMA data_version` 冲突重试）与恢复后跨库引用完整性校验（验证 `harness.db` 会话所属画布均存在于 `memcanvas.db`）
- [ ] 1.3 [01] 实现覆盖恢复阻断守卫与可回退激活：引入基于 `file_lock.py` 的跨进程维护锁，在 `overwrite_current=true` 时拦截未合并/未跟踪/脏受管工作树、归档缺失的附件及外部活跃写入者（如独立 MCP）；`activate_restored_workspace` 改为保留可回退旧目录并在校验附件读取、工作树注册与跨连接写入一致失败时自动回滚；同步更新 `apps/desktop/src/features/settings/SettingsPanes.tsx` 默认引导「恢复到新目录」并修正备份提示文案
- [ ] 1.4 [03] 在 `harness.db` 增量新增 `queued_turns` 表并将 `runtime/turn_queue.py` 升级为按 `(project_id, session_id)` 持久化（重启后自动处于暂停态）；重构 `routers/projects.py` 中 `import_repo` / `restore_workspace` 与 `apps/desktop/src/stores/useWorkspaceStore.ts`：先校验路径与归档再统一展示活动影响（含运行、审批、排队指令与草稿），区分 `activate`（仅导入/恢复 vs 立即切换），确保任一导入失败不丢失队列且未确认时不取消运行
- [ ] 1.5 [01–03] 同步 OpenAPI 契约（`export_openapi.py` + `gen_openapi_types.mjs`），补充 Phase 1 后端与前端测试（覆盖 2,000/2,001 条目与 100 MiB 边界、并发写入双库备份、未合并工作树与默认项目附件覆盖拦截、独立 MCP 维护锁、404 导入保队列与恢复不静默停机），确认 `pytest`、`vitest` 与 6 项架构棘轮全绿

## 2. Phase 2：执行可信度、凭据隔离与进程组回收（审查 04–08）

- [ ] 2.1 [04] 拆分 `packages/memcanvas-server/src/memcanvas_server/coding/verify_target.py` 并在 `routers/verify_gate.py` 中复用 `worktree.checkout_for` / `validate_checkout` 进行归属、Git 注册与租约校验，阻断跨工作区失联工作树执行；扩展 `VerifyConfigOut` / `VerifyRunRequest` / `VerifyRunOut` 绑定 `project_id`、`run_id`、`cwd`、`executed_command`、`config_version`、`git_head` 与脏状态指纹，并在 `apps/desktop/src/features/chat/VerifyGateRow.tsx` 实现配置失配核对与代码变更后过时绿灯降级提示
- [ ] 2.2 [05] 在 `VerifyGateRow.tsx`、`verifyApi.ts` 与 `ThreadComposer.tsx` 将验证失败操作拆分为「只读分析失败」与「在原工作树申请修复」两个明确入口；扩展后端 `CodingRunRequest`、`runtime/launch.py` 与 `runtime/execution.py` 支持经归属、租约与显式写入授权校验的 `target_checkout_id` 复入路径，确保不修改主仓库并支持修复后对同一工作树复验
- [ ] 2.3 [06] 重构 `packages/memharness-cli/src/memharness_cli/verify_loop.py` 与 `main.py`，将运行结果拆分为驱动退出、结构审计与验证命令三项独立状态；无 `--verify`、验证失败或验证超时时严禁输出 `VERIFIED` 并阻止 `--capture-verified` 直接写回已验证记忆（明确拒绝或降级待审）
- [ ] 2.4 [07] 在 `packages/memcanvas-server/src/memcanvas_server/main.py` 启动读取后立即从 `os.environ` 弹出 `MEMCANVAS_AUTH_TOKEN`；新增 `packages/memcanvas-server/src/memcanvas_server/coding/child_env.py` 统一清理子进程桌面鉴权变量，并接入 `runner.py`、`verify_gate.py`、`checkout.py`、`git_helpers.py`、`driver.py`、`host_mcp_wire.py`、`look_around_cli.py` 与 `turn_diff.py`
- [ ] 2.5 [08] 将 `verify_gate.py` 活跃验证任务登记至 `RunManager` 活动列表与 `coding/process_group.py`（`_PROCESS_GROUPS`），修复 `_kill_process_group` 在外层 shell 提前退出时跳过回收的缺陷并补齐 Windows 进程树强杀；超时统一判为失败而非退出码 0；联动 `sidecar.rs` 与 `lib.rs` 退出排空逻辑确保退出/超时后零残留文件写入
- [ ] 2.6 [04–08] 同步 OpenAPI 契约并补充 Phase 2 自动化测试（跨工作区恢复后拒绝验证、并发改配置防假绿灯、原工作树独有文件修复与复验、CLI 四种验证状态矩阵、子进程及后代环境变量无令牌校验、外层先退超时及退出零残留写入测试），运行 `pytest`、`vitest`、`cargo test` 与架构棘轮全部通过

## 3. Phase 3：画布派发主链路收敛、消息耐久与引擎重启恢复（审查 09–13）

- [ ] 3.1 [09] 新增 `apps/desktop/src/features/agents/canvasDispatchFlow.ts` 重构 `dispatch.ts`：接入 `threadDelivery.ts:deliver` 幂等状态机，仅在 `launchRun` 返回 `run_id` 后提示「已派发」；409/明确拒绝时保留指令、节点绑定与幂等键提供原位编辑与重试；结果不明时按幂等键先查证服务端避免双击/重连重复执行
- [ ] 3.2 [10] 统一嵌入画布与完整编辑器的五类派发入口与抽屉宿主：在 `App.tsx` 完整画布视图接入共享 `CanvasDispatchPane` / `CanvasAgentPeek` 宿主，调整 `useCanvasMissionStore` 避免在完整编辑器误重置；单选/多选/右键/详情均不提前创建空会话且取消恢复选区；修复 `CanvasAgentPeek.tsx` 与 `useDeskTabs.ts` 使子画布会话携带所属 `canvas_id` 无损往返主对话全屏视图
- [ ] 3.3 [11] 在 `apps/desktop/src/stores/canvasState.ts` 导出统一只读可写性守卫 `getDispatchWriteGuard`，并在 `CanvasDispatchPane.tsx`（按钮 `disabled`、`⌘↵` 快捷键与 `submit`）及 `dispatch.ts` 全面接入，确保历史快照、加载中快照与展开只读胶囊期间零创建会话/运行请求且完整保留草稿
- [ ] 3.4 [12] 新增 `apps/desktop/src/features/chat/composer/deliveryPersistence.ts` 按 `(workspace, project, session)` 持久化未送达与失败 `Delivery` 记录及幂等键；修复 `ThreadComposer.tsx` 在延迟 `updateSession` 期间切页静默丢消息、修复 `projectNavigation.ts` / `useAgentThreadsStore.ts` 跨项目切回丢失重试状态，并在 `useCanvasMissionStore.ts` 为异步派发加请求令牌防迟到响应覆盖新草稿
- [ ] 3.5 [13] 新增 `apps/desktop/src/runtime/reconnectContext.ts` 并在 `useWorkspaceStore.ts`、`workspaceApi.ts` 落地：引擎重启/断线重连后携带并校验 `(workspace_dir, project_id, canvas_id)`，原项目不存在时阻塞发送并要求重选，为 WebSocket 断开探活增加有界重试与退避防止单次 2 秒抖动触发误重启
- [ ] 3.6 [09–13] 补充 Phase 3 Vitest 集成与回归测试（模拟延迟 409、双击幂等、完整编辑器单/多选与子画布全屏往返、历史只读冻结、发送中切页与跨项目失败重试恢复、同目录多项目引擎重启保项目 B），确认 `npm run build`、`vitest` 与架构棘轮全绿

## 4. Phase 4：角色与小窗体验、任务包透明、大画布性能与离线同步（审查 14–18）

- [ ] 4.1 [14] 修复 `WorkspaceRail.tsx` 在仅存在 1 个默认 Bot 时也常驻清晰可见的「新建角色」入口；在 `CanvasDispatchPane.tsx` 增加并展示具体 `provider_instance_id` 账号选择；将 `CanvasActiveAgentsBar.tsx` 与 `CanvasNodeAgentStrip.tsx` 的 `+N` 溢出徽章改为可键盘选择的完整活动任务 Popover 列表
- [ ] 4.2 [15] 修复 `CanvasDispatchPane.tsx` 按 `Escape`/关闭按钮后归还键盘焦点至原触发器并暂存未发草稿；在画布视口缩至 `1024×680` 或展开抽屉时温和将选中节点与浮条移回可视区而不覆盖手动缩放；消除 `CanvasPanels.tsx` 与 `CanvasOverlayHost.tsx` 两处重名「项目记忆」歧义；新增平台键位映射修复 `KeyboardShortcutsModal.tsx` 在 Windows/Linux 显示 `Ctrl`
- [ ] 4.3 [16] 在后端新增只读接口 `POST /api/canvases/{canvas_id}/dispatch-preview`（基于 Phase 1 升级后的 `MemCanvas` 任务包与环境召回范围摘要），同步 OpenAPI 契约并在 `CanvasDispatchPane.tsx` 分组展示「当前选择范围」与「实际任务包生效范围（代码路径、召回记忆、约束与省略项）」
- [ ] 4.4 [17] 新增 `apps/desktop/src/features/canvas/nodeAgentIndex.ts` 按画布/节点增量派生维护活跃态索引替代 `nodeAgentPresence.ts` 全表扫描（确保编辑无关草稿零重算并满足禁止整表订阅棘轮）；将 `threadStream.ts` 全局 `launching` `Set` 拆分为按 `sessionId` 隔离的 `Map` 使 `recoverRun` 互不阻塞；补测千级节点/会话选择器与并发恢复性能探针
- [ ] 4.5 [18] 在 `harness.db` 增量持久化每工作区 `last_bridged_seq` 水位线，改造 `state.py:_open_workspace`、`runtime/event_cursor.py` 与 `harness/event_bridge.py`：重启后从持久化水位补拉引擎离线期间由独立 MCP 写入的记忆增量并按 `source_seq` 去重通知，恢复较旧备份时自动校正水位；补充离线 MCP 写入重启补发单测
- [ ] 4.6 [14–18] 运行 Phase 4 对应 `pytest`、`vitest`、架构棘轮及明暗双主题 `1440×900` / `1024×680` 体验复查（可结合 `$impeccable harden` / `adapt` 核对异常态与窄屏适配）

## 5. Phase 5：诊断入口、E2E 全套门禁、仓库内发布基线与命名统一（审查 19–22）

- [ ] 5.1 [19] 修复 `apps/desktop/src-tauri/src/sidecar.rs` 启动报错信息改用 `resolve_memharness_home_from` 动态真实日志路径，新增 Tauri 命令支持获取/打开本次日志文件与导出脱敏诊断信息；在 `SettingsPanes.tsx` 与 `ErrorBoundary.tsx` 增加「打开本次日志」「预览并复制脱敏诊断」「清除本机草稿」及备份前不含 WebView 本地草稿/未合并工作树的显式说明
- [ ] 5.2 [20] 新建 `apps/desktop/e2e/helpers/workbench.ts` 封装按用户意图命名的共用操作，修复全部 23 个 Playwright 文件中的 37 个失效用例，并新增覆盖核心审查风险（数据安全恢复、Verify Gate 归属与修复、画布派发失败重试、只读守卫、切页与跨项目恢复、重启保项目与超时/退出进程清理）的自动化回归用例
- [ ] 5.3 [20][21] 改造 `.github/workflows/ci.yml` 与 `.github/workflows/release.yml`：扩大 CI 端到端门禁覆盖，并为 `release.yml` 增加基于同一 `GITHUB_SHA` 的 CI 全绿门禁检查；补齐按 Secrets 条件启用的 Apple 公证与 Windows 代码签名配置脚手架（无凭据时显式标明内测未签名）
- [ ] 5.4 [21] 对齐 `tauri.conf.json`、`tauri.sidecar.macos.conf.json`、`scripts/build_sidecar.py` 与 `.github/workflows/release.yml` 的 macOS 最低支持系统版本基线（确保 `Info.plist`、Tauri 主二进制、sidecar 与内置 `Python.framework` 一致），增加打包后自动版本基线校验脚本，并编写 `docs/` 升级、备份边界与回滚验证手册
- [ ] 5.5 [22] 统一 `PRODUCT.md`、`README.md`、`App.tsx`、`ErrorBoundary.tsx`、`sidecar.rs` 与 `lib.rs` 中面向用户的名称为 `MemHarness`（产品）与 `MemCanvas`（记忆引擎），修复 `PRODUCT.md` 失效链接并更新带提交版本的实测说明，确认保留 `.memcanvas`、`ai.memcanvas.desktop`、`MEMCANVAS_*` 等兼容内部标识
- [ ] 5.6 [01–22] 执行全量收口验收：运行 `ruff`、完整 `pytest`、`vitest`、`cargo test`、6 项架构棘轮、`npm run build`、完整 Playwright 全套回归与 macOS 打包产物版本基线校验，记录验收证据并准备归档变更
