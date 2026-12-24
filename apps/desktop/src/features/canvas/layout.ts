import type { EdgeModel, NodeModel, ViewStateModel } from "../../api/types";
import { computeBackboneLayout, computePureAnnotationLayout } from "./layoutBackbone";
import {
  getNodeZone,
  isStructuralNode,
  parseCanvasEdges,
  resolveDims,
  type NodeDimensions,
  type PositionedPoint,
} from "./layoutModel";
import { computeZoneAwareLayout } from "./layoutZones";

export {
  classifyArchTier,
  estimateNodeDimensions,
  getNodeZone,
  GOVERNANCE_NODE_KINDS,
  isOverviewRootNode,
  isStructuralNode,
  STRUCTURAL_NODE_KINDS,
  type ArchitecturalZoneGuide,
  type BlueprintZoneFrame,
  type NodeDimensions,
  type PositionedPoint,
} from "./layoutModel";
export { computeArchitecturalZones, computeBlueprintZoneFrames } from "./layoutZones";

/**
 * Compute Two-Zone Software Architecture Layered Layout:
 *  - Left / Main Zone (Structural Backbone: module, capsule, artifact):
 *    Top-Down ELK layered hierarchy ordered by System Overview/Root -> Entry/UI/API ->
 *    Domain/Orchestration/Engine/Agent -> Foundation/Clients/Storage -> Artifacts,
 *    strictly honoring real `depends_on` direction (`caller` above `dependency`).
 *  - Right Zone (Governance & Context: decision, claim, question, evidence, reference):
 *    Separated by a clean horizontal gutter and vertically aligned to the structural
 *    layer(s) they govern or support, preventing annotations from hijacking module layers.
 *  - Pure-annotation fallback: if a canvas has no structural nodes, runs top-down ELK
 *    across all nodes with decisions/claims above supporting evidence.
 *  - Strictly preserves coordinates of `pinned_by_user = true` nodes unless `forceAll = true`.
 */
export async function computeAutoLayout(
  canvasId: string,
  nodes: NodeModel[],
  edges: EdgeModel[],
  viewStates: ViewStateModel[],
  forceAll = false,
  measuredDims: Record<string, Partial<NodeDimensions>> = {}
): Promise<Record<string, PositionedPoint>> {
  if (nodes.length === 0) return {};

  const existingMap = new Map(viewStates.map((v) => [v.node_id, v]));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const allNodeIds = new Set(nodes.map((n) => n.id));
  const dimsById = new Map(nodes.map((n) => [n.id, resolveDims(n, measuredDims)]));
  const parsedEdges = parseCanvasEdges(canvasId, edges, allNodeIds);

  if (nodes.some((n) => getNodeZone(n) !== null)) {
    return computeZoneAwareLayout(
      canvasId,
      nodes,
      parsedEdges,
      dimsById,
      existingMap,
      forceAll
    );
  }

  const structuralNodes = nodes.filter((n) => isStructuralNode(n));
  const annotationNodes = nodes.filter((n) => !isStructuralNode(n));

  const computedPositions =
    structuralNodes.length === 0
      ? await computePureAnnotationLayout(canvasId, nodes, parsedEdges, dimsById)
      : await computeBackboneLayout({
          canvasId,
          structuralNodes,
          annotationNodes,
          nodeById,
          parsedEdges,
          dimsById,
        });

  const result: Record<string, PositionedPoint> = {};
  for (const node of nodes) {
    const prev = existingMap.get(node.id);
    if (!forceAll && prev && prev.pinned_by_user) {
      result[node.id] = { x: prev.x, y: prev.y };
    } else {
      const pt = computedPositions.get(node.id);
      result[node.id] = pt ? { x: pt.x, y: pt.y } : { x: 40, y: 40 };
    }
  }
  return result;
}
