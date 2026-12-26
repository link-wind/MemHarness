import { create } from "zustand";
import { useWorkspaceStore } from "./useWorkspaceStore";

const EMPTY_IDS: string[] = [];

export interface CanvasMissionState {
  peekSessionId: string | null;
  dispatchFocusNonce: number;
  dispatchNodeIds: string[];
  openPeek: (sessionId: string) => void;
  closePeek: () => void;
  requestDispatch: (nodeIds: string[]) => void;
  clearDispatchRequest: () => void;
  reset: () => void;
}

export const useCanvasMissionStore = create<CanvasMissionState>((set) => ({
  peekSessionId: null,
  dispatchFocusNonce: 0,
  dispatchNodeIds: EMPTY_IDS,
  openPeek(sessionId) {
    const ws = useWorkspaceStore.getState();
    if (ws.canvasInspectorOpen) {
      ws.setRightSidebarOpen(false);
    }
    set((s) => (s.peekSessionId === sessionId ? s : { peekSessionId: sessionId }));
  },
  closePeek() {
    set((s) => (s.peekSessionId === null ? s : { peekSessionId: null }));
  },
  requestDispatch(nodeIds) {
    const unique = [...new Set(nodeIds)];
    set((s) => ({
      dispatchNodeIds: unique.length ? unique : EMPTY_IDS,
      dispatchFocusNonce: s.dispatchFocusNonce + 1,
    }));
  },
  clearDispatchRequest() {
    set((s) => (s.dispatchNodeIds.length ? { dispatchNodeIds: EMPTY_IDS } : s));
  },
  reset() {
    set((s) =>
      s.peekSessionId === null && s.dispatchNodeIds.length === 0
        ? s
        : { peekSessionId: null, dispatchNodeIds: EMPTY_IDS },
    );
  },
}));

useWorkspaceStore.subscribe((next, prev) => {
  const mission = useCanvasMissionStore.getState();
  if (next.client !== prev.client || next.workspace?.workspace_dir !== prev.workspace?.workspace_dir) {
    mission.reset();
    return;
  }
  if (!mission.peekSessionId) return;
  const inGraph = next.activePage === "bots" && next.deskTool === "canvas" && next.memoryViewMode === "graph";
  if (!inGraph || next.canvasInspectorOpen) {
    mission.closePeek();
  }
});
