# MemHarness 桌面端审查

2026 年 12 月 26 日 · v0.8.0 · link-wind/project-status-audit · 8abf112 · macOS arm64

**建议只在可丢弃的项目副本中内测，暂缓公开发布。** 从画布派发任务、隔离执行、查看差异到运行验证的主流程可以走通。当前有三类结果容易误导使用者。覆盖恢复显示成功后仍可能丢失文件，绿色的验证结果可能来自另一个工作树，运行请求失败时界面仍可能显示已派发。这三项都会影响开发者是否敢把真实项目交给它。

> 有尚未合并的工作树或会话附件时，先不要用「覆盖当前工作区」。在应用外另存未提交和未跟踪文件、附件及必要的本地配置，验证副本可读。恢复到新目录后，也要核实工作树归属再运行命令。以上问题仅在隔离样例中验证，未操作你的真实项目或已安装应用。

## 01　产品目标与成熟度

MemHarness 面向同时管理多个编码智能体的开发者。它把项目约束和决策关联到代码，帮助开发者追溯任务依据了哪些记忆、在哪个目录做了哪些修改、谁验收过，以及哪些结论值得留给下一次任务。桌面端承担派工、审批、差异审查和记忆采纳。CLI 和 MCP 共享底层能力。产品方向见 [README](../../README.md)、[产品说明](../../PRODUCT.md) 和 [发布路线](../../docs/production_roadmap.md)。

| 维度 | 判断 | 依据 |
|---|---|---|
| 产品价值 | 清晰 | 记忆有版本和代码来源，任务有执行记录，变更可以回到文件。适合持续维护同一个仓库 |
| 主对话与多智能体协作 | 可内测 | 脚本化审批、追问、并行、重试、交接均有通过用例。首个额外角色入口与失败恢复存在断点 |
| 画布与派发 | 部分可用 | 嵌入画布正向路径可用，完整编辑器和历史态出现不同行为 |
| Git 与验收 | 高风险 | 正常隔离工作树可写入和展示差异。回到旧任务、换验证命令、发回修复时可能用错上下文 |
| 存储与恢复 | 阻断发布 | 双 SQLite、WAL、迁移和回滚已有实现，覆盖恢复仍可能删除未归档数据 |
| 权限与进程 | 高风险 | 本地接口有鉴权，子进程环境和超时清理仍有缺口 |
| 交互与无障碍 | 部分可用 | 主题、快捷键、可调栏宽和主对话草稿有基础，小窗、弹层焦点和批量操作需要复测 |
| 性能 | 小项目表现好 | 可输入时间中位约 1 秒。大图订阅与多会话恢复有同步等待，未做多日压力测试 |
| 工程和测试 | 底层强，用户流程证据不足 | 单元、构建、接口和分层检查通过，浏览器回归 37 项失败 |
| 分发与维护 | 尚未满足公开发布条件 | 现有包可启动内置引擎，签名、最低系统、升级和跨平台实机证据不足 |

该结论按真实代码和数据能否安全托管判断。仓库没有定义可量化的完整功能分母，故不把版本号、通过率或已勾选任务折算为完成百分比。

## 02　复现记录与范围

| 核对项 | 本地结果 | 如何解读 |
|---|---|---|
| Python 3.12.13 产品测试 | 656 通过，4 个警告 | 隔离 HOME，pytest 4 个进程，按作用域分组。未跑可选研究评测 |
| TypeScript / Vite 与 Vitest | 构建成功，74 个文件、423 个用例通过 | jsdom 组件和状态测试。构建有大分块提示 |
| Tauri Rust | 11 通过 | Cargo 离线锁定依赖。覆盖连接、重启、退出等单元行为 |
| Ruff 与架构检查 | Ruff 通过，6/6 通过 | 含 OpenAPI 同步、依赖边界、样式和打包体积。行数检查 730 文件，3 项历史例外均为测试 |
| Playwright 全套 | **19 通过，37 失败，0 跳过** | 当前构建，Chrome 159.0.8154.113，4 个 worker，23 个文件共 56 项。失败分组见第 06 节 |
| CI 所选浏览器用例 | 1 通过，8 失败 | 在本机按工作流选取 4 个文件，默认单 worker。未读取远端 CI 状态 |
| 本地 Apple Silicon 产物 | 现有 .app 完整性检查、DMG 校验、包内引擎 HTTP 和两套 MCP 冒烟通过 | 本次重建了 Web 前端，原生包取自本地已有产物，未重新打包或覆盖安装 |
| 交互实测 | 1440×900、1024×680，浅色与深色，减少动效 | 用临时 Git 项目、真实本地 Python 服务、生产前端和仓库脚本化 CLI。另用请求拦截模拟拒绝和延迟 |

默认浏览器回归使用项目配置中的本机 Chrome。单独尝试的 Playwright 配套 Chromium 在本机缺少对应版本，未启动的尝试不计入结果。组件探针使用临时副本、实际组件和状态库，模拟网络或原生桥接。下文标明推断和模拟边界。

