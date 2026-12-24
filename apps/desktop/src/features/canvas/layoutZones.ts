import type { NodeModel, NodeZone, ViewStateModel } from "../../api/types";
import { runElkLayered } from "./layoutElk";
import {
  estimateNodeDimensions,
  getNodeZone,
  hasLayoutPath,
  isStructuralNode,
  SUPPORT_ATTACHMENT_RELATIONS,
  type ArchitecturalZoneGuide,
  type BlueprintZoneFrame,
  type NodeDimensions,
  type ParsedCanvasEdge,
  type PositionedPoint,
} from "./layoutModel";

const ZONE_COLUMN_GAP = 108;
const ZONE_NODE_VGAP = 28;
const ZONE_NODE_HGAP = 28;
const ZONE_BOTTOM_GAP = 92;

interface ZoneOrderContext {
  parsedEdges: ParsedCanvasEdge[];
  positioned: Map<string, PositionedPoint>;
  dimsById: Map<string, NodeDimensions>;
}

/**
 * Inspect actual rendered node coordinates and return subtle two-zone guide bounds
 * whenever structural backbone nodes and right-hand governance/evidence nodes are
 * cleanly separated horizontally.
 */
export function computeArchitecturalZones(
  nodes: Array<{
    id: string;
    kind: NodeModel["kind"];
    x: number;
    y: number;
    width: number;
    height: number;
  }>
): ArchitecturalZoneGuide | null {
  const backbone = nodes.filter((n) => isStructuralNode(n));
  const annotations = nodes.filter((n) => !isStructuralNode(n));
  if (backbone.length === 0 || annotations.length === 0) return null;

  const bBounds = {
    minX: Math.min(...backbone.map((n) => n.x)),
    minY: Math.min(...backbone.map((n) => n.y)),
    maxX: Math.max(...backbone.map((n) => n.x + n.width)),
    maxY: Math.max(...backbone.map((n) => n.y + n.height)),
  };
  const aBounds = {
    minX: Math.min(...annotations.map((n) => n.x)),
    minY: Math.min(...annotations.map((n) => n.y)),
    maxX: Math.max(...annotations.map((n) => n.x + n.width)),
    maxY: Math.max(...annotations.map((n) => n.y + n.height)),
  };

  if (aBounds.minX < bBounds.maxX + 48) {
    return null;
  }

  return {
    backbone: bBounds,
    annotations: aBounds,
    dividerX: Math.round((bBounds.maxX + aBounds.minX) / 2),
  };
}

