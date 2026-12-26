## Why

基于 `v0.8.0`（提交 `8abf112`）的桌面端系统性审查表明，MemHarness 的产品定位与底层多智能体/双库架构已经成型，但当前仍存在 **22 项稳定性、可信度与收敛缺口（1 项 P0、14 项 P1、6 项 P2、1 项 P3）**——覆盖恢复会删除未合并工作树与默认项目附件、验证绿灯可能来自错误目录或过时命令、画布派发在运行接单前即误报「已派发」、超时或退出后后台验证进程继续写文件、子进程继承桌面鉴权令牌，且 Playwright 端到端回归 56 项中失败 37 项。

在推进 `v0.9` 新特性之前，必须先完成一轮系统性的可靠性与体验收敛，使开发者可以安全地把真实代码仓库托管给 MemHarness 日常使用，并恢复可信的自动化回归与发布门禁。

## What Changes

按 5 个可独立验收的阶段统筹修复全部 22 项审查发现（`01–22`），其中 `01`/`02`/`16` 同步演进上游 `MemCanvas` 仓库并在 `MemHarness` 中升级依赖版本（从 `v0.4.0` 升级至新标签），`21` 按仓库内可闭环的发布基线交付：

- **Phase 1 — 数据可靠性与备份恢复安全（`01–03`）**
  - 上游 `MemCanvas` 升级备份/恢复契约：支持导出/恢复默认项目附件目录（`.memcanvas/attachments`）与校验配置（`verify_gate.json`），导出端与导入端共享 2,000 条目 / 100 MiB 预检并报告超限文件，支持双库一致性快照协作钩子。
  - **BREAKING**：在 `MemHarness` 侧默认引导「恢复到新目录」，覆盖恢复（`overwrite_current=true`）前引入跨进程维护锁，存在未合并/脏工作树、缺失附件或外部并发写入者（如独立 MCP）时明确拒绝；激活前保留可回退旧目录，恢复后强制校验附件读取、工作树注册、双库跨库引用与多连接写入一致性。
  - 调整 `import_repo` 与 `restore_workspace` 为先校验目标、再统一确认活动影响（运行、审批、排队指令、草稿）、区分「仅导入」与「立即切换」；将 `TurnQueue` 按项目/会话持久化至 `harness.db`，重启后默认暂停且任何导入失败均不丢失队列。

- **Phase 2 — 执行可信度、权限隔离与进程回收（`04–08`）**
  - Verify Gate 复用 `worktree.checkout_for` / `validate_checkout` 归属、Git 注册与租约校验，禁止恢复出的失联记录在旧工作区执行；请求与结果强绑定项目、运行 ID、工作目录、实际命令、代码 `HEAD` 与配置版本，代码或配置变化后取消过时绿灯并提示复验。
  - 验证失败后拆分为「只读分析失败」与「在原工作树申请修复」两个明确入口；后端支持经归属、租约与显式用户授权校验的既有 `target_checkout_id` 修复路径，禁止静默退回只读直改或静默提权。
  - **BREAKING**：`memharness-cli` 严格区分驱动退出、结构审计通过与验证命令通过；未配置 `--verify` 或验证失败/超时时禁止 `--capture-verified` 产出 `VERIFIED` 决策写回（拒绝或降级为待审）。
  - 服务端启动读取后立即从可继承 `os.environ` 移除 `MEMCANVAS_AUTH_TOKEN`，并在所有子进程出口（CLI 驱动、Verify Gate、Git 辅助程序、MCP stdio 及后代进程）统一清理桌面服务鉴权变量。
  - 将全部验证命令纳入 `RunManager` 活动登记与统一进程组清理；外层进程先退出时仍强制回收整个进程组（含 Windows 进程树），确保超时、切换工作区与桌面退出后零残留写入。

- **Phase 3 — 派发主链路收敛、消息耐久与项目恢复（`09–13`）**
  - 画布派发统一接入 `deliver` 幂等投递状态机：仅在服务端返回 `run_id` 后提示成功，失败时保留原指令与幂等键支持原位编辑/重试，杜绝双击或断网重连造成的重复运行。
  - 统一嵌入画布、完整编辑器、多选浮条、右键菜单与详情面板的派发与侧栏预览行为：未发送不建空会话，取消恢复原选区；子画布会话携带所属 `canvas_id` 无损往返主对话全屏视图。
  - 抽屉按钮、`⌘↵` 快捷键与提交入口共享只读画布守卫（历史快照、加载中快照、只读展开胶囊一律冻结发送并保留草稿）。
  - 按 `(workspace, project, session)` 持久化未送达/失败 `Delivery` 记录及幂等键，修复发送中切页与失败后跨项目切换丢失重试状态的问题，防止迟到会话响应覆盖新草稿。
  - 引擎重启/断线恢复核对并还原 `(workspace_dir, project_id, canvas_id)`，项目不存在时阻塞发送并要求重选，避免单次 2 秒健康检查抖动即静默切回默认项目 A。

