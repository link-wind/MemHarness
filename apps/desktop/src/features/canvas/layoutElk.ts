import type { NodeModel } from "../../api/types";
import {
  estimateNodeDimensions,
  type NodeDimensions,
  type PositionedPoint,
} from "./layoutModel";

type ElkInstance = {
  layout: (graph: Record<string, unknown>) => Promise<{
    children?: Array<{ id: string; x?: number; y?: number }>;
  }>;
};

let elkInstancePromise: Promise<ElkInstance> | null = null;

async function getElkInstance(): Promise<ElkInstance> {
  if (!elkInstancePromise) {
    elkInstancePromise = import("elkjs/lib/elk.bundled.js").then(
      (mod) => new mod.default() as unknown as ElkInstance
    );
  }
  return elkInstancePromise;
}

export async function runElkLayered(
  graphId: string,
  nodes: NodeModel[],
  elkEdges: Array<{ id: string; sources: string[]; targets: string[] }>,
  dimsById: Map<string, NodeDimensions>,
  firstLayerNodeIds: Set<string>
): Promise<Map<string, PositionedPoint>> {
  const graph = {
    id: graphId,
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.layering.strategy": "NETWORK_SIMPLEX",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.thoroughness": "16",
      "elk.spacing.nodeNode": "96",
      "elk.layered.spacing.nodeNodeBetweenLayers": "124",
      "elk.spacing.edgeNode": "44",
      "elk.layered.spacing.edgeNodeBetweenLayers": "44",
      "elk.spacing.edgeEdge": "26",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "26",
      "elk.layered.mergeEdges": "false",
    },
    children: nodes.map((n) => {
      const dim = dimsById.get(n.id) ?? estimateNodeDimensions(n);
      const child: Record<string, unknown> = {
        id: n.id,
        width: dim.width,
        height: dim.height,
      };
      if (firstLayerNodeIds.has(n.id)) {
        child.layoutOptions = {
          "elk.layered.layering.layerConstraint": "FIRST",
        };
      }
      return child;
    }),
    edges: elkEdges,
  };

  const elk = await getElkInstance();
  const laidOut = await elk.layout(graph);
  const out = new Map<string, PositionedPoint>();
  for (const child of laidOut.children || []) {
    out.set(child.id, {
      x: Math.round(child.x ?? 40),
      y: Math.round(child.y ?? 40),
    });
  }
  return out;
}
