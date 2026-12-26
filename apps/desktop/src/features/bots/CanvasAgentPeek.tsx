import { useEffect } from "react";
import { Maximize2, Plus, X } from "lucide-react";

import { useEntityEntry } from "../../stores/keyed";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { AgentsStage } from "../agents/AgentsStage";
import { reportError } from "../agents/dispatch";
import { formatExecutorName } from "../canvas/nodeAgentPresence";
import type { DeskNavigation } from "./useDeskNavigation";

export function CanvasAgentPeek({
  desk,
  sessionId,
}: {
  desk: DeskNavigation;
  sessionId: string;
}) {
  const { t, boardId } = desk;
  const { taskForSession } = desk.plan;
  const { openSession } = desk.tabs;
  const session = useEntityEntry(useAgentThreadsStore, "sessionsById", sessionId);
  const activeRunId = useEntityEntry(useAgentThreadsStore, "activeRunBySession", sessionId);
  const detail = useCanvasStore((s) => s.detail);
  const { closePeek, openDispatch } = useCanvasMissionStore.getState();

  useEffect(() => {
    const store = useAgentThreadsStore.getState();
    if (!store.sessionsById[sessionId]) {
      void store.loadSessions(boardId).catch(reportError);
    }
    void store.loadHistory(boardId, sessionId).catch(reportError);
  }, [boardId, sessionId]);

  const boundNodes = (session?.bound_node_ids ?? [])
    .map((id) => detail?.nodes.find((n) => n.id === id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n));

  const executorLabel = formatExecutorName(session?.executor);
  const task = taskForSession(sessionId);

  return (
    <aside
      className="desk-resources desk-agent-peek"
      aria-label={t("智能体实时速览", "Live agent peek")}
    >
      <div className="desk-bar desk-peek-bar">
        <i
          className={"desk-live-dot" + (activeRunId ? "" : " is-idle")}
          aria-hidden
        />
        <span className="desk-peek-exec">{executorLabel}</span>
        <strong className="desk-peek-title" title={session?.title || sessionId}>
          {session?.title || sessionId}
        </strong>
        {boundNodes.length > 0 && (
          <button
            type="button"
            className="desk-icon ml-auto"
            aria-label={t("在此节点再派发一个 Agent", "Dispatch another agent on these nodes")}
            title={t("在此节点再派发一个 Agent", "Dispatch another agent on these nodes")}
            onClick={() => openDispatch(boundNodes.map((n) => n.id))}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className={boundNodes.length > 0 ? "desk-icon" : "desk-icon ml-auto"}
          aria-label={t("在主对话全屏打开", "Open in full chat")}
          title={t("在主对话全屏打开", "Open in full chat")}
          onClick={() => {
            closePeek();
            void openSession(sessionId);
          }}
        >
          <Maximize2 size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="desk-icon"
          aria-label={t("关闭速览", "Close agent peek")}
          title={t("关闭速览", "Close agent peek")}
          onClick={closePeek}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      {boundNodes.length > 0 && (
        <div className="desk-peek-nodes">
          {boundNodes.map((n) => (
            <button
              key={n.id}
              type="button"
              className="desk-peek-node-chip"
              title={t("定位到画布节点", "Focus node on canvas")}
              onClick={() => useCanvasStore.getState().focusCanvasNode(n.id, n.canvas_id)}
            >
              {n.title}
            </button>
          ))}
        </div>
      )}

      {session ? (
        <AgentsStage
          key={sessionId}
          compact
          parallel
          session={session}
          task={task}
        />
      ) : (
        <p className="desk-note m-auto" role="status">
          {t("正在加载智能体会话…", "Loading agent session…")}
        </p>
      )}
    </aside>
  );
}
