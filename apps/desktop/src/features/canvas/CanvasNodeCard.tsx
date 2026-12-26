import { Handle, Position, useStore, type NodeProps } from "@xyflow/react";
import { Plug } from "lucide-react";
import { memo, useState } from "react";

import { cn } from "../../components/ui";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { CanvasNodeAgentStrip } from "./CanvasNodeAgentStrip";
import { CanvasNodeBody } from "./CanvasNodeBody";
import { CanvasNodeHeader } from "./CanvasNodeHeader";
import {
  getCardSurfaceClass,
  KIND_CARD_THEME,
  selectZoomLod,
  type CanvasFlowNodeData,
  type NodeApprovalState,
} from "./canvasNodeTheme";
import { CanvasNodeToolbar } from "./CanvasNodeToolbar";
import { CAPSULE_ZONE_THEME } from "./capsuleTheme";
import { getNodeZone } from "./layout";
import { useNodeAgentActivities } from "./nodeAgentPresence";

export type {
  CanvasFlowNodeData,
  NodeApprovalState,
  NodeCompileState,
  NodeImpactRole,
  ReplayDiffStatus,
} from "./canvasNodeTheme";

export const CanvasNodeCard = memo(function CanvasNodeCard({ data, selected, dragging }: NodeProps) {
  const zoomLod = useStore(selectZoomLod);
  const {
    node,
    capsule,
    capsuleSourceTitle,
    capsulePreview,
    isCapsuleUnfolded,
    onToggleUnfoldCapsule,
    onOpenCapsuleChildNode,
    onOpenCapsule,
    isApprovalTarget = false,
    approvalState,
    impactRole = "none",
    compileState,
    isStale = false,
    isLinkSource,
    isLinkTarget,
    isMultiSelected = false,
    isPinnedToContext = false,
    replayMode = false,
    replayDiffStatus = "existing",
    highlightExtensionPoints = true,
    dimPlannedNodes = true,
    hiddenEvidenceCount = 0,
    hiddenCaveatCount = 0,
    locale,
    resolveArtifactUrl,
    onExpandCapsule,
    onInspectNode,
    onStartLinkFromNode,
    onTraceImpactNode,
    onTogglePinNode,
    onArchiveNode,
    onDropFileOnNode,
  } = data as CanvasFlowNodeData;

  const agentActivities = useNodeAgentActivities(node.canvas_id, node.id, locale === "zh");
  const activeRuns = agentActivities.filter((a) => a.state === "running" || a.state === "needs_you").length;
  const hasNeedsYou = agentActivities.some((a) => a.state === "needs_you");
  const hasRunning = agentActivities.some((a) => a.state === "running");
  const isHoverLinked = useCanvasStore((s) => s.hoveredNodeId === node.id);
  const [dragOver, setDragOver] = useState(false);

  const caveatCount = capsule ? capsule.system_caveat_refs.length : 0;
  const capsuleId =
    capsule?.id ||
    (typeof node.metadata.capsule_id === "string" ? node.metadata.capsule_id : undefined);
  const zone = getNodeZone(node);
  const isCapsule = node.kind === "capsule";
  const zoneTheme = isCapsule && zone ? CAPSULE_ZONE_THEME[zone] : undefined;
  const sourceId = capsulePreview?.source_canvas_id ?? capsule?.source_canvas_id;
  const version = capsulePreview?.source_version ?? capsule?.source_version;
  const preview = isCapsule && !isCapsuleUnfolded && !replayMode && capsulePreview?.nodes.length
    ? capsulePreview : undefined;
  const constraints = isCapsule && !replayMode ? capsule?.contract.constraints
    ?.filter((item) => item.severity !== "soft")
    .map((item) => item.statement?.trim() || (item.key && item.value != null ? `${item.key}=${item.value}` : ""))
    .filter(Boolean).slice(0, 2) : undefined;
  const isAnnotation = node.kind === "evidence" || node.kind === "reference";
  const isExternalService = zone === "external" && node.kind === "module";

  const extensionPointRaw = node.metadata?.extension_point;
  const hasExtensionPoint = Boolean(extensionPointRaw);
  const extensionPointLabel =
    typeof extensionPointRaw === "string" && extensionPointRaw.trim()
      ? extensionPointRaw.trim()
      : locale === "zh"
        ? "扩展点"
        : "Ext Point";

  const isPlannedDimmed =
    dimPlannedNodes &&
    node.progress === "planned" &&
    impactRole === "none" &&
    !selected &&
    (!replayMode || replayDiffStatus === "existing");
  const isBuildingFocus =
    !replayMode &&
    node.progress === "building" &&
    impactRole === "none" &&
    !selected &&
    !isStale &&
    !isApprovalTarget;

  const attachments = node.attachments ?? [];
  const imageAtt = attachments.find((a) => a.type === "image");
  const htmlAtt = attachments.find((a) => a.type === "html");
  const codeAtt = attachments.find((a) => a.type === "code_ref");
  const repoAtt = attachments.find((a) => a.type === "repo" || a.type === "url");
  const displayTitle = isCapsule ? node.title.replace(/^\[Capsule\]\s*/i, "") : node.title;
  const displayContent = isCapsule ? node.content.replace(/^Purpose:\s*/i, "") : node.content;
  const isNodeStale = isStale || node.progress === "stale";
  const isNodeBlocked = !isNodeStale && node.progress === "blocked";

  const isImpactDimmed = impactRole === "dimmed";
  const isOverview = zoomLod === "overview";
  const isCompact = zoomLod === "compact";
  const kindTheme = KIND_CARD_THEME[node.kind] ?? KIND_CARD_THEME.module;

  const cardSurfaceClass = getCardSurfaceClass({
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
  });

  const effectiveApprovalState: NodeApprovalState | undefined =
    !replayMode
      ? approvalState ?? (isApprovalTarget ? "updating" : undefined)
      : undefined;
  const isGhostPreview = effectiveApprovalState === "ghost-add";

  const showNodeToolbar = Boolean(
    selected &&
      !dragging &&
      !replayMode &&
      !isGhostPreview &&
      !isMultiSelected &&
      !isLinkSource &&
      !isLinkTarget &&
      (onStartLinkFromNode || onTraceImpactNode || onArchiveNode)
  );

  const headerClass = isImpactDimmed
    ? "border-border-subtle bg-surface-muted/70 text-ink-muted"
    : zoneTheme?.header ?? kindTheme.header;

  return (
    <div
      onDragOver={(e) => {
        if (!replayMode && onDropFileOnNode && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        const file = e.dataTransfer.files?.[0];
        if (!replayMode && file && onDropFileOnNode) {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(false);
          onDropFileOnNode(node.id, file);
        }
      }}
      data-selected={selected ? "true" : undefined}
      data-hover-linked={isHoverLinked ? "true" : undefined}
      data-compile-state={compileState}
      data-approval-state={effectiveApprovalState}
      data-agent-state={hasNeedsYou ? "needs_you" : hasRunning ? "running" : undefined}
      className={cn(
        "mc-node group relative rounded-md border text-ink-primary transition-[border-color,box-shadow,background-color] duration-150",
        preview ? "w-[328px]" : isCapsule || imageAtt ? "w-[292px]" : "w-[264px]",
        cardSurfaceClass,
        !replayMode && hasNeedsYou && "border-warning-border ring-2 ring-warning-border/45",
        !replayMode && !hasNeedsYou && hasRunning && "border-module-border ring-2 ring-module-accent/30",
        zoneTheme && "border-l-[3px]",
        zoneTheme?.accentLeft,
        isAnnotation && "border-l-[3px]",
        isAnnotation &&
          (isNodeStale
            ? "border-l-danger-accent"
            : isNodeBlocked
              ? "border-l-blocked-accent"
              : kindTheme.accentLeft),
        !replayMode && isLinkTarget && "cursor-crosshair hover:border-accent-link"
      )}
    >
      <CanvasNodeToolbar
        node={node}
        locale={locale}
        isVisible={showNodeToolbar}
        isPinnedToContext={isPinnedToContext}
        onStartLinkFromNode={onStartLinkFromNode}
        onTraceImpactNode={onTraceImpactNode}
        onTogglePinNode={onTogglePinNode}
        onArchiveNode={onArchiveNode}
      />

      <Handle id="top-tgt" type="target" position={Position.Top} data-visible-handle="true" className="mc-flow-handle" />
      <Handle id="top-src" type="source" position={Position.Top} className="mc-flow-handle" />
      <Handle id="left-tgt" type="target" position={Position.Left} data-visible-handle="true" className="mc-flow-handle" />
      <Handle id="left-src" type="source" position={Position.Left} className="mc-flow-handle" />
      <Handle id="right-src" type="source" position={Position.Right} data-visible-handle="true" className="mc-flow-handle" />
      <Handle id="right-tgt" type="target" position={Position.Right} className="mc-flow-handle" />

      <div className="overflow-hidden rounded-[9px]">
        <CanvasNodeHeader
          node={node}
          locale={locale}
          headerClass={headerClass}
          activeRuns={activeRuns}
          isCapsule={isCapsule}
          isExternalService={isExternalService}
          version={version}
          replayMode={replayMode}
          replayDiffStatus={replayDiffStatus}
          impactRole={impactRole}
          isOverview={isOverview}
          isNodeStale={isNodeStale}
          isNodeBlocked={isNodeBlocked}
          hiddenCaveatCount={hiddenCaveatCount}
          hiddenEvidenceCount={hiddenEvidenceCount}
          effectiveApprovalState={effectiveApprovalState}
          caveatCount={caveatCount}
          capsuleId={capsuleId}
          onExpandCapsule={onExpandCapsule}
        />

        <CanvasNodeBody
          node={node}
          locale={locale}
          isCapsule={isCapsule}
          isOverview={isOverview}
          isCompact={isCompact}
          isImpactDimmed={isImpactDimmed}
          isPlannedDimmed={isPlannedDimmed}
          isStale={isStale}
          replayMode={replayMode}
          displayTitle={displayTitle}
          displayContent={displayContent}
          preview={preview}
          constraints={constraints}
          capsuleSourceTitle={capsuleSourceTitle}
          sourceId={sourceId}
          attachments={attachments}
          imageAtt={imageAtt}
          htmlAtt={htmlAtt}
          codeAtt={codeAtt}
          repoAtt={repoAtt}
          resolveArtifactUrl={resolveArtifactUrl}
          onOpenCapsuleChildNode={onOpenCapsuleChildNode}
          onToggleUnfoldCapsule={onToggleUnfoldCapsule}
          onOpenCapsule={onOpenCapsule}
          onInspectNode={onInspectNode}
        />

        {!replayMode && !isOverview && (
          <CanvasNodeAgentStrip activities={agentActivities} zh={locale === "zh"} />
        )}

        {!isOverview && highlightExtensionPoints && hasExtensionPoint && (
          <div className="flex items-center justify-between gap-2 border-t border-dashed border-warning-border bg-warning-bg px-3 py-1 font-mono text-[11px] text-warning-ink">
            <span className="inline-flex items-center gap-1">
              <Plug size={10} className="shrink-0" aria-hidden="true" />
              <span>{locale === "zh" ? "扩展点" : "EXT"}</span>
            </span>
            <span className="truncate font-semibold">{extensionPointLabel}</span>
          </div>
        )}
      </div>

      <Handle id="bottom-src" type="source" position={Position.Bottom} data-visible-handle="true" className="mc-flow-handle" />
      <Handle id="bottom-tgt" type="target" position={Position.Bottom} className="mc-flow-handle" />
    </div>
  );
});
