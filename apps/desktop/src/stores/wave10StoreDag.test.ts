// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MemCanvasApiClient } from "../api/client";
import type { GitDiff, WorkspaceInfo } from "../api/types";
import { useCanvasStore } from "./useCanvasStore";
import { useRepoStore } from "./useRepoStore";
import { useWorkspaceStore } from "./useWorkspaceStore";

async function readStoreSource(file: string): Promise<string> {
  const fsSpecifier = "node:fs";
  const pathSpecifier = "node:path";
  const { readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as {
    readFileSync(path: string, encoding: "utf8"): string;
  };
  const { dirname, resolve } = (await import(/* @vite-ignore */ pathSpecifier)) as {
    dirname(path: string): string;
    resolve(...paths: string[]): string;
  };
  const { fileURLToPath } = (await import(/* @vite-ignore */ "node:url" as string)) as {
    fileURLToPath(url: string): string;
  };
  return readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), file), "utf8");
}

describe("wave10 store DAG cycle break", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      client: null,
      workspace: null,
      canvases: [],
      activePage: "bots",
      deskTool: null,
      memoryViewMode: "list",
      memoryHighlight: null,
      canvasOriginId: null,
      repoStatus: null,
    });
    useCanvasStore.setState({
      activeCanvasId: null,
      loadingCanvas: false,
      loadingReplay: false,
      replaySnapshot: null,
      nodeFocusRequest: null,
    });
    useRepoStore.getState().reset();
  });

  it("removes all imports of useCanvasStore and useRepoStore from workspace store modules", async () => {
    for (const file of ["useWorkspaceStore.ts", "workspaceView.ts", "storeEvents.ts"]) {
      const source = await readStoreSource(file);
      expect(source).not.toMatch(/\bfrom\s+["']\.\/use(Canvas|Repo)Store["']/);
      expect(source).not.toMatch(/\bimport\s*\(\s*["']\.\/use(Canvas|Repo)Store["']\s*\)/);
    }
  });

  it("gracefully no-ops when useWorkspaceStore is imported without canvas/repo stores", async () => {
    vi.resetModules();
    const standalone = await import("./useWorkspaceStore");
    const events = await import("./storeEvents");
    expect(events.getActiveCanvasId()).toBeNull();
    expect(events.isLoadingCanvas()).toBe(false);
    await expect(events.selectCanvas("c_none")).resolves.toBeUndefined();
    await expect(events.resetCanvas()).resolves.toBeUndefined();
    await expect(events.refreshCanvasLint()).resolves.toBeUndefined();
    expect(() => events.focusCanvasNode("n_1")).not.toThrow();
    expect(() => events.resetRepo()).not.toThrow();
    standalone.useWorkspaceStore.getState().openProjectMemoryList("n_1");
    expect(standalone.useWorkspaceStore.getState().memoryHighlight).toBe("n_1");
    expect(standalone.useWorkspaceStore.getState().canvasOriginId).toBeNull();
  });

  it("coordinates openProjectMemoryList and focusCanvasNode through storeEvents", () => {
    const enterReplay = vi.fn().mockResolvedValue(undefined);
    const focusCanvas = vi.fn();
    const origEnter = useCanvasStore.getState().enterSnapshotReplay;
    const origFocus = useCanvasStore.getState().focusCanvasNode;

    useCanvasStore.setState({
      activeCanvasId: "c_alpha",
      loadingReplay: true,
      enterSnapshotReplay: enterReplay,
      focusCanvasNode: focusCanvas,
    });

    try {
      useWorkspaceStore.getState().openProjectMemoryList("node_42");
      expect(useWorkspaceStore.getState().deskTool).toBe("canvas");
      expect(useWorkspaceStore.getState().memoryViewMode).toBe("list");
      expect(useWorkspaceStore.getState().memoryHighlight).toBe("node_42");
      expect(useWorkspaceStore.getState().canvasOriginId).toBe("c_alpha");

      useWorkspaceStore.getState().focusCanvasNode("node_99", "c_alpha");
      expect(useWorkspaceStore.getState().memoryViewMode).toBe("graph");
      expect(enterReplay).toHaveBeenCalledWith(null);
      expect(focusCanvas).toHaveBeenCalledWith("node_99", "c_alpha");
    } finally {
      useCanvasStore.setState({
        enterSnapshotReplay: origEnter,
        focusCanvasNode: origFocus,
      });
    }
  });

  it("coordinates openRepoDiff and workspace reset through storeEvents", async () => {
    const diff: GitDiff = {
      is_git_repo: true,
      compare: "staged",
      diff: "+hello",
      truncated: false,
    };
    const ws1: WorkspaceInfo = {
      project_id: "p1",
      name: "One",
      workspace_dir: "/tmp/ws1",
      repo_root: "/tmp/repo1",
      schema_version: 2,
      default_actor: "human",
      canvases: [],
    } as unknown as WorkspaceInfo;
    const ws2: WorkspaceInfo = { ...ws1, project_id: "p2", workspace_dir: "/tmp/ws2", repo_root: "/tmp/repo2" };

    const getGitDiff = vi.fn().mockResolvedValue(diff);
    const getGitStatus = vi.fn().mockResolvedValue({ is_git_repo: true, branch: "main", clean: true, head_sha: "abc", staged: [], unstaged: [], untracked: [] });
    const listCheckouts = vi.fn().mockResolvedValue([{ id: "wt_1", status: "ready" }]);
    const getRepoFiles = vi.fn().mockResolvedValue({ files: [] });
    const client = { getGitDiff, getGitStatus, listCheckouts, getRepoFiles } as unknown as MemCanvasApiClient;

    useWorkspaceStore.setState({ client, workspace: ws1 });
    await useWorkspaceStore.getState().openRepoDiff("src/app.ts", true, "wt_1");
    expect(useWorkspaceStore.getState().deskTool).toBe("files");
    expect(useRepoStore.getState().checkoutId).toBe("wt_1");
    expect(useRepoStore.getState().diff?.diff).toBe("+hello");
    expect(getGitDiff).toHaveBeenCalledWith("src/app.ts", true, "wt_1");

    // Switching workspace resets repo store via subscribe -> storeEvents.resetRepo()
    useWorkspaceStore.setState({ workspace: ws2 });
    expect(useRepoStore.getState().checkoutId).toBeUndefined();
    expect(useRepoStore.getState().diff).toBeUndefined();
  });
});
