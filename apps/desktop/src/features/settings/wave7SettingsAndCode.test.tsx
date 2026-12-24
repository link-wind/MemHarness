import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MemCanvasApiClient } from "../../api/client";
import type { CodingPreferences, RepoFile, WorkspaceInfo } from "../../api/types";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useModalStore } from "../../stores/useModalStore";
import { useRepoStore } from "../../stores/useRepoStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { loadHighlight } from "../inspector/codeHighlight";
import { CodeViewer, languageForPath } from "../repo/CodeViewer";
import { SettingsPage } from "./SettingsPage";

vi.mock("../inspector/codeHighlight", () => ({
  loadHighlight: vi.fn(),
}));

const workspace: WorkspaceInfo = {
  workspace_dir: "/project",
  name: "Project",
  canvas_count: 1,
  capsule_count: 0,
};

const preferences: CodingPreferences = {
  preferred_coding_agent: "claude",
  auto_sync_drift_after_code_run: true,
  cli_overrides: {},
};

describe("Wave 7 Settings dirty guard & CodeViewer lazy Shiki", () => {
  const api = {
    getAgentAccount: vi.fn(),
    getHostMcpServers: vi.fn(),
    getWorkspaceMemory: vi.fn(),
    updateWorkspaceMemory: vi.fn(),
    getCodingPreferences: vi.fn(),
    updateCodingPreferences: vi.fn(),
    listCodingAgents: vi.fn(),
    exportCanvas: vi.fn(),
    downloadWorkspaceBackup: vi.fn(),
    restoreWorkspaceBackup: vi.fn(),
    getWorkspace: vi.fn(),
    listCanvases: vi.fn(),
    listCapsules: vi.fn(),
    listArtifacts: vi.fn(),
    getRepoStatus: vi.fn(),
    getCanvasDetail: vi.fn(),
    listCanvasEvents: vi.fn(),
    lintCanvas: vi.fn(),
  };

  beforeEach(async () => {
    vi.resetAllMocks();
    api.listCodingAgents.mockResolvedValue({ agents: [], ...preferences });
    api.getHostMcpServers.mockResolvedValue({
      builtin_memcanvas_enabled: true,
      servers: [],
      shadowed_by_agent: {},
    });
    api.getWorkspaceMemory.mockResolvedValue({ content: "# Initial", exists: true });
    api.updateWorkspaceMemory.mockResolvedValue({
      content: "# Edited",
      path: "/project/MEMORY.md",
      bytes: 8,
    });
    useWorkspaceStore.setState({
      ...useWorkspaceStore.getInitialState(),
      client: api as unknown as MemCanvasApiClient,
      workspace,
      locale: "en",
      pushToast: vi.fn(),
    });
    await useCanvasStore.getState().reset();
    useModalStore.setState(useModalStore.getInitialState(), true);
    useRepoStore.getState().reset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("closes SettingsPage immediately on Escape when clean", async () => {
    useModalStore.getState().openSettingsModal("memory");
    render(<SettingsPage />);
    await screen.findByDisplayValue("# Initial");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(useModalStore.getState().settingsModalOpen).toBe(false);
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  });

  it("guards dirty MemoryTab edits on Escape: keeps edits on cancel and closes on confirm", async () => {
    useModalStore.getState().openSettingsModal("memory");
    render(<SettingsPage />);
    const textarea = await screen.findByDisplayValue("# Initial");

    fireEvent.change(textarea, { target: { value: "# Unsaved draft" } });
    fireEvent.keyDown(window, { key: "Escape" });

    expect(useModalStore.getState().settingsModalOpen).toBe(true);
    expect(await screen.findByText("Discard unsaved changes?")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(useModalStore.getState().settingsModalOpen).toBe(true);
    expect(screen.getByDisplayValue("# Unsaved draft")).toBeVisible();

    // Clicking Back to app also triggers the discard guard while dirty.
    fireEvent.click(screen.getByRole("button", { name: "Back to app" }));
    expect(await screen.findByText("Discard unsaved changes?")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(useModalStore.getState().settingsModalOpen).toBe(false);
  });

  it("maps extensions accurately for CodeViewer lazy Shiki highlighting", () => {
    expect(languageForPath("src/app.ts")).toBe("typescript");
    expect(languageForPath("src/view.tsx")).toBe("tsx");
    expect(languageForPath("scripts/run.py")).toBe("python");
    expect(languageForPath("crates/lib.rs")).toBe("rust");
    expect(languageForPath("README.md")).toBe("markdown");
    expect(languageForPath("config/app.yml")).toBe("yaml");
    expect(languageForPath("notes.unknownext")).toBeUndefined();
    expect(languageForPath("Makefile")).toBeUndefined();
  });

  it("renders file lines immediately and upgrades cleanly with lazy Shiki tokens for .ts/.py", async () => {
    const mockedLoad = vi.mocked(loadHighlight);
    mockedLoad.mockResolvedValue((source: string) =>
      source.split("\n").map((line) => [
        { content: line, color: "var(--shiki-token-keyword)" },
      ])
    );

    const tsFile: RepoFile = {
      path: "src/example.ts",
      uri: "/project/src/example.ts",
      content: "const x = 1;\nexport default x;\n",
      node_ids: [],
      nodes: [],
      drift_status: "ok",
    };

    const { container } = render(<CodeViewer file={tsFile} />);
    expect(container.querySelector(".mc-code-block")).toBeTruthy();
    expect(screen.getByText("const x = 1;")).toBeVisible();

    await waitFor(() => {
      expect(mockedLoad).toHaveBeenCalledWith("typescript");
      const tokenSpan = screen.getByText("const x = 1;");
      expect(tokenSpan).toHaveStyle({ color: "var(--shiki-token-keyword)" });
    });

    cleanup();
    const pyFile: RepoFile = {
      ...tsFile,
      path: "scripts/worker.py",
      uri: "/project/scripts/worker.py",
      content: "def hello():\n    return 42\n",
    };
    render(<CodeViewer file={pyFile} />);
    await waitFor(() => {
      expect(mockedLoad).toHaveBeenCalledWith("python");
    });
  });

  it("keeps plain monospace text without crashing when Shiki rejects or for unknown extensions", async () => {
    const mockedLoad = vi.mocked(loadHighlight);
    mockedLoad.mockRejectedValue(new Error("chunk failed"));

    const tsFile: RepoFile = {
      path: "src/broken.ts",
      uri: "/project/src/broken.ts",
      content: "export const ok = true;\n",
      node_ids: [],
      nodes: [],
      drift_status: "ok",
    };
    render(<CodeViewer file={tsFile} />);
    await waitFor(() => expect(mockedLoad).toHaveBeenCalledWith("typescript"));
    expect(screen.getByText("export const ok = true;")).toBeVisible();

    cleanup();
    mockedLoad.mockClear();
    const unknownFile: RepoFile = {
      ...tsFile,
      path: "data/notes.customfmt",
      uri: "/project/data/notes.customfmt",
      content: "plain line content\n",
    };
    render(<CodeViewer file={unknownFile} />);
    expect(screen.getByText("plain line content")).toBeVisible();
    expect(mockedLoad).not.toHaveBeenCalled();
  });
});
