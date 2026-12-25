import { Check, Copy, Search, ShieldAlert, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Badge, Button, cn, Input, Switch } from "../../components/ui";
import type { ServerConnection } from "../../platform/bridge";
import { searchTemporalMemory } from "./temporalApi";
import { bi, formatShortDate, TOOL_META } from "./temporalLabels";
import { adaptLiveSearchResult } from "./temporalLiveAdapter";
import { runLocalHybridSimulation } from "./temporalService";
import type {
  RetrievalSimulationResult,
  RetrievalWeights,
  TemporalEntity,
  TemporalFactEdge,
} from "./temporalTypes";

interface RetrievalXRayViewProps {
  zh: boolean;
  isLive?: boolean;
  serverConnection?: ServerConnection | null;
  entities: TemporalEntity[];
  edges: TemporalFactEdge[];
}

const PRESETS = [
  { id: "ku", label: { zh: "知识更新 · Auth", en: "Knowledge Update" }, query: "WebSocket auth token", asOf: "2026-12-25" },
  { id: "pit", label: { zh: "时点回溯 · 2026-03", en: "Point-in-Time" }, query: "SQLite storage database", asOf: "2026-03-31" },
  { id: "mh", label: { zh: "多跳推理 · Retrieval", en: "Multi-Hop" }, query: "BM25 vector graph RRF retrieval", asOf: "2026-12-25" },
  { id: "ab", label: { zh: "拒答保护 · Unknown", en: "Abstention Guard" }, query: "AWS RDS production password", asOf: "2026-12-25" },
];

