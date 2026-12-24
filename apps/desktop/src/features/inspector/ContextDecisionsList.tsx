import { Pin } from "lucide-react";

import type {
  CanvasDetailResponse,
  CanvasModel,
  CompileBucketName,
  CompiledContextResponse,
  ExpansionHintModel,
  NodeCompileDecision,
} from "../../api/types";
import { Badge, cn, SegmentedControl } from "../../components/ui";
import type { Locale } from "../../i18n/translations";
import {
  BUCKET_META,
  PLAIN_REASON_LABELS,
  stripCapsulePrefix,
} from "./contextBudgetMeta";
export { ContextConflictsSection } from "./ContextConflictsSection";

export type DecisionFilter = "all" | "included" | "omitted" | "hints";

function capsuleHintTitle(
  hint: ExpansionHintModel,
  detail: CanvasDetailResponse | null,
  canvases: CanvasModel[]
): string {
  const exactNode = detail?.nodes.find((node) => node.id === hint.capsule_node_id);
  const matchingTitle = detail?.nodes.find(
    (node) => node.metadata.capsule_id === hint.capsule_id && stripCapsulePrefix(node.title)
  )?.title;
  const sourceCanvasId = detail?.imported_capsules[hint.capsule_id]?.source_canvas_id;
  const sourceCanvas = canvases.find((canvas) => canvas.id === sourceCanvasId);
  return (
    stripCapsulePrefix(exactNode?.title) ||
    stripCapsulePrefix(matchingTitle) ||
    stripCapsulePrefix(sourceCanvas?.title) ||
    hint.capsule_id
  );
}

