// Zero-dependency coordinator bridge breaking the workspace <-> canvas <-> repo store cycle.
// Strict DAG: storeEvents <- useWorkspaceStore / workspaceView <- useCanvasStore <- useRepoStore.

export interface CanvasCoordinator {
  getActiveCanvasId(): string | null;
  isLoadingCanvas(): boolean;
  selectCanvas(canvasId: string | null): Promise<void>;
  reset(): Promise<void>;
  refreshLint(): Promise<void>;
  focusNode(nodeId: string, canvasId?: string): void;
}

export interface RepoCoordinator {
  reset(): void;
  selectCheckout(checkoutId?: string): void;
  openFile(path: string): Promise<void>;
  openDiff(path?: string, staged?: boolean): Promise<void>;
  refresh(): Promise<void>;
}

const noopCanvas: CanvasCoordinator = {
  getActiveCanvasId: () => null,
  isLoadingCanvas: () => false,
  selectCanvas: async () => {},
  reset: async () => {},
  refreshLint: async () => {},
  focusNode: () => {},
};

const noopRepo: RepoCoordinator = {
  reset: () => {},
  selectCheckout: () => {},
  openFile: async () => {},
  openDiff: async () => {},
  refresh: async () => {},
};

let canvasCoordinator: CanvasCoordinator = noopCanvas;
let repoCoordinator: RepoCoordinator = noopRepo;

export function registerCanvasCoordinator(coordinator: CanvasCoordinator): void {
  canvasCoordinator = coordinator;
}

export function registerRepoCoordinator(coordinator: RepoCoordinator): void {
  repoCoordinator = coordinator;
}

export const getActiveCanvasId = (): string | null => canvasCoordinator.getActiveCanvasId();
export const isLoadingCanvas = (): boolean => canvasCoordinator.isLoadingCanvas();
export const selectCanvas = (canvasId: string | null): Promise<void> => canvasCoordinator.selectCanvas(canvasId);
export const resetCanvas = (): Promise<void> => canvasCoordinator.reset();
export const refreshCanvasLint = (): Promise<void> => canvasCoordinator.refreshLint();
export const focusCanvasNode = (nodeId: string, canvasId?: string): void =>
  canvasCoordinator.focusNode(nodeId, canvasId);

export const resetRepo = (): void => repoCoordinator.reset();
export const selectRepoCheckout = (checkoutId?: string): void => repoCoordinator.selectCheckout(checkoutId);
export const openRepoFile = (path: string): Promise<void> => repoCoordinator.openFile(path);
export const openRepoDiff = (path?: string, staged?: boolean): Promise<void> =>
  repoCoordinator.openDiff(path, staged);
export const refreshRepo = (): Promise<void> => repoCoordinator.refresh();
