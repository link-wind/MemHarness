import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemCanvasApiClient } from "../../api/client";
import type { BotView, CanvasModel, WorkbenchBot, WorkspaceInfo } from "../../api/types";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { BotHome } from "./BotHome";
import { CompactRail } from "./CompactRail";
import { DeskTabs } from "./DeskTabs";
import type { DeskNavigation } from "./useDeskNavigation";
import { WorkspaceRail } from "./WorkspaceRail";

const workspace: WorkspaceInfo = {
  workspace_dir: "/tmp/empty-repo",
  name: "My Repo",
  canvas_count: 0,
  capsule_count: 0,
};

const bot: WorkbenchBot = {
  id: "b1",
  home_session_id: "s1",
  canvas_id: "c_auto",
  name: "Coordinator",
  role: "Lead",
  archived: 0,
  coordinator: 1,
};

const botView: BotView = {
  workspace_id: "w1",
  bot_id: bot.id,
  canvas_id: "c_auto",
  bots: [bot],
  writable: true,
  tasks: [],
  watermark: 1,
  before: null,
  timeline: [],
};

function makeDesk(overrides: Partial<DeskNavigation> = {}): DeskNavigation {
  const noop = vi.fn();
  return {
    view: botView,
    request: vi.fn().mockResolvedValue(botView),
    activePage: "bots",
    deskTool: "canvas",
    showDeskTool: vi.fn((tool) => useWorkspaceStore.getState().showDeskTool(tool)),
    sessionsById: {},
    activeRunBySession: {},
    zh: false,
    t: (_cn, en) => en,
    bot,
    cid: "c_auto",
    boardId: "c_auto",
    home: undefined,
    workers: [],
    independent: [],
    sheet: undefined,
    setSheet: noop,
    reading: {} as DeskNavigation["reading"],
    root: { current: null },
    dual: "View side by side",
    homeLabel: "Home chat",
    show: noop,
    back: noop,
    archived: false,
    busy: 0,
    model: {
      byBot: () => [],
      related: () => new Set(),
      forBot: () => [],
      mine: new Set(),
      count: () => "",
      ordered: [],
      matchesState: () => true,
      waiting: [],
      tasks: [],
      group: () => "closed",
      pending: () => [],
    },
    layout: {
      showDirectory: false,
      showInspector: false,
      query: "",
      setQuery: noop,
      searchOpen: false,
      setSearchOpen: noop,
      left: true,
      setLeft: noop,
      right: false,
      setRight: noop,
      resource: "home",
      setResource: noop,
      searchBox: { current: null },
      search: "",
      match: () => true,
      directory: false,
      setDirectory: noop,
    },
    plan: {
      taskSnapshot: undefined,
      setTaskSnapshot: noop,
      focusRequest: undefined,
      setFocusRequest: noop,
      taskId: null,
      taskSource: null,
      setTaskSource: noop,
      activeTaskId: null,
      editPlan: false,
      inlineGoal: false,
      setInlineGoal: noop,
      seedGoal: "",
      setSeedGoal: noop,
      currentTask: undefined,
      closed: false,
      draftTarget: undefined,
      setActiveTaskId: noop,
      draftSeedNodes: [],
      setDraftSeedNodes: noop,
      highlight: undefined,
      returnToTask: noop,
      jump: noop,
      focusInStory: noop,
      taskForSession: () => undefined,
    },
    tabs: {
      active: bot.home_session_id,
      tabs: [],
      main: true,
      lastEditor: { current: null },
      returnToOrigin: noop,
      closeTool: noop,
      tools: ["canvas"],
      select: noop,
      openSession: noop,
      closeTab: noop,
      chooseBot: noop,
    },
    watcher: {
      monitor: undefined,
      setMonitor: noop,
      storage: "[]",
      restoreFocus: { current: null },
      watch: noop,
      startWatch: noop,
    },
    ...overrides,
  } as DeskNavigation;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
  useCanvasStore.setState(useCanvasStore.getInitialState(), true);
  useAgentThreadsStore.setState(useAgentThreadsStore.getInitialState(), true);
});

