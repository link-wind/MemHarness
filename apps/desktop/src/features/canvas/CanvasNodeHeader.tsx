import {
  AlertTriangle,
  BookOpen,
  Box,
  Check,
  CheckCircle2,
  Database,
  FileCode2,
  GitBranch,
  HelpCircle,
  Layers,
  Lightbulb,
  Maximize2,
} from "lucide-react";

import type { NodeModel } from "../../api/types";
import { cn } from "../../components/ui";
import { TRANSLATIONS, type Locale } from "../../i18n/translations";
import type {
  NodeApprovalState,
  NodeImpactRole,
  ReplayDiffStatus,
} from "./canvasNodeTheme";

function KindIcon({ kind, isExternal }: { kind: NodeModel["kind"]; isExternal?: boolean }) {
  if (isExternal && kind === "module") {
    return <Database size={11} aria-hidden="true" />;
  }
  switch (kind) {
    case "module":
      return <Layers size={11} aria-hidden="true" />;
    case "artifact":
      return <FileCode2 size={11} aria-hidden="true" />;
    case "reference":
      return <GitBranch size={11} aria-hidden="true" />;
    case "decision":
      return <CheckCircle2 size={11} aria-hidden="true" />;
    case "evidence":
      return <BookOpen size={11} aria-hidden="true" />;
    case "claim":
      return <Lightbulb size={11} aria-hidden="true" />;
    case "question":
      return <HelpCircle size={11} aria-hidden="true" />;
    case "capsule":
      return <Box size={11} aria-hidden="true" />;
  }
}

export interface CanvasNodeHeaderProps {
  node: NodeModel;
  locale: Locale;
  headerClass: string;
  activeRuns: number;
  isCapsule: boolean;
  isExternalService: boolean;
  version?: number;
  replayMode: boolean;
  replayDiffStatus: ReplayDiffStatus;
  impactRole: NodeImpactRole;
  isOverview: boolean;
  isNodeStale: boolean;
  isNodeBlocked: boolean;
  hiddenCaveatCount: number;
  hiddenEvidenceCount: number;
  effectiveApprovalState?: NodeApprovalState;
  caveatCount: number;
  capsuleId?: string;
  onExpandCapsule?: (capsuleId: string) => void;
}