- **Phase 4 — 产品体验、任务包透明、性能与离线记忆同步（`14–18`）**
  - 单默认 Bot 时保留可见的手动「新建角色」入口，画布派发前展示并允许选择具体账号/实例（`provider_instance_id`），顶栏与节点并发溢出角标改为可键盘选择的完整活动列表。
  - 派发抽屉 `Escape`/关闭恢复触发器焦点并暂存草稿；缩窗至 `1024×680` 时温和将目标节点及浮条带回可视区而不覆盖手动缩放；消除画布工具栏两处重名「项目记忆」歧义；快捷键弹窗按平台显示 `Ctrl` / `⌘`。
  - 协同上游 `MemCanvas` 编译器与记忆召回元数据，在派发面板区分展示「当前选择范围」与「实际任务包生效范围（代码路径、召回记忆、约束与省略项）」，引用计数与后端编译逻辑同源。
  - 将节点 Agent 活跃态改为按画布/节点维护的派生索引，避免无关草稿修改触发全图全会话扫描；将 `recoverRun` 的启动等待按会话作用域隔离，不再被无关会话阻塞；记录大图/长会话性能基线。
  - 在 `harness.db` 持久化每工作区 `last_bridged_seq` 水位线，引擎重启时按 `source_seq` 去重补发离线期间外部 MCP 产生的记忆变更（恢复工作区时安全校正水位）。

- **Phase 5 — 诊断控制、E2E 门禁、仓库内发布基线与文档统一（`19–22`）**
  - 修正 sidecar 错误提示中的硬编码旧日志路径，提供「打开本次日志」「预览并复制脱敏诊断包」「清除本机草稿」及备份前不含本机 WebView 数据的明确提示。
  - 封装按用户意图命名的 E2E helper，修复全部 37 个失效 Playwright 用例并将 `01–19` 的核心复现纳入回归门禁；`.github/workflows/release.yml` 增加基于同一提交 CI 检查通过的发布门禁。
  - 落实仓库内可闭环发布基线：统一 `Info.plist`、Tauri 主程序、sidecar 与内置 `Python.framework` 的 macOS 最低系统版本并加入构建后断言；补齐 Apple/Windows 签名与公证 CI 配置脚手架及手动升级/回滚验证手册（真实商用证书签发与 Linux 打包不在本轮阻塞范围内）。
  - 统一 `MemHarness`（产品）与 `MemCanvas`（记忆引擎）的名称、空状态/错误文案及 `PRODUCT.md` 失效链接，同时保持 `.memcanvas`、`ai.memcanvas.desktop`、`MEMCANVAS_*` 等兼容内部标识不变。

## Capabilities

### New Capabilities

- `workspace-backup-and-transfer-safety`: 工作区双库一致性备份与安全恢复契约，覆盖默认项目附件与校验配置纳入、导前/导后统一配额预检、跨进程维护锁与安全覆盖恢复守卫、可回退目录保留、先校验后切换的非破坏导入以及持久化排队队列（对应审查 `01–03`）。
- `verify-gate-and-subprocess-isolation`: 验证门禁可信执行与子进程安全隔离契约，覆盖工作树归属/租约校验、命令与代码版本防过时绑定、显式分流「只读分析失败 / 原工作树申请修复」、CLI `--capture-verified` 验证门禁、子进程桌面鉴权凭据剥离及全进程组超时/退出彻底回收（对应审查 `04–08`）。
- `canvas-dispatch-and-packet-transparency`: 画布派发事务一致性与任务包透明契约，覆盖基于 `run_id` 与幂等键的确认接单、嵌入画布与完整编辑器单/多选派发及子画布全屏往返统一、历史/只读态发送冻结，以及与编译同源的任务包生效范围预览（对应审查 `09–11`、`16`）。
- `diagnostics-and-release-readiness`: 故障诊断、端到端回归门禁与仓库内发布基线契约，覆盖动态日志路径与脱敏诊断/本机草稿管理、Playwright 全套修复与 CI-Release 联动门禁、macOS 最低系统版本跨产物对齐与签名脚手架/升级回滚手册，以及产品与引擎命名统一（对应审查 `19–22`）。

