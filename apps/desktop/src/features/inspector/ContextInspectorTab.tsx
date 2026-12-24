import { AlertTriangle, ArrowLeft, Eye, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { CompositionFinding } from "../../api/types";
import { Disclosure, IconButton } from "../../components/ui";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useInspectorStore } from "../../stores/useInspectorStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import {
  ContextBudgetBreakdownDisclosure,
  ContextBudgetSummary,
  ContextQueryControls,
} from "./ContextBudgetSection";
import {
  ContextConflictsSection,
  ContextDecisionsList,
  type DecisionFilter,
} from "./ContextDecisionsList";

export function ContextInspectorTab() {
  const locale = useWorkspaceStore((s) => s.locale);
  const canvases = useWorkspaceStore((s) => s.canvases);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const detail = useCanvasStore((s) => s.detail);
  const activeCanvasId = useCanvasStore((s) => s.activeCanvasId);
  const focusCanvasNode = useCanvasStore((s) => s.focusCanvasNode);
  const setHoveredNodeId = useCanvasStore((s) => s.setHoveredNodeId);
  const toggleNodePinToContext = useCanvasStore((s) => s.toggleNodePinToContext);
  const expandCapsule = useCanvasStore((s) => s.expandCapsule);
  const clearActiveCompileHighlight = useCanvasStore((s) => s.clearActiveCompileHighlight);

  const compileQuery = useInspectorStore((s) => s.compileQuery);
  const compileBudget = useInspectorStore((s) => s.compileBudget);
  const compileLoading = useInspectorStore((s) => s.compileLoading);
  const compileError = useInspectorStore((s) => s.compileError);
  const compileResult = useInspectorStore((s) => s.compileResult);
  const compileCanvasId = useInspectorStore((s) => s.compileCanvasId);
  const compileWorkingRev = useInspectorStore((s) => s.compileWorkingRev);
  const l3ReviewLoading = useInspectorStore((s) => s.l3ReviewLoading);
  const l3Findings = useInspectorStore((s) => s.l3Findings);

  const setCompileQuery = useInspectorStore((s) => s.setCompileQuery);
  const setCompileBudget = useInspectorStore((s) => s.setCompileBudget);
  const runContextCompile = useInspectorStore((s) => s.runContextCompile);
  const runSemanticCompositionReview = useInspectorStore((s) => s.runSemanticCompositionReview);
  const setRightPanelMode = useInspectorStore((s) => s.setRightPanelMode);

  const zh = locale === "zh";
  const [filter, setFilter] = useState<DecisionFilter>("all");
  const [pinningId, setPinningId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      clearActiveCompileHighlight();
      setHoveredNodeId(null);
    };
  }, [clearActiveCompileHighlight, setHoveredNodeId]);

  useEffect(() => {
    if (!activeCanvasId || !detail) return;
    if (compileCanvasId !== activeCanvasId && !compileLoading) {
      void runContextCompile();
    }
  }, [activeCanvasId, detail, compileCanvasId, compileLoading, runContextCompile]);

  const activeResult =
    compileResult && compileCanvasId === activeCanvasId ? compileResult : null;
  const report = activeResult?.report ?? null;

  const isStalePreview =
    Boolean(activeResult && detail) &&
    compileWorkingRev !== null &&
    detail!.canvas.working_rev !== compileWorkingRev;

  const pinnedNodeIds = useMemo(() => {
    const set = new Set<string>();
    for (const vs of detail?.view_states ?? []) {
      if (vs.pinned_to_context) set.add(vs.node_id);
    }
    return set;
  }, [detail?.view_states]);

  const mountedCapsuleCount = useMemo(
    () =>
      (detail?.nodes ?? []).filter((n) => n.status === "active" && n.kind === "capsule").length,
    [detail]
  );

  const allCompositionFindings: CompositionFinding[] = useMemo(() => {
    const base = report?.composition_findings ?? [];
    if (!l3Findings.length) return base;
    return [...base, ...l3Findings];
  }, [report, l3Findings]);

  const includedCount = activeResult?.included_refs.length ?? 0;
  const omittedCount = activeResult?.omitted_refs.length ?? 0;
  const totalEvaluated = includedCount + omittedCount;
  const hintCount = activeResult?.expansion_hints.length ?? 0;
  const budgetTotal = activeResult?.token_budget ?? compileBudget;

  const filteredDecisions = useMemo(() => {
    const list = report?.node_decisions ?? [];
    if (filter === "included") return list.filter((d) => d.decision === "included");
    if (filter === "omitted") return list.filter((d) => d.decision === "omitted");
    return list;
  }, [report, filter]);

  const handlePresetBudget = (preset: number) => {
    setCompileBudget(preset);
    if (activeCanvasId) {
      void runContextCompile({ useCache: true });
    }
  };

  const handleTogglePin = async (nodeId: string) => {
    setPinningId(nodeId);
    try {
      await toggleNodePinToContext(nodeId);
      await runContextCompile({ useCache: false });
    } finally {
      setPinningId(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setRightPanelMode("agent")}
            className="inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
          >
            <ArrowLeft size={13} aria-hidden="true" />
            <span>Agent</span>
          </button>
          <span className="text-border-default" aria-hidden="true">/</span>
          <Eye size={14} className="shrink-0 text-accent-link" aria-hidden="true" />
          <h2 className="m-0 truncate text-[13.5px] font-semibold text-ink-primary">
            {zh ? "AI 上下文预览" : "AI Context Preview"}
          </h2>
        </div>
        <IconButton
          size="xs"
          aria-label={zh ? "关闭 AI 上下文预览" : "Close AI context preview"}
          onClick={() => setRightPanelMode("auto")}
        >
          <X size={14} aria-hidden="true" />
        </IconButton>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        {isStalePreview && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-md border border-warning-border bg-warning-bg px-2.5 py-2 text-xs text-warning-ink"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <AlertTriangle size={13} aria-hidden="true" />
              {zh
                ? `画布已更新至 rev ${detail?.canvas.working_rev}，预览已过期`
                : `Canvas updated to rev ${detail?.canvas.working_rev}; preview is stale`}
            </span>
            <button
              type="button"
              onClick={() => void runContextCompile({ useCache: false })}
              className="shrink-0 font-semibold underline cursor-pointer"
            >
              {zh ? "刷新预览" : "Refresh"}
            </button>
          </div>
        )}

        <ContextBudgetSummary
          locale={locale}
          activeResult={activeResult}
          report={report}
          includedCount={includedCount}
          omittedCount={omittedCount}
          totalEvaluated={totalEvaluated}
          hintCount={hintCount}
          budgetTotal={budgetTotal}
          onCopySuccess={() =>
            pushToast(
              zh ? "已复制精简上下文，可直接粘贴给外部 AI" : "Copied AI context brief to clipboard",
              "success"
            )
          }
          onCopyError={() => pushToast(zh ? "复制失败" : "Copy failed", "error")}
        />

        <ContextQueryControls
          locale={locale}
          compileQuery={compileQuery}
          compileBudget={compileBudget}
          compileLoading={compileLoading}
          compileError={compileError}
          activeCanvasId={activeCanvasId}
          onQueryChange={setCompileQuery}
          onRunCompile={(opts) => void runContextCompile(opts)}
          onPresetBudget={handlePresetBudget}
        />

        <ContextConflictsSection
          locale={locale}
          findings={allCompositionFindings}
          mountedCapsuleCount={mountedCapsuleCount}
          l3ReviewLoading={l3ReviewLoading}
          onRunReview={() => void runSemanticCompositionReview()}
          onHoverNode={setHoveredNodeId}
          onFocusNode={focusCanvasNode}
        />

        {activeResult && (
          <ContextDecisionsList
            locale={locale}
            activeResult={activeResult}
            filter={filter}
            onFilterChange={setFilter}
            totalEvaluated={totalEvaluated}
            includedCount={includedCount}
            omittedCount={omittedCount}
            hintCount={hintCount}
            filteredDecisions={filteredDecisions}
            pinnedNodeIds={pinnedNodeIds}
            pinningId={pinningId}
            detail={detail}
            canvases={canvases}
            compileQuery={compileQuery}
            onHoverNode={setHoveredNodeId}
            onFocusNode={focusCanvasNode}
            onExpandCapsule={(capsuleId, query) => void expandCapsule(capsuleId, query)}
            onTogglePin={(nodeId) => void handleTogglePin(nodeId)}
          />
        )}

        {activeResult && (
          <div className="space-y-2 border-t border-border-subtle pt-2">
            <Disclosure
              className="rounded-md border border-border-subtle bg-surface-subtle px-2.5 py-2"
              summary={zh ? "查看发给 AI 的完整文本" : "View raw prompt sent to AI"}
              summaryClassName="text-xs font-medium text-ink-secondary hover:text-ink-primary"
              contentClassName="mt-2"
            >
              <pre className="m-0 max-h-60 overflow-auto rounded-sm border border-border-subtle bg-surface p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-secondary">
                {activeResult.text || (zh ? "(空上下文)" : "(empty context)")}
              </pre>
            </Disclosure>

            <ContextBudgetBreakdownDisclosure
              locale={locale}
              report={report}
              compileBudget={compileBudget}
              compileLoading={compileLoading}
              onBudgetChange={setCompileBudget}
              onApplyBudget={() => void runContextCompile({ useCache: false })}
            />
          </div>
        )}
      </div>
    </div>
  );
}
