import type { CapsulePreviewData, EdgeModel, NodeModel, NodeZone } from "../../api/types";

export interface PositionedPoint {
  x: number;
  y: number;
}

export interface NodeDimensions {
  width: number;
  height: number;
}

export interface ArchitecturalZoneGuide {
  backbone: { minX: number; minY: number; maxX: number; maxY: number };
  annotations: { minX: number; minY: number; maxX: number; maxY: number };
  dividerX: number;
}

export interface BlueprintZoneFrame {
  zone: NodeZone;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  count: number;
}

export interface ParsedCanvasEdge {
  id: string;
  srcId: string;
  dstId: string;
  relation: EdgeModel["relation"];
}

const VALID_NODE_ZONES = new Set<NodeZone>(["entry", "core", "external", "crosscutting"]);

export function getNodeZone(node: Pick<NodeModel, "metadata">): NodeZone | null {
  const raw = node.metadata?.zone;
  return typeof raw === "string" && VALID_NODE_ZONES.has(raw as NodeZone)
    ? (raw as NodeZone)
    : null;
}

export const STRUCTURAL_NODE_KINDS = new Set<NodeModel["kind"]>([
  "module",
  "capsule",
  "artifact",
]);

export const GOVERNANCE_NODE_KINDS = new Set<NodeModel["kind"]>([
  "decision",
  "claim",
  "question",
]);

export const ANNOTATION_KIND_PRIORITY: Record<NodeModel["kind"], number> = {
  decision: 0,
  claim: 1,
  question: 2,
  evidence: 3,
  reference: 4,
  module: 5,
  capsule: 5,
  artifact: 5,
};

export const SUPPORT_ATTACHMENT_RELATIONS = new Set([
  "implements",
  "supports",
  "qualifies",
  "contradicts",
]);

export function isStructuralNode(node: Pick<NodeModel, "kind">): boolean {
  return STRUCTURAL_NODE_KINDS.has(node.kind);
}

/**
 * Identify a System Overview / Architecture Root module so it always anchors
 * Layer 0 (top center) of the architectural backbone.
 */
export function isOverviewRootNode(node: NodeModel): boolean {
  if (node.kind !== "module") return false;
  if (node.metadata?.repo_init_root === true) return true;
  const text = `${node.id} ${node.title}`;
  return (
    /(^|[-_/\s])(overview|root|architecture[-_ ]root|system[-_ ]overview)($|[-_/\s])/i.test(text) ||
    /总体架构|系统架构|架构总览|项目总览|整体架构|总览|根架构/.test(node.title)
  );
}

/**
 * Architectural layer tier heuristic (smaller number = placed higher in the stack):
 *   0 = System Overview / Root
 *   1 = Entry / Presentation / UI / CLI / API / Server / Workspace
 *   2 = Core Domain / Orchestration / Agent / Workflow / Engine / Service
 *   3 = Foundation / Storage / Clients / Providers / Adapters / Infra / Shared
 *   4 = Concrete Artifacts / Prototypes / Mockups
 */
export function classifyArchTier(node: NodeModel): number {
  if (node.kind === "artifact") return 4;
  if (isOverviewRootNode(node)) return 0;

  const text = `${node.id} ${node.title} ${node.source_ref ?? ""}`.toLowerCase();

  if (
    /\b(desktop|frontend|web|ui|ux|app|apps|cli|api|server|http|rest|graphql|router|controller|entry|portal|console|dashboard|studio|editor|workbench|workspace)\b/.test(
      text
    ) ||
    /前端|桌面|工作台|界面|交互|入口|控制台|命令行|接口层|应用层/.test(node.title)
  ) {
    return 1;
  }

  const isCoreOrchestrator =
    /\b(engine|agent|agents|workflow|pipeline|orchestrat\w*|runtime|compiler|planner|scheduler|domain|core|service|services|manager|analyzer|processor|worker)\b/.test(
      text
    ) || /引擎|智能体|编排|工作流|核心|流水线|运行时|编译器|调度|领域/.test(node.title);

  const isFoundation =
    /\b(client|clients|provider|providers|adapter|adapters|driver|drivers|sdk|storage|store|stores|db|database|sqlite|postgres|redis|cache|persist\w*|repo|repository|infra|infrastructure|foundation|shared|common|util|utils|base|config|schema|schemas|types|models|gateway|bridge|transport|io|fs)\b/.test(
      text
    ) ||
    /存储|数据库|缓存|基础设施|外部客户端|客户端适配|底层|共享|工具库|适配|驱动|模型接口|持久/.test(
      node.title
    );

  if (isFoundation && !isCoreOrchestrator) return 3;
  if (isCoreOrchestrator) return 2;
  if (isFoundation) return 3;
  return 2;
}

