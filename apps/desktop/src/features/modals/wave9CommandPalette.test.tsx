import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BotView, WorkbenchBot } from "../../api/types";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useCommandRegistry } from "../../stores/useCommandRegistry";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { ResourcePanel } from "../bots/ResourcePanel";
import type { DeskNavigation } from "../bots/useDeskNavigation";
import { CommandPalette } from "./CommandPalette";

describe("Wave 9B unified CommandPalette & desk action registry", () => {
  afterEach(() => {
    cleanup();
    useCommandRegistry.getState().clearDeskContext();
    useModalStore.setState({ commandPaletteOpen: false, settingsModalOpen: false });
  });

  beforeEach(() => {
    useCommandRegistry.getState().clearDeskContext();
    useModalStore.setState({ commandPaletteOpen: true, settingsModalOpen: false });
    useWorkspaceStore.setState({
      locale: "zh",
      activePage: "bots",
      deskTool: null,
      client: null,
      workspace: null,
      canvases: [
        {
          id: "c-arch",
          title: "系统架构图",
          description: "Core architecture map",
          working_rev: 1,
          latest_version: 1,
          owner_scope: "human",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ],
      repoStatus: null,
    });
    useCanvasStore.setState({
      activeCanvasId: "c-arch",
      detail: null,
    });
  });

  it("prioritizes deskCommands on bots page, filters sessions, executes without switching to canvas, and clears cleanly", () => {
    const runPlan = vi.fn();
    const runPatrol = vi.fn();
    const openSession = vi.fn();
    const showDeskToolSpy = vi.spyOn(useWorkspaceStore.getState(), "showDeskTool");

    useCommandRegistry.getState().setDeskContext(
      [
        { id: "desk-plan", label: "新建目标分工", keywords: "plan", group: "当前工作台", run: runPlan },
        { id: "desk-patrol", label: "快速巡检", keywords: "look-around", group: "当前工作台", run: runPatrol },
      ],
      [
        { id: "sess-alpha", title: "修复鉴权超时会话", open: openSession },
      ],
    );

    render(<CommandPalette />);

    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("新建目标分工");
    expect(options[1]).toHaveTextContent("快速巡检");

    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "look-around" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(input, { key: "Enter" });

    expect(runPatrol).toHaveBeenCalledTimes(1);
    expect(showDeskToolSpy).not.toHaveBeenCalled();
    expect(useModalStore.getState().commandPaletteOpen).toBe(false);

    act(() => useModalStore.getState().openCommandPalette());
    const inputReopened = screen.getByRole("combobox");
    fireEvent.change(inputReopened, { target: { value: "鉴权超时" } });
    fireEvent.click(screen.getByRole("option", { name: /修复鉴权超时会话/ }));

    expect(openSession).toHaveBeenCalledTimes(1);
    expect(showDeskToolSpy).not.toHaveBeenCalled();

    act(() => {
      useCommandRegistry.getState().clearDeskContext();
      useModalStore.getState().openCommandPalette();
    });
    expect(screen.queryByRole("option", { name: /新建目标分工/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /修复鉴权超时会话/ })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /打开设置/ })).toBeInTheDocument();

    showDeskToolSpy.mockRestore();
  });

  it("keeps existing workspace and canvas items searchable and executable", () => {
    const showDeskToolSpy = vi.spyOn(useWorkspaceStore.getState(), "showDeskTool");
    const selectCanvasSpy = vi.spyOn(useCanvasStore.getState(), "selectCanvas").mockResolvedValue(undefined);
    useWorkspaceStore.setState({
      canvases: [
        {
          id: "c-other",
          title: "检索方案设计",
          description: "Retrieval design",
          working_rev: 1,
          latest_version: 1,
          owner_scope: "human",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ],
    });

    render(<CommandPalette />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "打开设置" } });
    fireEvent.click(screen.getByRole("option", { name: /打开设置/ }));
    expect(useModalStore.getState().settingsModalOpen).toBe(true);
    expect(showDeskToolSpy).not.toHaveBeenCalled();

    act(() => useModalStore.getState().openCommandPalette());
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "检索方案设计" } });
    fireEvent.click(screen.getByRole("option", { name: /检索方案设计/ }));
    expect(showDeskToolSpy).toHaveBeenCalledWith("canvas");
    expect(selectCanvasSpy).toHaveBeenCalledWith("c-other");

    showDeskToolSpy.mockRestore();
    selectCanvasSpy.mockRestore();
  });

  it("opens CommandPalette when clicking ResourcePanel's 更多操作 button", () => {
    useModalStore.setState({ commandPaletteOpen: false });
    const bot = {
      id: "b1",
      canvas_id: "c-arch",
      name: "Coordinator",
      role: "",
      home_session_id: "s-home",
      coordinator: 1,
      archived: 0,
    } as WorkbenchBot;
    const view = {
      workspace_id: "w1",
      canvas_id: "c-arch",
      bot_id: "b1",
      writable: true,
      bots: [bot],
      tasks: [],
    } as unknown as BotView;
    const desk = {
      view,
      showDeskTool: vi.fn(),
      sessionsById: {},
      zh: true,
      t: (cn: string, _en: string) => cn,
      bot,
      cid: "c-arch",
      homeLabel: "主对话",
      show: vi.fn(),
      archived: false,
      model: {
        pending: () => [],
        waiting: [],
        tasks: [],
        workState: () => "working",
        count: () => "0",
      },
      layout: {
        showInspector: false,
        right: true,
        setRight: vi.fn(),
        resource: "home",
        setResource: vi.fn(),
        search: "",
        match: () => true,
      },
      plan: {
        taskSnapshot: null,
        setFocusRequest: vi.fn(),
        taskId: null,
        setActiveTaskId: vi.fn(),
        highlight: undefined,
        returnToTask: vi.fn(),
        jump: vi.fn(),
        focusInStory: vi.fn(),
      },
      tabs: { chooseBot: vi.fn() },
      watcher: { monitor: undefined, setMonitor: vi.fn() },
    } as unknown as DeskNavigation;

    render(<ResourcePanel desk={desk} />);
    fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
    expect(useModalStore.getState().commandPaletteOpen).toBe(true);
    expect(desk.show).not.toHaveBeenCalled();
  });
});