export function ContextDecisionsList({
  locale,
  activeResult,
  filter,
  onFilterChange,
  totalEvaluated,
  includedCount,
  omittedCount,
  hintCount,
  filteredDecisions,
  pinnedNodeIds,
  pinningId,
  detail,
  canvases,
  compileQuery,
  onHoverNode,
  onFocusNode,
  onExpandCapsule,
  onTogglePin,
}: {
  locale: Locale;
  activeResult: CompiledContextResponse;
  filter: DecisionFilter;
  onFilterChange: (next: DecisionFilter) => void;
  totalEvaluated: number;
  includedCount: number;
  omittedCount: number;
  hintCount: number;
  filteredDecisions: NodeCompileDecision[];
  pinnedNodeIds: Set<string>;
  pinningId: string | null;
  detail: CanvasDetailResponse | null;
  canvases: CanvasModel[];
  compileQuery: string;
  onHoverNode: (nodeId: string | null) => void;
  onFocusNode: (nodeId: string) => void;
  onExpandCapsule: (capsuleId: string, query: string) => void;
  onTogglePin: (nodeId: string) => void;
}) {
  const zh = locale === "zh";

  return (
    <section className="space-y-2">
      <SegmentedControl<DecisionFilter>
        ariaLabel={zh ? "筛选上下文节点" : "Filter context nodes"}
        size="xs"
        fullWidth
        value={filter}
        onChange={onFilterChange}
        options={[
          { value: "all", label: zh ? `全部 (${totalEvaluated})` : `All (${totalEvaluated})` },
          { value: "included", label: zh ? `发给 AI (${includedCount})` : `Sent (${includedCount})` },
          { value: "omitted", label: zh ? `省略 (${omittedCount})` : `Out (${omittedCount})` },
          { value: "hints", label: zh ? `胶囊 (${hintCount})` : `Capsules (${hintCount})` },
        ]}
      />

      {filter === "hints" ? (
        activeResult.expansion_hints.length === 0 ? (
          <p className="m-0 rounded-md border border-border-subtle bg-surface-subtle px-3 py-4 text-center text-xs text-ink-muted">
            {zh
              ? "当前没有需要额外展开的子画布胶囊。"
              : "No capsules need on-demand expansion for this query."}
          </p>
        ) : (
          <div className="space-y-1.5">
            <p className="m-0 px-0.5 text-[11px] text-ink-muted">
              {zh
                ? "胶囊默认只发摘要以节省空间；点击「展开细节」可查看内部相关节点。"
                : "Capsules send compact summaries by default; expand to inspect matching internal nodes."}
            </p>
            <ul className="m-0 list-none space-y-1.5 p-0">
              {activeResult.expansion_hints.map((h) => (
                <li
                  key={`${h.capsule_id}-${h.capsule_node_id}`}
                  onMouseEnter={() => {
                    if (h.capsule_node_id) onHoverNode(h.capsule_node_id);
                  }}
                  onMouseLeave={() => onHoverNode(null)}
                  className="rounded-md border border-capsule-border bg-capsule-card p-2.5 text-xs transition-colors hover:border-capsule-accent"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-capsule-ink">
                      {capsuleHintTitle(h, detail, canvases)}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      {h.capsule_node_id && (
                        <button
                          type="button"
                          onClick={() => onFocusNode(h.capsule_node_id)}
                          className="text-[11px] font-medium text-accent-link hover:underline cursor-pointer"
                        >
                          {zh ? "定位" : "Focus"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onExpandCapsule(h.capsule_id, compileQuery)}
                        className="text-[11px] font-semibold text-capsule-ink hover:underline cursor-pointer"
                      >
                        {zh ? "展开细节 →" : "Expand →"}
                      </button>
                    </div>
                  </div>
                  <p className="m-0 text-ink-secondary">{h.reason}</p>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : filteredDecisions.length === 0 ? (
        <p className="m-0 rounded-md border border-border-subtle bg-surface-subtle px-3 py-4 text-center text-xs text-ink-muted">
          {filter === "omitted"
            ? zh
              ? "所有画布节点都已放入当前预算，没有遗漏。"
              : "Every canvas node fits in budget — nothing omitted."
            : zh
              ? "当前筛选下暂无节点。"
              : "No nodes match this filter."}
        </p>
      ) : (
        <ul className="m-0 list-none space-y-1.5 p-0">
          {filteredDecisions.map((d) => {
            const reasonText = PLAIN_REASON_LABELS[d.reason]?.[locale] ?? d.reason;
            const bucketMeta = BUCKET_META[d.bucket as CompileBucketName];
            const isPinned = pinnedNodeIds.has(d.node_id) || d.reason === "pinned_floor_protected";
            const cleanTitle = stripCapsulePrefix(d.title) || d.title;
            return (
              <li
                key={d.node_ref}
                onMouseEnter={() => onHoverNode(d.node_id)}
                onMouseLeave={() => onHoverNode(null)}
                className={cn(
                  "flex items-start gap-2 rounded-md border p-2 transition-colors",
                  d.decision === "included"
                    ? "border-border-subtle bg-surface hover:border-accent-link"
                    : "border-dashed border-border-subtle bg-surface-subtle/70 opacity-85 hover:opacity-100"
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    onHoverNode(null);
                    onFocusNode(d.node_id);
                  }}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        bucketMeta?.dotClass ?? "bg-ink-muted"
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate text-xs font-semibold text-ink-primary">
                      {cleanTitle}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <Badge tone={isPinned ? "module" : d.decision === "included" ? "success" : "neutral"}>
                      {isPinned
                        ? zh
                          ? "常驻必发"
                          : "Pinned"
                        : d.decision === "included"
                          ? zh
                            ? "发给 AI"
                            : "Sent"
                          : zh
                            ? "已省略"
                            : "Omitted"}
                    </Badge>
                    <span className="truncate text-ink-muted">{reasonText}</span>
                  </div>
                </button>

                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="mc-tabular font-mono text-[11px] text-ink-muted">
                    {d.tokens} tok
                  </span>
                  <button
                    type="button"
                    disabled={pinningId === d.node_id}
                    aria-pressed={isPinned}
                    aria-label={
                      isPinned
                        ? zh
                          ? `取消常驻 ${cleanTitle}`
                          : `Unpin ${cleanTitle}`
                        : zh
                          ? `常驻保留 ${cleanTitle}`
                          : `Pin ${cleanTitle} to AI context`
                    }
                    title={
                      isPinned
                        ? zh
                          ? "已固定给 AI，点击取消常驻"
                          : "Pinned to AI context — click to unpin"
                        : zh
                          ? "点此固定，下次发给 AI 时优先保留"
                          : "Pin to always include for AI"
                    }
                    onClick={() => onTogglePin(d.node_id)}
                    className={cn(
                      "inline-flex h-6 w-6 items-center justify-center rounded-sm border transition-colors cursor-pointer disabled:opacity-45",
                      isPinned
                        ? "border-accent-link/50 bg-surface-active text-accent-link"
                        : "border-transparent text-ink-muted hover:border-border-default hover:bg-surface-muted hover:text-ink-primary"
                    )}
                  >
                    <Pin size={12} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
