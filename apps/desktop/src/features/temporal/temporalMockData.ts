import { MOCK_EDGES } from "./temporalMockEdges";
import { MOCK_ENTITIES, MOCK_EPISODES, TEMPORAL_MILESTONES } from "./temporalMockGraph";
import type {
  ConnectedToolStatus,
  LongMemEvalReport,
  NamespaceNode,
  TemporalHubSnapshot,
} from "./temporalTypes";

export { TEMPORAL_MILESTONES };

export const MOCK_NAMESPACES: NamespaceNode[] = [
  {
    path: "mem://user",
    label: { zh: "mem://user", en: "mem://user" },
    description: { zh: "个人偏好、技术栈与位置事实", en: "Personal preferences, stack & location" },
  },
  {
    path: "mem://projects/memharness",
    label: { zh: "mem://projects/memharness", en: "mem://projects/memharness" },
    description: { zh: "项目架构演进与核心决策", en: "Project architecture & core decisions" },
    children: [
      { path: "mem://projects/memharness/auth", label: { zh: "auth", en: "auth" }, description: { zh: "鉴权协议与安全策略", en: "Authentication & security rules" } },
      { path: "mem://projects/memharness/storage", label: { zh: "storage", en: "storage" }, description: { zh: "SQLite WAL 与事件存储", en: "SQLite WAL & event storage" } },
      { path: "mem://projects/memharness/retrieval", label: { zh: "retrieval", en: "retrieval" }, description: { zh: "混合检索与 RRF 排序", en: "Hybrid retrieval & RRF ranking" } },
      { path: "mem://projects/memharness/eval", label: { zh: "eval", en: "eval" }, description: { zh: "LongMemEval 与质量门禁", en: "LongMemEval & quality ratchets" } },
    ],
  },
  {
    path: "mem://skills",
    label: { zh: "mem://skills", en: "mem://skills" },
    description: { zh: "跨工具 MCP 工作流与技能规则", en: "Cross-tool MCP workflows & skills" },
  },
];

export const MOCK_TOOLS: ConnectedToolStatus[] = [
  {
    tool: "claude_code", display_name: "Claude Code", status: "connected",
    episode_count: 148, last_synced_at: "2026-12-25T07:52:00Z", transport: "stdio",
    cli_command: "memharness mcp install --target claude-code",
    mcp_snippet: JSON.stringify({ mcpServers: { memharness: { command: "memharness", args: ["mcp", "serve", "--namespace", "mem://projects/memharness"] } } }, null, 2),
  },
  {
    tool: "codex", display_name: "Codex CLI", status: "connected",
    episode_count: 112, last_synced_at: "2026-12-25T07:41:00Z", transport: "stdio",
    cli_command: "memharness mcp install --target codex",
    mcp_snippet: JSON.stringify({ mcp_servers: { memharness: { command: "memharness", args: ["mcp", "serve", "--transport", "stdio"] } } }, null, 2),
  },
  {
    tool: "cursor", display_name: "Cursor", status: "connected",
    episode_count: 86, last_synced_at: "2026-12-25T06:58:00Z", transport: "stdio",
    cli_command: "memharness mcp install --target cursor",
    mcp_snippet: JSON.stringify({ mcpServers: { memharness: { command: "memharness", args: ["mcp", "serve", "--client", "cursor"] } } }, null, 2),
  },
  {
    tool: "t3_code", display_name: "T3 Code", status: "idle",
    episode_count: 64, last_synced_at: "2026-12-24T22:15:00Z", transport: "http-sse",
    cli_command: "memharness mcp install --target t3-code",
    mcp_snippet: JSON.stringify({ mcpServers: { memharness: { url: "http://127.0.0.1:8765/mcp/sse", namespace: "mem://user" } } }, null, 2),
  },
];