export function estimateNodeDimensions(
  node: NodeModel,
  capsulePreview?: CapsulePreviewData,
  hasConstraints = false
): NodeDimensions {
  const hasImage = Boolean(node.attachments?.some((a) => a.type === "image"));
  const attCount = node.attachments?.length ?? 0;
  const isCapsule = node.kind === "capsule";
  const hasExt = Boolean(node.metadata?.extension_point);

  const tileRows = isCapsule ? Math.ceil(Math.min(5, capsulePreview?.nodes.length ?? 0) / 2) : 0;
  const width = tileRows ? 328 : isCapsule || hasImage ? 292 : 264;
  let height = 118;
  if (isCapsule) {
    height = 178 + (tileRows ? 18 + tileRows * 28 : 0) + (hasConstraints ? 28 : 0);
    if (hasImage) height += 200;
    else if (attCount) height += 38;
  } else if (hasImage) {
    height = 292;
  } else {
    if (attCount > 0) height += 28;
    if ((node.content?.length ?? 0) > 52) height += 14;
  }
  if (hasExt) height += 26;
  return { width, height };
}

export function parseCanvasEdges(
  canvasId: string,
  edges: EdgeModel[],
  validIds: Set<string>
): ParsedCanvasEdge[] {
  const parsed: ParsedCanvasEdge[] = [];
  for (const e of edges) {
    if (e.status === "archived") continue;
    const srcParts = e.src_ref.split(":");
    const dstParts = e.dst_ref.split(":");
    const srcCanvas = srcParts[0]?.split("@")[0];
    const dstCanvas = dstParts[0]?.split("@")[0];
    const srcId = srcParts[1];
    const dstId = dstParts[1];
    if (
      srcCanvas === canvasId &&
      dstCanvas === canvasId &&
      srcId !== dstId &&
      validIds.has(srcId) &&
      validIds.has(dstId)
    ) {
      parsed.push({ id: e.id, srcId, dstId, relation: e.relation });
    }
  }
  return parsed;
}

export function hasLayoutPath(adj: Map<string, Set<string>>, from: string, target: string): boolean {
  if (from === target) return true;
  const visited = new Set<string>([from]);
  const queue = [from];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const nexts = adj.get(cur);
    if (!nexts) continue;
    for (const nxt of nexts) {
      if (nxt === target) return true;
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return false;
}

export function resolveDims(
  node: NodeModel,
  measuredDims: Record<string, Partial<NodeDimensions>>
): NodeDimensions {
  const est = estimateNodeDimensions(node);
  const measured = measuredDims[node.id];
  return {
    width: Math.max(est.width, Math.ceil(measured?.width ?? 0)),
    height: Math.max(est.height, Math.ceil(measured?.height ?? 0)),
  };
}

export function getUndirectedComponents(
  nodeIds: string[],
  edges: Array<{ u: string; v: string }>
): string[][] {
  const adj = new Map<string, Set<string>>();
  for (const id of nodeIds) adj.set(id, new Set());
  for (const e of edges) {
    adj.get(e.u)?.add(e.v);
    adj.get(e.v)?.add(e.u);
  }
  const visited = new Set<string>();
  const comps: string[][] = [];
  for (const id of nodeIds) {
    if (visited.has(id)) continue;
    const comp: string[] = [];
    const queue = [id];
    visited.add(id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    comps.push(comp);
  }
  return comps;
}
