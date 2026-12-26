import {
  BrainCircuit,
  GitBranch,
  MessageSquare,
  Settings,
  SunMoon,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { Hint } from "../../components/ui/ActionMenu";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { useCanvasAgentSummary } from "../canvas/nodeAgentPresence";
import type { DeskNavigation } from "./useDeskNavigation";

export function CompactRail({ desk }: { desk: DeskNavigation }) {
  const { deskTool, showDeskTool, t, busy, boardId } = desk;
  const { setLeft } = desk.layout;
  const { returnToOrigin } = desk.tabs;
  const { monitor, setMonitor } = desk.watcher;
  const { waiting } = desk.model;
  const { wsConnected, repoStatus, toggleThemeQuick } = useWorkspaceStore(
    useShallow((s) => ({
      wsConnected: s.wsConnected,
      repoStatus: s.repoStatus,
      toggleThemeQuick: s.toggleThemeQuick,
    })),
  );
  const canvasAgents = useCanvasAgentSummary(boardId);
  const { openSettingsModal } = useModalStore.getState();

  const dirtyCount = repoStatus?.dirty_files.length ?? 0;
  const driftCount = (repoStatus?.stale_code_ref_count ?? 0) + (repoStatus?.missing_code_ref_count ?? 0);
  const inChat = !deskTool && !monitor;
  const canvasWarn = canvasAgents.needsYou > 0 || driftCount > 0;
  const canvasLive = !canvasWarn && canvasAgents.running > 0;

  const canvasHint =
    canvasAgents.needsYou > 0
      ? t(`记忆画布 (${canvasAgents.needsYou} 项待处理)`, `Memory Canvas (${canvasAgents.needsYou} needs you)`)
      : canvasAgents.running > 0
        ? t(`记忆画布 (${canvasAgents.running} 个 Agent 工作中)`, `Memory Canvas (${canvasAgents.running} working)`)
        : driftCount > 0
          ? t(`记忆画布 (${driftCount} 处漂移)`, `Memory Canvas (${driftCount} drifted)`)
          : t("记忆画布", "Memory Canvas");

  function focusChat() {
    if (inChat) {
      setLeft((prev) => !prev);
      return;
    }
    setMonitor(undefined);
    returnToOrigin();
    setLeft(true);
  }

  return (
    <nav
      aria-label={t("工作台快捷栏", "Workbench rail")}
      className="desk-rail"
      data-tauri-drag-region=""
    >
      <div className="desk-rail-group">
        <Hint label={t("主对话", "Chat")} side="right">
          <button
            type="button"
            className="desk-rail-btn"
            aria-label={t("主对话", "Chat")}
            aria-current={inChat ? "page" : undefined}
            onClick={focusChat}
          >
            <MessageSquare />
            {waiting.length > 0 && !inChat && <i className="desk-rail-dot is-warn" aria-hidden />}
          </button>
        </Hint>
        <Hint label={canvasHint} side="right">
          <button
            type="button"
            className="desk-rail-btn"
            aria-label={t("记忆画布", "Memory Canvas")}
            aria-pressed={deskTool === "canvas"}
            onClick={() => showDeskTool("canvas")}
          >
            <BrainCircuit />
            {canvasWarn && <i className="desk-rail-dot is-warn" aria-hidden />}
            {canvasLive && <i className="desk-rail-dot is-live" aria-hidden />}
          </button>
        </Hint>
        <Hint
          label={
            dirtyCount > 0
              ? t(`文件与 Git (${dirtyCount} 处变更)`, `Files & Git (${dirtyCount} changes)`)
              : t("文件与 Git", "Files & Git")
          }
          side="right"
        >
          <button
            type="button"
            className="desk-rail-btn"
            aria-label={t("文件与 Git", "Files & Git")}
            aria-pressed={deskTool === "files"}
            onClick={() => showDeskTool("files")}
          >
            <GitBranch />
            {dirtyCount > 0 && (
              <span className="desk-rail-badge" aria-hidden>
                {dirtyCount > 99 ? "99+" : dirtyCount}
              </span>
            )}
          </button>
        </Hint>
      </div>

      <div className="desk-rail-group mt-auto">
        {(!wsConnected || busy > 0) && (
          <Hint
            label={!wsConnected ? t("正在重连", "Reconnecting") : t(`${busy} 运行中`, `${busy} running`)}
            side="right"
          >
            <span
              className="desk-rail-status"
              role="status"
              aria-label={!wsConnected ? t("正在重连", "Reconnecting") : t(`${busy} 运行中`, `${busy} running`)}
            >
              <i className={"desk-live-dot" + (!wsConnected ? " is-offline" : "")} aria-hidden />
            </span>
          </Hint>
        )}
        <Hint label={t("切换主题", "Toggle theme")} side="right">
          <button
            type="button"
            className="desk-rail-btn"
            aria-label={t("切换主题", "Toggle theme")}
            onClick={() => toggleThemeQuick()}
          >
            <SunMoon />
          </button>
        </Hint>
        <Hint label={t("设置", "Settings")} side="right">
          <button
            type="button"
            className="desk-rail-btn"
            aria-label={t("设置", "Settings")}
            onClick={() => openSettingsModal()}
          >
            <Settings />
          </button>
        </Hint>
      </div>
    </nav>
  );
}
