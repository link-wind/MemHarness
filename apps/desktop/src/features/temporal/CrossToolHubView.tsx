import { Check, Copy, FolderTree, Plug, RefreshCw, Terminal } from "lucide-react";
import { useMemo, useState } from "react";

import { Badge, Button, cn } from "../../components/ui";
import { bi, formatTimestamp, TOOL_META } from "./temporalLabels";
import { flattenNamespaces } from "./temporalService";
import type { ConnectedToolStatus, NamespaceNode, TemporalEpisode, TemporalFactEdge } from "./temporalTypes";

interface CrossToolHubViewProps {
  zh: boolean;
  isLive?: boolean;
  syncing?: boolean;
  syncMessage?: string | null;
  onSyncSessions?: () => void;
  tools: ConnectedToolStatus[];
  namespaces: NamespaceNode[];
  episodes: TemporalEpisode[];
  edges: TemporalFactEdge[];
}

export function CrossToolHubView({
  zh,
  isLive = false,
  syncing = false,
  syncMessage = null,
  onSyncSessions,
  tools,
  namespaces,
  episodes,
  edges,
}: CrossToolHubViewProps) {
  const [selectedNs, setSelectedNs] = useState("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedTool, setExpandedTool] = useState<string>("claude_code");

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  const flatNs = useMemo(() => flattenNamespaces(namespaces), [namespaces]);

  const filteredEpisodes = useMemo(
    () =>
      episodes
        .filter((ep) => selectedNs === "all" || ep.namespace === selectedNs || ep.namespace.startsWith(`${selectedNs}/`))
        .sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at)),
    [episodes, selectedNs],
  );

  const countForNs = (path: string) =>
    episodes.filter((ep) => ep.namespace === path || ep.namespace.startsWith(`${path}/`)).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <section className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {tools.map((item) => {
          const meta = TOOL_META[item.tool];
          const isOpen = expandedTool === item.tool;
          return (
            <div
              key={item.tool}
              className={cn(
                "flex flex-col gap-2.5 rounded-md border bg-surface p-3.5 shadow-xs transition-colors",
                isOpen ? "border-module-border" : "border-border-subtle",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-surface-muted font-mono text-[11px] font-bold text-ink-primary">
                      {meta.short}
                    </span>
                    <h3 className="truncate text-sm font-semibold text-ink-primary">{item.display_name}</h3>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-ink-muted">{item.transport}</p>
                </div>
                <Badge tone={item.status === "connected" ? "success" : "warning"} pill>
                  <Plug size={10} aria-hidden="true" />
                  {item.status === "connected" ? (zh ? "已挂载" : "Connected") : (zh ? "待命" : "Idle")}
                </Badge>
              </div>

              <div className="flex items-center justify-between text-xs text-ink-secondary">
                <span className="tabular-nums">
                  {zh ? `${item.episode_count} 条片段` : `${item.episode_count} episodes`}
                </span>
                <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">
                  {item.last_synced_at.slice(5, 16).replace("T", " ")}
                </span>
              </div>

              <div className="flex items-center gap-1.5 rounded-sm border border-border-subtle bg-surface-subtle px-2 py-1.5">
                <Terminal size={12} className="shrink-0 text-ink-muted" aria-hidden="true" />
                <code className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-ink-primary">{item.cli_command}</code>
                <button
                  type="button"
                  aria-label={`${zh ? "复制命令" : "Copy command"} ${item.display_name}`}
                  onClick={() => copyText(`cli-${item.tool}`, item.cli_command)}
                  className="shrink-0 rounded-sm p-1 text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
                >
                  {copiedKey === `cli-${item.tool}` ? <Check size={12} className="text-success-ink" /> : <Copy size={12} />}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <Button size="xs" variant="ghost" onClick={() => setExpandedTool(isOpen ? "" : item.tool)}>
                  {isOpen ? (zh ? "收起 MCP JSON" : "Hide MCP JSON") : (zh ? "查看 MCP JSON" : "View MCP JSON")}
                </Button>
                <Button size="xs" variant="secondary" onClick={() => copyText(`json-${item.tool}`, item.mcp_snippet)}>
                  {copiedKey === `json-${item.tool}` ? <Check size={12} className="text-success-ink" /> : <Copy size={12} />}
                  {copiedKey === `json-${item.tool}` ? (zh ? "已复制" : "Copied") : (zh ? "复制 JSON" : "Copy JSON")}
                </Button>
              </div>

              {isOpen && (
                <pre className="max-h-32 overflow-auto rounded-sm border border-border-subtle bg-surface-subtle p-2 font-mono text-[10px] leading-relaxed text-ink-secondary">
                  {item.mcp_snippet}
                </pre>
              )}
            </div>
          );
        })}
      </section>

      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <aside className="flex w-full shrink-0 flex-col gap-2 rounded-md border border-border-subtle bg-surface p-3 lg:w-[272px]">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
            <FolderTree size={14} className="text-module-ink" aria-hidden="true" />
            {zh ? "OpenViking 命名空间树" : "OpenViking Namespaces"}
          </div>
          <button
            type="button"
            aria-pressed={selectedNs === "all"}
            onClick={() => setSelectedNs("all")}
            className={cn(
              "flex items-center justify-between rounded-sm px-2.5 py-1.5 text-left font-mono text-xs transition-colors cursor-pointer",
              selectedNs === "all" ? "bg-module-bg font-semibold text-module-ink" : "text-ink-secondary hover:bg-surface-muted",
            )}
          >
            <span>mem://*</span>
            <span className="tabular-nums text-[11px]">{episodes.length}</span>
          </button>
          <div className="space-y-1">
            {flatNs.map((node) => {
              const depth = node.path.split("/").length - 3;
              return (
                <button
                  key={node.path}
                  type="button"
                  aria-pressed={selectedNs === node.path}
                  onClick={() => setSelectedNs(node.path)}
                  style={{ paddingLeft: `${10 + Math.max(0, depth) * 14}px` }}
                  className={cn(
                    "flex w-full items-start justify-between gap-2 rounded-sm py-1.5 pr-2.5 text-left transition-colors cursor-pointer",
                    selectedNs === node.path
                      ? "bg-module-bg text-module-ink"
                      : "text-ink-secondary hover:bg-surface-muted hover:text-ink-primary",
                  )}
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[11.5px] font-medium">{bi(node.label, zh)}</div>
                    <div className="truncate text-[10.5px] text-ink-muted">{bi(node.description, zh)}</div>
                  </div>
                  <span className="shrink-0 font-mono text-[10.5px] tabular-nums">{countForNs(node.path)}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto rounded-md border border-border-subtle bg-surface p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-semibold text-ink-primary">
                {zh ? "跨工具记忆片段与冲突审计流" : "Cross-Tool Episode & Conflict Audit Stream"}
              </h3>
              <Badge tone="neutral" pill>{selectedNs === "all" ? "mem://*" : selectedNs}</Badge>
              {syncMessage && <Badge tone="success" pill>{syncMessage}</Badge>}
            </div>
            {onSyncSessions && (
              <Button size="xs" variant="secondary" disabled={!isLive || syncing} onClick={onSyncSessions}>
                <RefreshCw size={12} className={syncing ? "animate-spin" : undefined} aria-hidden="true" />
                {syncing
                  ? (zh ? "同步中…" : "Syncing…")
                  : (zh ? "同步本机 CLI 会话" : "Sync CLI Sessions")}
              </Button>
            )}
          </div>
          <div className="space-y-2.5">
            {filteredEpisodes.map((ep) => {
              const meta = TOOL_META[ep.source_tool];
              const relatedEdges = edges.filter((e) => ep.edge_ids.includes(e.id));
              return (
                <article key={ep.id} className="space-y-2 rounded-sm border border-border-subtle bg-surface-subtle p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      <Badge tone="neutral">{ep.namespace}</Badge>
                      {ep.conflict_resolved && (
                        <Badge tone="warning" pill>{zh ? "冲突已消解" : "Conflict resolved"}</Badge>
                      )}
                    </div>
                    <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">{formatTimestamp(ep.recorded_at)}</span>
                  </div>
                  <p className="text-xs font-medium text-ink-primary">{bi(ep.summary, zh)}</p>
                  <p className="border-l-2 border-border-default pl-2.5 text-xs text-ink-secondary">{bi(ep.verbatim, zh)}</p>
                  {relatedEdges.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {relatedEdges.map((edge) => (
                        <Badge key={edge.id} tone={edge.invalid_at ? "danger" : "artifact"}>
                          <span className={edge.invalid_at ? "line-through" : undefined}>{bi(edge.fact, zh)}</span>
                        </Badge>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
