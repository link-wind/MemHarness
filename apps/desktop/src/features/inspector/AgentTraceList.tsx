import { useState } from "react";

import type { AgentTraceToolCall, NodeKind, NodeModel } from "../../api/types";
import type { Locale } from "../../i18n/translations";
import { AgentTraceToolRow, describeToolCall } from "./AgentTraceStepRow";

export { describeToolCall };

export interface TraceStepView {
  step: number;
  compiled_tokens: number;
  assistant_content?: string;
  tool_calls: AgentTraceToolCall[];
}

export interface CanvasChangeSummary {
  nodes: Array<{ id?: string; title: string; kind: NodeKind; mode: "add" | "update" }>;
  archived: Array<{ id: string; title: string }>;
  edges: Array<{ src: string; dst: string; relation: string }>;
  artifacts: Array<{ nodeId: string; nodeTitle: string; title: string; type: string; uri?: string }>;
  canvases: Array<{ id?: string; title: string }>;
  total: number;
}

export function extractCanvasChanges(
  steps: TraceStepView[],
  nodes: NodeModel[]
): CanvasChangeSummary {
  const nodeTitleById = new Map(nodes.map((n) => [n.id, n.title]));
  const nodeByTitle = new Map(nodes.map((n) => [n.title, n]));
  const out: CanvasChangeSummary = {
    nodes: [],
    archived: [],
    edges: [],
    artifacts: [],
    canvases: [],
    total: 0,
  };
  const seenNodeKeys = new Set<string>();

  for (const st of steps) {
    for (const tc of st.tool_calls) {
      if (!tc.ok || tc.status === "running") continue;
      const args = tc.args || {};
      const summary = tc.summary || {};

      if (tc.name === "mutate_graph") {
        const upserts = Array.isArray(args.upsert_nodes)
          ? (args.upsert_nodes as Array<Record<string, unknown>>)
          : [];
        const createdIds = new Set(
          Array.isArray(summary.created_node_ids) ? summary.created_node_ids.map(String) : []
        );
        const updatedIds = new Set(
          Array.isArray(summary.updated_node_ids) ? summary.updated_node_ids.map(String) : []
        );
        const tempTitles = new Map<string, string>();

        for (const item of upserts) {
          const title = String(item.title ?? "");
          const kind = (typeof item.kind === "string" ? item.kind : "module") as NodeKind;
          const explicitId = typeof item.node_id === "string" ? item.node_id : undefined;
          const matched = explicitId ? nodes.find((n) => n.id === explicitId) : nodeByTitle.get(title);
          const id = explicitId || matched?.id;
          if (typeof item.temp_id === "string") {
            tempTitles.set(item.temp_id, title);
            tempTitles.set(item.temp_id.replace(/^\$/, ""), title);
          }
          const key = id || `${kind}:${title}`;
          if (!seenNodeKeys.has(key)) {
            seenNodeKeys.add(key);
            const mode: "add" | "update" =
              id && updatedIds.has(id)
                ? "update"
                : id && createdIds.has(id)
                  ? "add"
                  : explicitId
                    ? "update"
                    : "add";
            out.nodes.push({ id, title, kind, mode });
          }
        }

        const archiveIds = Array.isArray(summary.archived_node_ids)
          ? summary.archived_node_ids.map(String)
          : Array.isArray(args.archive_node_ids)
            ? args.archive_node_ids.map(String)
            : [];
        for (const aid of archiveIds) {
          out.archived.push({ id: aid, title: nodeTitleById.get(aid) || aid });
        }

        const edges = Array.isArray(args.link_edges)
          ? (args.link_edges as Array<Record<string, unknown>>)
          : [];
        for (const e of edges) {
          const resolveEnd = (raw: unknown) => {
            const s = String(raw ?? "").trim();
            if (tempTitles.has(s)) return tempTitles.get(s)!;
            if (tempTitles.has(`$${s}`)) return tempTitles.get(`$${s}`)!;
            const bare = s.includes(":") ? s.split(":")[1] : s;
            return nodeTitleById.get(bare) || bare;
          };
          out.edges.push({
            src: resolveEnd(e.src),
            dst: resolveEnd(e.dst),
            relation: String(e.relation ?? "cites"),
          });
        }
      } else if (tc.name === "attach_artifact") {
        const nodeId = String(summary.node_id ?? args.node_id ?? "");
        const att = (summary.attachment as Record<string, unknown> | undefined) || {};
        out.artifacts.push({
          nodeId,
          nodeTitle: nodeTitleById.get(nodeId) || nodeId,
          title: String(att.title ?? args.title ?? args.filename ?? "Artifact"),
          type: String(att.type ?? args.type ?? "doc"),
          uri: typeof att.uri === "string" ? att.uri : typeof args.uri === "string" ? args.uri : undefined,
        });
      } else if (tc.name === "upsert_node") {
        const id =
          typeof summary.node_id === "string"
            ? summary.node_id
            : typeof args.node_id === "string"
              ? args.node_id
              : undefined;
        const title = String(args.title ?? "");
        const kind = (typeof args.kind === "string" ? args.kind : "module") as NodeKind;
        out.nodes.push({ id, title, kind, mode: args.node_id ? "update" : "add" });
      } else if (tc.name === "create_canvas") {
        out.canvases.push({
          id: typeof summary.canvas_id === "string" ? summary.canvas_id : undefined,
          title: String(summary.title ?? args.title ?? "New Canvas"),
        });
      } else if (tc.name === "pack_canvas") {
        out.canvases.push({
          id: typeof summary.capsule_id === "string" ? summary.capsule_id : undefined,
          title: `Capsule · ${String(args.canvas_id ?? "")}`,
        });
      }
    }
  }

  out.total =
    out.nodes.length +
    out.archived.length +
    out.edges.length +
    out.artifacts.length +
    out.canvases.length;
  return out;
}

