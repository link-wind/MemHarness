import type {
  CodingAgentId,
  CodingPermissionMode,
  CodingTransport,
  ExecutionLocation,
  NodeModel,
} from "../../api/types";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";

export function reportError(error: unknown) {
  useWorkspaceStore.getState().pushToast(error instanceof Error ? error.message : String(error), "error");
}

export async function createThread(node?: NodeModel) {
  const canvasId = useCanvasStore.getState().activeCanvasId;
  if (!canvasId || (node && node.canvas_id !== canvasId)) return;
  const zh = useWorkspaceStore.getState().locale === "zh";
  try {
    const session = await useAgentThreadsStore.getState().createSession(canvasId, {
      title: node?.title ?? (zh ? "新会话" : "New session"),
      bound_node_ids: node ? [node.id] : [],
    });
    if (session && useCanvasStore.getState().activeCanvasId === canvasId) {
      useWorkspaceStore.getState().openAgentsSession(session.id);
    }
  } catch (err) {
    reportError(err);
  }
}

export function requestNodeDispatch(node: NodeModel) {
  const ws = useWorkspaceStore.getState();
  const inEmbeddedGraph =
    ws.activePage === "bots" && ws.deskTool === "canvas" && ws.memoryViewMode === "graph";
  if (!inEmbeddedGraph) {
    void createThread(node);
    return;
  }
  useCanvasStore.getState().setSelectedNodeId(node.id);
  useCanvasMissionStore.getState().openDispatch([node.id]);
}

export interface CanvasDispatchParams {
  canvasId: string;
  nodeIds: string[];
  nodeTitles: string[];
  prompt: string;
  codingAgent: CodingAgentId;
  providerInstanceId?: string;
  model?: string;
  reasoningEffort?: string | null;
  permissionMode?: CodingPermissionMode;
  executionLocation?: ExecutionLocation;
  transport?: CodingTransport;
}

export async function dispatchFromCanvas({
  canvasId,
  nodeIds,
  nodeTitles,
  prompt,
  codingAgent,
  providerInstanceId,
  model,
  reasoningEffort,
  permissionMode,
  executionLocation,
  transport,
}: CanvasDispatchParams) {
  const text = prompt.trim();
  if (!text || !nodeIds.length) return null;
  const zh = useWorkspaceStore.getState().locale === "zh";
  const primaryTitle = nodeTitles[0]?.trim() || text.slice(0, 32);
  const title =
    nodeTitles.length > 1
      ? `${primaryTitle} +${nodeTitles.length - 1}`
      : primaryTitle;
  try {
    const threads = useAgentThreadsStore.getState();
    const nextInstance = providerInstanceId && providerInstanceId !== codingAgent ? providerInstanceId : undefined;
    const session = await threads.createSession(canvasId, {
      title,
      bound_node_ids: nodeIds,
      executor: codingAgent,
      ...(nextInstance ? { provider_instance_id: nextInstance } : {}),
      ...(model ? { model } : {}),
      ...(reasoningEffort !== undefined ? { reasoning_effort: reasoningEffort } : {}),
    });
    if (!session) return null;
    if (model) {
      useWorkspaceStore.getState().rememberModelChoice({
        executor: codingAgent,
        ...(nextInstance ? { provider_instance_id: nextInstance } : {}),
        model,
        reasoning_effort: reasoningEffort ?? null,
      });
    }
    useCanvasMissionStore.getState().openPeek(session.id);
    void threads
      .launch(canvasId, "coding", {
        idempotency_key: crypto.randomUUID(),
        session_id: session.id,
        prompt: text,
        coding_agent: codingAgent,
        ...(nextInstance ? { provider_instance_id: nextInstance } : {}),
        ...(model ? { model } : {}),
        ...(reasoningEffort !== undefined ? { reasoning_effort: reasoningEffort } : {}),
        ...(permissionMode ? { permission_mode: permissionMode } : {}),
        ...(executionLocation ? { execution_location: executionLocation } : {}),
        ...(transport ? { transport } : {}),
        focused_node_id: nodeIds[0],
      })
      .then(() => {
        void useWorkspaceStore.getState().refreshRepoStatus(canvasId);
      })
      .catch(reportError);
    useWorkspaceStore
      .getState()
      .pushToast(
        zh ? `已派发给 ${codingAgent}：${title}` : `Dispatched to ${codingAgent}: ${title}`,
        "info",
      );
    return session;
  } catch (err) {
    reportError(err);
    return null;
  }
}

export async function openPromptInChat(prompt: string, title?: string, targetCanvasId?: string | null) {
  const text = prompt.trim();
  if (!text) return;
  const canvasId = targetCanvasId ?? useCanvasStore.getState().activeCanvasId;
  if (!canvasId) return;
  const workspace = useWorkspaceStore.getState();
  const zh = workspace.locale === "zh";
  try {
    const threads = useAgentThreadsStore.getState();
    const session = await threads.createSession(canvasId, {
      title: title?.trim() || (zh ? "新会话" : "New session"),
    });
    if (!session) return;
    threads.setDraft(session.id, text);
    if (useWorkspaceStore.getState().activePage !== "bots") {
      useWorkspaceStore.getState().setActivePage("bots");
    }
    useWorkspaceStore.getState().showDeskTool(null);
    useWorkspaceStore.getState().openAgentsSession(session.id, canvasId);
  } catch (err) {
    reportError(err);
  }
}
