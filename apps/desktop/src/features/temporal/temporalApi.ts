import type { ServerConnection } from "../../platform/bridge";
import type { ApiTemporalSearchResponse, ApiTemporalSnapshot } from "./temporalLiveAdapter";
import type { LongMemEvalReport, ToolSource } from "./temporalTypes";

function buildHeaders(conn: ServerConnection, hasBody: boolean): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (hasBody) headers["Content-Type"] = "application/json";
  if (conn.token) headers.Authorization = `Bearer ${conn.token}`;
  return headers;
}

function apiUrl(conn: ServerConnection, path: string): string {
  return `${conn.baseUrl.replace(/\/$/, "")}${path}`;
}

export interface IngestEpisodePayload {
  content: string;
  source_tool?: ToolSource;
  namespace?: string;
  event_time?: string | null;
  external_id?: string | null;
}

export interface SyncSessionsPayload {
  source?: "all" | "claude" | "codex";
  limit?: number;
}

export interface SyncSessionsResult {
  source: string;
  scanned_files: number;
  imported_episodes: number;
  deduplicated_episodes: number;
  skipped_turns: number;
  created_edges: number;
  errors: string[];
  by_tool: Record<string, number>;
}

export async function getLiveTemporalSnapshot(
  conn: ServerConnection,
  opts?: { asOf?: string; namespace?: string; includeInvalidated?: boolean },
): Promise<ApiTemporalSnapshot | null> {
  const params = new URLSearchParams();
  if (opts?.asOf) params.set("as_of", opts.asOf);
  if (opts?.namespace && opts.namespace !== "all") params.set("namespace", opts.namespace);
  if (opts?.includeInvalidated !== undefined) {
    params.set("include_invalidated", String(opts.includeInvalidated));
  }
  const qs = params.toString();
  const res = await fetch(apiUrl(conn, `/api/temporal/snapshot${qs ? `?${qs}` : ""}`), {
    headers: buildHeaders(conn, false),
  });
  if (!res.ok) return null;
  return (await res.json()) as ApiTemporalSnapshot;
}

export async function getLongMemEvalReport(conn: ServerConnection): Promise<LongMemEvalReport | null> {
  try {
    const res = await fetch(apiUrl(conn, "/api/temporal/eval"), {
      headers: buildHeaders(conn, false),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as LongMemEvalReport;
    if (!data || !Array.isArray(data.baselines) || !Array.isArray(data.cases)) return null;
    return data;
  } catch {
    return null;
  }
}

export async function ingestTemporalEpisode(
  conn: ServerConnection,
  payload: IngestEpisodePayload,
): Promise<boolean> {
  const res = await fetch(apiUrl(conn, "/api/temporal/episodes"), {
    method: "POST",
    headers: buildHeaders(conn, true),
    body: JSON.stringify(payload),
  });
  return res.ok;
}

export async function searchTemporalMemory(
  conn: ServerConnection,
  body: {
    query: string;
    as_of?: string;
    namespace?: string;
    budget_tokens?: number;
    weights?: { bm25: number; vector: number; graph: number };
  },
  signal?: AbortSignal,
): Promise<ApiTemporalSearchResponse | null> {
  const res = await fetch(apiUrl(conn, "/api/temporal/search"), {
    method: "POST",
    headers: buildHeaders(conn, true),
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) return null;
  return (await res.json()) as ApiTemporalSearchResponse;
}

export async function toggleTemporalEdgeApi(
  conn: ServerConnection,
  edgeId: string,
  invalidate: boolean,
  reason = "Manual update via Memory Hub",
): Promise<boolean> {
  const suffix = invalidate ? "invalidate" : "restore";
  const res = await fetch(apiUrl(conn, `/api/temporal/edges/${encodeURIComponent(edgeId)}/${suffix}`), {
    method: "POST",
    headers: buildHeaders(conn, invalidate),
    body: invalidate ? JSON.stringify({ reason }) : undefined,
  });
  return res.ok;
}

export async function syncLocalSessionsApi(
  conn: ServerConnection,
  payload: SyncSessionsPayload = { source: "all", limit: 20 },
): Promise<SyncSessionsResult | null> {
  const res = await fetch(apiUrl(conn, "/api/temporal/sync-sessions"), {
    method: "POST",
    headers: buildHeaders(conn, true),
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  return (await res.json()) as SyncSessionsResult;
}

const SAMPLE_EVOLUTION_EPISODES: IngestEpisodePayload[] = [
  {
    external_id: "seed:memharness:storage:v1",
    source_tool: "claude_code",
    namespace: "mem://projects/memharness/storage",
    event_time: "2026-02-10T10:00:00Z",
    content: "MemHarness uses single SQLite file for workspace storage.",
  },
  {
    external_id: "seed:memharness:auth:v1",
    source_tool: "codex",
    namespace: "mem://projects/memharness/auth",
    event_time: "2026-03-04T09:30:00Z",
    content: "WebSocket gateway uses URL query token authentication.",
  },
  {
    external_id: "seed:memharness:auth:v2",
    source_tool: "cursor",
    namespace: "mem://projects/memharness/auth",
    event_time: "2026-05-12T14:15:00Z",
    content: "WebSocket gateway switched from URL query token auth to first-frame JSON token auth.",
  },
  {
    external_id: "seed:memharness:storage:v2",
    source_tool: "claude_code",
    namespace: "mem://projects/memharness/storage",
    event_time: "2026-08-20T16:00:00Z",
    content: "MemHarness switched from single SQLite file to isolated SQLite WAL files.",
  },
  {
    external_id: "seed:memharness:retrieval:v1",
    source_tool: "t3_code",
    namespace: "mem://projects/memharness/retrieval",
    event_time: "2026-11-18T11:20:00Z",
    content: "HybridRetriever combines FTS5 BM25, cosine vector, and 2-hop graph walk using RRF.",
  },
];

export async function seedSampleEvolution(conn: ServerConnection): Promise<boolean> {
  let ok = false;
  for (const ep of SAMPLE_EVOLUTION_EPISODES) {
    const res = await ingestTemporalEpisode(conn, ep);
    if (res) ok = true;
  }
  return ok;
}
