import { ArrowRight, Clock, History, RotateCcw, ShieldAlert, Sparkles } from "lucide-react";

import { Badge, Button } from "../../components/ui";
import { bi, ENTITY_META, formatShortDate, formatTimestamp, TOOL_META } from "./temporalLabels";
import { isEdgeActiveAsOf } from "./temporalService";
import type { TemporalEntity, TemporalEpisode, TemporalFactEdge } from "./temporalTypes";

interface TemporalEdgeInspectorProps {
  zh: boolean;
  asOfIso: string;
  entities: TemporalEntity[];
  edges: TemporalFactEdge[];
  episodes: TemporalEpisode[];
  selectedEdgeId: string | null;
  selectedEntityId: string | null;
  onSelectEdge: (edgeId: string) => void;
  onToggleEdgeValidity: (edgeId: string) => void;
}

export function TemporalEdgeInspector({
  zh,
  asOfIso,
  entities,
  edges,
  episodes,
  selectedEdgeId,
  selectedEntityId,
  onSelectEdge,
  onToggleEdgeValidity,
}: TemporalEdgeInspectorProps) {
  const edge = selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) ?? null : null;
  const entity = !edge && selectedEntityId ? entities.find((n) => n.id === selectedEntityId) ?? null : null;

  if (edge) {
    const status = isEdgeActiveAsOf(edge, asOfIso);
    const tool = TOOL_META[edge.source_tool];
    const episode = episodes.find((ep) => ep.id === edge.source_episode_id) ?? null;
    const supersededEdge = edge.superseded_by ? edges.find((e) => e.id === edge.superseded_by) ?? null : null;
    const replacesEdge = edges.find((e) => e.superseded_by === edge.id) ?? null;
    const src = entities.find((n) => n.id === edge.source_id);
    const tgt = entities.find((n) => n.id === edge.target_id);

    const timestamps: Array<[string, string, string]> = [
      ["valid_at", zh ? "现实生效" : "World valid from", formatTimestamp(edge.valid_at)],
      ["invalid_at", zh ? "现实失效" : "World invalid at", formatTimestamp(edge.invalid_at)],
      ["created_at", zh ? "系统写入" : "Ingested at", formatTimestamp(edge.created_at)],
      ["expired_at", zh ? "记录过期" : "Record expired at", formatTimestamp(edge.expired_at)],
    ];

    return (
      <aside className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto rounded-md border border-border-subtle bg-surface p-3.5 lg:w-[340px]">
        <div className="flex items-start justify-between gap-2 border-b border-border-subtle pb-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={status === "active" ? "success" : status === "invalidated" ? "danger" : "warning"} pill>
                {status === "active" ? (zh ? "有效" : "Active") : status === "invalidated" ? (zh ? "已失效" : "Invalidated") : (zh ? "未来生效" : "Future")}
              </Badge>
              <Badge tone={tool.tone}>{tool.label}</Badge>
            </div>
            <h3 className="mt-2 text-sm font-semibold text-ink-primary">{bi(edge.fact, zh)}</h3>
            <p className="mt-1 font-mono text-[11px] text-ink-muted">{edge.namespace}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 rounded-sm border border-border-subtle bg-surface-subtle px-2.5 py-2 text-xs text-ink-secondary">
          <span className="truncate font-medium text-ink-primary">{src ? bi(src.name, zh) : edge.source_id}</span>
          <ArrowRight size={12} className="shrink-0 text-ink-muted" aria-hidden="true" />
          <span className="shrink-0 font-mono text-[10px] text-module-ink">{edge.relation}</span>
          <ArrowRight size={12} className="shrink-0 text-ink-muted" aria-hidden="true" />
          <span className="truncate font-medium text-ink-primary">{tgt ? bi(tgt.name, zh) : edge.target_id}</span>
        </div>

        <section className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            <span className="inline-flex items-center gap-1">
              <Clock size={12} aria-hidden="true" />
              {zh ? "双时态四元组" : "Bi-Temporal Timestamps"}
            </span>
            <span className="tabular-nums">{Math.round(edge.confidence * 100)}% conf</span>
          </div>
          <div className="grid grid-cols-1 gap-1.5 rounded-sm border border-border-subtle bg-surface-subtle p-2.5">
            {timestamps.map(([key, desc, val]) => (
              <div key={key} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="font-mono text-[11px] font-medium text-ink-primary">{key}</span>
                  <span className="ml-1.5 text-[11px] text-ink-muted">{desc}</span>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-ink-secondary tabular-nums">{val}</span>
              </div>
            ))}
          </div>
        </section>

        {(supersededEdge || replacesEdge) && (
          <section className="space-y-2">
            <div className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              <History size={12} aria-hidden="true" />
              {zh ? "知识演进对比" : "Superseded Diff"}
            </div>
            <div className="space-y-2 rounded-sm border border-border-subtle bg-surface-subtle p-2.5 text-xs">
              <button
                type="button"
                onClick={() => onSelectEdge((replacesEdge ?? edge).id)}
                className="w-full rounded-sm border border-diff-removed-border/60 bg-diff-removed-bg px-2.5 py-1.5 text-left transition-opacity hover:opacity-90 cursor-pointer"
              >
                <div className="text-[10px] font-semibold uppercase text-diff-removed-ink">{zh ? "旧事实 (Before)" : "Before"}</div>
                <div className="mt-0.5 text-diff-removed-ink line-through">{bi((replacesEdge ?? edge).fact, zh)}</div>
              </button>
              <button
                type="button"
                onClick={() => onSelectEdge((supersededEdge ?? edge).id)}
                className="w-full rounded-sm border border-diff-added-border/60 bg-diff-added-bg px-2.5 py-1.5 text-left transition-opacity hover:opacity-90 cursor-pointer"
              >
                <div className="text-[10px] font-semibold uppercase text-diff-added-ink">{zh ? "新事实 (After)" : "After"}</div>
                <div className="mt-0.5 font-medium text-diff-added-ink">{bi((supersededEdge ?? edge).fact, zh)}</div>
              </button>
            </div>
          </section>
        )}

        {episode && (
          <section className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              <span>{zh ? "来源片段 (Episode)" : "Source Episode"}</span>
              <span className="font-mono text-[10px]">{formatShortDate(episode.recorded_at)}</span>
            </div>
            <blockquote className="rounded-sm border-l-2 border-module-border bg-surface-subtle px-3 py-2 text-xs leading-relaxed text-ink-secondary">
              {bi(episode.verbatim, zh)}
            </blockquote>
            <p className="font-mono text-[10.5px] text-ink-muted">{episode.session_ref}</p>
          </section>
        )}

        <div className="mt-auto border-t border-border-subtle pt-3">
          <Button
            size="sm"
            variant={edge.invalid_at ? "secondary" : "danger"}
            className="w-full"
            onClick={() => onToggleEdgeValidity(edge.id)}
          >
            {edge.invalid_at ? (
              <>
                <RotateCcw size={13} aria-hidden="true" />
                {zh ? "恢复为有效事实" : "Restore as active fact"}
              </>
            ) : (
              <>
                <ShieldAlert size={13} aria-hidden="true" />
                {zh ? "软失效此事实" : "Soft-invalidate fact"}
              </>
            )}
          </Button>
        </div>
      </aside>
    );
  }

  if (entity) {
    const meta = ENTITY_META[entity.kind];
    const connected = edges.filter((e) => e.source_id === entity.id || e.target_id === entity.id);
    return (
      <aside className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto rounded-md border border-border-subtle bg-surface p-3.5 lg:w-[340px]">
        <div className="border-b border-border-subtle pb-3">
          <Badge tone={meta.tone}>{bi(meta.label, zh)}</Badge>
          <h3 className="mt-2 text-sm font-semibold text-ink-primary">{bi(entity.name, zh)}</h3>
          <p className="mt-1 text-xs text-ink-secondary">{bi(entity.summary, zh)}</p>
          <p className="mt-1.5 font-mono text-[11px] text-ink-muted">{entity.namespace}</p>
        </div>
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            {zh ? `关联事实边 (${connected.length})` : `Connected edges (${connected.length})`}
          </div>
          {connected.map((item) => {
            const st = isEdgeActiveAsOf(item, asOfIso);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectEdge(item.id)}
                className="flex w-full items-start justify-between gap-2 rounded-sm border border-border-subtle bg-surface-subtle p-2.5 text-left transition-colors hover:bg-surface-muted cursor-pointer"
              >
                <div className="min-w-0">
                  <div className={`text-xs font-medium ${st === "active" ? "text-ink-primary" : "text-ink-muted line-through"}`}>
                    {bi(item.fact, zh)}
                  </div>
                  <div className="mt-1 font-mono text-[10.5px] text-ink-muted">
                    {formatShortDate(item.valid_at)} → {formatShortDate(item.invalid_at)}
                  </div>
                </div>
                <Badge tone={st === "active" ? "success" : "neutral"} pill>
                  {st === "active" ? (zh ? "有效" : "Live") : (zh ? "历史" : "Past")}
                </Badge>
              </button>
            );
          })}
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex w-full shrink-0 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border-default bg-surface p-6 text-center lg:w-[340px]">
      <Sparkles size={18} className="text-ink-muted" aria-hidden="true" />
      <p className="text-xs font-medium text-ink-primary">{zh ? "点击任意实体或事实边" : "Select an entity or fact edge"}</p>
      <p className="text-xs text-ink-muted">
        {zh ? "查看双时态四元组、来源会话与冲突演进对比。" : "Inspect bi-temporal timestamps, source episode & diff."}
      </p>
    </aside>
  );
}
