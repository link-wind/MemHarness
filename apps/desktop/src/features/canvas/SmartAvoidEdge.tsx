import { createContext, memo, useContext, useState } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useNodes,
  type EdgeProps,
} from "@xyflow/react";

import {
  computeObstacleAvoidRoute,
  CORNER_RADIUS,
  type NodeBox,
} from "./smartEdgeRouting";

export {
  buildRoundedOrthoPath,
  computeObstacleAvoidRoute,
  summarizeEdgeRationale,
  type NodeBox,
  type Point2D,
  type RoutedEdgeResult,
} from "./smartEdgeRouting";

export interface EdgeRoutingSnapshot {
  nodeBoxes: NodeBox[];
  anyDragging: boolean;
}

export const CanvasEdgeRoutingContext = createContext<EdgeRoutingSnapshot | null>(null);

export interface SmartAvoidEdgeLabelItem {
  edgeId: string;
  text: string;
  ink: string;
  bg: string;
  direction?: "forward" | "reverse";
}

export interface SmartAvoidEdgeData extends Record<string, unknown> {
  labelText?: string;
  labelInk?: string;
  labelBg?: string;
  labelItems?: SmartAvoidEdgeLabelItem[];
  bidirectional?: boolean;
  dimmed?: boolean;
  laneIndex?: number;
  laneCount?: number;
  curveMode?: "bezier" | "ortho";
  showLabel?: boolean;
  onSelectEdge?: (edgeId: string, anchor?: { x: number; y: number }) => void;
}

const LARGE_GRAPH_DRAG_THRESHOLD = 40;

