import { create } from "zustand";
import { useWorkspaceStore } from "./useWorkspaceStore";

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
  dispatchNodeIds: [],
  openPeek(sessionId) {
    const ws = useWorkspaceStore.getState();
    if (ws.canvasInspectorOpen) {
      ws.setRightSidebarOpen(false);
    }
    set({ peekSessionId: sessionId });
  },
  closePeek() {
    set({ peekSessionId: null });
  },
  requestDispatch(nodeIds) {
    set((s) => ({
      dispatchNodeIds: [...new Set(nodeIds)],
      dispatchFocusNonce: s.dispatchFocusNonce + 1,
    }));
  },
  clearDispatchRequest() {
    set({ dispatchNodeIds: [] });
  },
  reset() {
    set({ peekSessionId: null, dispatchNodeIds: [] });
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
