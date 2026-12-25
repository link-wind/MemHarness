import { MOCK_EVAL_REPORT } from "./temporalMockData";
import type {
  ConnectedToolStatus,
  EdgeRelation,
  EntityKind,
  LongMemEvalReport,
  NamespaceNode,
  RetrievalBreakdownItem,
  RetrievalSimulationResult,
  TemporalEntity,
  TemporalEpisode,
  TemporalFactEdge,
  TemporalHubSnapshot,
  TemporalMilestone,
  ToolSource,
} from "./temporalTypes";

export interface ApiTemporalEpisode {
  id: string;
  source_tool: ToolSource;
  namespace: string;
  content: string;
  event_time: string;
  ingested_at: string;
  external_id?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ApiTemporalEntity {
  id: string;
  name: string;
  canonical_key: string;
  kind: EntityKind;
  aliases: string[];
  summary: string;
  created_at: string;
  updated_at: string;
}

export interface ApiTemporalFactEdge {
  id: string;
  source_id: string;
  target_id: string;
  source_name: string;
  target_name: string;
  predicate: string;
  fact_text: string;
  namespace: string;
  source_tool: ToolSource;
  source_episode_id: string;
  confidence: number;
  valid_at: string;
  invalid_at: string | null;
  created_at: string;
  expired_at: string | null;
  superseded_by: string | null;
}

export interface ApiNamespaceNode {
  uri: string;
  label: string;
  count: number;
  children: ApiNamespaceNode[];
}

export interface ApiConnectedToolStatus {
  tool: Exclude<ToolSource, "manual">;
  display_name: string;
  status: "connected" | "idle" | "available";
  episode_count: number;
  last_synced_at: string;
  transport: "stdio" | "http-sse";
  config_path: string;
  config_detected: boolean;
  cli_command: string;
  mcp_snippet: string;
}

export interface ApiTemporalSnapshot {
  is_live: boolean;
  as_of: string;
  entities: ApiTemporalEntity[];
  edges: ApiTemporalFactEdge[];
  active_edges: ApiTemporalFactEdge[];
  invalidated_edges: ApiTemporalFactEdge[];
  episodes: ApiTemporalEpisode[];
  namespaces: ApiNamespaceNode[];
  tools: ApiConnectedToolStatus[];
}

export interface ApiRetrievalBreakdownItem {
  edge: ApiTemporalFactEdge;
  bm25_score: number;
  vector_score: number;
  graph_score: number;
  rrf_score: number;
  hop_distance: number;
  estimated_tokens: number;
  filtered_reason: string | null;
}

export interface ApiTemporalSearchResponse {
  query: string;
  as_of: string;
  budget_tokens: number;
  used_tokens: number;
  abstention: boolean;
  abstention_reason: string | null;
  hits: ApiRetrievalBreakdownItem[];
  filtered_out: ApiRetrievalBreakdownItem[];
  context_packet: string;
}

const KNOWN_RELATIONS = new Set<EdgeRelation>([
  "USES",
  "DECIDED",
  "STORED_IN",
  "LOCATED_IN",
  "CONNECTS_VIA",
  "EVALUATED_BY",
  "ENFORCES",
  "RETRIEVES_WITH",
  "DEPENDS_ON",
]);

function mapRelation(predicate: string): EdgeRelation {
  const upper = predicate.trim().toUpperCase() as EdgeRelation;
  return KNOWN_RELATIONS.has(upper) ? upper : "USES";
}

function layoutEntities(entities: ApiTemporalEntity[]): Array<{ x: number; y: number }> {
  const count = entities.length;
  if (count === 0) return [];
  if (count === 1) return [{ x: 490, y: 270 }];
  if (count === 2) return [{ x: 280, y: 270 }, { x: 700, y: 270 }];
  const cx = 490;
  const cy = 270;
  const rx = Math.min(360, 210 + count * 18);
  const ry = Math.min(185, 115 + count * 8);
  return entities.map((_, idx) => {
    const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
    return {
      x: Math.round(cx + Math.cos(angle) * rx),
      y: Math.round(cy + Math.sin(angle) * ry),
    };
  });
}

function mapNamespace(node: ApiNamespaceNode): NamespaceNode {
  return {
    path: node.uri,
    label: { zh: node.label, en: node.label },
    description: { zh: `${node.count} 条事实`, en: `${node.count} facts` },
    children: node.children?.map(mapNamespace),
  };
}

function mapFilterReason(reason: string | null): RetrievalBreakdownItem["filtered_reason"] {
  if (!reason) return "active";
  if (reason === "over_budget") return "over_budget";
  if (reason === "not_yet_valid" || reason === "future") return "not_yet_valid";
  if (reason === "invalidated" || reason === "expired" || reason === "invalidated_as_of") {
    return "invalidated_as_of";
  }
  return "low_relevance";
}

export function adaptLiveSnapshot(
  api: ApiTemporalSnapshot,
  evalReport?: LongMemEvalReport | null,
): TemporalHubSnapshot {
  const positions = layoutEntities(api.entities);
  const edgeIdsByEp = new Map<string, string[]>();
  const edgeNsByEntity = new Map<string, string>();
  const conflictEps = new Set<string>();

  for (const edge of api.edges) {
    const list = edgeIdsByEp.get(edge.source_episode_id) ?? [];
    list.push(edge.id);
    edgeIdsByEp.set(edge.source_episode_id, list);
    if (!edgeNsByEntity.has(edge.source_id)) edgeNsByEntity.set(edge.source_id, edge.namespace);
    if (!edgeNsByEntity.has(edge.target_id)) edgeNsByEntity.set(edge.target_id, edge.namespace);
    if (edge.invalid_at || edge.superseded_by) conflictEps.add(edge.source_episode_id);
  }

  const entities: TemporalEntity[] = api.entities.map((ent, idx) => ({
    id: ent.id,
    kind: ent.kind,
    name: { zh: ent.name, en: ent.name },
    namespace: edgeNsByEntity.get(ent.id) ?? "mem://general",
    summary: { zh: ent.summary || ent.canonical_key, en: ent.summary || ent.canonical_key },
    created_at: ent.created_at || api.as_of,
    x: positions[idx]?.x ?? 490,
    y: positions[idx]?.y ?? 270,
  }));

  const edges: TemporalFactEdge[] = api.edges.map((edge) => ({
    id: edge.id,
    source_id: edge.source_id,
    target_id: edge.target_id,
    relation: mapRelation(edge.predicate),
    fact: { zh: edge.fact_text, en: edge.fact_text },
    valid_at: edge.valid_at,
    invalid_at: edge.invalid_at,
    created_at: edge.created_at,
    expired_at: edge.expired_at,
    superseded_by: edge.superseded_by,
    source_tool: edge.source_tool,
    namespace: edge.namespace,
    confidence: edge.confidence,
    source_episode_id: edge.source_episode_id,
    keywords: [edge.source_name, edge.target_name, edge.predicate],
  }));

  const episodes: TemporalEpisode[] = api.episodes.map((ep) => {
    const short = ep.content.length > 96 ? `${ep.content.slice(0, 95)}…` : ep.content;
    return {
      id: ep.id,
      source_tool: ep.source_tool,
      namespace: ep.namespace,
      recorded_at: ep.event_time,
      summary: { zh: short, en: short },
      verbatim: { zh: ep.content, en: ep.content },
      session_ref: ep.external_id ?? ep.id,
      conflict_resolved: conflictEps.has(ep.id),
      edge_ids: edgeIdsByEp.get(ep.id) ?? [],
    };
  });

  const tools: ConnectedToolStatus[] = api.tools.map((t) => ({
    tool: t.tool,
    display_name: t.display_name,
    status: t.status,
    episode_count: t.episode_count,
    last_synced_at: t.last_synced_at || api.as_of,
    transport: t.transport,
    cli_command: t.cli_command,
    mcp_snippet: t.mcp_snippet,
  }));

  return {
    source: "live",
    isPreviewData: false,
    isEmptyLive: entities.length === 0 && edges.length === 0 && episodes.length === 0,
    entities,
    edges,
    episodes,
    namespaces: api.namespaces.map(mapNamespace),
    tools,
    evalReport: evalReport ?? MOCK_EVAL_REPORT,
  };
}

export function adaptLiveSearchResult(api: ApiTemporalSearchResponse): RetrievalSimulationResult {
  const mapItem = (item: ApiRetrievalBreakdownItem, included: boolean): RetrievalBreakdownItem => {
    const reason = mapFilterReason(item.filtered_reason);
    const detail = item.filtered_reason
      ? item.filtered_reason
      : included
        ? "Valid at as_of timestamp"
        : "Candidate";
    return {
      edge_id: item.edge.id,
      fact: { zh: item.edge.fact_text, en: item.edge.fact_text },
      namespace: item.edge.namespace,
      source_tool: item.edge.source_tool,
      valid_at: item.edge.valid_at,
      invalid_at: item.edge.invalid_at,
      superseded_by: item.edge.superseded_by,
      bm25_score: Number(item.bm25_score.toFixed(2)),
      vector_score: Number(item.vector_score.toFixed(2)),
      graph_score: Number(item.graph_score.toFixed(2)),
      rrf_score: Number((item.rrf_score * 100).toFixed(2)),
      estimated_tokens: item.estimated_tokens,
      included_in_packet: included,
      filtered_reason: reason,
      filter_detail: { zh: detail, en: detail },
    };
  };
  return {
    query: api.query,
    as_of: api.as_of,
    budget_tokens: api.budget_tokens,
    used_tokens: api.used_tokens,
    hits: api.hits.map((h) => mapItem(h, true)),
    filtered: api.filtered_out.map((f) => mapItem(f, false)),
    abstention_triggered: api.abstention,
    abstention_reason: api.abstention && api.abstention_reason
      ? { zh: api.abstention_reason, en: api.abstention_reason }
      : null,
    context_packet: api.context_packet,
  };
}

export function buildMilestonesFromEdges(edges: TemporalFactEdge[], fallback: TemporalMilestone[]): TemporalMilestone[] {
  const dates = Array.from(
    new Set(
      edges
        .flatMap((e) => [e.valid_at.slice(0, 10), e.invalid_at?.slice(0, 10)])
        .filter((d): d is string => Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d))),
    ),
  ).sort();
  if (dates.length < 2) return fallback;
  return dates.map((d, idx) => ({
    id: `live-${d}`,
    label: d,
    zhNote: idx === dates.length - 1 ? "最新状态" : "历史快照",
    enNote: idx === dates.length - 1 ? "Latest state" : "Historical snapshot",
    iso: `${d}T23:59:59Z`,
  }));
}
