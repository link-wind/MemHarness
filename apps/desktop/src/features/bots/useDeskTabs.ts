import {
  useEffect,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import type { BotView, WorkbenchBot } from "../../api/types";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { reportError } from "../agents/dispatch";
import type { useDeskReading } from "./deskReading";
import { type Pair } from "./ExecutionDesk";
import { type useBotHome } from "./useBotHome";

export type DeskTool = "canvas" | "files";
type Request = ReturnType<typeof useBotHome>["request"];

export interface UseDeskTabsOptions {
  view: BotView;
  bot: BotView["bots"][number];
  cid: string;
  activePage: string;
  deskTool: DeskTool | null;
  request: Request;
  active: string;
  tabs: string[];
  tools: DeskTool[];
  setTools: Dispatch<SetStateAction<DeskTool[]>>;
  setTabs: ReturnType<typeof useDeskReading>["setTabs"];
  select: (id: string, owner?: BotView["bots"][number]) => void;
  returnToOrigin: () => void;
  taskId: string | null;
  taskSource: string | null;
  setTaskSource: Dispatch<SetStateAction<string | null>>;
  activeTaskId: string | null;
  setActiveTaskId: (id: string | null, edit?: boolean) => void;
  setHighlight: Dispatch<SetStateAction<number | undefined>>;
  setMonitor: Dispatch<SetStateAction<Pair | undefined>>;
  pendingDeskSession: ReturnType<typeof useWorkspaceStore.getState>["pendingDeskSession"];
  root: RefObject<HTMLDivElement | null>;
  pushToast: (message: string, tone?: "info" | "success" | "error") => void;
  t: (cn: string, en: string) => string;
}

export function useDeskTabs({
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
  taskId,
  taskSource,
  setTaskSource,
  activeTaskId,
  setActiveTaskId,
  setHighlight,
  setMonitor,
  pendingDeskSession,
  root,
  pushToast,
  t,
}: UseDeskTabsOptions) {
  const origin = useRef<HTMLElement | null>(null);
  const previousTool = useRef<DeskTool | null>(null);
  // Record the focused editor before the toolbar takes focus. Hidden panes stay
  // mounted so their native selection and reading position survive a round trip.
  const lastEditor = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (deskTool) {
      setMonitor(undefined);
      if (!previousTool.current)
        origin.current = lastEditor.current ?? (document.activeElement as HTMLElement);
      setTools((prev) => (prev.includes(deskTool) ? prev : [...prev, deskTool]));
    } else if (previousTool.current) {
      const target = origin.current;
      if (target?.getClientRects().length) target.focus({ preventScroll: true });
      origin.current = null;
    }
    previousTool.current = deskTool;
  }, [deskTool]);

  useEffect(() => {
    root.current
      ?.querySelector(".desk-tabs [data-active=true]")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [deskTool, tools, taskId, active]);

  function closeTool(tool: DeskTool) {
    if (deskTool === tool) returnToOrigin();
    setTools((prev) => prev.filter((item) => item !== tool));
  }

  async function openSession(id: string) {
    const threads = useAgentThreadsStore.getState();
    const ownerId = view.tasks.find((task) => task.session_ids.includes(id))?.bot_id;
    const owner = view.bots.find((b) => b.home_session_id === id || b.id === ownerId) ?? bot;
    if (threads.sessionsById[id]?.canvas_id !== cid) {
      pushToast(t("来源会话已失效", "Source session unavailable"), "error");
      return;
    }
    if (owner.id !== bot.id) {
      const next = await request({ bot_id: owner.id });
      if (next?.bot_id !== owner.id) return;
      setActiveTaskId(null);
      setTools([]);
      setHighlight(undefined);
    } else if (activeTaskId && !taskSource) setTaskSource(active);
    setMonitor(undefined);
    returnToOrigin();
    select(id, owner);
    void threads.loadHistory(cid, id).catch(reportError);
  }

  function closeTab(id: string) {
    const destination = taskSource && taskSource !== id ? taskSource : bot.home_session_id;
    if (active === id && !activeTaskId) {
      setTaskSource(null);
      returnToOrigin();
    } else if (taskSource === id) setTaskSource(bot.home_session_id);
    setTabs((prev) => ({
      ...prev,
      [bot.id]: { active: active === id ? destination : active, tabs: tabs.filter((item) => item !== id) },
    }));
  }

  function chooseBot(b: Pick<WorkbenchBot, "id">) {
    setMonitor(undefined);
    setActiveTaskId(null);
    setHighlight(undefined);
    if (b.id === bot.id) select(bot.home_session_id);
    else {
      setTools([]);
      void request({ bot_id: b.id });
    }
  }

  useEffect(() => {
    if (!pendingDeskSession || activePage !== "bots") return;
    const { id, canvasId, botId } = pendingDeskSession;
    let disposed = false;
    async function locate() {
      const threads = useAgentThreadsStore.getState();
      if (canvasId === cid && !threads.sessionsById[id]) await threads.loadSessions(cid);
      if (disposed || useWorkspaceStore.getState().pendingDeskSession !== pendingDeskSession) return;
      useWorkspaceStore.setState({ pendingDeskSession: null });
      if (canvasId === cid && botId) chooseBot({ id: botId });
      else if (canvasId === cid) void openSession(id);
    }
    void locate().catch((err) => {
      if (disposed || useWorkspaceStore.getState().pendingDeskSession !== pendingDeskSession) return;
      useWorkspaceStore.setState({ pendingDeskSession: null });
      reportError(err);
    });
    return () => { disposed = true; };
  }, [pendingDeskSession, cid, activePage]);

  return {
    lastEditor,
    returnToOrigin,
    closeTool,
    openSession,
    closeTab,
    chooseBot,
  };
}
