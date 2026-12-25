import type { NodeModel } from "../../api/types";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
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