const SmartAvoidEdgeInner = memo(function SmartAvoidEdgeInner({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  style,
  markerStart,
  markerEnd,
  data,
  routingCtx,
}: EdgeProps & { routingCtx: EdgeRoutingSnapshot }) {
  const [hovered, setHovered] = useState(false);
  const edgeData = (data ?? {}) as SmartAvoidEdgeData;
  const { anyDragging, nodeBoxes } = routingCtx;

  let edgePath: string;
  let labelX: number;
  let labelY: number;

  if (edgeData.curveMode === "bezier") {
    const [bPath, bx, by] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      curvature: 0.32,
    });
    edgePath = bPath;
    labelX = bx;
    labelY = by;
  } else if (anyDragging) {
    if (nodeBoxes.length >= LARGE_GRAPH_DRAG_THRESHOLD) {
      const [straightPath, sx, sy] = getStraightPath({
        sourceX,
        sourceY,
        targetX,
        targetY,
      });
      edgePath = straightPath;
      labelX = sx;
      labelY = sy;
    } else {
      const [fastPath, fastLx, fastLy] = getSmoothStepPath({
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
        borderRadius: CORNER_RADIUS,
      });
      edgePath = fastPath;
      labelX = fastLx;
      labelY = fastLy;
    }
  } else {
    const routed = computeObstacleAvoidRoute({
      sourceId: source,
      targetId: target,
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      nodeBoxes,
      laneIndex: edgeData.laneIndex ?? 0,
      laneCount: edgeData.laneCount ?? 1,
    });
    edgePath = routed.path;
    labelX = routed.labelX;
    labelY = routed.labelY;
  }

  const labelItems = edgeData.labelItems;
  const hasMergedLabels = Boolean(labelItems && labelItems.length > 1);
  const revealedByInteraction = Boolean(hovered || selected);
  const shouldRenderLabel =
    (edgeData.showLabel !== false || revealedByInteraction) &&
    (hasMergedLabels || Boolean(edgeData.labelText));

  return (
    <g
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <BaseEdge
        id={id}
        path={edgePath}
        style={
          selected || hovered
            ? {
                ...style,
                strokeWidth: Math.max(Number(style?.strokeWidth ?? 1.5), 2),
                opacity: edgeData.dimmed ? 0.55 : 1,
              }
            : style
        }
        interactionWidth={18}
        markerStart={markerStart}
        markerEnd={markerEnd}
      />
      {shouldRenderLabel && (
        <EdgeLabelRenderer>
          {hasMergedLabels && labelItems ? (
            <div
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
              style={{
                position: "absolute",
                transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
                pointerEvents: "all",
                backgroundColor: "var(--color-surface)",
                opacity: edgeData.dimmed && !revealedByInteraction ? 0.32 : 1,
                border: "1px solid var(--color-border-default)",
                borderRadius: 5,
                padding: "2px 4px",
                whiteSpace: "nowrap",
              }}
              className="nodrag nopan inline-flex items-center gap-1 shadow-xs select-none"
            >
              {labelItems.map((item, idx) => (
                <span key={item.edgeId} className="inline-flex items-center gap-1">
                  {idx > 0 && (
                    <span className="text-[10px] text-ink-muted" aria-hidden="true">
                      ·
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      edgeData.onSelectEdge?.(item.edgeId, { x: e.clientX, y: e.clientY });
                    }}
                    style={{
                      color: item.ink,
                      backgroundColor: item.bg || "var(--color-surface-subtle)",
                      borderRadius: 3,
                      padding: "1px 5px",
                      fontSize: 11,
                      fontWeight: 500,
                      lineHeight: "15px",
                    }}
                    className="cursor-pointer border-0 transition-colors hover:brightness-95"
                  >
                    {edgeData.bidirectional || revealedByInteraction
                      ? `${item.direction === "reverse" ? "← " : "→ "}${item.text}`
                      : item.text}
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <button
              type="button"
              onMouseEnter={() => setHovered(true)}
              onMouseLeave={() => setHovered(false)}
              onClick={(e) => {
                e.stopPropagation();
                edgeData.onSelectEdge?.(labelItems?.[0]?.edgeId ?? id, { x: e.clientX, y: e.clientY });
              }}
              style={{
                position: "absolute",
                transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
                pointerEvents: "all",
                color: edgeData.labelInk ?? "var(--color-ink-secondary)",
                backgroundColor: edgeData.labelBg ?? "var(--color-surface-subtle)",
                opacity: edgeData.dimmed && !revealedByInteraction ? 0.32 : 1,
                border: "1px solid var(--color-border-default)",
                borderRadius: 4,
                padding: "1px 6px",
                fontSize: 11,
                fontWeight: 500,
                lineHeight: "16px",
                whiteSpace: "nowrap",
              }}
              className="nodrag nopan cursor-pointer shadow-xs select-none transition-colors hover:brightness-95"
            >
              {revealedByInteraction && labelItems?.[0]
                ? `${labelItems[0].direction === "reverse" ? "← " : "→ "}${edgeData.labelText}`
                : edgeData.labelText}
            </button>
          )}
        </EdgeLabelRenderer>
      )}
    </g>
  );
});

/** Fallback wrapper used only when SmartAvoidEdge is rendered outside CanvasEdgeRoutingContext. */
function SmartAvoidEdgeWithFallbackNodes(props: EdgeProps) {
  const fallbackNodes = useNodes();
  const anyDragging = fallbackNodes.some((n) => n.dragging);
  const nodeBoxes: NodeBox[] = fallbackNodes.map((n) => {
    const isCapsule = (n.data?.node as { kind?: string } | undefined)?.kind === "capsule";
    return {
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      width: n.measured?.width ?? (isCapsule ? 316 : 288),
      height: n.measured?.height ?? 180,
    };
  });
  return <SmartAvoidEdgeInner {...props} routingCtx={{ nodeBoxes, anyDragging }} />;
}

export const SmartAvoidEdge = memo(function SmartAvoidEdge(props: EdgeProps) {
  const routingCtx = useContext(CanvasEdgeRoutingContext);
  if (routingCtx) {
    return <SmartAvoidEdgeInner {...props} routingCtx={routingCtx} />;
  }
  return <SmartAvoidEdgeWithFallbackNodes {...props} />;
});
