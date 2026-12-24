import type { NodeModel } from "../../api/types";
import { runElkLayered } from "./layoutElk";
import {
  ANNOTATION_KIND_PRIORITY,
  classifyArchTier,
  estimateNodeDimensions,
  getUndirectedComponents,
  GOVERNANCE_NODE_KINDS,
  hasLayoutPath,
  isOverviewRootNode,
  SUPPORT_ATTACHMENT_RELATIONS,
  type NodeDimensions,
  type ParsedCanvasEdge,
  type PositionedPoint,
} from "./layoutModel";

const RIGHT_ZONE_GUTTER = 168;
const RIGHT_SUBCOLUMN_GUTTER = 96;
const ANNOTATION_VERTICAL_GAP = 36;

export function packAnnotationColumn(params: {
  nodes: NodeModel[];
  columnX: number;
  minTopY: number;
  dimsById: Map<string, NodeDimensions>;
  anchorYById: Map<string, number>;
  sameColParents: Map<string, Set<string>>;
}): Map<string, PositionedPoint> {
  const { nodes, columnX, minTopY, dimsById, anchorYById, sameColParents } = params;
  // Initial sort by anchorY, then governance-before-evidence kind priority, then title
  const remaining = [...nodes].sort((a, b) => {
    const ay = anchorYById.get(a.id) ?? minTopY;
    const by = anchorYById.get(b.id) ?? minTopY;
    const bandDiff = Math.floor((ay - minTopY) / 12) - Math.floor((by - minTopY) / 12);
    if (bandDiff !== 0) return bandDiff;
    const kp = ANNOTATION_KIND_PRIORITY[a.kind] - ANNOTATION_KIND_PRIORITY[b.kind];
    if (kp !== 0) return kp;
    const cmp = a.title.localeCompare(b.title);
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  });

  const out = new Map<string, PositionedPoint>();
  let cursorY = minTopY;
  const remainingIds = new Set(remaining.map((node) => node.id));
  while (remaining.length > 0) {
    const next = remaining.findIndex((node) =>
      [...(sameColParents.get(node.id) ?? [])].every((parentId) => !remainingIds.has(parentId))
    );
    // If the remaining relations contain a cycle, break it using anchor order.
    const [node] = remaining.splice(Math.max(0, next), 1);
    remainingIds.delete(node.id);
    const dim = dimsById.get(node.id) ?? estimateNodeDimensions(node);
    const anchorY = anchorYById.get(node.id) ?? cursorY + dim.height / 2;
    const desiredTopY = Math.round(anchorY - dim.height / 2);
    const y = Math.max(cursorY, desiredTopY);
    out.set(node.id, { x: Math.round(columnX), y });
    cursorY = y + dim.height + ANNOTATION_VERTICAL_GAP;
  }

  return out;
}

