export interface NodeBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface RoutedEdgeResult {
  path: string;
  labelX: number;
  labelY: number;
  waypoints: Point2D[];
}

export const OBSTACLE_PAD = 20;
export const ENDPOINT_PAD = 8;
export const STUB_LEN = 26;
export const CORNER_RADIUS = 12;

export function summarizeEdgeRationale(rationale: string, maxChars = 16): string {
  const clean = (rationale ?? "").trim().replace(/[\s；。;，,：:.!?！？…]+$/u, "");
  if (maxChars <= 0) return "";
  if (Array.from(clean).length <= maxChars) return clean;
  const clause = clean.split(/[；。;，,：\n]/u, 1)[0].trim() || clean;
  const chars = Array.from(clause);
  return chars.length > maxChars ? chars.slice(0, maxChars).join("").trimEnd() + "…" : clause;
}

export function inflateBox(box: NodeBox, pad: number): NodeBox {
  return {
    id: box.id,
    x: box.x - pad,
    y: box.y - pad,
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  };
}

// Largest uniform padding that leaves the point outside the rectangle.
export function portClearance(point: Point2D, box: NodeBox): number {
  return Math.max(
    0, box.x - point.x, point.x - box.x - box.width,
    box.y - point.y, point.y - box.y - box.height
  );
}

export function segmentOverlapLength(a: Point2D, b: Point2D, rect: NodeBox): number {
  const rx1 = rect.x;
  const rx2 = rect.x + rect.width;
  const ry1 = rect.y;
  const ry2 = rect.y + rect.height;

  if (a.y === b.y) {
    const y = a.y;
    if (y <= ry1 || y >= ry2) return 0;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    return Math.max(0, Math.min(maxX, rx2) - Math.max(minX, rx1));
  }
  if (a.x === b.x) {
    const x = a.x;
    if (x <= rx1 || x >= rx2) return 0;
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    return Math.max(0, Math.min(maxY, ry2) - Math.max(minY, ry1));
  }
  return 0;
}

export function pointInsideRect(pt: Point2D, rect: NodeBox): boolean {
  return (
    pt.x >= rect.x &&
    pt.x <= rect.x + rect.width &&
    pt.y >= rect.y &&
    pt.y <= rect.y + rect.height
  );
}

export function simplifyPolyline(pts: Point2D[]): Point2D[] {
  const out: Point2D[] = [];
  for (const pt of pts) {
    const prev = out[out.length - 1];
    if (prev && pt.x === prev.x && pt.y === prev.y) continue;
    out.push(pt);
    while (out.length >= 3) {
      const a = out[out.length - 3];
      const b = out[out.length - 2];
      const c = out[out.length - 1];
      const sameX = a.x === b.x && b.x === c.x;
      const sameY = a.y === b.y && b.y === c.y;
      if ((sameX && (b.y - a.y) * (c.y - b.y) > 0) ||
          (sameY && (b.x - a.x) * (c.x - b.x) > 0)) {
        out.splice(out.length - 2, 1);
      } else {
        break;
      }
    }
  }
  return out;
}

export function buildRoundedOrthoPath(rawPoints: Point2D[], radius = CORNER_RADIUS): string {
  const pts = simplifyPolyline(rawPoints);
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (pts.length === 2) {
    return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
  }

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;

    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    const r = Math.min(radius, len1 / 2, len2 / 2);

    if (r < 0.5) {
      d += ` L ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
      continue;
    }

    const enterX = curr.x - (v1x / len1) * r;
    const enterY = curr.y - (v1y / len1) * r;
    const exitX = curr.x + (v2x / len2) * r;
    const exitY = curr.y + (v2y / len2) * r;

    d += ` L ${enterX.toFixed(1)} ${enterY.toFixed(1)}`;
    d += ` Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${exitX.toFixed(1)} ${exitY.toFixed(1)}`;
  }

  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export function manhattanLength(pts: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
  }
  return len;
}

export function scoreCandidate(
  pts: Point2D[],
  labelPt: Point2D,
  blockingRects: NodeBox[],
  endpointRects: NodeBox[]
) {
  let overlap = 0;
  let blocked = false;
  for (let i = 1; i < pts.length; i++) {
    for (const r of blockingRects) {
      const length = segmentOverlapLength(pts[i - 1], pts[i], r);
      if (length > 0) blocked = true;
      overlap += length;
    }
    // Skip first/last stub when checking endpoint self-overlap
    if (i > 1 && i < pts.length - 1) {
      for (const r of endpointRects) {
        overlap += segmentOverlapLength(pts[i - 1], pts[i], r);
      }
    }
  }
  let labelPenalty = 0;
  for (const r of [...blockingRects, ...endpointRects]) {
    if (pointInsideRect(labelPt, r)) labelPenalty += 5000;
  }
  return { blocked, score: overlap * 1000 + labelPenalty + manhattanLength(pts) + pts.length * 8 };
}

export function pickLabelPoint(
  pts: Point2D[],
  allRects: NodeBox[],
  laneOffset: number
): Point2D {
  if (pts.length < 2) return pts[0] ?? { x: 0, y: 0 };

  // Prefer the longest middle segment that stays outside all node boxes
  let bestPt: Point2D | null = null;
  let bestScore = -Infinity;

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const isStub = (i === 1 || i === pts.length - 1) && pts.length > 2 && segLen <= STUB_LEN + 4;
    if (isStub) continue;

    // Sample midpoint plus slight stagger along segment for parallel edge separation
    const t = Math.max(0.28, Math.min(0.72, 0.5 + laneOffset * 0.004));
    const pt = {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    };
    const inside = allRects.some((r) => pointInsideRect(pt, r));
    const score = (inside ? -10000 : 0) + segLen;
    if (score > bestScore) {
      bestScore = score;
      bestPt = pt;
    }
  }

  if (bestPt) return bestPt;
  const first = pts[0];
  const last = pts[pts.length - 1];
  return { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 };
}
