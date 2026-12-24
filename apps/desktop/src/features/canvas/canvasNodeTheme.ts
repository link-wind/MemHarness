import type { ReactFlowState } from "@xyflow/react";

import type { CapsuleModel, CapsulePreviewData, NodeKind, NodeModel } from "../../api/types";
import { cn } from "../../components/ui";
import type { Locale } from "../../i18n/translations";

export type NodeImpactRole = "none" | "source" | "hit" | "dimmed";
export type NodeCompileState = "included" | "omitted" | "hint";
export type ReplayDiffStatus = "existing" | "added" | "modified";
export type NodeApprovalState = "ghost-add" | "updating" | "removing";

export interface CanvasFlowNodeData extends Record<string, unknown> {
  node: NodeModel;
  capsule?: CapsuleModel;
  capsulePreview?: CapsulePreviewData;
  isCapsuleUnfolded?: boolean;
  onToggleUnfoldCapsule?: (nodeId: string) => void;
  onOpenCapsuleChildNode?: (sourceCanvasId: string, childNodeId: string) => void;
  onOpenCapsule?: (sourceCanvasId: string) => void;
  capsuleSourceTitle?: string;
  isApprovalTarget?: boolean;
  approvalState?: NodeApprovalState;
  impactRole?: NodeImpactRole;
  compileState?: NodeCompileState;
  isStale?: boolean;
  isLinkSource?: boolean;
  isLinkTarget?: boolean;
  isMultiSelected?: boolean;
  isPinnedToContext?: boolean;
  replayMode?: boolean;
  replayDiffStatus?: ReplayDiffStatus;
  highlightExtensionPoints?: boolean;
  dimPlannedNodes?: boolean;
  hiddenEvidenceCount?: number;
  hiddenCaveatCount?: number;
  locale: Locale;
  resolveArtifactUrl?: (uri: string) => string;
  onExpandCapsule?: (capsuleId: string) => void;
  onOpenSourceRef?: (sourceRef: string) => void;
  onInspectNode?: (nodeId: string) => void;
  onStartLinkFromNode?: (nodeId: string) => void;
  onAskAgentAboutNode?: (title: string, nodeId: string) => void;
  onTraceImpactNode?: (nodeId: string) => void;
  onTogglePinNode?: (nodeId: string) => void;
  onArchiveNode?: (nodeId: string) => void;
  onDropFileOnNode?: (nodeId: string, file: File) => void;
}

export type ZoomLod = "full" | "compact" | "overview";

export const selectZoomLod = (s: ReactFlowState): ZoomLod =>
  s.transform[2] < 0.6 ? "overview" : s.transform[2] < 0.85 ? "compact" : "full";

export interface KindCardTheme {
  card: string;
  header: string;
  accentLeft: string;
  hoverBorder: string;
}

export const KIND_CARD_THEME: Record<NodeKind, KindCardTheme> = {
  module: {
    card: "bg-module-card border-module-border",
    header: "bg-module-bg border-module-border/70 text-module-ink",
    accentLeft: "border-l-module-accent",
    hoverBorder: "hover:border-module-accent",
  },
  capsule: {
    card: "bg-capsule-card border-capsule-border",
    header: "bg-capsule-bg border-capsule-border/80 text-capsule-ink",
    accentLeft: "border-l-capsule-accent",
    hoverBorder: "hover:border-capsule-accent",
  },
  artifact: {
    card: "bg-artifact-card border-artifact-border",
    header: "bg-artifact-bg border-artifact-border/70 text-artifact-ink",
    accentLeft: "border-l-artifact-accent",
    hoverBorder: "hover:border-artifact-accent",
  },
  decision: {
    card: "bg-decision-card border-decision-border",
    header: "bg-decision-bg border-decision-border/70 text-decision-ink",
    accentLeft: "border-l-decision-accent",
    hoverBorder: "hover:border-decision-accent",
  },
  evidence: {
    card: "bg-evidence-card border-evidence-border",
    header: "bg-evidence-bg border-evidence-border/70 text-evidence-ink",
    accentLeft: "border-l-evidence-accent",
    hoverBorder: "hover:border-evidence-accent",
  },
  claim: {
    card: "bg-claim-card border-claim-border",
    header: "bg-claim-bg border-claim-border/70 text-claim-ink",
    accentLeft: "border-l-claim-accent",
    hoverBorder: "hover:border-claim-accent",
  },
  question: {
    card: "bg-question-card border-question-border",
    header: "bg-question-bg border-question-border/70 text-question-ink",
    accentLeft: "border-l-question-accent",
    hoverBorder: "hover:border-question-accent",
  },
  reference: {
    card: "bg-reference-card border-reference-border",
    header: "bg-reference-bg border-reference-border/70 text-reference-ink",
    accentLeft: "border-l-reference-accent",
    hoverBorder: "hover:border-reference-accent",
  },
};

