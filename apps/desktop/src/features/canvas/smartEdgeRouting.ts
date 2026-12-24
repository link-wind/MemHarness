import { Position } from "@xyflow/react";

import {
  buildRoundedOrthoPath,
  CORNER_RADIUS,
  ENDPOINT_PAD,
  inflateBox,
  OBSTACLE_PAD,
  pickLabelPoint,
  portClearance,
  scoreCandidate,
  simplifyPolyline,
  STUB_LEN,
  type NodeBox,
  type Point2D,
  type RoutedEdgeResult,
} from "./smartEdgeGeometry";

export {
  buildRoundedOrthoPath,
  CORNER_RADIUS,
  summarizeEdgeRationale,
  type NodeBox,
  type Point2D,
  type RoutedEdgeResult,
} from "./smartEdgeGeometry";

export function computeObstacleAvoidRoute(params: {
  sourceId: string;
  targetId: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition?: Position;
  targetPosition?: Position;
  nodeBoxes: NodeBox[];
  laneIndex?: number;
  laneCount?: number;
}): RoutedEdgeResult {
  const {
    sourceId,
    targetId,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition = Position.Bottom,
    targetPosition = Position.Top,
    nodeBoxes,
    laneIndex = 0,
    laneCount = 1,
  } = params;

  const laneOffset = laneCount > 1 ? (laneIndex - (laneCount - 1) / 2) * 18 : 0;
  const pStart: Point2D = { x: sourceX, y: sourceY };
  const pEnd: Point2D = { x: targetX, y: targetY };

  const isHorizontal =
    (sourcePosition === Position.Left || sourcePosition === Position.Right) &&
    (targetPosition === Position.Left || targetPosition === Position.Right);

  const blockingRects = nodeBoxes
    .filter((b) => b.id !== sourceId && b.id !== targetId)
    .map((box) => {
      // Leave room for a turn even when a manually placed card nearly touches a port.
      const pad = isHorizontal
        ? Math.min(OBSTACLE_PAD, portClearance(pStart, box) / 2, portClearance(pEnd, box) / 2)
        : OBSTACLE_PAD;
      return inflateBox(box, pad);
    });
  const endpointRects = nodeBoxes
    .filter((b) => b.id === sourceId || b.id === targetId)
    .map((b) => inflateBox(b, ENDPOINT_PAD));
  const allPaddedRects = [...blockingRects, ...endpointRects];

  const candidates: Point2D[][] = [];
  if (isHorizontal) {
    const exitDirX = sourcePosition === Position.Left ? -1 : 1;
    const entryDirX = targetPosition === Position.Right ? 1 : -1;
    const portGap = (targetX - sourceX) * exitDirX;
    const facingEachOther = exitDirX !== entryDirX && portGap > 0;
    // Keep signed lane order even for symmetric pairs. Compress the whole fan
    // in narrow gutters instead of clamping multiple lanes onto one coordinate.
    const lane = laneOffset / Math.max(36, (laneCount - 1) * 9);
    const stubX = (point: Point2D, direction: number) => {
      let min = ENDPOINT_PAD;
      let max = facingEachOther ? portGap / 2 : Infinity;
      let portGapLimit = max;
      for (const rect of blockingRects) {
        const nearSide = direction > 0 ? rect.x : rect.x + rect.width;
        const gap = (nearSide - point.x) * direction;
        // An adjacent card in the same column can overhang this port.
        if (gap <= 0) {
          min = Math.max(min, gap + rect.width);
        } else {
          max = Math.min(max, gap);
          if (point.y > rect.y && point.y < rect.y + rect.height) {
            portGapLimit = Math.min(portGapLimit, gap);
          }
        }
      }
      if (min >= max) {
        min = Math.min(ENDPOINT_PAD, portGapLimit / 2);
        max = portGapLimit;
      }
      const center = Math.min(min + STUB_LEN - ENDPOINT_PAD, (min + max) / 2);
      const spread = Math.min(14, (max - min) * 0.4);
      return point.x + direction * (center + lane * spread);
    };
    const exitX = stubX(pStart, exitDirX);
    const entryX = stubX(pEnd, entryDirX);

    // 1. Direct or 3-segment horizontal smoothstep routes through the inter-zone gutter
    if (sourceY === targetY && facingEachOther) {
      candidates.push([pStart, pEnd]);
    }
    if (facingEachOther) {
      const midOffset = lane * Math.min(24, Math.abs(entryX - exitX) * 0.2);
      for (const frac of [0.5, 0.36, 0.64, 0.24, 0.76]) {
        const midX = exitX + (entryX - exitX) * frac + midOffset;
        candidates.push([
          pStart,
          { x: midX, y: sourceY },
          { x: midX, y: targetY },
          pEnd,
        ]);
      }
    }

    // 2. Corridor-avoiding 5-segment horizontal routes through clear vertical gaps or outer margins
    const spanMinX = Math.min(exitX, entryX);
    const spanMaxX = Math.max(exitX, entryX);
    const relevantObstacles = allPaddedRects.filter(
      (b) => b.x + b.width > spanMinX && b.x < spanMaxX
    );

    const yIntervals = relevantObstacles
      .map((b) => ({ top: b.y, bottom: b.y + b.height }))
      .sort((a, b) => a.top - b.top);

    const mergedY: Array<{ top: number; bottom: number }> = [];
    for (const iv of yIntervals) {
      const last = mergedY[mergedY.length - 1];
      if (last && iv.top <= last.bottom) {
        last.bottom = Math.max(last.bottom, iv.bottom);
      } else {
        mergedY.push({ ...iv });
      }
    }

    const corridorYs: number[] = [];
    if (mergedY.length === 0) {
      corridorYs.push((sourceY + targetY) / 2 + STUB_LEN + lane * 18);
    } else {
      // Nest the outermost bypasses closest to their ports on both sides.
      const clearance = 24 - lane * 18;
      corridorYs.push(mergedY[0].top - clearance, mergedY[mergedY.length - 1].bottom + clearance);
      for (let i = 0; i < mergedY.length - 1; i++) {
        const gapStart = mergedY[i].bottom;
        const gapEnd = mergedY[i + 1].top;
        const halfGap = (gapEnd - gapStart) / 2;
        corridorYs.push(gapStart + halfGap + lane * Math.min(18, halfGap * 0.8));
      }
    }

    for (const cy of corridorYs) {
      candidates.push([
        pStart,
        { x: exitX, y: sourceY },
        { x: exitX, y: cy },
        { x: entryX, y: cy },
        { x: entryX, y: targetY },
        pEnd,
      ]);
    }
  } else {
    const exitDir = sourcePosition === Position.Top ? -1 : 1;
    const entryDir = targetPosition === Position.Bottom ? 1 : -1;
    const exitY =
      sourceY + exitDir * STUB_LEN + (exitDir > 0 ? Math.abs(laneOffset) * 0.25 : -Math.abs(laneOffset) * 0.25);
    const entryY =
      targetY + entryDir * STUB_LEN + (entryDir < 0 ? -Math.abs(laneOffset) * 0.25 : Math.abs(laneOffset) * 0.25);

    // 1. Standard 3-segment smoothstep candidates at varying midY fractions
    const minY = Math.min(exitY, entryY);
    const maxY = Math.max(exitY, entryY);
    if (sourceX === targetX) {
      candidates.push([pStart, pEnd]);
    }
    for (const frac of [0.5, 0.35, 0.65, 0.24, 0.76]) {
      const midY = exitY + (entryY - exitY) * frac + laneOffset * 0.6;
      candidates.push([
        pStart,
        { x: sourceX, y: midY },
        { x: targetX, y: midY },
        pEnd,
      ]);
    }

    // 2. Corridor-avoiding 5-segment routes through clear horizontal gaps or outer margins
    const spanMinY = Math.min(minY, sourceY, targetY) - 24;
    const spanMaxY = Math.max(maxY, sourceY, targetY) + 24;
    const relevantObstacles = nodeBoxes
      .filter((b) => b.y + b.height >= spanMinY && b.y <= spanMaxY)
      .map((b) => inflateBox(b, OBSTACLE_PAD));

    const intervals = relevantObstacles
      .map((b) => ({ left: b.x, right: b.x + b.width }))
      .sort((a, b) => a.left - b.left);

    const merged: Array<{ left: number; right: number }> = [];
    for (const iv of intervals) {
      const last = merged[merged.length - 1];
      if (last && iv.left <= last.right) {
        last.right = Math.max(last.right, iv.right);
      } else {
        merged.push({ ...iv });
      }
    }

    const corridorXs = new Set<number>();
    if (merged.length > 0) {
      corridorXs.add(merged[0].left - 26 - Math.abs(laneOffset));
      corridorXs.add(merged[merged.length - 1].right + 26 + Math.abs(laneOffset));
      for (let i = 0; i < merged.length - 1; i++) {
        const gapStart = merged[i].right;
        const gapEnd = merged[i + 1].left;
        if (gapEnd - gapStart >= 14) {
          const clamped = Math.max(
            gapStart + 6,
            Math.min(gapEnd - 6, (gapStart + gapEnd) / 2 + laneOffset * 0.45)
          );
          corridorXs.add(clamped);
        }
      }
    }

    // Also add side corridors outside source & target individually in case of vertical feedback edges
    for (const r of relevantObstacles) {
      corridorXs.add(r.x - 16 - Math.abs(laneOffset) * 0.4);
      corridorXs.add(r.x + r.width + 16 + Math.abs(laneOffset) * 0.4);
    }

    for (const cx of corridorXs) {
      candidates.push([
        pStart,
        { x: sourceX, y: exitY },
        { x: cx, y: exitY },
        { x: cx, y: entryY },
        { x: targetX, y: entryY },
        pEnd,
      ]);
    }
  }

  let bestWaypoints = candidates[0];
  let bestScore = Infinity;
  let bestBlocked = true;

  for (const raw of candidates) {
    const pts = simplifyPolyline(raw);
    const labelPt = pickLabelPoint(pts, allPaddedRects, laneOffset);
    const { blocked, score } = scoreCandidate(pts, labelPt, blockingRects, endpointRects);
    // A shorter route or a better label must never win over a clear path.
    if (blocked && !bestBlocked) continue;
    if (blocked !== bestBlocked || score < bestScore) {
      bestBlocked = blocked;
      bestScore = score;
      bestWaypoints = pts;
    }
  }

  const labelPt = pickLabelPoint(bestWaypoints, allPaddedRects, laneOffset);
  return {
    path: buildRoundedOrthoPath(bestWaypoints, CORNER_RADIUS),
    labelX: labelPt.x,
    labelY: labelPt.y,
    waypoints: bestWaypoints,
  };
}
