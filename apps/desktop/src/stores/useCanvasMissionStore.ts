import { create } from "zustand";
import { useWorkspaceStore } from "./useWorkspaceStore";

const EMPTY_IDS: string[] = [];

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, idx) => id === b[idx]);
}

export interface CanvasMissionState {
  peekSessionId: string | null;
  draftNodeIds: string[];
  openPeek: (sessionId: string) => void;
  closePeek: () => void;
  openDispatch: (nodeIds: string[]) => void;
  addDraftNode: (nodeId: string) => void;
  removeDraftNode: (nodeId: string) => void;
  closeDispatch: () => void;
  reset: () => void;
}

export const useCanvasMissionStore = create<CanvasMissionState>((set) => ({
  peekSessionId: null,
  draftNodeIds: EMPTY_IDS,
  openPeek(sessionId) {
    const ws = useWorkspaceStore.getState();
    if (ws.canvasInspectorOpen) ws.setRightSidebarOpen(false);
    set((s) =>
      s.peekSessionId === sessionId && s.draftNodeIds.length === 0
        ? s
        : { peekSessionId: sessionId, draftNodeIds: EMPTY_IDS },
    );
  },
  closePeek() {
    set((s) => (s.peekSessionId === null ? s : { peekSessionId: null }));
  },
  openDispatch(nodeIds) {
    const unique = [...new Set(nodeIds.filter(Boolean))];
    if (!unique.length) return;
    const ws = useWorkspaceStore.getState();
    if (ws.canvasInspectorOpen) ws.setRightSidebarOpen(false);
    set((s) =>
      s.peekSessionId === null && sameIds(s.draftNodeIds, unique)
        ? s
        : { peekSessionId: null, draftNodeIds: unique },
    );
  },
  addDraftNode(nodeId) {
    if (!nodeId) return;
    set((s) => (s.draftNodeIds.includes(nodeId) ? s : { draftNodeIds: [...s.draftNodeIds, nodeId] }));
  },
  removeDraftNode(nodeId) {
    set((s) => {
      if (!s.draftNodeIds.includes(nodeId)) return s;
      const next = s.draftNodeIds.filter((id) => id !== nodeId);
      return { draftNodeIds: next.length ? next : EMPTY_IDS };
    });
  },
  closeDispatch() {
    set((s) => (s.draftNodeIds.length === 0 ? s : { draftNodeIds: EMPTY_IDS }));
  },
  reset() {
    set((s) =>
      s.peekSessionId === null && s.draftNodeIds.length === 0
        ? s
        : { peekSessionId: null, draftNodeIds: EMPTY_IDS },
    );
  },
}));

useWorkspaceStore.subscribe((next, prev) => {
  const mission = useCanvasMissionStore.getState();
  if (next.client !== prev.client || next.workspace?.workspace_dir !== prev.workspace?.workspace_dir) {
    mission.reset();
    return;
  }
  if (!mission.peekSessionId && !mission.draftNodeIds.length) return;
  const inGraph = next.activePage === "bots" && next.deskTool === "canvas" && next.memoryViewMode === "graph";
  if (!inGraph || next.canvasInspectorOpen) {
    mission.reset();
  }
});