describe("Single-shell desk & zero-friction startup", () => {
  it("auto-bootstraps a default canvas when BotHome opens a workspace with no canvas", async () => {
    const created: CanvasModel = { id: "c_auto", title: "My Repo" } as CanvasModel;
    const createCanvas = vi.fn().mockResolvedValue(created);
    const botHome = vi.fn().mockResolvedValue(botView);
    const client = {
      createCanvas,
      botHome,
      listCanvases: vi.fn().mockResolvedValue([created]),
      getWorkspace: vi.fn().mockResolvedValue({ ...workspace, canvas_count: 1 }),
      listCapsules: vi.fn().mockResolvedValue([]),
      listArtifacts: vi.fn().mockResolvedValue([]),
    } as unknown as MemCanvasApiClient;

    const refreshWorkspaceLists = vi.fn().mockImplementation(async () => {
      useWorkspaceStore.setState({ canvases: [created] });
      return [created];
    });
    const selectCanvas = vi.fn().mockImplementation(async (id: string | null) => {
      useCanvasStore.setState({ activeCanvasId: id });
    });

    vi.spyOn(useAgentThreadsStore.getState(), "loadSessions").mockResolvedValue(undefined);
    useWorkspaceStore.setState({
      locale: "en",
      client,
      workspace,
      canvases: [],
      refreshWorkspaceLists,
    });
    useCanvasStore.setState({ activeCanvasId: null, loadingCanvas: false, selectCanvas });

    render(<BotHome />);

    expect(screen.queryByRole("button", { name: "New blank canvas" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to canvas" })).toBeNull();
    expect(screen.queryByText("MemCanvas")).toBeNull();

    await waitFor(() => expect(createCanvas).toHaveBeenCalledTimes(1));
    expect(createCanvas).toHaveBeenCalledWith("My Repo");
    await waitFor(() => expect(refreshWorkspaceLists).toHaveBeenCalledWith(client, { skipRepoStatus: true }));
    await waitFor(() => expect(selectCanvas).toHaveBeenCalledWith("c_auto"));
    await waitFor(() => expect(botHome).toHaveBeenCalled());
    expect(botHome.mock.calls[0][0]).toBe("c_auto");
    expect(await screen.findByRole("button", { name: "Memory" })).toBeVisible();
  });

  it("does not loop when default canvas creation fails and allows Retry", async () => {
    const created: CanvasModel = { id: "c_retry", title: "My Repo" } as CanvasModel;
    const createCanvas = vi.fn()
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValueOnce(created);
    const client = {
      createCanvas,
      botHome: vi.fn().mockResolvedValue({ ...botView, canvas_id: "c_retry" }),
    } as unknown as MemCanvasApiClient;
    const refreshWorkspaceLists = vi.fn().mockResolvedValue([created]);
    const selectCanvas = vi.fn().mockImplementation(async (id: string | null) => {
      useCanvasStore.setState({ activeCanvasId: id });
    });

    vi.spyOn(useAgentThreadsStore.getState(), "loadSessions").mockResolvedValue(undefined);
    useWorkspaceStore.setState({
      locale: "en",
      client,
      workspace,
      canvases: [],
      refreshWorkspaceLists,
    });
    useCanvasStore.setState({ activeCanvasId: null, loadingCanvas: false, selectCanvas });

    render(<BotHome />);

    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(createCanvas).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "New blank canvas" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to canvas" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Project" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(createCanvas).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(selectCanvas).toHaveBeenCalledWith("c_retry"));
  });

  it("shows MemHarness branding without legacy escape buttons when no workspace is loaded", () => {
    useWorkspaceStore.setState({ locale: "en", workspace: null, client: null });
    render(<BotHome />);
    expect(screen.getByRole("heading", { name: "MemHarness" })).toBeVisible();
    expect(screen.queryByText("MemCanvas")).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to canvas" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Project" })).toBeVisible();
  });

  it("exposes one unified Memory button in the persistent rail and removes legacy agents/memory teleports", () => {
    const openMemory = vi.spyOn(useWorkspaceStore.getState(), "openProjectMemoryList");
    const setActivePage = vi.spyOn(useWorkspaceStore.getState(), "setActivePage");
    useWorkspaceStore.setState({ locale: "en", activePage: "bots", deskTool: "canvas", memoryViewMode: "list" });

    const { rerender } = render(
      <>
        <CompactRail desk={makeDesk()} />
        <WorkspaceRail desk={makeDesk()} />
      </>,
    );

    expect(screen.queryByRole("button", { name: /Temporal Memory/i })).toBeNull();
    const memoryButtons = screen.getAllByRole("button", { name: "Memory" });
    expect(memoryButtons).toHaveLength(1);
    expect(memoryButtons[0]).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(memoryButtons[0]);
    expect(openMemory).toHaveBeenCalledTimes(1);
    expect(setActivePage).not.toHaveBeenCalledWith("memory");

    const deskWithDir = makeDesk();
    deskWithDir.layout.directory = true;
    rerender(
      <>
        <CompactRail desk={deskWithDir} />
        <WorkspaceRail desk={deskWithDir} />
      </>,
    );
    expect(screen.queryByRole("button", { name: /Manage sessions/i })).toBeNull();
    expect(setActivePage).not.toHaveBeenCalledWith("agents");
  });

  it("labels DeskTabs canvas tool dynamically for list (Memory) vs graph (Canvas)", () => {
    useWorkspaceStore.setState({ locale: "en", activePage: "bots", deskTool: "files", memoryViewMode: "list" });
    const { rerender } = render(<DeskTabs desk={makeDesk({ deskTool: "files" })} />);

    const memoryTab = screen.getByRole("button", { name: "Memory" });
    expect(memoryTab).toBeVisible();
    expect(screen.queryByRole("button", { name: "Canvas" })).toBeNull();

    fireEvent.click(memoryTab);
    expect(useWorkspaceStore.getState()).toMatchObject({
      activePage: "bots",
      deskTool: "canvas",
      memoryViewMode: "list",
    });

    useWorkspaceStore.setState({ memoryViewMode: "graph", deskTool: "canvas" });
    rerender(<DeskTabs desk={makeDesk({ deskTool: "canvas" })} />);
    expect(screen.getByRole("button", { name: "Canvas" })).toBeVisible();
  });

  it("auto-collapses the wide sidebar into an Orca-style compact icon rail in tool views and restores it in chat", async () => {
    const canvas: CanvasModel = { id: "c_auto", title: "My Repo" } as CanvasModel;
    const client = {
      botHome: vi.fn().mockResolvedValue(botView),
      listCanvases: vi.fn().mockResolvedValue([canvas]),
      getWorkspace: vi.fn().mockResolvedValue({ ...workspace, canvas_count: 1 }),
      listCapsules: vi.fn().mockResolvedValue([]),
      listArtifacts: vi.fn().mockResolvedValue([]),
      listMemoryNodes: vi.fn().mockResolvedValue([]),
      repoStatus: vi.fn().mockResolvedValue({
        repo_root: "/tmp/empty-repo",
        branch: "main",
        dirty_files: [{ path: "a.ts", status: "M" }, { path: "b.ts", status: "M" }],
        stale_code_ref_count: 1,
        missing_code_ref_count: 0,
      }),
    } as unknown as MemCanvasApiClient;

    vi.spyOn(useAgentThreadsStore.getState(), "loadSessions").mockResolvedValue(undefined);
    useWorkspaceStore.setState({
      locale: "en",
      activePage: "bots",
      deskTool: null,
      client,
      workspace: { ...workspace, canvas_count: 1 },
      canvases: [canvas],
      repoStatus: {
        repo_root: "/tmp/empty-repo",
        branch: "main",
        dirty_files: [
          { path: "a.ts", status: "M", staged: false, unstaged: true, untracked: false },
          { path: "b.ts", status: "M", staged: false, unstaged: true, untracked: false },
        ],
        stale_code_ref_count: 1,
        missing_code_ref_count: 0,
      } as never,
    });
    useCanvasStore.setState({ activeCanvasId: "c_auto", loadingCanvas: false });

    render(<BotHome />);

    // Main chat starts with BOTH the persistent leftmost 48px rail AND the expanded secondary workspace sidebar
    const rail = await screen.findByRole("navigation", { name: "Workbench rail" });
    const sidebar = await screen.findByRole("complementary", { name: "Workspace sidebar" });
    expect(rail).toBeVisible();
    expect(sidebar).toBeVisible();
    expect(rail.querySelector(".desk-rail-badge")).toHaveTextContent("2");
    expect(rail.querySelector(".desk-rail-dot.is-warn")).not.toBeNull();
    expect(within(sidebar).queryByRole("button", { name: "Memory" })).toBeNull();
    expect(within(sidebar).queryByRole("button", { name: "Files & Git" })).toBeNull();
    expect(screen.queryByRole("searchbox", { name: "Search" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Toggle sidebar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tasks" })).toBeNull();
    expect(screen.queryByRole("button", { name: "All sessions" })).toBeNull();
    expect(screen.queryByText("Sessions")).toBeNull();
    // Single-line Bot row keeps a small avatar and no redundant Home chat child
    const botBtn = sidebar.querySelector<HTMLButtonElement>('[data-bot="b1"]');
    expect(botBtn).not.toBeNull();
    expect(botBtn?.querySelector("img.desk-avatar")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Home chat" })).toBeNull();

    // Clicking the quiet Search button opens the inline search box on demand; Escape closes it
    fireEvent.click(screen.getByRole("button", { name: "Search (⌘K)" }));
    const searchInput = await screen.findByRole("searchbox", { name: "Search" });
    expect(searchInput).toBeVisible();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("searchbox", { name: "Search" })).toBeNull();

    // Clicking Chat on the persistent rail while already in chat toggles the secondary drawer while keeping the rail fixed
    fireEvent.click(within(rail).getByRole("button", { name: "Chat" }));
    expect(screen.getByRole("navigation", { name: "Workbench rail" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Workspace sidebar" })).toBeNull();
    fireEvent.click(within(rail).getByRole("button", { name: "Chat" }));
    expect(await screen.findByRole("complementary", { name: "Workspace sidebar" })).toBeVisible();

    // Entering Files & Git auto-collapses the secondary sidebar while keeping the leftmost rail permanently visible
    fireEvent.click(within(rail).getByRole("button", { name: "Files & Git" }));
    expect(screen.getByRole("navigation", { name: "Workbench rail" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Workspace sidebar" })).toBeNull();
    expect(within(rail).getByRole("button", { name: "Files & Git" })).toHaveAttribute("aria-pressed", "true");

    // Switching directly to Memory keeps the rail permanently fixed and highlights Memory
    fireEvent.click(within(rail).getByRole("button", { name: "Memory" }));
    expect(screen.getByRole("navigation", { name: "Workbench rail" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Workspace sidebar" })).toBeNull();
    expect(within(rail).getByRole("button", { name: "Memory" })).toHaveAttribute("aria-pressed", "true");

    // Keyboard shortcut '[' still toggles the secondary sidebar open and back closed while rail stays fixed
    fireEvent.keyDown(window, { key: "[" });
    expect(screen.getByRole("navigation", { name: "Workbench rail" })).toBeVisible();
    expect(await screen.findByRole("complementary", { name: "Workspace sidebar" })).toBeVisible();
    fireEvent.keyDown(window, { key: "[" });
    expect(screen.getByRole("navigation", { name: "Workbench rail" })).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Workspace sidebar" })).toBeNull();

    // Clicking Chat on the persistent rail returns to main chat and restores the secondary sidebar
    fireEvent.click(within(rail).getByRole("button", { name: "Chat" }));
    expect(screen.getByRole("navigation", { name: "Workbench rail" })).toBeVisible();
    expect(await screen.findByRole("complementary", { name: "Workspace sidebar" })).toBeVisible();
  });
});