未直接操作运行中的 MemHarness，未使用真实模型账户。未实测原生 WKWebView 窗口、VoiceOver、实体触控、Windows、Intel Mac、Linux 桌面、旧系统安装或跨版本升级。仓库的 20 题回放基准测量的是固定样本与修复策略，不能据此评估桌面端可用率。

## 03　数据、验证与权限

本次归纳 22 项，其中 P0 1 项、P1 14 项、P2 6 项、P3 1 项。编号按独立修复单元划分。P0 需立即阻止数据损失，P1 应在扩大内测或相应平台发布前解决，P2 是下一轮体验和稳定性工作，P3 为文档维护。

### P0 · 01　覆盖恢复会删除未合并工作树和默认项目附件

**复现**　在临时仓库创建已完成、已释放租约的受管工作树，修改已跟踪文件，新增未跟踪文件并上传会话附件。活动列表为空。备份与原包覆盖恢复都返回 200。ZIP 只有清单、两份 SQLite 库和 workspace.json。恢复后工作树消失，Git 状态返回 422，原附件返回 404。外部主仓库仍存在，受影响的是工作区内未另存的内容。

**成因**　备份排除 checkouts，且不收默认项目根下的附件目录。覆盖前只检查运行状态，成功打开新库后立即删除旧目录。界面却建议先下载备份以保留现有内容。另用独立 MCP 连接复现，目录替换后旧连接仍能报告写入成功，新连接读不到这次写入。

**处理和验收**　先禁用不安全的覆盖路径，遇到未处理的工作树、缺失附件或其他写入者时明确阻止。保留可回退的旧目录，采用跨进程维护锁。恢复后校验文件内容、附件读取、工作树注册与第二连接的写入一致性。仅能打开数据库不算恢复成功。