export function AgentProcessView({
  steps,
  nodes,
  locale,
  costMeta,
  onFocusTool,
}: {
  steps: TraceStepView[];
  nodes: NodeModel[];
  locale: Locale;
  costMeta?: {
    steps: number;
    tokens: number;
    costUsd: number;
    terminatedReason?: string;
  };
  onFocusTool: (args: Record<string, unknown>, toolName: string) => void;
}) {
  const nodeTitleById = new Map(nodes.map((n) => [n.id, n.title]));
  const [expandedCalls, setExpandedCalls] = useState<Record<string, boolean>>({});
  const [copiedCallKey, setCopiedCallKey] = useState<string | null>(null);

  const handleCopyArgs = async (callKey: string, serialized: string) => {
    try {
      await navigator.clipboard.writeText(serialized);
      setCopiedCallKey(callKey);
      window.setTimeout(() => setCopiedCallKey((cur) => (cur === callKey ? null : cur)), 1500);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div className="space-y-3">
      {steps.length === 0 ? (
        <div className="rounded-md border border-dashed border-border-default bg-surface-subtle px-4 py-6 text-center text-xs text-ink-muted">
          {locale === "zh" ? "暂无执行步骤记录。" : "No tool steps recorded."}
        </div>
      ) : (
        <ol className="m-0 list-none space-y-3 p-0">
          {steps.map((st) => (
            <li key={st.step} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span className="font-semibold text-ink-secondary">Step {st.step}</span>
                {st.compiled_tokens > 0 && (
                  <span className="mc-tabular font-mono">{st.compiled_tokens}t</span>
                )}
              </div>

              {st.assistant_content && st.tool_calls.length > 0 && (
                <p className="m-0 rounded-sm bg-surface-subtle px-2.5 py-1.5 text-xs leading-relaxed text-ink-secondary">
                  {st.assistant_content.trim()}
                </p>
              )}

              <div className="space-y-1">
                {st.tool_calls.map((tc, idx) => {
                  const callKey = `${st.step}:${tc.call_id || tc.name}-${idx}`;
                  return (
                    <AgentTraceToolRow
                      key={callKey}
                      callKey={callKey}
                      toolCall={tc}
                      nodeTitleById={nodeTitleById}
                      locale={locale}
                      expanded={Boolean(expandedCalls[callKey])}
                      copied={copiedCallKey === callKey}
                      onToggleExpand={() =>
                        setExpandedCalls((prev) => ({ ...prev, [callKey]: !prev[callKey] }))
                      }
                      onCopyArgs={(serialized) => void handleCopyArgs(callKey, serialized)}
                      onFocusTool={onFocusTool}
                    />
                  );
                })}
              </div>
            </li>
          ))}
        </ol>
      )}

      {costMeta && (
        <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-3 text-xs text-ink-muted">
          <span className="mc-tabular font-mono">
            {costMeta.steps} steps · {(costMeta.tokens / 1000).toFixed(1)}k tok
          </span>
        </div>
      )}
    </div>
  );
}
