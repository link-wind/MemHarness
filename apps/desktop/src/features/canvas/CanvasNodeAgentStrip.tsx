import { AlertCircle, Check, CircleAlert } from "lucide-react";
import { cn } from "../../components/ui";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import type { NodeAgentActivity } from "./nodeAgentPresence";

export function CanvasNodeAgentStrip({
  activities,
  zh,
}: {
  activities: NodeAgentActivity[];
  zh: boolean;
}) {
  if (!activities.length) return null;
  const visible = activities.slice(0, 2);
  const extra = activities.length - visible.length;

  return (
    <div
      className="nodrag nopan flex flex-col gap-1 border-t border-border-subtle bg-surface-subtle/70 px-2.5 py-1.5"
      aria-label={zh ? "节点在岗智能体" : "Active agents on node"}
    >
      {visible.map((item) => {
        const isWarn = item.state === "needs_you";
        const isRun = item.state === "running";
        const isFail = item.state === "failed";
        return (
          <button
            key={item.sessionId}
            type="button"
            title={`${item.executor} · ${item.title} — ${item.detail}`}
            onClick={(e) => {
              e.stopPropagation();
              useCanvasMissionStore.getState().openPeek(item.sessionId);
            }}
            className={cn(
              "nodrag nopan flex w-full items-center gap-1.5 rounded-md border px-2 py-1 text-left text-[11px] leading-4 transition-colors cursor-pointer",
              isWarn &&
                "border-warning-border bg-warning-bg text-warning-ink hover:brightness-95",
              isRun &&
                "border-module-border bg-module-bg/80 text-module-ink hover:bg-module-bg",
              isFail &&
                "border-danger-border bg-danger-bg text-danger-ink hover:brightness-95",
              item.state === "done" &&
                "border-success-border/70 bg-success-bg/70 text-success-ink hover:bg-success-bg",
            )}
          >
            {isRun ? (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-module-accent motion-safe:animate-pulse"
                aria-hidden="true"
              />
            ) : isWarn ? (
              <AlertCircle size={11} className="shrink-0" aria-hidden="true" />
            ) : isFail ? (
              <CircleAlert size={11} className="shrink-0" aria-hidden="true" />
            ) : (
              <Check size={11} strokeWidth={2.4} className="shrink-0" aria-hidden="true" />
            )}
            <strong className="shrink-0 font-semibold">{item.executor}</strong>
            <span className="min-w-0 flex-1 truncate opacity-90">{item.detail}</span>
          </button>
        );
      })}
      {extra > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            useCanvasMissionStore.getState().openPeek(activities[2].sessionId);
          }}
          className="nodrag nopan self-start px-1 text-[10.5px] font-medium text-ink-muted hover:text-ink-primary cursor-pointer"
        >
          {zh ? `还有 ${extra} 个在岗 Agent…` : `+${extra} more agent${extra > 1 ? "s" : ""}…`}
        </button>
      )}
    </div>
  );
}
