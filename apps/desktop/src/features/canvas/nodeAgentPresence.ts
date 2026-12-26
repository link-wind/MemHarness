import { useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import type { AgentInboxItem } from "../../api/types";
import { useAgentThreadsStore, type ThreadRun } from "../../stores/useAgentThreadsStore";

export type NodeAgentState = "needs_you" | "running" | "done" | "failed";

export interface NodeAgentActivity {
  sessionId: string;
  canvasId: string;
  nodeIds: string[];
  executor: string;
  title: string;
  state: NodeAgentState;
  detail: string;
}

const STATE_ORDER: Record<NodeAgentState, number> = {
  needs_you: 0,
  running: 1,
  failed: 2,
  done: 3,
};

export function formatExecutorName(executor?: string | null): string {
  const raw = (executor || "").trim().toLowerCase();
  if (!raw || raw === "builtin") return "Agent";
  if (raw === "codex") return "Codex";
  if (raw === "claude") return "Claude";
  if (raw === "agy") return "Agy";
  if (raw === "gemini") return "Gemini";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function inboxLabel(item: AgentInboxItem, zh: boolean): string {
  if (item.kind === "decision") return zh ? "等待决策" : "Needs decision";
  if (item.kind === "question") return zh ? "等你回复" : "Needs reply";
  const tool = item.name === "codex.command"
    ? (zh ? "运行命令" : "command")
    : item.name === "codex.fileChange"
      ? (zh ? "修改文件" : "file edit")
      : item.name;
  return zh ? `等待审批 · ${tool}` : `Approve · ${tool}`;
}

function runningLabel(run: ThreadRun | undefined, title: string, zh: boolean): string {
  const steps = run?.liveSteps;
  const lastStep = steps?.length ? steps[steps.length - 1] : undefined;
  const calls = lastStep?.tool_calls;
  const lastTool = calls?.length ? calls[calls.length - 1] : undefined;
  if (lastTool?.name) {
    return zh ? `执行 ${lastTool.name}` : `Running ${lastTool.name}`;
  }
  const prompt = run?.prompt?.trim();
  if (prompt) return prompt;
  return title || (zh ? "工作中…" : "Working…");
}

function sameActivity(a: NodeAgentActivity | undefined, b: NodeAgentActivity): boolean {
  return Boolean(
    a &&
      a.sessionId === b.sessionId &&
      a.canvasId === b.canvasId &&
      a.executor === b.executor &&
      a.title === b.title &&
      a.state === b.state &&
      a.detail === b.detail &&
      a.nodeIds.length === b.nodeIds.length &&
      a.nodeIds.every((id, idx) => id === b.nodeIds[idx]),
  );
}

function collectActivities(
  canvasId: string,
  nodeId: string | null,
  activeOnly: boolean,
  zh: boolean,
  cache: Map<string, NodeAgentActivity>,
): NodeAgentActivity[] {
  const s = useAgentThreadsStore.getState();
  return collectFromState(s, canvasId, nodeId, activeOnly, zh, cache);
}

function collectFromState(
  s: ReturnType<typeof useAgentThreadsStore.getState>,
  canvasId: string,
  nodeId: string | null,
  activeOnly: boolean,
  zh: boolean,
  cache: Map<string, NodeAgentActivity>,
): NodeAgentActivity[] {
  const items: NodeAgentActivity[] = [];
  const inboxValues = Object.values(s.inboxById);
  for (const session of Object.values(s.sessionsById)) {
    if (session.archived || session.canvas_id !== canvasId) continue;
    const bound = session.bound_node_ids ?? [];
    if (!bound.length) continue;
    if (nodeId && !bound.includes(nodeId)) continue;

    const activeRunId = s.activeRunBySession[session.id];
    const activeRun = activeRunId ? s.runsById[activeRunId] : undefined;
    const lastRunId = s.lastRunBySession[session.id];
    const lastRun = lastRunId ? s.runsById[lastRunId] : undefined;
    const pendingItem = inboxValues.find(
      (item) =>
        item.canvas_id === canvasId &&
        (item.session_id === session.id || (activeRunId != null && item.run_id === activeRunId)),
    );

    let state: NodeAgentState | null = null;
    let detail = "";
    if (pendingItem) {
      state = "needs_you";
      detail = inboxLabel(pendingItem, zh);
    } else if (activeRunId) {
      state = "running";
      detail = runningLabel(activeRun, session.title, zh);
    } else if (!activeOnly && lastRun) {
      if (lastRun.status === "failed") {
        state = "failed";
        detail = zh ? "执行失败" : "Failed";
      } else if (lastRun.status === "completed") {
        state = "done";
        detail = zh ? "已完成" : "Completed";
      }
    }

    if (!state) continue;
    const executor = formatExecutorName(
      activeRun?.selection?.coding_agent ?? lastRun?.selection?.coding_agent ?? session.executor,
    );
    const next: NodeAgentActivity = {
      sessionId: session.id,
      canvasId,
      nodeIds: bound,
      executor,
      title: session.title || session.id,
      state,
      detail,
    };
    const prev = cache.get(session.id);
    const entry = sameActivity(prev, next) ? prev! : next;
    cache.set(session.id, entry);
    items.push(entry);
  }
  items.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.sessionId.localeCompare(b.sessionId));
  return items;
}

export function useNodeAgentActivities(
  canvasId: string,
  nodeId: string,
  zh: boolean,
): NodeAgentActivity[] {
  const cacheRef = useRef<Map<string, NodeAgentActivity>>(new Map());
  return useAgentThreadsStore(
    useShallow((s) => collectFromState(s, canvasId, nodeId, false, zh, cacheRef.current)),
  );
}

export function useCanvasActiveAgents(
  canvasId: string | null | undefined,
  zh: boolean,
): NodeAgentActivity[] {
  const cacheRef = useRef<Map<string, NodeAgentActivity>>(new Map());
  return useAgentThreadsStore(
    useShallow((s) =>
      canvasId ? collectFromState(s, canvasId, null, true, zh, cacheRef.current) : [],
    ),
  );
}

export function useCanvasAgentSummary(canvasId: string | null | undefined): {
  running: number;
  needsYou: number;
} {
  const cacheRef = useRef<Map<string, NodeAgentActivity>>(new Map());
  return useAgentThreadsStore(
    useShallow((s) => {
      if (!canvasId) return { running: 0, needsYou: 0 };
      const active = collectFromState(s, canvasId, null, true, false, cacheRef.current);
      let running = 0;
      let needsYou = 0;
      for (const item of active) {
        if (item.state === "needs_you") needsYou += 1;
        else if (item.state === "running") running += 1;
      }
      return { running, needsYou };
    }),
  );
}

export { collectActivities };