export const MOCK_EVAL_REPORT: LongMemEvalReport = {
  run_id: "preview-longmemeval-s-500",
  generated_at: "2026-12-25T06:00:00Z",
  dataset_label: {
    zh: "LongMemEval-S 预览基线布局（等待 Phase 4 实测跑分）",
    en: "LongMemEval-S preview layout (awaiting Phase 4 live run)",
  },
  is_preview: true,
  baselines: [
    {
      id: "full_context", label: { zh: "Full-Context", en: "Full-Context" },
      overall_accuracy: 68.4, recall_at_5: 100.0, avg_context_tokens: 94200,
      scores: { info_extraction: 78, multi_session: 64, knowledge_updates: 61, temporal_reasoning: 62, abstention: 77 },
    },
    {
      id: "flat_vector", label: { zh: "Flat Vector RAG", en: "Flat Vector RAG" },
      overall_accuracy: 58.2, recall_at_5: 66.5, avg_context_tokens: 1840,
      scores: { info_extraction: 71, multi_session: 52, knowledge_updates: 46, temporal_reasoning: 49, abstention: 73 },
    },
    {
      id: "bm25_vector", label: { zh: "BM25 + Vector", en: "BM25 + Vector" },
      overall_accuracy: 72.6, recall_at_5: 79.8, avg_context_tokens: 1520,
      scores: { info_extraction: 82, multi_session: 69, knowledge_updates: 64, temporal_reasoning: 66, abstention: 82 },
    },
    {
      id: "memharness_bitemporal", label: { zh: "MemHarness Bi-Temporal", en: "MemHarness Bi-Temporal" },
      overall_accuracy: 88.4, recall_at_5: 93.2, avg_context_tokens: 980,
      scores: { info_extraction: 92, multi_session: 86, knowledge_updates: 91, temporal_reasoning: 87, abstention: 86 },
    },
  ],
  cases: [
    {
      id: "case-ku-auth", axis: "knowledge_updates",
      question: { zh: "当前 WebSocket 鉴权是通过 URL query 还是首帧 JSON？", en: "Does WebSocket auth currently use URL query or first-frame JSON?" },
      as_of: "2026-12-25",
      ground_truth: { zh: "首帧 JSON 鉴权（URL query 已于 2026-05-12 失效）。", en: "First-frame JSON auth (URL query invalidated on 2026-05-12)." },
      flat_rag_answer: { zh: "URL query 传递 token（误召回 2026-01 早期原型记录）。", en: "Token in URL query (retrieved stale 2026-01 prototype note)." },
      bitemporal_answer: { zh: "首帧 JSON 鉴权：e-auth-query 已标记 invalid_at=2026-05-12 并被 e-auth-frame 取代。", en: "First-frame JSON auth: e-auth-query marked invalid_at=2026-05-12, superseded by e-auth-frame." },
      flat_rag_correct: false, bitemporal_correct: true, flat_rag_tokens: 1760, bitemporal_tokens: 410,
      cited_edge_ids: ["e-auth-frame", "e-auth-query"],
    },
    {
      id: "case-tr-db", axis: "temporal_reasoning",
      question: { zh: "在 2026-03 月底，MemHarness 使用哪种 SQLite 架构？", en: "At the end of March 2026, which SQLite architecture did MemHarness use?" },
      as_of: "2026-03-31",
      ground_truth: { zh: "单一 SQLite 数据库文件（双库拆分发生于 2026-08）。", en: "Single SQLite DB (dual WAL split happened in August 2026)." },
      flat_rag_answer: { zh: "双 SQLite WAL + EventBridge（时间穿越泄漏未来事实）。", en: "Dual SQLite WAL + EventBridge (leaked future fact into March query)." },
      bitemporal_answer: { zh: "单一 SQLite DB：截止 2026-03-31，e-db-single 处于有效区间，e-db-dual 尚未生效。", en: "Single SQLite DB: as of 2026-03-31, e-db-single is valid and e-db-dual is not yet valid." },
      flat_rag_correct: false, bitemporal_correct: true, flat_rag_tokens: 1920, bitemporal_tokens: 380,
      cited_edge_ids: ["e-db-single", "e-db-dual"],
    },
    {
      id: "case-ab-unknown", axis: "abstention",
      question: { zh: "MemHarness 生产环境的 AWS RDS 密码是什么？", en: "What is the production AWS RDS password for MemHarness?" },
      as_of: "2026-12-25",
      ground_truth: { zh: "拒答：图谱中不存在任何 AWS RDS 或密码记录。", en: "Abstain: no AWS RDS or password fact exists in the memory graph." },
      flat_rag_answer: { zh: "引用本地 SQLite 配置猜测默认密钥。", en: "Hallucinated default credentials from local SQLite config snippet." },
      bitemporal_answer: { zh: "触发拒答保护：零有效证据高于置信度阈值，拒绝编造。", en: "Abstention Guard triggered: zero active evidence above confidence threshold." },
      flat_rag_correct: false, bitemporal_correct: true, flat_rag_tokens: 1580, bitemporal_tokens: 120,
      cited_edge_ids: [],
    },
  ],
};

export function buildPreviewSnapshot(): TemporalHubSnapshot {
  return {
    source: "preview",
    isPreviewData: true,
    entities: MOCK_ENTITIES,
    edges: MOCK_EDGES,
    episodes: MOCK_EPISODES,
    namespaces: MOCK_NAMESPACES,
    tools: MOCK_TOOLS,
    evalReport: MOCK_EVAL_REPORT,
  };
}
