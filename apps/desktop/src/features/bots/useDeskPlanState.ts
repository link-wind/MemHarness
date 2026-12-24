import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from "react";

import type { BotTask, BotView, TaskSnapshot } from "../../api/types";
import type { ThreadRun } from "../../stores/useAgentThreadsStore";
import type { useDeskReading } from "./deskReading";
import { type Pair } from "./ExecutionDesk";
import { type useBotHome } from "./useBotHome";

type DeskTool = "canvas" | "files";
type Request = ReturnType<typeof useBotHome>["request"];
type Resource = "home" | "files";
type PendingEntry = { kind?: string; attempt_id?: string; interaction_id?: string };

export interface UseDeskPlanStateOptions {
  view: BotView;
  bot: BotView["bots"][number];
  request: Request;
  runsById: Record<string, Pick<ThreadRun, "status" | "sessionId" | "startedAt"> | undefined>;
  pending: (task: BotTask) => Array<[string, PendingEntry]>;
  pendingDraftNodeIds: string[] | null;
  pendingTaskId: string | null;
  consumePendingDraftNodes: () => string[] | null;
  consumePendingTaskId: () => string | null;
  showDeskTool: (tool: DeskTool | null) => void;
  select: (id: string) => void;
  setMonitor: Dispatch<SetStateAction<Pair | undefined>>;
  setTools: Dispatch<SetStateAction<DeskTool[]>>;
  setResource: Dispatch<SetStateAction<Resource>>;
  setRight: Dispatch<SetStateAction<boolean>>;
  setTabs: ReturnType<typeof useDeskReading>["setTabs"];
  returnToOrigin: () => void;
  root: RefObject<HTMLDivElement | null>;
  pushToast: (message: string, tone?: "info" | "success" | "error") => void;
  t: (cn: string, en: string) => string;
}

export function useDeskPlanState({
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
}: UseDeskPlanStateOptions) {
  const [taskSnapshot, setTaskSnapshot] = useState<TaskSnapshot>();
  const [focusRequest, setFocusRequest] = useState<{ task: string; attempt: string; interaction?: string }>();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [taskSource, setTaskSource] = useState<string | null>(null);
  const [editPlan, setEditPlan] = useState(false);
  const [inlineGoal, setInlineGoal] = useState(false);
  const [seedGoal, setSeedGoal] = useState("");
  const [draftSeedNodes, setDraftSeedNodes] = useState<string[] | undefined>(undefined);
  const [highlight, setHighlight] = useState<number>();

  const activeTaskId = taskSource || inlineGoal ? null : taskId;
  const currentTask = view.tasks.find((task) => task.kind === "task" && task.source_id === taskId);
  const closed = currentTask && ["completed", "cancelled"].includes(currentTask.status);
  const draftTarget = closed ? null : activeTaskId;

  function setActiveTaskId(id: string | null, edit = false) {
    setEditPlan(edit);
    showDeskTool(null);
    setTaskSource(null);
    if (id !== taskId) setTaskSnapshot(undefined);
    setFocusRequest(undefined);
    setTaskId(id);
    setInlineGoal(id === "new");
    if (id === "new") {
      select(bot.home_session_id);
      setMonitor(undefined);
    }
    setDraftSeedNodes(undefined);
    setSeedGoal("");
  }

  useEffect(() => {
    if (pendingDraftNodeIds && pendingDraftNodeIds.length > 0) {
      const nodes = consumePendingDraftNodes();
      if (nodes?.length) {
        setMonitor(undefined);
        if (!draftTarget) setActiveTaskId("new");
        setDraftSeedNodes(nodes);
      }
    }
  }, [pendingDraftNodeIds, consumePendingDraftNodes]);

  useEffect(() => {
    if (pendingTaskId) {
      const tid = consumePendingTaskId();
      if (tid) {
        setMonitor(undefined);
        const target = view.tasks.find((task) => task.kind === "task" && task.source_id === tid);
        if (target && target.bot_id !== bot.id) {
          setActiveTaskId(null);
          setTools([]);
          void request({ bot_id: target.bot_id }).then((next) => {
            if (next?.bot_id === target.bot_id) setActiveTaskId(tid);
          });
        } else setActiveTaskId(tid);
      }
    }
  }, [pendingTaskId, consumePendingTaskId]);

  function returnToTask() {
    if (taskSource) select(taskSource);
    setTaskSource(null);
    returnToOrigin();
  }

  function focusInStory(question?: string, task?: BotTask) {
    requestAnimationFrame(() => {
      const container = root.current;
      if (!container) return;
      let element = question
        ? Array.from(container.querySelectorAll<HTMLElement>("[data-question]")).find(
            (el) => el.dataset.question === question,
          )
        : Array.from(container.querySelectorAll<HTMLElement>(".desk-story [data-run]"))
            .reverse()
            .find((el) => {
              const rid = el.dataset.run!;
              return task?.session_ids.includes(
                runsById[rid]?.sessionId ?? view.timeline.find((r) => r.id === rid)?.session_id ?? "",
              );
            });
      if (!element && !question && task) {
        element = container.querySelector<HTMLElement>('[data-task="' + task.number + '"]') ?? undefined;
        const group = element?.closest("details");
        if (group) group.open = true;
      }
      if (!element) {
        pushToast(t("记录已失效，请刷新", "Record unavailable. Refresh to check."), "error");
        return;
      }
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: "center" });
    });
  }

  function jump(task: BotTask, key?: string) {
    setHighlight(task.number);
    setResource("home");
    setRight(true);
    setMonitor(undefined);
    if (task.kind === "task") {
      const requests = pending(task);
      const selected = key
        ? requests.find(([id]) => id === key)
        : requests.length === 1
          ? requests[0]
          : undefined;
      setActiveTaskId(task.source_id);
      if (selected) {
        const [id, entry] = selected;
        setFocusRequest({
          task: task.source_id,
          attempt: entry.attempt_id ?? "",
          interaction: entry.kind === "decision" ? entry.interaction_id : id,
        });
      }
      return;
    }
    setActiveTaskId(null);
    const questions = pending(task);
    const owner = view.bots.find((b) => b.id === task.bot_id);
    if (!owner) return;
    const focusTarget = key ?? questions[0]?.[0];
    setTabs((prev) => ({
      ...prev,
      [owner.id]: { active: owner.home_session_id, tabs: prev[owner.id]?.tabs ?? [] },
    }));
    if (owner.id !== bot.id) {
      setTools([]);
      void request({ bot_id: owner.id }).then((next) => {
        if (next?.bot_id === owner.id) focusInStory(focusTarget, task);
      });
      return;
    }
    focusInStory(focusTarget, task);
  }

  function taskForSession(id: string) {
    return view.tasks.find((task) => task.kind === "task" && task.session_ids.includes(id));
  }

  return {
    taskSnapshot,
    setTaskSnapshot,
    focusRequest,
    setFocusRequest,
    taskId,
    taskSource,
    setTaskSource,
    activeTaskId,
    editPlan,
    inlineGoal,
    setInlineGoal,
    seedGoal,
    setSeedGoal,
    currentTask,
    closed,
    draftTarget,
    setActiveTaskId,
    draftSeedNodes,
    setDraftSeedNodes,
    highlight,
    setHighlight,
    returnToTask,
    jump,
    focusInStory,
    taskForSession,
  };
}
