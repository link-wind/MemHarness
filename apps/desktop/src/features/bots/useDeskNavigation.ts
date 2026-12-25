import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import type { BotView } from "../../api/types";
import { useDeskThreads } from "../../stores/threadSelectors";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { type Sheet, type SheetState } from "./DeskDialog";
import { deskModel } from "./deskModel";
import { useDeskReading } from "./deskReading";
import { type Pair } from "./ExecutionDesk";
import { readPreference, savePreference, useBotHome } from "./useBotHome";
import { handleDeskKeyDown, useDeskKeys } from "./useDeskKeys";
import { useDeskPlanState } from "./useDeskPlanState";
import { useDeskTabs, type DeskTool } from "./useDeskTabs";

type Request = ReturnType<typeof useBotHome>["request"];
type Resource = "home" | "files";

export type DeskNavigation = ReturnType<typeof useDeskNavigation>;

export function useDeskNavigation(view: BotView, request: Request) {
  const {
    locale,
    activePage,
    deskTool,
    showDeskTool,
    memoryViewMode,
    memoryPanelOpen,
    setMemoryPanelOpen,
    canvasDirectoryOpen,
    canvasInspectorOpen,
    setLeftSidebarOpen,
    setRightSidebarOpen,
    sessionDirectoryOpen: directory,
    setSessionDirectoryOpen: setDirectory,
    pendingDeskSession,
    pushToast,
    pendingDraftNodeIds,
    pendingTaskId,
    consumePendingDraftNodes,
    consumePendingTaskId,
  } = useWorkspaceStore(useShallow((s) => ({
    locale: s.locale,
    activePage: s.activePage,
    deskTool: s.deskTool,
    showDeskTool: s.showDeskTool,
    memoryViewMode: s.memoryViewMode,
    memoryPanelOpen: s.memoryPanelOpen,
    setMemoryPanelOpen: s.setMemoryPanelOpen,
    canvasDirectoryOpen: s.canvasDirectoryOpen,
    canvasInspectorOpen: s.canvasInspectorOpen,
    setLeftSidebarOpen: s.setLeftSidebarOpen,
    setRightSidebarOpen: s.setRightSidebarOpen,
    sessionDirectoryOpen: s.sessionDirectoryOpen,
    setSessionDirectoryOpen: s.setSessionDirectoryOpen,
    pendingDeskSession: s.pendingDeskSession,
    pushToast: s.pushToast,
    pendingDraftNodeIds: s.pendingDraftNodeIds,
    pendingTaskId: s.pendingTaskId,
    consumePendingDraftNodes: s.consumePendingDraftNodes,
    consumePendingTaskId: s.consumePendingTaskId,
  })));
  const { sessionsById, inbox, activeRunBySession, runsById } = useDeskThreads(view.canvas_id);
  const zh = locale === "zh";
  const t = (cn: string, en: string) => (zh ? cn : en);
  const bot = view.bots.find((b) => b.id === view.bot_id)!;
  const cid = view.canvas_id;
  const boardId = useCanvasStore((s) => s.activeCanvasId) ?? cid;
  const inGraph = deskTool === "canvas" && memoryViewMode === "graph";
  const showDirectory = inGraph && canvasDirectoryOpen;
  const showInspector = inGraph && canvasInspectorOpen;
  const sessions = Object.values(sessionsById);
  const home = sessionsById[bot.home_session_id];
  const workers = sessions.filter((s) => !view.bots.some((b) => b.home_session_id === s.id));
  const independent = workers.filter(
    (s) => !s.archived && !view.tasks.some((task) => task.session_ids.includes(s.id)),
  );
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatLeft, setChatLeft] = useState(true);
  const [toolLeft, setToolLeft] = useState(false);
  const [right, setRight] = useState(false);
  const [resource, setResource] = useState<Resource>("home");
  const searchBox = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<SheetState>();
  const [monitor, setMonitor] = useState<Pair>();
  const autoCompact = Boolean(deskTool || monitor);
  useEffect(() => {
    setToolLeft(false);
    if (!autoCompact) setChatLeft(true);
  }, [deskTool, monitor, autoCompact]);
  const left = autoCompact ? toolLeft : chatLeft;
  const setLeft = (next: boolean | ((prev: boolean) => boolean)) => {
    if (autoCompact) {
      setToolLeft((prev) => (typeof next === "function" ? next(prev) : next));
    } else {
      setChatLeft((prev) => (typeof next === "function" ? next(prev) : next));
    }
  };
  const [tools, setTools] = useState<DeskTool[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const { perBot, setTabs, reading } = useDeskReading(view.workspace_id, cid);
  const active = perBot[bot.id]?.active || bot.home_session_id;
  const tabs = perBot[bot.id]?.tabs ?? [];
  const main = active === bot.home_session_id;
  const search = query.trim().toLowerCase();
  const match = (text: string) => text.toLowerCase().includes(search);
  const storage = JSON.stringify(["mc:pair", view.workspace_id, cid, bot.id]);
  const dual = t("并排查看", "View side by side");
  const homeLabel = t("主对话", "Home chat");
  const show = (kind: Sheet, owner = bot) => setSheet({ kind, bot: owner });
  const model = deskModel(view, bot, runsById, activeRunBySession, inbox, zh);
  const { byBot, pending } = model;

  function returnToOrigin() {
    showDeskTool(null);
  }
  function select(id: string, owner = bot) {
    setTabs((prev) => {
      const previous = prev[owner.id]?.tabs ?? [];
      const nextTabs = id === owner.home_session_id || previous.includes(id) ? previous : [...previous, id];
      return { ...prev, [owner.id]: { active: id, tabs: nextTabs } };
    });
  }

  const planState = useDeskPlanState({
    view,
    bot,
    request,
    runsById,
    pending,
    pendingDraftNodeIds,
    pendingTaskId,
    consumePendingDraftNodes,
    consumePendingTaskId,
    showDeskTool,
    select,
    setMonitor,
    setTools,
    setResource,
    setRight,
    setTabs,
    returnToOrigin,
    root,
    pushToast,
    t,
  });

  const tabState = useDeskTabs({
    view,
    bot,
    cid,
    activePage,
    deskTool,
    request,
    active,
    tabs,
    tools,
    setTools,
    setTabs,
    select,
    returnToOrigin,
    taskId: planState.taskId,
    taskSource: planState.taskSource,
    setTaskSource: planState.setTaskSource,
    activeTaskId: planState.activeTaskId,
    setActiveTaskId: planState.setActiveTaskId,
    setHighlight: planState.setHighlight,
    setMonitor,
    pendingDeskSession,
    root,
    pushToast,
    t,
  });

  function watch(pair: Pair) {
    returnToOrigin();
    savePreference(storage, JSON.stringify(pair));
    setMonitor(pair);
  }
  function startWatch(owner = bot, trigger?: HTMLElement) {
    const from = root.current?.querySelector<HTMLElement>('[data-bot="' + owner.id + '"]');
    restoreFocus.current = trigger ?? from ?? (document.activeElement as HTMLElement);
    if (owner.id !== bot.id) {
      void request({ bot_id: owner.id }).then((next) => {
        if (next) setSheet({ kind: "watch", bot: owner });
      });
      return;
    }
    let saved: unknown;
    try {
      saved = JSON.parse(readPreference(storage));
    } catch {
      /* No previous pair */
    }
    if (
      Array.isArray(saved) &&
      saved.length === 2 &&
      saved[0] !== saved[1] &&
      saved.every((id) => workers.some((s) => s.id === id))
    )
      return watch([saved[0], saved[1]]);
    const owned = byBot(bot)
      .flatMap((task) => task.session_ids)
      .map((id) => sessionsById[id])
      .filter((s) => s && !s.archived);
    if (owned.length === 2) return watch([owned[0].id, owned[1].id]);
    show("watch");
  }
  function back() {
    if (deskTool) returnToOrigin();
    else if (monitor) {
      setMonitor(undefined);
      requestAnimationFrame(() => restoreFocus.current?.focus({ preventScroll: true }));
    } else if (planState.taskSource) planState.returnToTask();
    else if (planState.activeTaskId || planState.inlineGoal) {
      planState.setActiveTaskId(null);
    } else if (!main) select(bot.home_session_id);
    else if (tools.length) showDeskTool(tools.at(-1)!);
  }
  useDeskKeys(activePage, (e) =>
    handleDeskKeyDown(e, {
      deskTool, inGraph, showDirectory, showInspector, memoryPanelOpen, monitor, search,
      searchOpen, searchBoxRef: searchBox, taskId: planState.taskId, main, directory,
      setLeftSidebarOpen, setRightSidebarOpen, setMemoryPanelOpen,
      setLeft, setRight, setQuery, setSearchOpen, setDirectory, back,
    }),
  );

  const busy = Object.values(activeRunBySession).length;
  const archived = !!bot.archived;
  return {
    view,
    request,
    activePage,
    deskTool,
    showDeskTool,
    sessionsById,
    activeRunBySession,
    zh,
    t,
    bot,
    cid,
    boardId,
    home,
    workers,
    independent,
    sheet,
    setSheet,
    reading,
    root,
    dual,
    homeLabel,
    show,
    back,
    archived,
    busy,
    model,
    layout: {
      showDirectory,
      showInspector,
      query,
      setQuery,
      searchOpen,
      setSearchOpen,
      left,
      setLeft,
      right,
      setRight,
      resource,
      setResource,
      searchBox,
      search,
      match,
      directory,
      setDirectory,
    },
    plan: {
      taskSnapshot: planState.taskSnapshot,
      setTaskSnapshot: planState.setTaskSnapshot,
      focusRequest: planState.focusRequest,
      setFocusRequest: planState.setFocusRequest,
      taskId: planState.taskId,
      taskSource: planState.taskSource,
      setTaskSource: planState.setTaskSource,
      activeTaskId: planState.activeTaskId,
      editPlan: planState.editPlan,
      inlineGoal: planState.inlineGoal,
      setInlineGoal: planState.setInlineGoal,
      seedGoal: planState.seedGoal,
      setSeedGoal: planState.setSeedGoal,
      currentTask: planState.currentTask,
      closed: planState.closed,
      draftTarget: planState.draftTarget,
      setActiveTaskId: planState.setActiveTaskId,
      draftSeedNodes: planState.draftSeedNodes,
      setDraftSeedNodes: planState.setDraftSeedNodes,
      highlight: planState.highlight,
      returnToTask: planState.returnToTask,
      jump: planState.jump,
      focusInStory: planState.focusInStory,
      taskForSession: planState.taskForSession,
    },
    tabs: {
      active,
      tabs,
      main,
      lastEditor: tabState.lastEditor,
      returnToOrigin: tabState.returnToOrigin,
      closeTool: tabState.closeTool,
      tools,
      select,
      openSession: tabState.openSession,
      closeTab: tabState.closeTab,
      chooseBot: tabState.chooseBot,
    },
    watcher: { monitor, setMonitor, storage, restoreFocus, watch, startWatch },
  };
}
