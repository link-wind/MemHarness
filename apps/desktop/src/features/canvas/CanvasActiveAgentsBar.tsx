import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useCanvasActiveAgents } from "./nodeAgentPresence";

export function CanvasActiveAgentsBar({ canvasId, zh }: { canvasId: string; zh: boolean }) {
  const active = useCanvasActiveAgents(canvasId, zh);
  const peekSessionId = useCanvasMissionStore((s) => s.peekSessionId);
  if (!active.length) return null;

  return (
    <div
      className="desk-canvas-roster"
      role="region"
      aria-label={zh ? "画布在岗 Agent" : "Active canvas agents"}
    >
      {active.slice(0, 4).map((item) => {
        const isWarn = item.state === "needs_you";
        const isPeeked = peekSessionId === item.sessionId;
        return (
          <button
            key={item.sessionId}
            type="button"
            className={
              "desk-roster-pill" +
              (isWarn ? " is-warn" : "") +
              (isPeeked ? " is-active" : "")
            }
            title={`${item.executor} · ${item.title} (${item.detail})`}
            onClick={() => {
              if (item.nodeIds[0]) {
                useCanvasStore.getState().focusCanvasNode(item.nodeIds[0], canvasId);
              }
              useCanvasMissionStore.getState().openPeek(item.sessionId);
            }}
          >
            <i
              className={"desk-live-dot" + (isWarn ? " is-offline" : "")}
              aria-hidden
            />
            <strong>{item.executor}</strong>
            <span>{isWarn ? item.detail : item.title}</span>
          </button>
        );
      })}
      {active.length > 4 && (
        <span className="desk-roster-more">+{active.length - 4}</span>
      )}
    </div>
  );
}
