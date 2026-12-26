# MemHarness 项目归档说明（Archive）

- **归档日期**：2026-12-26
- **归档标签**：`archive/2026-12-26`
- **基线版本**：`v0.8.0` + 后续 12 个工作台与单引擎收敛提交（基线代码提交 `8abf112`，原工作分支 `link-wind/project-status-audit` 已快进合并至 `main`）
- **当前状态**：**已暂停功能开发并正式归档**（适合作为代码/架构参考或在可丢弃副本中受控内测，暂未达到公开发行标准）

---

## 1. 项目定位与已达成成果

MemHarness 探索的是 **「代码锚定的契约记忆（MemCanvas）× 隔离执行与验证闭环（Harness）× 多智能体桌面工作台」** 三层解耦架构：

1. **Layer 1 — 隔离执行与验证闭环**：`memharness-cli`（`init` / `audit` / `run --worktree --verify` / `guards`）、静态架构护栏棘轮（`memharness-guards`）、独占 Git Worktree 租约与隐藏引用检查点、`harness.db`（25 张运行协调表）。
2. **Layer 2 — 单一契约记忆平面**：收敛至单一 `MemCanvas@v0.4.0` 存储（`.memcanvas/memcanvas.db`），支持行级 SHA-256 代码漂移检测、L1/L2 契约校验、任务包编译与跨进程事件桥接。
3. **Layer 3 — 桌面视觉工作台**：Tauri v2 (Rust) + React 19 + Zustand 单壳工作台、Orca 风格自适应侧栏、画布内联派发与实时预览抽屉、Desktop Verify Gate。
4. **回放基准结果**：20 题多会话编码消融基准（`benchmarks/results/latest.json`）达到 **95% Pass@1 / 100% Final Pass / 0% 规则回归 / 100% 过时规则检出**。

---

## 2. 归档前的实测与审查基线（基于 `8abf112`）

归档前对桌面端进行了源码审查、实机交互测试、故障注入、启动性能采样与打包产物核查：

| 核对项 | 归档时结果 | 说明 |
|---|---:|---|
| Python 单元与集成测试 | 656 通过（4 警告） | 核心后端与双库逻辑稳定 |
| 前端 Vitest + 生产构建 | 74 文件 / 423 通过 | `tsc` 与 Vite 生产构建通过 |
| Tauri Rust 测试 | 11 通过 | Sidecar 连接、重启与退出单测 |
| Ruff 与静态架构护栏 | 6/6 通过 | OpenAPI 同步、分层边界、样式与行数检查 |
| 冷启动至可输入时间 | 中位数 988 ms | 实测本机打包引擎 |
| Playwright 端到端回归 | **19 通过 / 37 失败** | 其中 31 项阻塞在侧栏/画布/Bot 旧入口定位，另有真实功能缺口 |

完整审查共收敛出 **22 项待修复问题（1 项 P0、14 项 P1、6 项 P2、1 项 P3）**，最高风险的 5 项如下：

1. **覆盖恢复可能丢失数据（P0）**：备份/恢复显示成功后，未合并工作树与默认项目附件可能丢失。**归档状态下若运行旧包，请避免对重要项目使用「覆盖当前工作区」。**
2. **验证绿灯可能验错目录（P1）**：恢复到新工作区后，Verify Gate 仍可能命中失联的旧工作树。
3. **画布派发假成功（P1）**：运行请求失败时界面仍提示已派发，且完整编辑器批量派发存在断点。
4. **验证超时/退出残留进程（P1）**：后台子进程在超时或引擎退出后仍可能继续写盘。
5. **子进程鉴权变量泄漏（P1）**：部分子进程继承了桌面服务本地鉴权变量。

---

## 3. 归档留存材料索引

本次归档已将审查证据与完整的收敛修复规格全部提交入库，后续若重启项目可直接衔接，无需重新审查：

- **系统性审查报告（含 6 张复现截图与 122 处源码定位）**
  - 离线交互网页版：[docs/desktop-review-8abf112/report.html](docs/desktop-review-8abf112/report.html)
  - Markdown 原文：[docs/desktop-review-8abf112/review.md](docs/desktop-review-8abf112/review.md)
- **稳定性收敛 OpenSpec 完整规划（覆盖全部 22 项审查问题，分 5 阶段）**
  - 提案总览：[openspec/changes/desktop-stability-convergence/proposal.md](openspec/changes/desktop-stability-convergence/proposal.md)
  - 架构与模块设计：[openspec/changes/desktop-stability-convergence/design.md](openspec/changes/desktop-stability-convergence/design.md)
  - 分阶段验收任务清单：[openspec/changes/desktop-stability-convergence/tasks.md](openspec/changes/desktop-stability-convergence/tasks.md)
  - 9 份能力规格增量：[openspec/changes/desktop-stability-convergence/specs/](openspec/changes/desktop-stability-convergence/specs/)

---

## 4. 未来重启开发建议

如果后续决定重新激活 MemHarness，**不要急于扩展新特性**，建议直接按 `desktop-stability-convergence` 的 5 个阶段依次收敛：

1. **Phase 1 — 数据可靠性**：联动上游 `MemCanvas` 补齐附件/校验配置备份与安全覆盖恢复守卫，持久化 `TurnQueue`。
2. **Phase 2 — 执行可信度与进程隔离**：修复 Verify Gate 工作树校验、CLI `--capture-verified` 门禁、鉴权环境变量剥离与全进程组回收。
3. **Phase 3 — 派发事务与消息耐久**：统一画布幂等派发（基于 `run_id`）、失败重试持久化和断线项目恢复。
4. **Phase 4 — 体验与任务包透明**：恢复首个额外角色入口、小窗/键盘焦点、任务包实际生效范围透明化及大图性能基线。
5. **Phase 5 — 诊断、E2E 门禁与发布基线**：封装语义化 Playwright helper 修复 37 项端到端用例，打通 CI → Release 门禁与签名公证基线。

验证基线命令参考：

```bash
# 静态架构护栏
uv run python scripts/ratchets/run_all.py

# 后端单测
uv run pytest

# 桌面端前端单测与构建
pnpm --dir apps/desktop test
pnpm --dir apps/desktop build
```