export interface CardSurfaceParams {
  kindTheme: KindCardTheme;
  impactRole: NodeImpactRole;
  isImpactDimmed: boolean;
  replayMode: boolean;
  replayDiffStatus: ReplayDiffStatus;
  dragOver: boolean;
  isApprovalTarget: boolean;
  isLinkSource?: boolean;
  isBuildingFocus: boolean;
  isNodeStale: boolean;
  isNodeBlocked: boolean;
  isAnnotation: boolean;
  isCapsule: boolean;
  isPlannedDimmed: boolean;
}

export function getCardSurfaceClass({
  kindTheme,
  impactRole,
  isImpactDimmed,
  replayMode,
  replayDiffStatus,
  dragOver,
  isApprovalTarget,
  isLinkSource,
  isBuildingFocus,
  isNodeStale,
  isNodeBlocked,
  isAnnotation,
  isCapsule,
  isPlannedDimmed,
}: CardSurfaceParams): string {
  if (impactRole === "source") {
    return "bg-impact-source-bg/70 border-2 border-impact-source-border shadow-ring-impact-source";
  }
  if (impactRole === "hit") {
    return "bg-impact-hit-bg/70 border-2 border-impact-hit-border shadow-ring-impact-hit";
  }
  if (isImpactDimmed) {
    return "bg-surface-subtle border-border-subtle shadow-none";
  }
  if (replayMode && replayDiffStatus === "added") {
    return cn(kindTheme.card, "border-2 border-diff-added-border shadow-ring-diff-added");
  }
  if (replayMode && replayDiffStatus === "modified") {
    return cn(kindTheme.card, "border-2 border-dashed border-diff-modified-border shadow-ring-diff-modified");
  }
  if (!replayMode && dragOver) {
    return "bg-surface-active border-accent-link shadow-ring-drag";
  }
  if (!replayMode && isApprovalTarget) {
    return "bg-warning-bg border-warning-accent border-dashed shadow-ring-warning";
  }
  if (!replayMode && isLinkSource) {
    return cn(kindTheme.card, "border-accent-primary shadow-ring-link");
  }
  if (!replayMode && isBuildingFocus) {
    return cn(kindTheme.card, "border-[1.5px] border-module-accent shadow-ring-focus");
  }
  if (!replayMode && isNodeStale && !isAnnotation) {
    return cn(kindTheme.card, "border-danger-accent/80 shadow-xs hover:shadow-sm");
  }
  if (!replayMode && isNodeBlocked && !isAnnotation) {
    return cn(kindTheme.card, "border-blocked-accent/80 shadow-xs hover:shadow-sm");
  }
  if (isCapsule) {
    return cn(
      kindTheme.card,
      kindTheme.hoverBorder,
      "shadow-[0_3px_0_0_var(--color-capsule-bg),0_4px_0_0_var(--color-capsule-border)] hover:shadow-sm"
    );
  }
  if (isPlannedDimmed) {
    return cn(kindTheme.card, "border-dashed shadow-none", kindTheme.hoverBorder);
  }
  return cn(kindTheme.card, "shadow-xs hover:shadow-sm", kindTheme.hoverBorder);
}