export function CanvasNodeHeader({
  node,
  locale,
  headerClass,
  activeRuns,
  isCapsule,
  isExternalService,
  version,
  replayMode,
  replayDiffStatus,
  impactRole,
  isOverview,
  isNodeStale,
  isNodeBlocked,
  hiddenCaveatCount,
  hiddenEvidenceCount,
  effectiveApprovalState,
  caveatCount,
  capsuleId,
  onExpandCapsule,
}: CanvasNodeHeaderProps) {
  const t = TRANSLATIONS[locale || "zh"];

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px] leading-4",
        headerClass
      )}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5 font-mono font-semibold uppercase tracking-[0.03em]">
        {activeRuns > 0 && (
          <span
            className="rounded-full bg-module-bg px-1.5 text-module-ink"
            title={locale === "zh" ? "运行中" : "Running"}
          >
            ● {activeRuns}
          </span>
        )}
        <KindIcon kind={node.kind} isExternal={isExternalService} />
        <span className="truncate">
          {isCapsule
            ? t.nodeKinds.capsule
            : isExternalService
              ? locale === "zh"
                ? "外部服务"
                : "EXTERNAL"
              : t.nodeKinds[node.kind]}
        </span>
        {isCapsule && version != null && (
          <span className="rounded-full bg-surface/70 px-1.5 normal-case">v{version}</span>
        )}
      </span>

      <div className="flex shrink-0 items-center gap-1">
        {replayMode && replayDiffStatus === "added" && (
          <span className="rounded-[3px] border border-diff-added-border bg-diff-added-bg px-1.5 py-0.5 text-[11px] font-semibold leading-none text-diff-added-ink">
            {locale === "zh" ? "+ 新增" : "+ NEW"}
          </span>
        )}
        {replayMode && replayDiffStatus === "modified" && (
          <span className="rounded-[3px] border border-dashed border-diff-modified-border bg-diff-modified-bg px-1.5 py-0.5 text-[11px] font-semibold leading-none text-diff-modified-ink">
            {locale === "zh" ? "~ 改动" : "~ MOD"}
          </span>
        )}
        {impactRole === "source" && (
          <span className="rounded-[3px] border border-impact-source-border bg-impact-source-bg px-1.5 py-0.5 text-[11px] font-semibold leading-none text-impact-source-ink">
            {locale === "zh" ? "波及源" : "Source"}
          </span>
        )}
        {impactRole === "hit" && (
          <span className="rounded-[3px] border border-impact-hit-border bg-impact-hit-bg px-1.5 py-0.5 text-[11px] font-semibold leading-none text-impact-hit-ink">
            {locale === "zh" ? "受影响" : "Impacted"}
          </span>
        )}
        {!replayMode && node.progress === "planned" && !isOverview && (
          <span className="inline-flex items-center gap-1 rounded-[4px] border border-dashed border-border-interactive bg-surface/90 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-ink-secondary">
            <span className="h-1.5 w-1.5 rounded-full bg-border-interactive" aria-hidden="true" />
            {t.nodeProgress.planned}
          </span>
        )}
        {!replayMode && node.progress === "building" && (
          <span className="inline-flex items-center gap-1 rounded-[4px] border border-module-border bg-surface/95 px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-module-ink">
            <span className="h-1.5 w-1.5 rounded-full bg-module-accent" aria-hidden="true" />
            {t.nodeProgress.building}
          </span>
        )}
        {!replayMode && node.progress === "verified" && !isNodeStale && !isOverview && (
          <span className="inline-flex items-center gap-0.5 rounded-[4px] border border-success-border bg-success-bg px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-success-ink">
            <Check size={10} strokeWidth={2.5} aria-hidden="true" />
            {t.nodeProgress.verified}
          </span>
        )}
        {hiddenCaveatCount > 0 && (
          <span
            title={
              locale === "zh"
                ? `纯净视图已隐藏 ${hiddenCaveatCount} 条约束/冲突依据`
                : `${hiddenCaveatCount} hidden caveat/conflict link(s)`
            }
            className="inline-flex items-center gap-0.5 rounded-[3px] bg-warning-bg px-1.5 py-0.5 text-[0.64rem] font-semibold leading-none text-warning-ink"
          >
            <AlertTriangle size={10} aria-hidden="true" />
            {hiddenCaveatCount}
          </span>
        )}
        {hiddenEvidenceCount > 0 && (
          <span
            title={
              locale === "zh"
                ? `纯净视图已隐藏 ${hiddenEvidenceCount} 个关联证据/参考节点`
                : `${hiddenEvidenceCount} hidden evidence/reference node(s)`
            }
            className="inline-flex items-center gap-0.5 rounded-[3px] bg-surface-muted px-1.5 py-0.5 text-[0.64rem] font-medium leading-none text-ink-secondary"
          >
            <BookOpen size={9} aria-hidden="true" />
            {hiddenEvidenceCount}
          </span>
        )}
        {effectiveApprovalState === "ghost-add" && (
          <span className="rounded-[3px] border border-diff-added-border/60 bg-diff-added-bg px-1.5 py-0.5 text-[0.63rem] font-semibold leading-none text-diff-added-ink">
            {locale === "zh" ? "+ 提案预览" : "+ Proposed"}
          </span>
        )}
        {effectiveApprovalState === "updating" && (
          <span className="rounded-[3px] bg-warning-bg px-1.5 py-0.5 text-[0.63rem] font-semibold leading-none text-warning-ink">
            {locale === "zh" ? "~ 待审批" : "~ Pending"}
          </span>
        )}
        {effectiveApprovalState === "removing" && (
          <span className="rounded-[3px] border border-diff-removed-border/60 bg-diff-removed-bg px-1.5 py-0.5 text-[0.63rem] font-semibold leading-none text-diff-removed-ink">
            {locale === "zh" ? "- 待移除" : "- Removing"}
          </span>
        )}
        {isCapsule && caveatCount > 0 && (
          <span
            title={t.caveatTooltip}
            className="inline-flex items-center gap-0.5 rounded-[3px] bg-warning-bg px-1.5 py-0.5 text-[0.63rem] font-semibold leading-none text-warning-ink"
          >
            <AlertTriangle size={10} aria-hidden="true" />
            {caveatCount}
          </span>
        )}
        {isCapsule && capsuleId && onExpandCapsule && (
          <button
            type="button"
            title={t.expandBtn}
            onClick={(e) => {
              e.stopPropagation();
              onExpandCapsule?.(capsuleId);
            }}
            className="nodrag inline-flex h-5 w-5 items-center justify-center rounded-[3px] text-ink-muted transition-colors hover:bg-surface hover:text-ink-primary cursor-pointer"
          >
            <Maximize2 size={11} aria-hidden="true" />
          </button>
        )}
        {isNodeBlocked && (
          <span className="rounded-[4px] border border-blocked-border bg-blocked-bg px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-blocked-ink">
            {t.nodeProgress.blocked}
          </span>
        )}
        {isNodeStale && (
          <span className="rounded-[4px] border border-danger-border bg-danger-bg px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-danger-ink">
            {t.nodeProgress.stale}
          </span>
        )}
      </div>
    </div>
  );
}
