import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemCanvasApiClient } from "../../api/client";
import type { RepoFile, WorkbenchBot } from "../../api/types";
import { runtimeSync } from "../../runtime/runtimeSync";
import { requestSwitch, SwitchCancelledError, useSwitchGuard } from "../../runtime/switchGuard";
import { useWorkspaceRuntime } from "../../runtime/useWorkspaceRuntime";
import { useRepoStore } from "../../stores/useRepoStore";
import { useStreamingTextStore } from "../../stores/useStreamingTextStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { DeskDialog } from "../bots/DeskDialog";
import { RepoPage } from "../repo/RepoPage";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  useRepoStore.getState().reset();
  useStreamingTextStore.getState().reset();
  useSwitchGuard.setState({ pending: undefined });
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

describe("Wave 6B frontend regression fixes", () => {
  it("does not trigger useRepoStore.refresh on sync.reset when git is null, files empty, and not on files page", () => {
    let onEvent: ((ev: { event_type: string; canvas_id?: string }) => void) | undefined;
    vi.spyOn(runtimeSync, "connect").mockImplementation((_client, _valid, handler) => {
      onEvent = handler as typeof onEvent;
      return () => {};
    });
    vi.spyOn(runtimeSync, "onCatalog").mockReturnValue(() => true);

    const client = new MemCanvasApiClient({ baseUrl: "http://localhost", token: "", mode: "web" });
    const refreshSpy = vi.spyOn(useRepoStore.getState(), "refresh").mockResolvedValue();
    vi.spyOn(useWorkspaceStore.getState(), "refreshWorkspaceLists").mockResolvedValue(undefined as never);

    useRepoStore.setState({ git: null, files: [] });
    useWorkspaceStore.setState({
      client,
      connectionState: "ready",
      activePage: "bots",
      deskTool: null,
      workspace: { workspace_dir: "/ws", name: "ws", canvas_count: 1, capsule_count: 0 },
    });

    const { unmount } = renderHook(() => useWorkspaceRuntime());
    act(() => {
      onEvent?.({ event_type: "sync.reset" });
    });
    expect(refreshSpy).not.toHaveBeenCalled();
    unmount();
  });

  it("keeps RepoPage split panes mounted during loading and shows loading state instead of mirroring primary file", async () => {
    const client = new MemCanvasApiClient({ baseUrl: "http://localhost", token: "", mode: "web" });
    vi.spyOn(client, "getGitStatus").mockResolvedValue({
      bound: true, is_git_repo: true, branch: "main", head_sha: "abc", clean: true,
      ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [],
    });
    vi.spyOn(client, "listCheckouts").mockResolvedValue([]);
    vi.spyOn(client, "getRepoFiles").mockResolvedValue({ bound: true, files: [] });
    useWorkspaceStore.setState({
      client,
      locale: "en",
      workspace: { workspace_dir: "/ws-split", name: "ws", canvas_count: 0, capsule_count: 0 },
    });
    localStorage.setItem(
      JSON.stringify(["mc:wt-layout:v1", "/ws-split", "main"]),
      JSON.stringify({
        tabs: [
          { id: "file:a.ts", kind: "file", title: "a.ts", path: "a.ts" },
          { id: "file:b.ts", kind: "file", title: "b.ts", path: "b.ts" },
        ],
        activePrimaryId: "file:a.ts",
        splitDirection: "row",
        activeSecondaryId: "file:b.ts",
        ratio: 0.5,
      }),
    );
    const fileA: RepoFile = {
      path: "a.ts", content: "const alpha = 1;", uri: "a.ts", node_ids: [], nodes: [], drift_status: "ok",
    };
    useRepoStore.setState({
      file: fileA,
      path: "a.ts",
      filesByPath: { "a.ts": fileA },
      busy: true,
    });

    render(<RepoPage />);
    expect(await screen.findByText("const alpha = 1;")).toBeVisible();
    // Secondary pane (b.ts not loaded yet) must show Loading… instead of duplicating a.ts
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(screen.getAllByText("const alpha = 1;")).toHaveLength(1);
  });

  it("aborts switchGuard without opening a stale dialog if workspace switches while workspaceActivity is in flight", async () => {
    let resolveActivity!: (value: Record<string, string>) => void;
    const client = {
      workspaceActivity: vi.fn(
        () =>
          new Promise<Record<string, string>>((resolve) => {
            resolveActivity = resolve;
          }),
      ),
    } as unknown as MemCanvasApiClient;

    useWorkspaceStore.setState({
      client,
      workspace: { workspace_dir: "/ws-a", name: "A", canvas_count: 0, capsule_count: 0 },
    });

    const promise = requestSwitch(client, "en");
    await waitFor(() => expect(client.workspaceActivity).toHaveBeenCalled());

    useWorkspaceStore.setState({
      workspace: { workspace_dir: "/ws-b", name: "B", canvas_count: 0, capsule_count: 0 },
    });
    resolveActivity({ r1: "running" });

    await expect(promise).rejects.toBeInstanceOf(SwitchCancelledError);
    expect(useSwitchGuard.getState().pending).toBeUndefined();
  });

  it("renders unique command items in DeskDialog without duplicating 新建独立会话", () => {
    const bot = {
      id: "b1", canvas_id: "c1", name: "Bot", home_session_id: "s1",
    } as WorkbenchBot;
    const warnSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <DeskDialog
        sheet={{ kind: "commands", bot }}
        close={vi.fn()}
        zh
        sessions={[]}
        independent={[]}
        request={vi.fn()}
        change={vi.fn()}
        watch={vi.fn()}
        startPlan={vi.fn()}
        openSession={vi.fn()}
        actions={[
          { name: "session", label: "新建独立会话", run: vi.fn() },
          { name: "new", label: "新建独立会话", run: vi.fn() },
          { name: "plan", label: "新建目标分工", run: vi.fn() },
        ]}
      />,
    );
    expect(screen.getAllByRole("button", { name: "新建独立会话" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "新建目标分工" })).toBeVisible();
    const keyErrors = warnSpy.mock.calls.filter((args) => String(args[0]).includes("same key"));
    expect(keyErrors).toHaveLength(0);
  });

  it("does not notify Zustand subscribers when reasoning has already hit the 32768-char cap", () => {
    const full = "x".repeat(32768);
    useStreamingTextStore.getState().setSnapshot("r1", "hello", full);
    const prevRef = useStreamingTextStore.getState();
    const listener = vi.fn();
    const unsub = useStreamingTextStore.subscribe(listener);
    useStreamingTextStore.getState().appendDelta("r1", "", "more reasoning");
    unsub();

    expect(listener).not.toHaveBeenCalled();
    expect(useStreamingTextStore.getState()).toBe(prevRef);
  });

  it("caps useRepoStore filesByPath cache at 20 entries", async () => {
    const client = new MemCanvasApiClient({ baseUrl: "http://localhost", token: "", mode: "web" });
    vi.spyOn(client, "getRepoFile").mockImplementation(async (p) => ({
      path: p, content: p, uri: p, node_ids: [], nodes: [], drift_status: "ok",
    }));
    useWorkspaceStore.setState({
      client,
      workspace: { workspace_dir: "/ws", name: "ws", canvas_count: 0, capsule_count: 0 },
    });
    for (let i = 0; i < 25; i++) {
      await useRepoStore.getState().openFile(`f${i}.ts`);
    }
    const keys = Object.keys(useRepoStore.getState().filesByPath);
    expect(keys.length).toBe(20);
    expect(keys).not.toContain("f0.ts");
    expect(keys).toContain("f24.ts");
  });
});
