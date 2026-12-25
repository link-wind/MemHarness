import type { TemporalEntity, TemporalEpisode, TemporalMilestone } from "./temporalTypes";

export const TEMPORAL_MILESTONES: TemporalMilestone[] = [
  { id: "m-2026-02", label: "2026-02", zhNote: "初始原型", enNote: "Initial prototype", iso: "2026-02-28T23:59:59Z" },
  { id: "m-2026-05", label: "2026-05", zhNote: "鉴权协议升级", enNote: "Auth hardening", iso: "2026-05-31T23:59:59Z" },
  { id: "m-2026-08", label: "2026-08", zhNote: "双库 WAL 演进", enNote: "Dual WAL split", iso: "2026-08-31T23:59:59Z" },
  { id: "m-2026-10", label: "2026-10", zhNote: "跨工具 MCP 与 RRF", enNote: "MCP & RRF", iso: "2026-10-31T23:59:59Z" },
  { id: "m-2026-12", label: "2026-12 Live", zhNote: "当前最新", enNote: "Current live", iso: "2026-12-25T23:59:59Z" },
];

export const MOCK_ENTITIES: TemporalEntity[] = [
  {
    id: "ent-user", kind: "user",
    name: { zh: "开发者 (linkwind)", en: "Developer (linkwind)" },
    namespace: "mem://user",
    summary: { zh: "跨工具记忆所有者与偏好档案", en: "Owner profile and cross-tool coding preferences" },
    created_at: "2026-01-08T09:00:00Z", x: 155, y: 120,
  },
  {
    id: "ent-city", kind: "decision",
    name: { zh: "常驻城市", en: "Location" },
    namespace: "mem://user",
    summary: { zh: "时区与线下协作地点事实", en: "Current timezone and base city" },
    created_at: "2026-01-12T10:00:00Z", x: 155, y: 355,
  },
  {
    id: "ent-project", kind: "project",
    name: { zh: "MemHarness", en: "MemHarness" },
    namespace: "mem://projects/memharness",
    summary: { zh: "跨工具双时态记忆中枢与工作台", en: "Cross-tool bi-temporal memory hub & workbench" },
    created_at: "2026-01-15T11:30:00Z", x: 495, y: 255,
  },
  {
    id: "ent-auth", kind: "module",
    name: { zh: "Auth Gateway", en: "Auth Gateway" },
    namespace: "mem://projects/memharness/auth",
    summary: { zh: "Sidecar 与 WebSocket 鉴权链路", en: "Sidecar & WebSocket authentication flow" },
    created_at: "2026-01-18T14:20:00Z", x: 495, y: 88,
  },
  {
    id: "ent-storage", kind: "module",
    name: { zh: "Storage Engine", en: "Storage Engine" },
    namespace: "mem://projects/memharness/storage",
    summary: { zh: "本地 SQLite 持久化与事件总线", en: "Local SQLite persistence and event bus" },
    created_at: "2026-01-20T16:00:00Z", x: 495, y: 445,
  },
  {
    id: "ent-mcp", kind: "tool",
    name: { zh: "MCP Hub", en: "MCP Hub" },
    namespace: "mem://skills",
    summary: { zh: "面向 Claude Code / Codex / Cursor 的统一接口", en: "Unified stdio MCP surface for coding agents" },
    created_at: "2026-03-04T09:15:00Z", x: 825, y: 120,
  },
  {
    id: "ent-retrieval", kind: "module",
    name: { zh: "Retrieval Engine", en: "Retrieval Engine" },
    namespace: "mem://projects/memharness/retrieval",
    summary: { zh: "混合召回、RRF 融合与预算编译器", en: "Hybrid recall, RRF fusion & packet compiler" },
    created_at: "2026-04-10T10:30:00Z", x: 825, y: 285,
  },
  {
    id: "ent-eval", kind: "decision",
    name: { zh: "LongMemEval", en: "LongMemEval" },
    namespace: "mem://projects/memharness/eval",
    summary: { zh: "五维长程记忆评测基准与拒答护栏", en: "5-axis long-horizon benchmark & abstention gate" },
    created_at: "2026-06-01T13:00:00Z", x: 825, y: 455,
  },
];