定位　[projects.py 175–220](../../packages/memcanvas-server/src/memcanvas_server/routers/projects.py#L175) · [workspace_transfer.py 193–252](../../packages/memcanvas-server/src/memcanvas_server/workspace_transfer.py#L193) · [worktree.py 31–41](../../packages/memcanvas-server/src/memcanvas_server/coding/worktree.py#L31) · [attachments.py 68–71](../../packages/memcanvas-server/src/memcanvas_server/coding/attachments.py#L68) · [SettingsPanes.tsx 326–361](../../apps/desktop/src/features/settings/SettingsPanes.tsx#L326) · [MemCanvas 0.4.0 · export_backup.py 29–34](../../.venv/lib/python3.12/site-packages/memcanvas/engine/export_backup.py#L29)

### P1 · 02　部分备份无法恢复，两个数据库的快照可能不一致

**复现**　1,997 个小型产物加 4 个固定条目，约 277 KB 的 ZIP 导出成功，恢复到新目录返回 422。恢复端限制 2,000 项及解压后 100 MiB，导出端缺同等预检。另在两个库复制之间人工插入一次合法的建画布和建会话操作，恢复后出现会话存在、所属画布缺失。这是受控并发实验，未测自然发生频率。

**处理和验收**　导出和导入共享限制并说明超限文件，保留解压保护。用一致性快照或检测版本变化后重试。加入 2,000 / 2,001 条目、大小边界、多进程并发写和恢复后跨库引用检查。

定位　[MemCanvas 0.4.0 · export_backup.py 215–263](../../.venv/lib/python3.12/site-packages/memcanvas/engine/export_backup.py#L215) · [workspace.py 59–73](../../packages/memcanvas-server/src/memcanvas_server/harness/workspace.py#L59) · [projects.py 222–231](../../packages/memcanvas-server/src/memcanvas_server/routers/projects.py#L222)

### P1 · 03　导入失败会清除暂停队列，恢复到新目录也会停止运行

**复现**　仅有一条暂停指令时，活动列表为空。导入不存在的目录返回 404，工作区没变，原队列从 1 条变成 0 条。另一组测试中，普通打开工作区在有模拟运行且没有确认时返回 409，同样状态下恢复到新目录却返回 200 并取消了运行。

**处理和验收**　先验证目标，再统一展示运行、审批、队列和草稿影响，确认后才切换。区分「只导入」和「立即切换」。按项目和会话持久化队列，重启后先暂停。任一导入失败均应保留当前指令。

定位　[projects.py 125–145](../../packages/memcanvas-server/src/memcanvas_server/routers/projects.py#L125) · [projects.py 248–290](../../packages/memcanvas-server/src/memcanvas_server/routers/projects.py#L248) · [run_manager.py 43–46](../../packages/memcanvas-server/src/memcanvas_server/run_manager.py#L43) · [run_manager.py 94–108](../../packages/memcanvas-server/src/memcanvas_server/run_manager.py#L94) · [turn_queue.py 73–85](../../packages/memcanvas-server/src/memcanvas_server/runtime/turn_queue.py#L73) · [useWorkspaceStore.ts 243–256](../../apps/desktop/src/stores/useWorkspaceStore.ts#L243)

### P1 · 04　验证通过的目录、命令可能与用户看到的不一致

**实测一**　将工作区 A 的备份恢复到新目录 B，保留 A 的工作树。B 请求旧 checkout 的 Git 状态得到 422。对同一 ID 运行只读目录检查却得到 200 和 passed=true，实际目录属于 A。验证路径只检查目录存在，未使用 Git 操作已有的归属检查。

**实测二**　在真实差异面板加载 echo displayed 后，通过另一个请求把项目命令改成 echo edited。点击旧面板「运行验证」提交 command=null，服务端实际执行新命令。旧命令旁仍显示绿色「验证通过」，展开输出才看见 edited。

![界面仍显示 echo displayed，绿色通过标签下的实际输出为 edited](images/command.png)

**处理和验收**　复用 checkout 归属、Git 注册与活动租约校验。运行前展示并核对命令、目标工作树、代码版本和配置版本。结果至少关联项目、运行 ID、工作目录、命令及版本，代码变化后提示重新验证。恢复来的失联记录不得回到旧目录执行。

定位　[verify_gate.py 208–228](../../packages/memcanvas-server/src/memcanvas_server/routers/verify_gate.py#L208) · [worktree.py 149–182](../../packages/memcanvas-server/src/memcanvas_server/coding/worktree.py#L149) · [VerifyGateRow.tsx 48–83](../../apps/desktop/src/features/chat/VerifyGateRow.tsx#L48) · [VerifyGateRow.tsx 179–191](../../apps/desktop/src/features/chat/VerifyGateRow.tsx#L179)

### P1 · 05　「发回修复」没有指向刚才失败的工作树

**实测**　双节点派发选择「修改前询问」和「隔离 Worktree」。模拟 CLI 在受管目录生成变更，验证以退出码 1 结束。点击「发回修复」，捕获到同一会话发出的新请求为 read-only、direct，无原工作树标识。捕获后拦截了该请求，未执行后续修改。用户希望修复失败的那份代码，此处既未给出原目录，也没有申请写入。

**处理和验收**　默认提供「只读分析失败」和「在原工作树申请修复」两种明确动作。修复须重新校验租约与用户授权，不能静默扩大权限。复测原工作树中的独有文件、主仓库不变和修复后的同目标复验。

定位　[VerifyGateRow.tsx 108–125](../../apps/desktop/src/features/chat/VerifyGateRow.tsx#L108) · [ThreadComposer.tsx 95–121](../../apps/desktop/src/features/agents/ThreadComposer.tsx#L95) · [ThreadComposer.tsx 171–181](../../apps/desktop/src/features/agents/ThreadComposer.tsx#L171) · [execution.py 78–102](../../packages/memcanvas-server/src/memcanvas_server/runtime/execution.py#L78)

### P1 · 06　共享 CLI 未执行验证命令也能写入「已验证」记忆

**实测**　在空白 Git 样例中用仅输出文本的模拟驱动，指定 --capture-verified 和 --json，省略 --verify。结果为 VERIFIED，verify_cmd 和 verify_rc 都为 null，写入 1 条决策。结构审计为 PASS，产品测试并未执行。这是 CLI 对共享记忆可信度的影响。

**处理和验收**　区分驱动完成、审计通过、验证通过。没有执行验证时拒绝该写回选项或进入待审核状态。补测未配置、失败、超时和成功四种返回值与写回数量。

定位　[main.py 267–275](../../packages/memharness-cli/src/memharness_cli/main.py#L267) · [verify_loop.py 223–280](../../packages/memharness-cli/src/memharness_cli/verify_loop.py#L223)

### P1 · 07　执行任务的子进程继承桌面鉴权凭据

**隔离验证**　Rust 给本地服务注入会话令牌。用测试标记确认，服务读取后，Codex 启动环境和验证命令环境仍有该变量。这里确认的是不必要的凭据传递，没有读取用户凭据，也没有发现真实外泄的证据。

**处理和验收**　服务启动后立即从可继承环境移除桌面服务的鉴权凭据，子进程按需要构建环境。覆盖 CLI、验证、Git 辅助程序及其后代进程。保留现有回环地址、HTTP 鉴权、WebSocket 首帧认证和受限 Tauri 能力配置。

定位　[sidecar.rs 293](../../apps/desktop/src-tauri/src/sidecar.rs#L293) · [main.py 181](../../packages/memcanvas-server/src/memcanvas_server/main.py#L181) · [runner.py 127–139](../../packages/memcanvas-server/src/memcanvas_server/coding/runner.py#L127) · [verify_gate.py 161–173](../../packages/memcanvas-server/src/memcanvas_server/routers/verify_gate.py#L161)

### P1 · 08　验证超时或引擎退出后，后台命令仍可能写文件

**实测**　外层进程先退出，子进程仍持有输出管道。5 秒后接口报告超时，退出码为 0，第 6 秒子进程继续写临时标记。另对包内引擎模拟桌面关闭流程，约 5 秒后回收了引擎进程组，第 7 秒验证命令仍写入。这里模拟了退出信号，没有操作用户窗口。

**处理和验收**　所有验证任务登记到应用的活动列表，退出或切换前明确处理。即使外层已经退出也要回收整组任务，检查退出、超时、重启后无残留写入。Windows 的清理语义需单独实测。

定位　[verify_gate.py 136–144](../../packages/memcanvas-server/src/memcanvas_server/routers/verify_gate.py#L136) · [verify_gate.py 161–192](../../packages/memcanvas-server/src/memcanvas_server/routers/verify_gate.py#L161) · [sidecar.rs 395–425](../../apps/desktop/src-tauri/src/sidecar.rs#L395) · [lib.rs 199–205](../../apps/desktop/src-tauri/src/lib.rs#L199)

## 04　派发、会话与项目边界

**正常样例**　从左侧「记忆画布」进入空间画布，选第一个模块，打开右侧派发，点第二个模块并在抽屉追加，选择隔离工作树。实际服务创建 1 个会话，保留 2 个节点绑定，返回运行 ID 和 2 条记忆命中。脚本化 CLI 写入临时工作树，实时视图呈现文本、文件变更和验证入口，两个节点都显示完成。模拟没有安装 CLI 时，界面能提示用户去配置。

![两个绑定节点，修改前询问，执行位置为隔离 Worktree](images/dualnodes.png)

### P1 · 09　会话创建被当作任务已接单

**复现**　允许创建会话，将运行接口延迟 700 ms 再返回模拟冲突 409。在接口返回前已经看到「已派发」，之后错误和成功提示共存，抽屉变成空会话，原指令没有重试入口。界面有主对话的可重试实现，但画布走了另一条路径。

![模拟冲突后同时出现失败和已派发提示，右侧会话没有原指令](images/launch-error.png)

**验收**　只在服务返回运行 ID 或确认接单后显示成功，不必等任务全部完成。明确拒绝时可原样编辑、重试，结果不明时先按原幂等键查证。双击、延迟响应、断网重连均只产生一次运行。

定位　[dispatch.ts 84–126](../../apps/desktop/src/features/agents/dispatch.ts#L84) · [threadStream.ts 51–73](../../apps/desktop/src/stores/threadStream.ts#L51) · [threadDelivery.ts 22–54](../../apps/desktop/src/stores/threadDelivery.ts#L22)

### P1 · 10　完整编辑器中，单选派发创建空会话，多选派发没有打开抽屉

**复现**　在完整编辑器里 Shift 多选两个节点，点击浮条「派发智能体」。选择和浮条消失，可见派发输入框为 0。单击节点浮条「派发」则直接创建空会话并切页。右侧抽屉只由 Bot 主页渲染。另在组件测试中，浏览其他画布并派发后点「在主对话全屏打开」，入口按原始画布校验，提示来源会话失效。

![多选两个节点，点击前批量操作栏可见](images/batch.png)

![点击后已清除多选，没有可见的派发抽屉](images/full-batch-result.png)

**验收**　统一嵌入画布与完整编辑器的单选、多选、右键和详情派发。未发送时不建会话，取消返回原选区。子画布的会话带所属画布进入全屏，再返回原位置。

定位　[dispatch.ts 34–43](../../apps/desktop/src/features/agents/dispatch.ts#L34) · [BoardDock.tsx 40–48](../../apps/desktop/src/features/canvas/BoardDock.tsx#L40) · [boardContextMenu.tsx 95–108](../../apps/desktop/src/features/canvas/boardContextMenu.tsx#L95) · [BotHome.tsx 236–249](../../apps/desktop/src/features/bots/BotHome.tsx#L236) · [useDeskTabs.ts 105–112](../../apps/desktop/src/features/bots/useDeskTabs.ts#L105)

### P1 · 11　历史只读状态下仍能提交当前版本的作业

**组件复现**　先打开派发抽屉，再进入历史快照。底栏提示只读，但已经打开的面板仍能发出 ask/direct 请求。实测到请求层，没有执行实际改写。组件使用当前 detail 和 archived 判断，缺少画布只读检查。

**验收**　进入历史、加载快照及展开只读胶囊时冻结发送并保留草稿。按钮、快捷键和真正发送前共用校验，验证画布、版本、项目和可写状态。返回当前版本前创建会话和运行请求均为零。

定位　[canvasState.ts 31–37](../../apps/desktop/src/stores/canvasState.ts#L31) · [MemoryActions.tsx 74–78](../../apps/desktop/src/features/memory/MemoryActions.tsx#L74) · [CanvasDispatchPane.tsx 156–176](../../apps/desktop/src/features/bots/CanvasDispatchPane.tsx#L156) · [CanvasDispatchPane.tsx 384–389](../../apps/desktop/src/features/bots/CanvasDispatchPane.tsx#L384)

### P1 · 12　切换页面可能丢失未送达的消息

**组件复现**　发送主对话消息时延迟会话配置更新，期间切换画布。正文被清空，运行请求未发出，重新挂载也没有恢复。另一组在发送明确失败后从 A 切到 B 再回到 A，重试正文和幂等键丢失。普通未发送的草稿、已就绪附件、记忆引用和引用回复在相同切换中能正常恢复。

**验收**　按工作区、项目、会话保存未送达记录。未接单时切页保留编辑和查询能力。旧派发的创建响应不得覆盖随后打开的新草稿。用延迟更新、失败、切换、重启组合复测。

定位　[ThreadComposer.tsx 260–281](../../apps/desktop/src/features/agents/ThreadComposer.tsx#L260) · [threadDelivery.ts 36–53](../../apps/desktop/src/stores/threadDelivery.ts#L36) · [projectNavigation.ts 33–45](../../apps/desktop/src/stores/projectNavigation.ts#L33) · [useAgentThreadsStore.ts 194–203](../../apps/desktop/src/stores/useAgentThreadsStore.ts#L194) · [useCanvasMissionStore.ts 25–32](../../apps/desktop/src/stores/useCanvasMissionStore.ts#L25)

### P1 · 13　引擎重启会悄悄回到默认项目

**接口实测和前端回放**　同一工作区先建 A、B，正在使用 B。重启后首次无项目标识请求返回 A。模拟原生桥接并回放真实响应，前端的客户端、项目和活动画布都变为 A。重启逻辑只判断工作区目录。另一个需覆盖的条件是桌面 WebSocket 断开后，单次 2 秒健康检查失败即可触发自动重启。

**验收**　恢复时核对工作区、项目 ID 和画布归属，项目已移除时要求重新选择。模拟短暂断连、引擎崩溃、同目录两项目以及待审批状态，确保恢复前不能误发。

定位　[useWorkspaceStore.ts 63–82](../../apps/desktop/src/stores/useWorkspaceStore.ts#L63) · [useWorkspaceStore.ts 110–130](../../apps/desktop/src/stores/useWorkspaceStore.ts#L110) · [workspaceApi.ts 13–24](../../apps/desktop/src/api/workspaceApi.ts#L13) · [project_context.py 72–83](../../packages/memcanvas-server/src/memcanvas_server/project_context.py#L72)

## 05　体验、性能与维护

**界面一致性结论为部分通过。** 主题、图标和共享控件已形成稳定视觉语言。操作的含义还随页面变化，尤其是派发、角色创建和验证。以下为基于项目规范的体验抽检，满分 20 分，不代表整体完成度或正式无障碍认证。

| 维度 | 评分 | 证据 |
|---|---|---|
| 键盘及无障碍 | 2/4 | 关键按钮有可访问名称，提供快捷键和减少动效样式。抽屉 Esc 后焦点落到 body |
| 性能 | 2/4 | 引擎和界面并行启动，编辑器、图布局分块加载。大图订阅仍扫描完整会话表 |
| 主题 | 3/4 | 浅深色语义变量一致，抽样未见严重破版。未执行全控件对比度测量 |
| 窗口适配 | 2/4 | 最小窗口抽屉内控件仍可用，视口缩小时选中节点和浮条被裁切 |
| 实现一致性 | 2/4 | 有统一工作台和可复用组件，完整编辑器与嵌入画布的操作结果不一致 |
| **总计** | **11/20** | 视觉基础可保留，优先解决任务连续性 |

Impeccable 4.8.0 通过 sh 加载上下文。源码扫描只报了两条风格建议，分别是队列拖放目标的强调线和 Inter 字体。前者传达操作状态，后者符合项目规范，均不计缺陷。Web 画面由自动化样例取得，未在原生 WKWebView 上执行像素检测。

### P2 · 14　角色、账号和并发任务不容易找到

仅有一个默认 Bot 时，当前侧栏只有「新建对话」。显示「新建角色」按钮的前提是已有至少两个未归档 Bot。对话中的角色提案还可创建角色。派发抽屉使用执行器默认账号，未传自定义实例标识。顶栏只展示前四个执行者，余数不可点，节点「更多」固定打开第三个。建议在只有一个角色时也提供明确的手动创建入口，发送前展示具体账号，余数展开可键盘选择的完整任务列表。

定位　[WorkspaceRail.tsx 61–64](../../apps/desktop/src/features/bots/WorkspaceRail.tsx#L61) · [WorkspaceRail.tsx 213–224](../../apps/desktop/src/features/bots/WorkspaceRail.tsx#L213) · [CanvasDispatchPane.tsx 84–96](../../apps/desktop/src/features/bots/CanvasDispatchPane.tsx#L84) · [CanvasActiveAgentsBar.tsx 16–47](../../apps/desktop/src/features/canvas/CanvasActiveAgentsBar.tsx#L16) · [CanvasNodeAgentStrip.tsx 64–75](../../apps/desktop/src/features/canvas/CanvasNodeAgentStrip.tsx#L64)

### P2 · 15　关闭抽屉和缩小窗口会打断操作

输入指令后按 Esc，焦点回到 body，重新打开指令为空。由 1440×900 缩至声明的最小窗口 1024×680，抽屉正文宽 319 px，内部没有横向溢出，但两张节点卡片和操作条部分移出可视区域。两处「项目记忆」还通向不同视图。建议关闭时恢复触发器焦点并暂存草稿，缩放后只把目标移回可视区，避免覆盖手动缩放。Windows 提示应按平台显示 Ctrl。

![在 1024×680 的深色窗口中，节点及浮条右侧被截断](images/narrow.png)

定位　[CanvasDispatchPane.tsx 61–70](../../apps/desktop/src/features/bots/CanvasDispatchPane.tsx#L61) · [CanvasDispatchPane.tsx 192–209](../../apps/desktop/src/features/bots/CanvasDispatchPane.tsx#L192) · [CanvasPanels.tsx 26–47](../../apps/desktop/src/features/bots/CanvasPanels.tsx#L26) · [KeyboardShortcutsModal.tsx 13–45](../../apps/desktop/src/features/modals/KeyboardShortcutsModal.tsx#L13)

### P2 · 16　派发面板的引用数不能代表发给智能体的范围

临时项目 A、B 两个节点各有一个不同的代码引用。只聚焦 A，实际任务包包含 A 和 B 两个路径。抽屉只统计已选节点的 code_ref 和 repo 附件，编译器会遍历所有合格节点，记忆召回还会独立过滤、排序和截断。这里验证的是路径引用，未证明文件正文被发送给外部模型。

建议把「选择范围」与「最终包含的记忆、代码路径、约束和省略内容」分别列出。引用数由同一套任务包编译逻辑给出。

定位　[CanvasDispatchPane.tsx 75–84](../../apps/desktop/src/features/bots/CanvasDispatchPane.tsx#L75) · [ambient.py 14–24](../../packages/memcanvas-server/src/memcanvas_server/orchestration/ambient.py#L14) · [MemCanvas 0.4.0 · task_packet.py 203–249](../../.venv/lib/python3.12/site-packages/memcanvas/compiler/task_packet.py#L203) · [MemCanvas 0.4.0 · ambient.py 61–122](../../.venv/lib/python3.12/site-packages/memcanvas/engine/ambient.py#L61)

### P2 · 17　大画布和并发会话仍会互相拖慢

- **启动实测**　仓库启动脚本使用包内引擎、当前前端和已启动的 Chrome。剔除一次预热，从引擎启动到完成输入，5 次正常运行的中位数为 988 ms。另 3 次人为延迟 Git 1,200 ms，均可先输入。合计 8 次的中位数为 1,004 ms，范围 892–1,208 ms。结果不含原生窗口冷启动。
- **大图探针**　每节点订阅完整会话状态。jsdom 中 1,000 节点和 1,000 会话下，更新无关草稿的同步耗时中位数约 10.8–13.7 ms。这里只测选择器，不可直接换算成帧率。隐藏画布还会保留最多 60 秒。
- **并发探针**　暂停 A 的启动请求后，B 的恢复请求也要等 A 返回。全局等待全部启动中的请求，放大单会话网络故障。
- **建议验收**　按画布和节点索引活动，只等待相关会话的启动。对长对话、大图、切后台再唤醒记录输入延迟、峰值内存和恢复时间。ELK 分块约 439 KB gzip，为懒加载资源，不能直接算入首屏。

定位　[nodeAgentPresence.ts 92–106](../../apps/desktop/src/features/canvas/nodeAgentPresence.ts#L92) · [CanvasNodeCard.tsx 67](../../apps/desktop/src/features/canvas/CanvasNodeCard.tsx#L67) · [CanvasSurface.tsx 25–30](../../apps/desktop/src/components/CanvasSurface.tsx#L25) · [useAgentThreadsStore.ts 259–267](../../apps/desktop/src/stores/useAgentThreadsStore.ts#L259) · [AgentsStage.tsx 175](../../apps/desktop/src/features/agents/AgentsStage.tsx#L175)

### P2 · 18　引擎离线期间的外部记忆变更可能漏通知

使用独立 MCP 在引擎关停期间写入节点后，重启首次轮询得到 0 条增量。引擎重启后再写一条，能够正常进入后续会话通知队列。数据仍存在，缺少的是提醒。建议持久化工作区最后一次已桥接的序号，重连去重补发，并让使用旧上下文的会话看到变化。

定位　[state.py 121–132](../../packages/memcanvas-server/src/memcanvas_server/state.py#L121) · [event_cursor.py 33–55](../../packages/memcanvas-server/src/memcanvas_server/runtime/event_cursor.py#L33)

### P2 · 19　故障定位和本地数据管理需要用户可见的入口

侧车日志有轮换，前端有崩溃边界和重连入口。但启动异常仍提示固定的旧日志路径，实际位置取决于新旧目录及环境变量。主对话草稿存于 WebView 本地存储，工作区 ZIP 不包含该存储。建议增加「打开本次日志」「复制脱敏诊断」「清除本机草稿」，并在备份前列出不包含的内容。诊断包应在用户确认前可预览，默认移除凭据、代码正文和个人路径。

定位　[sidecar.rs 321](../../apps/desktop/src-tauri/src/sidecar.rs#L321) · [sidecar.rs 519–546](../../apps/desktop/src-tauri/src/sidecar.rs#L519) · [ErrorBoundary.tsx 19–43](../../apps/desktop/src/components/ErrorBoundary.tsx#L19) · [draftPersistence.ts 51–74](../../apps/desktop/src/features/chat/composer/draftPersistence.ts#L51)

## 06　回归测试与分发

### P1 · 20　当前端到端测试无法给出发布保证

全套 56 项中 19 项通过、37 项失败。下表按每个失败的首个阻塞点计数。通过的案例包括审批后重载与追问、并行交接、主对话失败重试、跨项目审批归属、账号切换、记忆采纳与漂移。所有浏览器测试采用离线样例，不覆盖真实模型质量。

| 首个阻塞点 | 数量 | 结论 |
|---|---|---|
| 等待「切换侧栏」 | 12 | 当前「主对话」在对话中承担折叠动作，自动化和可访问提示均需更新 |
| 等待「项目记忆」或同组旧画布按钮 | 12 | 当前主入口为「记忆画布」，后续再选列表或图。手动重走新入口已成功 |
| 等待「新建 Bot」 | 7 | 存在真实的首个额外角色创建入口问题，单改定位器不足 |
| 其他入口、旧 DOM 或断言 | 6 | 历史会话标题、所有会话、清单、添加项目和两处侧栏结构。逐项重跑后才能判定下游流程 |

本地按 CI 相同文件串行重跑 9 项，仅跨项目审批归属通过。CI 在主分支推送和 PR 运行，独立标签发布工作流没有直接依赖这组测试。建议按用户意图封装「打开画布」「切换侧栏」等共用操作，保留对关键结果的断言。把本报告中的数据、派发、验证和退出案例加入门禁，发布以同一提交的成功检查为准。

定位　[ci.yml 79–102](../../.github/workflows/ci.yml#L79) · [release.yml 113–139](../../.github/workflows/release.yml#L113) · [CompactRail.tsx 47–90](../../apps/desktop/src/features/bots/CompactRail.tsx#L47) · [ui-shell.spec.ts 17–23](../../apps/desktop/e2e/ui-shell.spec.ts#L17)

### P1 · 21　安装包来源与最低系统版本还不能支撑公开分发

实测本地 Apple Silicon 应用的签名为 adhoc，TeamIdentifier 未设置。镜像校验和现有签名完整性检查均通过。Info.plist 标注最低 macOS 10.13，主程序与引擎标注 11.0，包内 Python.framework 标注 26.0。最低版本不一致已核实，旧系统能否启动尚未实测。

发布工作流构建 macOS 双架构和 Windows x64，未配置 Linux 安装包。发布文案说明安装包未签名，当前配置中也未见应用内更新机制。建议先确定实际支持系统，统一内置依赖基线，完成发行签名和公证，验证下载后的首次启动、升级、降级回退和残留进程。若先采用手动更新，应明确提示渠道、备份边界与回滚步骤。

定位　[tauri.sidecar.macos.conf.json 4](../../apps/desktop/src-tauri/tauri.sidecar.macos.conf.json#L4) · [release.yml 24–37](../../.github/workflows/release.yml#L24) · [release.yml 124–139](../../.github/workflows/release.yml#L124) · [发布标准](../../docs/production_roadmap.md)

### P3 · 22　产品名、入口和证据需要统一

产品说明仍要求沿用 MemCanvas，应用和 README 已叫 MemHarness，部分空状态和错误提示保留旧名称。产品说明引用的部分设计文件已经迁移或不在当前目录。建议将 MemHarness 明确为产品、MemCanvas 为记忆引擎，保留兼容所需的内部标识。用当前截图和带提交版本的测试结果替换过期说明。

定位　[产品说明](../../PRODUCT.md) · [App.tsx 323–336](../../apps/desktop/src/App.tsx#L323) · [ErrorBoundary.tsx 19–43](../../apps/desktop/src/components/ErrorBoundary.tsx#L19) · [README](../../README.md)

## 07　修复次序与放行条件

| 次序 | 先达到的结果 | 关键验收 |
|---|---|---|
| 立即 | 真实数据不会因恢复和切换遭到损失 | 01–03。原目录可回退，附件可读，暂停队列不丢，两个数据库在并发备份后仍匹配 |
| 第二步 | 开发者知道运行了什么、在哪里、是否停止 | 04–08、11。旧工作树拒绝，命令和代码版本一致，修复回到正确目录，超时后无写入，子进程无桌面令牌 |
| 第三步 | 每条指令都有结果或可恢复的草稿 | 09–10、12–13。五类入口一致，重复请求不重复执行，A 与 B 不混淆，故障后能找回重试记录 |
| 扩大内测前 | 主对话、画布和验证走得通 | 14–20。恢复可发现的首次配置和角色入口，修复失效用例，执行完整浏览器回归和大图、长会话测试 |
| 公开分发前 | 在明确支持的机器上可安装、升级和回退 | 21–22。在每个承诺支持的平台做干净安装、原生窗口操作、升级前后数据对照和进程清理 |

**优先保留的设计**　保留记忆与执行分库、人工确认计划、工作树归属校验、主对话可重试投递、按需加载和侧车独立生命周期。后续优先让各入口复用这些已有能力。仅增加按钮或继续收窄侧栏，无法解决上面的验收风险。

界面修复可以按需分开或合并执行。建议先用 `$impeccable harden` 检查异常和输入状态，用 `$impeccable adapt` 处理窗口变化，复跑 `$impeccable audit` 比较上述五项，最后用 `$impeccable polish` 核对细节。数据和执行正确性仍由集成测试验证。

## 附录　浏览器回归明细

以下为完整运行的逐文件计数，最后一列为失败用例定义行。参数化用例可能共用同一行，计数按各自的运行结果计算。

| 用例文件 | 通过 | 失败 | 失败用例定义行 |
|---|---:|---:|---|
| [bot-home.spec.ts](../../apps/desktop/e2e/bot-home.spec.ts) | 0 | 2 | 11、11 |
| [codex-app-server.spec.ts](../../apps/desktop/e2e/codex-app-server.spec.ts) | 1 | 0 | — |
| [composer-t3.spec.ts](../../apps/desktop/e2e/composer-t3.spec.ts) | 1 | 3 | 7、192、299 |
| [editor-v064.spec.ts](../../apps/desktop/e2e/editor-v064.spec.ts) | 0 | 1 | 6 |
| [m2-coordination.spec.ts](../../apps/desktop/e2e/m2-coordination.spec.ts) | 5 | 1 | 238 |
| [m2-memory.spec.ts](../../apps/desktop/e2e/m2-memory.spec.ts) | 1 | 6 | 37、174、224、364、431、546 |
| [orca-chat.spec.ts](../../apps/desktop/e2e/orca-chat.spec.ts) | 1 | 1 | 235 |
| [p4-full-loop.spec.ts](../../apps/desktop/e2e/p4-full-loop.spec.ts) | 0 | 2 | 44、261 |
| [phase4-v064.spec.ts](../../apps/desktop/e2e/phase4-v064.spec.ts) | 1 | 2 | 71、145 |
| [projects.spec.ts](../../apps/desktop/e2e/projects.spec.ts) | 1 | 2 | 9、62 |
| [smoke.spec.ts](../../apps/desktop/e2e/smoke.spec.ts) | 0 | 3 | 163、471、529 |
| [ui-shell.spec.ts](../../apps/desktop/e2e/ui-shell.spec.ts) | 0 | 1 | 4 |
| [v064-phase3.spec.ts](../../apps/desktop/e2e/v064-phase3.spec.ts) | 3 | 1 | 55 |
| [v065-phase1-bots.spec.ts](../../apps/desktop/e2e/v065-phase1-bots.spec.ts) | 0 | 2 | 7、7 |
| [v065-phase2-look-around.spec.ts](../../apps/desktop/e2e/v065-phase2-look-around.spec.ts) | 0 | 2 | 7、7 |
| [v065-phase3-memory-governance.spec.ts](../../apps/desktop/e2e/v065-phase3-memory-governance.spec.ts) | 0 | 2 | 7、7 |
| [v065-phase4-host-mcp.spec.ts](../../apps/desktop/e2e/v065-phase4-host-mcp.spec.ts) | 2 | 0 | — |
| [v065-phase5-work-items.spec.ts](../../apps/desktop/e2e/v065-phase5-work-items.spec.ts) | 0 | 2 | 7、7 |
| [v066-phase1-accounts.spec.ts](../../apps/desktop/e2e/v066-phase1-accounts.spec.ts) | 1 | 0 | — |
| [v066-phase2-handoff.spec.ts](../../apps/desktop/e2e/v066-phase2-handoff.spec.ts) | 0 | 1 | 5 |
| [v066-phase3-checkpoints.spec.ts](../../apps/desktop/e2e/v066-phase3-checkpoints.spec.ts) | 0 | 1 | 5 |
| [v066-phase4-stream.spec.ts](../../apps/desktop/e2e/v066-phase4-stream.spec.ts) | 1 | 1 | 8 |
| [v066-phase5-reading.spec.ts](../../apps/desktop/e2e/v066-phase5-reading.spec.ts) | 1 | 1 | 7 |
| **合计** | **19** | **37** | 56 项 |