### Modified Capabilities

- `conversational-turn-stream-and-dock`: 扩展未送达与失败消息（含正文、幂等键与错误上下文）按 `(workspace, project, session)` 的跨切页/跨项目/重载持久化与防乱序覆盖要求（对应审查 `12`）。
- `project-first-domain-model`: 扩展引擎重启与断线重连后的多项目上下文校验与恢复要求，确保准确还原 `(workspace_dir, project_id, canvas_id)` 并在项目失效时阻塞误发（对应审查 `13`）。
- `role-bots-and-look-around`: 修正单默认 Bot 下手动创建角色入口的可见性要求，并补充派发账号/实例选择与并发任务溢出列表的可见性要求（对应审查 `14`）。
- `resizable-quiet-workbench-shell`: 补充抽屉关闭焦点归还与草稿保留、最小窗口 `1024×680` 目标可视区适配、消除画布工具栏重名入口及跨平台快捷键提示要求（对应审查 `14–15`）。
- `revisioned-sync-and-typed-contracts`: 扩展前端按画布/节点派生索引替代全表扫描的订阅约束，以及按会话隔离的运行恢复等待约束（对应审查 `17`）。
- `memory-governance-and-ride-along`: 补充持久化 `last_bridged_seq` 水位线以在引擎重启后去重补发离线外部记忆变更，避免 Ride-Along 漏通知（对应审查 `18`）。

## Impact

- **上游外部依赖（`https://github.com/link-wind/MemCanvas.git`）**：从 `v0.4.0` 升级至新发布标签（如 `v0.4.1` / `v0.5.0`），改动集中在 `memcanvas/engine/export_backup.py`（共享配额预检、可扩展数据目录含默认项目附件/校验配置、双库一致快照协议）与 `memcanvas/compiler/task_packet.py` / `memcanvas/engine/ambient.py`（结构化返回生效范围与省略项元数据）；`MemHarness` 同步更新 `pyproject.toml` 与 `uv.lock`。
- **后端与 CLI（`packages/memcanvas-server/`、`packages/memharness-memory/`、`packages/memharness-cli/`）**：涉及 `routers/projects.py`、`workspace_transfer.py`、`harness/workspace.py`、`harness/store.py`（增量迁移持久化 `turn_queue` 与 `event_cursor`）、`run_manager.py`、`runtime/turn_queue.py`、`runtime/execution.py`、`routers/verify_gate.py`、`coding/runner.py`、`coding/process_group.py`、`state.py`、`main.py`、`memharness_cli/verify_loop.py` 等；受单文件 350 行棘轮约束，新增备份编排、环境清理与验证修复路由需拆分为独立小模块，并重新生成 `openapi.json` 与 `apps/desktop/src/api/schema.generated.ts`。
- **Rust Tauri Sidecar（`apps/desktop/src-tauri/`）**：涉及 `sidecar.rs`、`lib.rs`、`tauri.sidecar.macos.conf.json`、`tauri.conf.json` 与 `scripts/build_sidecar.py`（动态日志路径、诊断导出命令、退出期验证进程组协同清理、macOS 最低版本对齐）。
- **前端与测试（`apps/desktop/src/`、`apps/desktop/e2e/`、`.github/workflows/`）**：涉及 `dispatch.ts`、`CanvasDispatchPane.tsx`、`BotHome.tsx`、`App.tsx`、`ThreadComposer.tsx`、`VerifyGateRow.tsx`、`WorkspaceRail.tsx`、`useWorkspaceStore.ts`、`useAgentThreadsStore.ts`、`threadDelivery.ts`、`nodeAgentPresence.ts`、`SettingsPanes.tsx`、`ErrorBoundary.tsx` 及全部 23 个 Playwright 用例文件、CI 与 Release 工作流；受 350/400 行、禁止 `mc:` 自定义事件、禁止整表订阅与首屏分包棘轮约束。
- **兼容性边界**：保留既有 `memcanvas.db` + `harness.db` 双库分离与零破坏增量迁移，不自动修改用户个人工作区数据，不更改 `.memcanvas` / `ai.memcanvas.desktop` / `MEMCANVAS_*` 等既有内部兼容标识，不纳入 `v0.9` 新特性（Streamable HTTP MCP、长会话完整虚拟化、跨平台迁移工具、Linux 安装包）。