export const MOCK_EPISODES: TemporalEpisode[] = [
  {
    id: "ep-01", source_tool: "claude_code", namespace: "mem://user", recorded_at: "2026-01-12T10:05:00Z",
    summary: { zh: "记录初始所在城市与工作偏好", en: "Recorded initial base city and work preference" },
    verbatim: {
      zh: "“我目前在北京办公，习惯使用 TypeScript + Python 进行桌面与本地服务开发。”",
      en: "\"I am currently based in Beijing and prefer TypeScript + Python for desktop and local services.\"",
    },
    session_ref: "claude-2026-01-12-a1", edge_ids: ["e-loc-bj", "e-stack"],
  },
  {
    id: "ep-02", source_tool: "codex", namespace: "mem://projects/memharness/auth", recorded_at: "2026-01-18T14:25:00Z",
    summary: { zh: "早期 WebSocket 原型采用 URL query 传 token", en: "Early WS prototype passed token in URL query" },
    verbatim: {
      zh: "“先用 ws://127.0.0.1/ws/events?token=... 联调事件流，后续再做安全加固。”",
      en: "\"Use ws://127.0.0.1/ws/events?token=... for initial bring-up; harden auth in a later pass.\"",
    },
    session_ref: "codex-2026-01-18-09", edge_ids: ["e-auth-query"],
  },
  {
    id: "ep-03", source_tool: "cursor", namespace: "mem://projects/memharness/storage", recorded_at: "2026-01-22T17:10:00Z",
    summary: { zh: "MVP 阶段单 SQLite 文件存储全部表", en: "MVP stored all tables in a single SQLite DB" },
    verbatim: {
      zh: "“MVP 阶段所有节点、消息与事件先落入单个 canvas.db，减少部署复杂度。”",
      en: "\"Keep nodes, messages, and events inside a single canvas.db during MVP to reduce setup friction.\"",
    },
    session_ref: "cursor-2026-01-22-m3", edge_ids: ["e-db-single"],
  },
  {
    id: "ep-04", source_tool: "codex", namespace: "mem://projects/memharness/auth", recorded_at: "2026-05-12T08:40:00Z",
    summary: { zh: "修复 token 泄露风险：改为首帧 JSON 鉴权", en: "Fixed token leak: moved to first-frame JSON auth" },
    verbatim: {
      zh: "“URL query 会落入代理与崩溃日志，改为连接建立后首帧发送 {type:'auth', token} 并校验。”",
      en: "\"URL query strings leak into logs; send {type:'auth', token} as the first WebSocket frame instead.\"",
    },
    session_ref: "codex-2026-05-12-sec", conflict_resolved: true, edge_ids: ["e-auth-frame", "e-auth-query"],
  },
  {
    id: "ep-05", source_tool: "t3_code", namespace: "mem://user", recorded_at: "2026-06-20T19:15:00Z",
    summary: { zh: "用户搬迁至上海，覆盖旧城市事实", en: "User moved to Shanghai, superseding Beijing" },
    verbatim: {
      zh: "“我这周已经搬到上海徐汇了，后续日程和线下交流按上海算。”",
      en: "\"I relocated to Xuhui, Shanghai this week; treat Shanghai as my active base going forward.\"",
    },
    session_ref: "t3-2026-06-20-chat", conflict_resolved: true, edge_ids: ["e-loc-sh", "e-loc-bj"],
  },
  {
    id: "ep-06", source_tool: "claude_code", namespace: "mem://projects/memharness/storage", recorded_at: "2026-08-04T11:50:00Z",
    summary: { zh: "并发写锁升级：双 SQLite WAL + EventBridge", en: "Resolved write contention with dual SQLite WAL" },
    verbatim: {
      zh: "“Agent 运行日志高频写入阻塞图谱查询，拆分为双 SQLite WAL 库并由 EventBridge 广播。”",
      en: "\"High-frequency run logs blocked graph reads; split into dual SQLite WAL DBs bridged by EventBridge.\"",
    },
    session_ref: "claude-2026-08-04-wal", conflict_resolved: true, edge_ids: ["e-db-dual", "e-db-single"],
  },
  {
    id: "ep-07", source_tool: "cursor", namespace: "mem://skills", recorded_at: "2026-09-10T15:30:00Z",
    summary: { zh: "淘汰手动复制上下文，上线跨工具 MCP Hub", en: "Replaced manual prompt paste with cross-tool MCP Hub" },
    verbatim: {
      zh: "“统一通过 memharness mcp stdio 服务暴露记忆读写工具，自动同步 Claude Code / Codex / Cursor。”",
      en: "\"Expose memory read/write tools via memharness mcp stdio across Claude Code, Codex, and Cursor.\"",
    },
    session_ref: "cursor-2026-09-10-mcp", conflict_resolved: true, edge_ids: ["e-mcp-hub", "e-mcp-manual"],
  },
  {
    id: "ep-08", source_tool: "claude_code", namespace: "mem://projects/memharness/retrieval", recorded_at: "2026-10-18T16:45:00Z",
    summary: { zh: "从纯向量检索升级为 BM25 + 向量 + 2-Hop 图 RRF", en: "Upgraded flat vector RAG to BM25 + Vector + 2-Hop RRF" },
    verbatim: {
      zh: "“纯向量余弦在历史覆盖和实体多跳上准确率仅 54%，切换到三路 RRF 融合并加入双时态过滤。”",
      en: "\"Flat vector cosine scored 54% on updates/multi-hop; switch to 3-way RRF with bi-temporal filtering.\"",
    },
    session_ref: "claude-2026-10-18-rrf", conflict_resolved: true, edge_ids: ["e-ret-rrf", "e-ret-flat"],
  },
  {
    id: "ep-09", source_tool: "t3_code", namespace: "mem://projects/memharness/eval", recorded_at: "2026-11-02T10:10:00Z",
    summary: { zh: "启用预算编译与 UI 零硬编码色值门禁", en: "Enabled token packet compiler and zero-hex UI ratchet" },
    verbatim: {
      zh: "“停止把整段历史直接塞进窗口，改为预算内编译记忆包；同时强制检查零 raw hex 与 320 行上限。”",
      en: "\"Replace raw context dumps with token-budgeted packet compilation; enforce zero raw hex UI tokens.\"",
    },
    session_ref: "t3-2026-11-02-gate", conflict_resolved: true, edge_ids: ["e-eval-budget", "e-eval-dump", "e-ui-ratchet"],
  },
];