export function RetrievalXRayView({
  zh,
  isLive = false,
  serverConnection = null,
  entities,
  edges,
}: RetrievalXRayViewProps) {
  const [query, setQuery] = useState(PRESETS[0].query);
  const [asOfDate, setAsOfDate] = useState(PRESETS[0].asOf);
  const [budgetTokens, setBudgetTokens] = useState(1024);
  const [copied, setCopied] = useState(false);
  const [liveResult, setLiveResult] = useState<RetrievalSimulationResult | null>(null);
  const [weights, setWeights] = useState<RetrievalWeights>({
    bm25: 1.0,
    vector: 1.0,
    graph: 0.8,
    useBm25: true,
    useVector: true,
    useGraph: true,
  });

  const localResult = useMemo(
    () => runLocalHybridSimulation(query, edges, entities, `${asOfDate}T23:59:59Z`, weights, budgetTokens),
    [query, edges, entities, asOfDate, weights, budgetTokens],
  );

  useEffect(() => {
    if (!isLive || !serverConnection || !query.trim()) {
      setLiveResult(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      void searchTemporalMemory(
        serverConnection,
        {
          query: query.trim(),
          as_of: `${asOfDate}T23:59:59Z`,
          budget_tokens: budgetTokens,
          weights: {
            bm25: weights.useBm25 ? weights.bm25 : 0,
            vector: weights.useVector ? weights.vector : 0,
            graph: weights.useGraph ? weights.graph : 0,
          },
        },
        ctrl.signal,
      )
        .then((res) => {
          if (!ctrl.signal.aborted && res) setLiveResult(adaptLiveSearchResult(res));
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setLiveResult(null);
        });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [isLive, serverConnection, query, asOfDate, budgetTokens, weights]);

  const result = isLive && liveResult ? liveResult : localResult;

  const usagePct = Math.min(100, Math.round((result.used_tokens / budgetTokens) * 100));

  const copyPacket = () => {
    void navigator.clipboard?.writeText(result.context_packet).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <section className="flex flex-col gap-2.5 rounded-md border border-border-subtle bg-surface p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
            <Input
              aria-label={zh ? "检索查询" : "Retrieval query"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={zh ? "输入记忆查询以检验三路召回与时序护栏…" : "Enter a memory query to trace BM25 + Vector + Graph RRF…"}
              className="pl-8"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-ink-secondary">
            <span className="font-mono text-[11px] text-ink-muted">as_of</span>
            <input
              type="date"
              aria-label={zh ? "查询时点" : "As-of date"}
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value || "2026-12-25")}
              className="h-8 rounded-sm border border-border-default bg-surface px-2 font-mono text-xs text-ink-primary"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-ink-secondary">
            <SlidersHorizontal size={13} className="text-ink-muted" aria-hidden="true" />
            <span className="tabular-nums">{zh ? `预算 ${budgetTokens}` : `Budget ${budgetTokens}`}</span>
            <input
              type="range"
              min={256}
              max={2048}
              step={128}
              aria-label={zh ? "Token 预算" : "Token budget"}
              value={budgetTokens}
              onChange={(e) => setBudgetTokens(Number(e.target.value))}
              className="w-24 cursor-pointer"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setQuery(preset.query);
                  setAsOfDate(preset.asOf);
                }}
                className={cn(
                  "rounded-sm border px-2 py-1 text-[11.5px] font-medium transition-colors cursor-pointer",
                  query === preset.query && asOfDate === preset.asOf
                    ? "border-module-border bg-module-bg text-module-ink"
                    : "border-border-subtle bg-surface-subtle text-ink-secondary hover:text-ink-primary",
                )}
              >
                {bi(preset.label, zh)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-ink-secondary">
            {(
              [
                ["useBm25", "bm25", "BM25 FTS5"],
                ["useVector", "vector", "Vector Cosine"],
                ["useGraph", "graph", "Graph 2-Hop"],
              ] as const
            ).map(([flag, key, label]) => (
              <label key={key} className="inline-flex items-center gap-1.5">
                <Switch
                  checked={weights[flag]}
                  onCheckedChange={(checked) => setWeights((prev) => ({ ...prev, [flag]: checked }))}
                  aria-label={label}
                />
                <span>{label}</span>
                <input
                  type="range"
                  min={0.2}
                  max={1.5}
                  step={0.1}
                  disabled={!weights[flag]}
                  aria-label={`${label} weight`}
                  value={weights[key]}
                  onChange={(e) => setWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                  className="w-12 cursor-pointer disabled:opacity-40"
                />
              </label>
            ))}
          </div>
        </div>
      </section>

      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
          {result.abstention_triggered && result.abstention_reason && (
            <div role="alert" className="flex items-start gap-2.5 rounded-md border border-warning-border bg-warning-bg p-3 text-xs text-warning-ink">
              <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <div className="font-semibold">{zh ? "拒答保护已触发 (Abstention Guard)" : "Abstention Guard Triggered"}</div>
                <p className="mt-0.5">{bi(result.abstention_reason, zh)}</p>
              </div>
            </div>
          )}

          <section className="space-y-2 rounded-md border border-border-subtle bg-surface p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
                <ShieldCheck size={14} className="text-success-ink" aria-hidden="true" />
                {zh ? `命中事实 (${result.hits.length})` : `Ranked Hits (${result.hits.length})`}
              </h3>
              <span className="font-mono text-[10.5px] text-ink-muted">BM25 + Vector + Graph → RRF</span>
            </div>

            {result.hits.length === 0 ? (
              <p className="py-4 text-center text-xs text-ink-muted">
                {zh ? "当前查询无通过双时态检验的证据。" : "No active evidence passed bi-temporal verification."}
              </p>
            ) : (
              <div className="space-y-2">
                {result.hits.map((hit, idx) => {
                  const tool = TOOL_META[hit.source_tool];
                  return (
                    <article key={hit.edge_id} className="space-y-2 rounded-sm border border-border-subtle bg-surface-subtle p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-ink-muted tabular-nums">#{idx + 1}</span>
                          <span className="truncate text-xs font-semibold text-ink-primary">{bi(hit.fact, zh)}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Badge tone={tool.tone}>{tool.label}</Badge>
                          <Badge tone="info" pill>RRF {hit.rrf_score.toFixed(2)}</Badge>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[10.5px]">
                        {(
                          [
                            ["BM25", hit.bm25_score, "bg-module-accent"],
                            ["Vector", hit.vector_score, "bg-capsule-accent"],
                            ["Graph", hit.graph_score, "bg-evidence-accent"],
                          ] as const
                        ).map(([label, score, barClass]) => (
                          <div key={label} className="space-y-1">
                            <div className="flex justify-between font-mono text-ink-muted tabular-nums">
                              <span>{label}</span>
                              <span>{score.toFixed(2)}</span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
                              <div className={cn("h-full rounded-full", barClass)} style={{ width: `${Math.round(score * 100)}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center justify-between font-mono text-[10.5px] text-ink-muted">
                        <span>{hit.namespace}</span>
                        <span>valid_at {formatShortDate(hit.valid_at)} · ~{hit.estimated_tokens} tok</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="space-y-2 rounded-md border border-border-subtle bg-surface p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-danger-ink">
                {zh ? `被双时态护栏拦截 (${result.filtered.length})` : `Filtered Out by Bi-Temporal Guard (${result.filtered.length})`}
              </h3>
            </div>
            {result.filtered.length === 0 ? (
              <p className="text-xs text-ink-muted">{zh ? "当前查询未命中过期或未来事实。" : "No stale or future facts matched this query."}</p>
            ) : (
              <div className="space-y-1.5">
                {result.filtered.map((item) => (
                  <div key={item.edge_id} className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-danger-border/60 bg-danger-bg px-2.5 py-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-medium text-danger-ink line-through">{bi(item.fact, zh)}</span>
                      <p className="text-[11px] text-ink-secondary">{bi(item.filter_detail, zh)}</p>
                    </div>
                    <Badge tone="danger" pill>{item.filtered_reason}</Badge>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="flex w-full shrink-0 flex-col gap-2.5 rounded-md border border-border-subtle bg-surface p-3.5 lg:w-[370px]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink-primary">{zh ? "编译后上下文包预览" : "Compiled Context Packet"}</h3>
            <Button size="xs" variant="secondary" onClick={copyPacket}>
              {copied ? <Check size={12} className="text-success-ink" /> : <Copy size={12} />}
              {copied ? (zh ? "已复制" : "Copied") : (zh ? "复制" : "Copy")}
            </Button>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between font-mono text-[11px] text-ink-muted tabular-nums">
              <span>{zh ? "Token 占用" : "Token usage"}</span>
              <span>{result.used_tokens} / {budgetTokens} ({usagePct}%)</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-surface-muted">
              <div
                className={cn("h-full rounded-full transition-all", usagePct > 85 ? "bg-warning-accent" : "bg-artifact-accent")}
                style={{ width: `${usagePct}%` }}
              />
            </div>
          </div>
          <pre className="min-h-[220px] flex-1 overflow-auto rounded-sm border border-border-subtle bg-surface-subtle p-3 font-mono text-[11px] leading-relaxed text-ink-secondary">
            {result.context_packet}
          </pre>
        </aside>
      </div>
    </div>
  );
}