export async function computePureAnnotationLayout(
  canvasId: string,
  nodes: NodeModel[],
  parsedEdges: ParsedCanvasEdge[],
  dimsById: Map<string, NodeDimensions>
): Promise<Map<string, PositionedPoint>> {
  const candidatePairs: Array<{ id: string; u: string; v: string; priority: number }> = [];
  for (const e of parsedEdges) {
    const flip = SUPPORT_ATTACHMENT_RELATIONS.has(e.relation);
    const u = flip ? e.dstId : e.srcId;
    const v = flip ? e.srcId : e.dstId;
    const priority =
      e.relation === "depends_on" || e.relation === "supersedes"
        ? 0
        : e.relation === "references" || e.relation === "cites"
          ? 1
          : 2;
    candidatePairs.push({ id: e.id, u, v, priority });
  }
  candidatePairs.sort((a, b) => a.priority - b.priority);

  const elkEdges: Array<{ id: string; sources: string[]; targets: string[] }> = [];
  const seenKeys = new Set<string>();
  const layoutAdj = new Map<string, Set<string>>();
  for (const cand of candidatePairs) {
    const key = `${cand.u}->${cand.v}`;
    if (seenKeys.has(key)) continue;
    if (hasLayoutPath(layoutAdj, cand.v, cand.u)) continue;
    seenKeys.add(key);
    elkEdges.push({ id: cand.id, sources: [cand.u], targets: [cand.v] });
    const set = layoutAdj.get(cand.u) ?? new Set<string>();
    set.add(cand.v);
    layoutAdj.set(cand.u, set);
  }

  const sortedAll = [...nodes].sort((a, b) => {
    const kp = ANNOTATION_KIND_PRIORITY[a.kind] - ANNOTATION_KIND_PRIORITY[b.kind];
    if (kp !== 0) return kp;
    return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
  return runElkLayered(canvasId, sortedAll, elkEdges, dimsById, new Set());
}

function orientStructuralEdge(
  e: ParsedCanvasEdge,
  nodeById: Map<string, NodeModel>,
  overviewIds: Set<string>,
  tierById: Map<string, number>
): { id: string; u: string; v: string; priority: number } {
  const src = nodeById.get(e.srcId)!;
  const dst = nodeById.get(e.dstId)!;
  const srcOverview = overviewIds.has(e.srcId);
  const dstOverview = overviewIds.has(e.dstId);

  if (srcOverview && !dstOverview) {
    const priority =
      e.relation === "depends_on" ||
      e.relation === "implements" ||
      e.relation === "supersedes"
        ? 0
        : 1;
    return { id: e.id, u: e.srcId, v: e.dstId, priority };
  }
  if (dstOverview && !srcOverview) {
    return { id: e.id, u: e.dstId, v: e.srcId, priority: 1 };
  }
  if (e.relation === "depends_on" || e.relation === "supersedes") {
    return { id: e.id, u: e.srcId, v: e.dstId, priority: 0 };
  }
  const lowerAbove = (tierById.get(e.dstId) ?? 2) < (tierById.get(e.srcId) ?? 2);
  if (e.relation === "implements") {
    if (src.kind === "artifact" && dst.kind !== "artifact") {
      return { id: e.id, u: e.dstId, v: e.srcId, priority: 1 };
    }
    if (dst.kind === "artifact" && src.kind !== "artifact") {
      return { id: e.id, u: e.srcId, v: e.dstId, priority: 1 };
    }
    return { id: e.id, u: lowerAbove ? e.dstId : e.srcId, v: lowerAbove ? e.srcId : e.dstId, priority: 1 };
  }
  if (SUPPORT_ATTACHMENT_RELATIONS.has(e.relation) && src.kind === "artifact" && dst.kind !== "artifact") {
    return { id: e.id, u: e.dstId, v: e.srcId, priority: 2 };
  }
  return { id: e.id, u: lowerAbove ? e.dstId : e.srcId, v: lowerAbove ? e.srcId : e.dstId, priority: 2 };
}

function placeRightZoneAnnotations(params: {
  structuralNodes: NodeModel[];
  structuralIds: Set<string>;
  annotationNodes: NodeModel[];
  parsedEdges: ParsedCanvasEdge[];
  dimsById: Map<string, NodeDimensions>;
  computedPositions: Map<string, PositionedPoint>;
}): void {
  const { structuralNodes, structuralIds, annotationNodes, parsedEdges, dimsById, computedPositions } = params;
  let backboneMinY = Infinity;
  let backboneMaxX = -Infinity;
  let backboneMaxY = -Infinity;
  for (const n of structuralNodes) {
    const pt = computedPositions.get(n.id);
    if (!pt) continue;
    const dim = dimsById.get(n.id) ?? estimateNodeDimensions(n);
    backboneMinY = Math.min(backboneMinY, pt.y);
    backboneMaxX = Math.max(backboneMaxX, pt.x + dim.width);
    backboneMaxY = Math.max(backboneMaxY, pt.y + dim.height);
  }
  if (!Number.isFinite(backboneMinY)) backboneMinY = 40;
  if (!Number.isFinite(backboneMaxX)) backboneMaxX = 340;
  if (!Number.isFinite(backboneMaxY)) backboneMaxY = 260;

  const undirectedAdj = new Map<string, Set<string>>();
  const sameColParents = new Map<string, Set<string>>();
  for (const e of parsedEdges) {
    const sSet = undirectedAdj.get(e.srcId) ?? new Set<string>();
    sSet.add(e.dstId);
    undirectedAdj.set(e.srcId, sSet);
    const dSet = undirectedAdj.get(e.dstId) ?? new Set<string>();
    dSet.add(e.srcId);
    undirectedAdj.set(e.dstId, dSet);
    if (
      !structuralIds.has(e.srcId) &&
      !structuralIds.has(e.dstId) &&
      SUPPORT_ATTACHMENT_RELATIONS.has(e.relation)
    ) {
      const parents = sameColParents.get(e.srcId) ?? new Set<string>();
      parents.add(e.dstId);
      sameColParents.set(e.srcId, parents);
    }
  }

  const centerYOf = (id: string): number | null => {
    const pt = computedPositions.get(id);
    return pt ? pt.y + (dimsById.get(id)?.height ?? 162) / 2 : null;
  };

  const anchorYById = new Map<string, number>();
  for (const ann of annotationNodes) {
    const directNeighbors = [...(undirectedAdj.get(ann.id) ?? [])];
    const directStructuralYs = directNeighbors
      .filter((id) => structuralIds.has(id))
      .map(centerYOf)
      .filter((v): v is number => v !== null);
    if (directStructuralYs.length > 0) {
      anchorYById.set(ann.id, directStructuralYs.reduce((sum, v) => sum + v, 0) / directStructuralYs.length);
      continue;
    }
    const secondHopYs: number[] = [];
    for (const mid of directNeighbors) {
      for (const far of undirectedAdj.get(mid) ?? []) {
        if (structuralIds.has(far)) {
          const cy = centerYOf(far);
          if (cy !== null) secondHopYs.push(cy);
        }
      }
    }
    anchorYById.set(
      ann.id,
      secondHopYs.length > 0 ? secondHopYs.reduce((sum, v) => sum + v, 0) / secondHopYs.length + 48 : backboneMaxY + 40
    );
  }

  const gov = annotationNodes.filter((n) => GOVERNANCE_NODE_KINDS.has(n.kind));
  const ev = annotationNodes.filter((n) => !GOVERNANCE_NODE_KINDS.has(n.kind));
  const col1X = Math.round(backboneMaxX + RIGHT_ZONE_GUTTER);

  if (annotationNodes.length >= 5 && gov.length > 0 && ev.length > 0) {
    const col1Positions = packAnnotationColumn({ nodes: gov, columnX: col1X, minTopY: backboneMinY, dimsById, anchorYById, sameColParents });
    let col1MaxX = col1X + 288;
    for (const n of gov) {
      const pt = col1Positions.get(n.id);
      if (!pt) continue;
      computedPositions.set(n.id, pt);
      col1MaxX = Math.max(col1MaxX, pt.x + (dimsById.get(n.id) ?? estimateNodeDimensions(n)).width);
    }
    const evidenceAnchorY = new Map(anchorYById);
    for (const item of ev) {
      const linkedGovYs = [...(undirectedAdj.get(item.id) ?? [])]
        .filter((id) => col1Positions.has(id))
        .map(centerYOf)
        .filter((v): v is number => v !== null);
      if (linkedGovYs.length > 0) {
        evidenceAnchorY.set(item.id, linkedGovYs.reduce((sum, v) => sum + v, 0) / linkedGovYs.length);
      }
    }
    const col2 = packAnnotationColumn({ nodes: ev, columnX: Math.round(col1MaxX + RIGHT_SUBCOLUMN_GUTTER), minTopY: backboneMinY, dimsById, anchorYById: evidenceAnchorY, sameColParents });
    for (const [id, pt] of col2) computedPositions.set(id, pt);
    return;
  }

  const singleCol = packAnnotationColumn({ nodes: annotationNodes, columnX: col1X, minTopY: backboneMinY, dimsById, anchorYById, sameColParents });
  for (const [id, pt] of singleCol) computedPositions.set(id, pt);
}

export async function computeBackboneLayout(params: {
  canvasId: string;
  structuralNodes: NodeModel[];
  annotationNodes: NodeModel[];
  nodeById: Map<string, NodeModel>;
  parsedEdges: ParsedCanvasEdge[];
  dimsById: Map<string, NodeDimensions>;
}): Promise<Map<string, PositionedPoint>> {
  const { canvasId, structuralNodes, annotationNodes, nodeById, parsedEdges, dimsById } = params;
  const structuralIds = new Set(structuralNodes.map((n) => n.id));
  const overviewIds = new Set(structuralNodes.filter((n) => isOverviewRootNode(n)).map((n) => n.id));
  const tierById = new Map(structuralNodes.map((n) => [n.id, classifyArchTier(n)]));

  const candidatePairs = parsedEdges
    .filter((e) => structuralIds.has(e.srcId) && structuralIds.has(e.dstId))
    .map((e) => orientStructuralEdge(e, nodeById, overviewIds, tierById))
    .sort((a, b) => a.priority - b.priority);

  const elkEdges: Array<{ id: string; sources: string[]; targets: string[] }> = [];
  const seenEdgeKeys = new Set<string>();
  const layoutAdj = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>(structuralNodes.map((n) => [n.id, 0]));
  const outDegree = new Map<string, number>(structuralNodes.map((n) => [n.id, 0]));
  const acceptedPairs: Array<{ u: string; v: string }> = [];

  const addLayoutEdge = (id: string, u: string, v: string) => {
    const key = `${u}->${v}`;
    if (seenEdgeKeys.has(key) || hasLayoutPath(layoutAdj, v, u)) return false;
    seenEdgeKeys.add(key);
    elkEdges.push({ id, sources: [u], targets: [v] });
    const set = layoutAdj.get(u) ?? new Set<string>();
    set.add(v);
    layoutAdj.set(u, set);
    inDegree.set(v, (inDegree.get(v) ?? 0) + 1);
    outDegree.set(u, (outDegree.get(u) ?? 0) + 1);
    acceptedPairs.push({ u, v });
    return true;
  };
  for (const cand of candidatePairs) addLayoutEdge(cand.id, cand.u, cand.v);

  const sortedStructural = [...structuralNodes].sort((a, b) => {
    const td = (tierById.get(a.id) ?? 2) - (tierById.get(b.id) ?? 2);
    return td || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
  const components = getUndirectedComponents(sortedStructural.map((n) => n.id), acceptedPairs);
  if (components.length > 1) {
    let virtualIdx = 0;
    const primaryOverview = sortedStructural.find((n) => overviewIds.has(n.id) && (inDegree.get(n.id) ?? 0) === 0);
    if (primaryOverview) {
      const overviewSet = new Set(components.find((c) => c.includes(primaryOverview.id)) ?? [primaryOverview.id]);
      for (const comp of components) {
        if (comp.some((id) => overviewSet.has(id))) continue;
        const roots = comp.filter((id) => (inDegree.get(id) ?? 0) === 0);
        for (const targetId of roots.length > 0 ? roots : [comp[0]]) {
          addLayoutEdge(`__virtual_root_${virtualIdx++}`, primaryOverview.id, targetId);
        }
      }
    } else {
      const tierBuckets = new Map<number, string[][]>();
      for (const comp of components) {
        const minTier = Math.min(...comp.map((id) => tierById.get(id) ?? 2));
        const list = tierBuckets.get(minTier) ?? [];
        list.push(comp);
        tierBuckets.set(minTier, list);
      }
      const sortedTiers = [...tierBuckets.keys()].sort((a, b) => a - b);
      for (let i = 0; i < sortedTiers.length - 1; i += 1) {
        const upperAnchor = tierBuckets.get(sortedTiers[i])![0];
        const upperLeaf = upperAnchor.find((id) => (outDegree.get(id) ?? 0) === 0) ?? upperAnchor[upperAnchor.length - 1];
        for (const lowerComp of tierBuckets.get(sortedTiers[i + 1])!) {
          const lowerRoot = lowerComp.find((id) => (inDegree.get(id) ?? 0) === 0) ?? lowerComp[0];
          addLayoutEdge(`__virtual_tier_${virtualIdx++}`, upperLeaf, lowerRoot);
        }
      }
    }
  }

  const firstLayerNodeIds = new Set([...overviewIds].filter((id) => (inDegree.get(id) ?? 0) === 0));
  const computedPositions = await runElkLayered(`${canvasId}:backbone`, sortedStructural, elkEdges, dimsById, firstLayerNodeIds);
  if (annotationNodes.length > 0) {
    placeRightZoneAnnotations({ structuralNodes, structuralIds, annotationNodes, parsedEdges, dimsById, computedPositions });
  }
  return computedPositions;
}