function sortZoneNodes(
  nodes: NodeModel[],
  { parsedEdges, positioned, dimsById }: ZoneOrderContext,
  axis: "x" | "y" = "y"
) {
  const ids = new Set(nodes.map((node) => node.id));
  const parents = new Map<string, Set<string>>();
  const neighbors = new Map<string, Set<string>>();
  for (const { srcId, dstId, relation } of parsedEdges) {
    if (ids.has(srcId) && ids.has(dstId)) {
      if (axis === "y" && relation === "depends_on") {
        const incoming = parents.get(dstId) ?? new Set<string>();
        incoming.add(srcId);
        parents.set(dstId, incoming);
      }
      continue;
    }
    // Count each placed neighbor once, regardless of edge direction or bundle size.
    const [id, other] = ids.has(srcId) ? [srcId, dstId] : [dstId, srcId];
    if (!ids.has(id) || !positioned.has(other)) continue;
    const linked = neighbors.get(id) ?? new Set<string>();
    linked.add(other);
    neighbors.set(id, linked);
  }

  const anchors = new Map<string, number>();
  for (const [id, linked] of neighbors) {
    let sum = 0;
    for (const other of linked) {
      const dim = dimsById.get(other)!;
      sum += positioned.get(other)![axis] + (axis === "y" ? dim.height : dim.width) / 2;
    }
    anchors.set(id, sum / linked.size);
  }

  const kindRank: Record<NodeModel["kind"], number> = {
    module: 0,
    capsule: 1,
    decision: 2,
    artifact: 3,
    claim: 4,
    question: 5,
    evidence: 6,
    reference: 7,
  };
  const remaining = [...nodes].sort((a, b) => {
    const kind = kindRank[a.kind] - kindRank[b.kind];
    const aCenter = anchors.get(a.id) ?? Infinity;
    const bCenter = anchors.get(b.id) ?? Infinity;
    const anchor = aCenter === bCenter ? 0 : aCenter - bCenter;
    const priority = axis === "x" ? anchor || kind : kind || anchor;
    return priority || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
  if (parents.size === 0) return { ordered: remaining, anchors };

  // Kahn's algorithm, taking the first ready node in the stable tie-break order.
  const ordered: NodeModel[] = [];
  while (remaining.length > 0) {
    let next = remaining.findIndex(({ id }) => !parents.get(id)?.size);
    if (next < 0) {
      // Release a cycle member rather than an unrelated downstream node.
      next = remaining.findIndex(({ id }) =>
        [...(parents.get(id) ?? [])].some((parent) => hasLayoutPath(parents, parent, id))
      );
    }
    const [node] = remaining.splice(next, 1);
    parents.delete(node.id);
    for (const incoming of parents.values()) incoming.delete(node.id);
    ordered.push(node);
  }
  return { ordered, anchors };
}

function stackZoneColumn(
  nodes: NodeModel[],
  startX: number,
  startY: number,
  context: ZoneOrderContext
): { positions: Map<string, PositionedPoint>; maxX: number; maxY: number } {
  const positions = new Map<string, PositionedPoint>();
  let cursorY = startY;
  let maxX = startX;
  for (const node of sortZoneNodes(nodes, context).ordered) {
    const dim = context.dimsById.get(node.id) ?? estimateNodeDimensions(node);
    positions.set(node.id, { x: Math.round(startX), y: Math.round(cursorY) });
    maxX = Math.max(maxX, startX + dim.width);
    cursorY += dim.height + ZONE_NODE_VGAP;
  }
  const maxY = nodes.length > 0 ? cursorY - ZONE_NODE_VGAP : startY;
  return { positions, maxX, maxY };
}

/**
 * Zone-Aware Progressive Blueprint Layout:
 * Arranges nodes carrying `metadata.zone` into 4 calm spatial regions:
 *   - Left:   `entry` (Entry / UI / API)
 *   - Center: `core` (Core Domain / Capsules / Unzoned Structural)
 *   - Right:  `external` (External Services / Storage / Unzoned Annotations)
 *   - Bottom: `crosscutting` (Observability / Specs / Governance Baseline)
 * Keeps all nodes top-level in global coordinates (no React Flow parentId locking).
 */
export async function computeZoneAwareLayout(
  canvasId: string,
  nodes: NodeModel[],
  parsedEdges: ParsedCanvasEdge[],
  dimsById: Map<string, NodeDimensions>,
  existingMap: Map<string, ViewStateModel>,
  forceAll: boolean
): Promise<Record<string, PositionedPoint>> {
  const entryNodes: NodeModel[] = [];
  const coreNodes: NodeModel[] = [];
  const externalNodes: NodeModel[] = [];
  const crosscuttingNodes: NodeModel[] = [];

  for (const node of nodes) {
    const zone = getNodeZone(node);
    if (zone === "entry") entryNodes.push(node);
    else if (zone === "core") coreNodes.push(node);
    else if (zone === "external") externalNodes.push(node);
    else if (zone === "crosscutting") crosscuttingNodes.push(node);
    else if (isStructuralNode(node)) coreNodes.push(node);
    else externalNodes.push(node);
  }

  const computed = new Map<string, PositionedPoint>();
  const order: ZoneOrderContext = { parsedEdges, positioned: computed, dimsById };
  const topY = 64;
  let cursorX = 48;
  let upperMaxY = topY + 180;

  if (entryNodes.length > 0) {
    const col = stackZoneColumn(entryNodes, cursorX, topY, order);
    for (const [id, pt] of col.positions) computed.set(id, pt);
    upperMaxY = Math.max(upperMaxY, col.maxY);
    cursorX = col.maxX + ZONE_COLUMN_GAP;
  }

  if (coreNodes.length > 0) {
    if (coreNodes.length <= 2) {
      const col = stackZoneColumn(coreNodes, cursorX, topY, order);
      for (const [id, pt] of col.positions) computed.set(id, pt);
      upperMaxY = Math.max(upperMaxY, col.maxY);
      cursorX = col.maxX + ZONE_COLUMN_GAP;
    } else {
      const coreIds = new Set(coreNodes.map((n) => n.id));
      const elkEdges: Array<{ id: string; sources: string[]; targets: string[] }> = [];
      const seen = new Set<string>();
      const adj = new Map<string, Set<string>>();
      for (const e of parsedEdges) {
        if (!coreIds.has(e.srcId) || !coreIds.has(e.dstId)) continue;
        const flip = SUPPORT_ATTACHMENT_RELATIONS.has(e.relation);
        const u = flip ? e.dstId : e.srcId;
        const v = flip ? e.srcId : e.dstId;
        const key = `${u}->${v}`;
        if (seen.has(key) || hasLayoutPath(adj, v, u)) continue;
        seen.add(key);
        elkEdges.push({ id: e.id, sources: [u], targets: [v] });
        const s = adj.get(u) ?? new Set<string>();
        s.add(v);
        adj.set(u, s);
      }
      const coreRaw = await runElkLayered(
        `${canvasId}:zone-core`,
        sortZoneNodes(coreNodes, order).ordered,
        elkEdges,
        dimsById,
        new Set()
      );
      const minRawX = Math.min(...[...coreRaw.values()].map((p) => p.x));
      const minRawY = Math.min(...[...coreRaw.values()].map((p) => p.y));
      let coreMaxX = cursorX;
      for (const n of coreNodes) {
        const raw = coreRaw.get(n.id) ?? { x: minRawX, y: minRawY };
        const pt = {
          x: Math.round(cursorX + (raw.x - minRawX)),
          y: Math.round(topY + (raw.y - minRawY)),
        };
        const dim = dimsById.get(n.id) ?? estimateNodeDimensions(n);
        computed.set(n.id, pt);
        coreMaxX = Math.max(coreMaxX, pt.x + dim.width);
        upperMaxY = Math.max(upperMaxY, pt.y + dim.height);
      }
      cursorX = coreMaxX + ZONE_COLUMN_GAP;
    }
  }

  if (externalNodes.length > 0) {
    const col = stackZoneColumn(externalNodes, cursorX, topY, order);
    for (const [id, pt] of col.positions) computed.set(id, pt);
    upperMaxY = Math.max(upperMaxY, col.maxY);
  }

  if (crosscuttingNodes.length > 0) {
    let stripX = 48;
    const stripY = Math.round(upperMaxY + ZONE_BOTTOM_GAP);
    const { ordered, anchors } = sortZoneNodes(crosscuttingNodes, order, "x");
    for (const n of ordered) {
      const dim = dimsById.get(n.id) ?? estimateNodeDimensions(n);
      const anchor = anchors.get(n.id);
      if (anchor !== undefined) stripX = Math.max(stripX, Math.round(anchor - dim.width / 2));
      computed.set(n.id, { x: stripX, y: stripY });
      stripX += dim.width + ZONE_NODE_HGAP;
    }
  }

  const result: Record<string, PositionedPoint> = {};
  for (const node of nodes) {
    const prev = existingMap.get(node.id);
    if (!forceAll && prev && prev.pinned_by_user) {
      result[node.id] = { x: prev.x, y: prev.y };
    } else {
      result[node.id] = computed.get(node.id) ?? { x: 48, y: 64 };
    }
  }
  return result;
}

/**
 * Compute aligned editorial swimlane frames for populated `metadata.zone` regions:
 *  - Upper columns (`entry`, `core`, `external`) share equal top/bottom bounds for crisp grid symmetry.
 *  - Bottom `crosscutting` spans the full combined horizontal width of the upper columns.
 * Rendered inside React Flow `<ViewportPortal>` so nodes stay freely draggable.
 */
export function computeBlueprintZoneFrames(
  nodes: Array<{
    zone: NodeZone | null;
    x: number;
    y: number;
    width: number;
    height: number;
  }>
): BlueprintZoneFrame[] {
  const byZone = new Map<NodeZone, Array<{ x: number; y: number; width: number; height: number }>>();
  for (const item of nodes) {
    if (!item.zone) continue;
    const list = byZone.get(item.zone) ?? [];
    list.push(item);
    byZone.set(item.zone, list);
  }

  const upperZones: NodeZone[] = ["entry", "core", "external"];
  const padX = 22;
  const padTop = 52;
  const padBottom = 22;

  const rawUpper: BlueprintZoneFrame[] = [];
  for (const zone of upperZones) {
    const items = byZone.get(zone);
    if (!items || items.length === 0) continue;
    rawUpper.push({
      zone,
      minX: Math.round(Math.min(...items.map((n) => n.x)) - padX),
      minY: Math.round(Math.min(...items.map((n) => n.y)) - padTop),
      maxX: Math.round(Math.max(...items.map((n) => n.x + n.width)) + padX),
      maxY: Math.round(Math.max(...items.map((n) => n.y + n.height)) + padBottom),
      count: items.length,
    });
  }

  // Equalize top and bottom of all upper columns for publication-grade swimlane alignment
  const alignedMinY = rawUpper.length > 0 ? Math.min(...rawUpper.map((f) => f.minY)) : 0;
  const alignedMaxY = rawUpper.length > 0 ? Math.max(...rawUpper.map((f) => f.maxY)) : 0;
  const frames: BlueprintZoneFrame[] = rawUpper.map((f) => ({
    ...f,
    minY: alignedMinY,
    maxY: alignedMaxY,
  }));

  const crossItems = byZone.get("crosscutting");
  if (crossItems && crossItems.length > 0) {
    const crossMinX = Math.round(Math.min(...crossItems.map((n) => n.x)) - padX);
    const crossMaxX = Math.round(Math.max(...crossItems.map((n) => n.x + n.width)) + padX);
    const spanMinX =
      frames.length > 0 ? Math.min(crossMinX, ...frames.map((f) => f.minX)) : crossMinX;
    const spanMaxX =
      frames.length > 0 ? Math.max(crossMaxX, ...frames.map((f) => f.maxX)) : crossMaxX;
    frames.push({
      zone: "crosscutting",
      minX: spanMinX,
      minY: Math.round(Math.min(...crossItems.map((n) => n.y)) - 46),
      maxX: spanMaxX,
      maxY: Math.round(Math.max(...crossItems.map((n) => n.y + n.height)) + padBottom),
      count: crossItems.length,
    });
  }

  return frames;
}
