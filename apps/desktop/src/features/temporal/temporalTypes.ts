export type ToolSource = "claude_code" | "codex" | "cursor" | "t3_code" | "manual";

export type EntityKind = "user" | "project" | "module" | "decision" | "tool";

export type TemporalTab = "graph" | "tools" | "xray" | "eval";

export type EdgeRelation =
  | "USES"
  | "DECIDED"
  | "STORED_IN"
  | "LOCATED_IN"
  | "CONNECTS_VIA"
  | "EVALUATED_BY"
  | "ENFORCES"
  | "RETRIEVES_WITH"
  | "DEPENDS_ON"
  | "LIVES_IN"
  | "WORKS_AT"
  | "WORKS_ON"
  | "PREFERS"
  | "REQUIRES"
  | "RECORDED_NOTE"
  | Uppercase<string>;

export interface BilingualText {
  zh: string;
  en: string;
}

export interface TemporalEpisode {
  id: string;
  source_tool: ToolSource;
  namespace: string;
  recorded_at: string;
  summary: BilingualText;
  verbatim: BilingualText;
  session_ref: string;
  conflict_resolved?: boolean;
  edge_ids: string[];
}

export interface TemporalEntity {
  id: string;
  kind: EntityKind;
  name: BilingualText;
  namespace: string;
  summary: BilingualText;
  created_at: string;
  /** Normalized canvas position (0..1000 x 0..560 SVG viewBox). */
  x: number;
  y: number;
}

export interface TemporalFactEdge {
  id: string;
  source_id: string;
  target_id: string;
  relation: EdgeRelation;
  fact: BilingualText;
  /** Bi-temporal axis 1: when the fact became true in the real world. */
  valid_at: string;
  /** Bi-temporal axis 1: when the fact ceased to be true (null = still active). */
  invalid_at: string | null;
  /** Bi-temporal axis 2: when the system ingested/learned this fact. */
  created_at: string;
  /** Bi-temporal axis 2: when this record was superseded/expired in the DB. */
  expired_at: string | null;
  /** ID of the newer edge that superseded this edge, if any. */
  superseded_by: string | null;
  source_tool: ToolSource;
  namespace: string;
  confidence: number;
  source_episode_id: string;
  keywords: string[];
}

export interface NamespaceNode {
  path: string;
  label: BilingualText;
  description: BilingualText;
  children?: NamespaceNode[];
}

export interface ConnectedToolStatus {
  tool: Exclude<ToolSource, "manual">;
  display_name: string;
  status: "connected" | "idle" | "available";
  episode_count: number;
  last_synced_at: string;
  transport: "stdio" | "http-sse";
  cli_command: string;
  mcp_snippet: string;
}

export interface RetrievalWeights {
  bm25: number;
  vector: number;
  graph: number;
  useBm25: boolean;
  useVector: boolean;
  useGraph: boolean;
}

export interface RetrievalBreakdownItem {
  edge_id: string;
  fact: BilingualText;
  namespace: string;
  source_tool: ToolSource;
  valid_at: string;
  invalid_at: string | null;
  superseded_by: string | null;
  bm25_score: number;
  vector_score: number;
  graph_score: number;
  rrf_score: number;
  estimated_tokens: number;
  included_in_packet: boolean;
  filtered_reason: "active" | "invalidated_as_of" | "not_yet_valid" | "over_budget" | "low_relevance";
  filter_detail: BilingualText;
}

export interface RetrievalSimulationResult {
  query: string;
  as_of: string;
  budget_tokens: number;
  used_tokens: number;
  hits: RetrievalBreakdownItem[];
  filtered: RetrievalBreakdownItem[];
  abstention_triggered: boolean;
  abstention_reason: BilingualText | null;
  context_packet: string;
}

export type LongMemEvalAxis =
  | "info_extraction"
  | "multi_session"
  | "knowledge_updates"
  | "temporal_reasoning"
  | "abstention";

export interface LongMemEvalBaseline {
  id: "full_context" | "flat_vector" | "bm25_vector" | "memharness_bitemporal";
  label: BilingualText;
  overall_accuracy: number;
  recall_at_5: number;
  all_recall_at_5?: number;
  ndcg_at_5?: number;
  ku_latest_top1?: number;
  avg_context_tokens: number;
  window_tokens?: number;
  compression_ratio?: number;
  false_abstention_rate?: number;
  scores: Record<LongMemEvalAxis, number>;
}

export interface LongMemEvalCaseComparison {
  id: string;
  axis: LongMemEvalAxis;
  question: BilingualText;
  as_of: string;
  ground_truth: BilingualText;
  flat_rag_answer: BilingualText;
  bitemporal_answer: BilingualText;
  flat_rag_correct: boolean;
  bitemporal_correct: boolean;
  flat_rag_tokens: number;
  bitemporal_tokens: number;
  cited_edge_ids: string[];
}

export interface LongMemEvalReport {
  run_id: string;
  generated_at: string;
  dataset?: string;
  dataset_label: BilingualText;
  total_questions?: number;
  eval_mode?: string;
  is_preview: boolean;
  elapsed_seconds?: number;
  avg_full_haystack_tokens?: number;
  metric_definitions?: Record<string, string>;
  baselines: LongMemEvalBaseline[];
  cases: LongMemEvalCaseComparison[];
}

export interface TemporalHubSnapshot {
  source: "live" | "preview";
  isPreviewData: boolean;
  isEmptyLive?: boolean;
  entities: TemporalEntity[];
  edges: TemporalFactEdge[];
  episodes: TemporalEpisode[];
  namespaces: NamespaceNode[];
  tools: ConnectedToolStatus[];
  evalReport: LongMemEvalReport;
}

export interface TemporalMilestone {
  id: string;
  label: string;
  zhNote: string;
  enNote: string;
  iso: string;
}

export interface FilteredGraphState {
  visibleEntities: TemporalEntity[];
  activeEdges: TemporalFactEdge[];
  invalidatedEdges: TemporalFactEdge[];
  futureEdges: TemporalFactEdge[];
}
