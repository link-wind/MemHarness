import { buildPreviewSnapshot } from "./temporalMockData";
import type {
  FilteredGraphState,
  NamespaceNode,
  RetrievalBreakdownItem,
  RetrievalSimulationResult,
  RetrievalWeights,
  TemporalEntity,
  TemporalFactEdge,
  TemporalHubSnapshot,
} from "./temporalTypes";

const RRF_K = 60;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(8, Math.ceil(text.length / 3.2));
}

export function flattenNamespaces(nodes: NamespaceNode[]): NamespaceNode[] {
  const out: NamespaceNode[] = [];
  for (const node of nodes) {
    out.push(node);
    if (node.children?.length) out.push(...flattenNamespaces(node.children));
  }
  return out;
}

export async function fetchTemporalSnapshot(baseUrl?: string, token?: string): Promise<TemporalHubSnapshot> {
  if (baseUrl) {
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/temporal/snapshot`, { headers });
      if (res.ok) {
        const data = (await res.json()) as Partial<TemporalHubSnapshot>;
        if (Array.isArray(data.entities) && Array.isArray(data.edges)) {
          return {
            ...buildPreviewSnapshot(),
            ...data,
            source: "live",
            isPreviewData: false,
          };
        }
      }
    } catch {
      // Phase 1-4 backend endpoint not yet mounted; fall back cleanly to preview dataset.
    }
  }
  return buildPreviewSnapshot();
}

export function isEdgeActiveAsOf(edge: TemporalFactEdge, asOfIso: string): "active" | "invalidated" | "future" {
  const asOfMs = Date.parse(asOfIso);
  const validMs = Date.parse(edge.valid_at);
  if (Number.isFinite(asOfMs) && Number.isFinite(validMs) && validMs > asOfMs) {
    return "future";
  }
  if (edge.invalid_at) {
    const invalidMs = Date.parse(edge.invalid_at);
    if (Number.isFinite(asOfMs) && Number.isFinite(invalidMs) && invalidMs <= asOfMs) {
      return "invalidated";
    }
  }
  return "active";
}

export function filterGraphAsOf(
  entities: TemporalEntity[],
  edges: TemporalFactEdge[],
  asOfIso: string,
  namespaceFilter = "all",
): FilteredGraphState {
  const asOfMs = Date.parse(asOfIso);
  const nsMatches = (ns: string) =>
    namespaceFilter === "all" || ns === namespaceFilter || ns.startsWith(`${namespaceFilter}/`);

  const activeEdges: TemporalFactEdge[] = [];
  const invalidatedEdges: TemporalFactEdge[] = [];
  const futureEdges: TemporalFactEdge[] = [];

  for (const edge of edges) {
    if (!nsMatches(edge.namespace)) continue;
    const status = isEdgeActiveAsOf(edge, asOfIso);
    if (status === "active") activeEdges.push(edge);
    else if (status === "invalidated") invalidatedEdges.push(edge);
    else futureEdges.push(edge);
  }

  const touched = new Set<string>();
  for (const e of [...activeEdges, ...invalidatedEdges]) {
    touched.add(e.source_id);
    touched.add(e.target_id);
  }

  const visibleEntities = entities.filter((ent) => {
    const createdMs = Date.parse(ent.created_at);
    const existsYet = !Number.isFinite(asOfMs) || !Number.isFinite(createdMs) || createdMs <= asOfMs;
    if (namespaceFilter === "all") return existsYet;
    return existsYet && (nsMatches(ent.namespace) || touched.has(ent.id));
  });

  return { visibleEntities, activeEdges, invalidatedEdges, futureEdges };
}

function tokenize(input: string): string[] {
  const lower = input.toLowerCase();
  const latin = lower.match(/[a-z0-9][a-z0-9_-]*/g) ?? [];
  const cjk = lower.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  const bigrams: string[] = [];
  for (const seg of cjk) {
    bigrams.push(seg);
    for (let i = 0; i < seg.length - 1; i++) bigrams.push(seg.slice(i, i + 2));
  }
  return Array.from(new Set([...latin, ...bigrams])).filter((t) => t.length >= 2);
}

function computeScores(
  queryTokens: string[],
  edge: TemporalFactEdge,
  entityMap: Map<string, TemporalEntity>,
): { bm25: number; vector: number; graph: number } {
  if (!queryTokens.length) return { bm25: 0, vector: 0, graph: 0 };
  const srcName = `${entityMap.get(edge.source_id)?.name.en ?? ""} ${entityMap.get(edge.source_id)?.name.zh ?? ""}`;
  const tgtName = `${entityMap.get(edge.target_id)?.name.en ?? ""} ${entityMap.get(edge.target_id)?.name.zh ?? ""}`;
  const exactBag = `${edge.fact.en} ${edge.fact.zh} ${edge.namespace} ${edge.relation}`.toLowerCase();
  const semanticBag = `${exactBag} ${edge.keywords.join(" ")} ${srcName} ${tgtName}`.toLowerCase();

  let exactHits = 0;
  let semanticHits = 0;
  let entityHits = 0;
  for (const tok of queryTokens) {
    if (exactBag.includes(tok)) exactHits += 1;
    if (semanticBag.includes(tok)) semanticHits += 1;
    if (`${srcName} ${tgtName}`.toLowerCase().includes(tok)) entityHits += 1;
  }

  const denom = Math.max(1, Math.min(queryTokens.length, 4));
  const bm25 = exactHits > 0 ? Math.min(1, 0.28 + (exactHits / denom) * 0.72) : 0;
  const vector = semanticHits > 0 ? Math.min(1, 0.24 + (semanticHits / denom) * 0.68) * edge.confidence : 0;
  const graph =
    semanticHits > 0 || entityHits > 0
      ? Math.min(1, (entityHits > 0 ? 0.55 : 0.2) + (edge.superseded_by ? 0.05 : 0.35) * edge.confidence)
      : 0;
  return { bm25: Number(bm25.toFixed(2)), vector: Number(vector.toFixed(2)), graph: Number(graph.toFixed(2)) };
}

function rrfScoreForRank(rank: number, weight: number, enabled: boolean): number {
  if (!enabled || rank < 0 || weight <= 0) return 0;
  return weight / (RRF_K + rank + 1);
}

export function runLocalHybridSimulation(
  query: string,
  edges: TemporalFactEdge[],
  entities: TemporalEntity[],
  asOfIso: string,
  weights: RetrievalWeights,
  budgetTokens: number,
): RetrievalSimulationResult {
  const trimmed = query.trim();
  const queryTokens = tokenize(trimmed);
  const entityMap = new Map(entities.map((e) => [e.id, e]));

  const scored = edges.map((edge) => {
    const scores = computeScores(queryTokens, edge, entityMap);
    const status = isEdgeActiveAsOf(edge, asOfIso);
    return { edge, status, ...scores };
  });

  const rankBy = (key: "bm25" | "vector" | "graph") =>
    new Map(
      scored
        .filter((s) => s[key] > 0)
        .sort((a, b) => b[key] - a[key])
        .map((s, idx) => [s.edge.id, idx]),
    );

  const bm25Rank = rankBy("bm25");
  const vecRank = rankBy("vector");
  const graphRank = rankBy("graph");

  const items: RetrievalBreakdownItem[] = scored.map((s) => {
    const rawRrf =
      rrfScoreForRank(bm25Rank.get(s.edge.id) ?? -1, weights.bm25, weights.useBm25) +
      rrfScoreForRank(vecRank.get(s.edge.id) ?? -1, weights.vector, weights.useVector) +
      rrfScoreForRank(graphRank.get(s.edge.id) ?? -1, weights.graph, weights.useGraph);
    const rrf = Number((rawRrf * 100).toFixed(2));
    const estTokens = estimateTokens(`${s.edge.fact.en} | ${s.edge.fact.zh} | ${s.edge.namespace}`);
    const hasMatch = s.bm25 > 0 || s.vector > 0;
    let filtered_reason: RetrievalBreakdownItem["filtered_reason"] = "active";
    let filter_detail = { zh: "处于有效时间窗口，纳入候选", en: "Valid at as_of timestamp" };

    if (!hasMatch) {
      filtered_reason = "low_relevance";
      filter_detail = { zh: "相关性低于阈值", en: "Below relevance threshold" };
    } else if (s.status === "invalidated") {
      filtered_reason = "invalidated_as_of";
      filter_detail = {
        zh: `已在 ${s.edge.invalid_at?.slice(0, 10)} 失效${s.edge.superseded_by ? `，被 ${s.edge.superseded_by} 取代` : ""}`,
        en: `Invalidated on ${s.edge.invalid_at?.slice(0, 10)}${s.edge.superseded_by ? `, superseded by ${s.edge.superseded_by}` : ""}`,
      };
    } else if (s.status === "future") {
      filtered_reason = "not_yet_valid";
      filter_detail = {
        zh: `生效时间 ${s.edge.valid_at.slice(0, 10)} 晚于查询点 ${asOfIso.slice(0, 10)}`,
        en: `Valid from ${s.edge.valid_at.slice(0, 10)} (after as_of ${asOfIso.slice(0, 10)})`,
      };
    }

    return {
      edge_id: s.edge.id,
      fact: s.edge.fact,
      namespace: s.edge.namespace,
      source_tool: s.edge.source_tool,
      valid_at: s.edge.valid_at,
      invalid_at: s.edge.invalid_at,
      superseded_by: s.edge.superseded_by,
      bm25_score: s.bm25,
      vector_score: s.vector,
      graph_score: s.graph,
      rrf_score: rrf,
      estimated_tokens: estTokens + 32,
      included_in_packet: false,
      filtered_reason,
      filter_detail,
    };
  });

  const activeCandidates = items
    .filter((it) => it.filtered_reason === "active" && it.rrf_score > 0)
    .sort((a, b) => b.rrf_score - a.rrf_score);

  const filtered = items
    .filter((it) => it.filtered_reason === "invalidated_as_of" || it.filtered_reason === "not_yet_valid")
    .sort((a, b) => b.rrf_score - a.rrf_score);

  let usedTokens = 48;
  const hits: RetrievalBreakdownItem[] = [];
  for (const item of activeCandidates) {
    if (usedTokens + item.estimated_tokens <= budgetTokens) {
      usedTokens += item.estimated_tokens;
      hits.push({ ...item, included_in_packet: true });
    } else {
      filtered.push({
        ...item,
        filtered_reason: "over_budget",
        filter_detail: { zh: `超出 Token 预算 (${budgetTokens})`, en: `Exceeded token budget (${budgetTokens})` },
      });
    }
  }

  const abstention_triggered = trimmed.length > 0 && hits.length === 0;
  const abstention_reason = abstention_triggered
    ? {
        zh: "未找到高于置信度阈值的有效双时态证据，已触发拒答保护（拒绝编造事实）。",
        en: "No valid bi-temporal evidence cleared the relevance threshold. Abstention Guard prevented hallucination.",
      }
    : null;

  const packetLines = [
    `<memharness_context as_of="${asOfIso.slice(0, 10)}" budget="${budgetTokens}" used="${abstention_triggered ? 48 : usedTokens}">`,
    `  <query>${trimmed || "(empty)"}</query>`,
    ...(abstention_triggered
      ? ["  <abstention>NO_VERIFIED_EVIDENCE_FOUND</abstention>"]
      : hits.map(
          (h) =>
            `  <fact id="${h.edge_id}" ns="${h.namespace}" tool="${h.source_tool}" valid_at="${h.valid_at.slice(0, 10)}" rrf="${h.rrf_score}">${h.fact.en} / ${h.fact.zh}</fact>`,
        )),
    `  <suppressed_count>${filtered.length}</suppressed_count>`,
    `</memharness_context>`,
  ];

  return {
    query: trimmed,
    as_of: asOfIso,
    budget_tokens: budgetTokens,
    used_tokens: abstention_triggered ? 48 : usedTokens,
    hits,
    filtered,
    abstention_triggered,
    abstention_reason,
    context_packet: packetLines.join("\n"),
  };
}
