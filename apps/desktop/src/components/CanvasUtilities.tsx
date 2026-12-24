import { GitBranch, GitFork } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DriftSyncPanel, driftSyncPanelId } from "../features/canvas/DriftSyncPanel";
import { useCanvasStore } from "../stores/useCanvasStore";
import { useInspectorStore } from "../stores/useInspectorStore";
import { useModalStore } from "../stores/useModalStore";
import { useWorkspaceStore } from "../stores/useWorkspaceStore";
import { CanvasLintPopover } from "./CanvasLintPopover";
import { Badge, Button, hasOpenModalOrMenu, isImeComposing } from "./ui";

export function CanvasUtilities({ embedded = false }: { embedded?: boolean }) {
  const canvasPage = useWorkspaceStore((s) => s.activePage === "canvas");
  const locale = useWorkspaceStore((s) => s.locale);
  const workspace = useWorkspaceStore((s) => s.workspace);
  const repoStatus = useWorkspaceStore((s) => s.repoStatus);
  const detail = useCanvasStore((s) => s.detail);
  const activeCanvasId = useCanvasStore((s) => s.activeCanvasId);
  const lintResult = useCanvasStore((s) => s.lintResult);
  const focusCanvasNode = useCanvasStore((s) => s.focusCanvasNode);
  const setHoveredNodeId = useCanvasStore((s) => s.setHoveredNodeId);
  const setRightSidebarOpen = useWorkspaceStore((s) => s.setRightSidebarOpen);
  const setRightPanelMode = useInspectorStore((s) => s.setRightPanelMode);
  const openWorkspaceTreeModal = useModalStore((s) => s.openWorkspaceTreeModal);
  const driftSyncCanvasId = useModalStore((s) => s.driftSyncCanvasId);
  const openDriftSyncPanel = useModalStore((s) => s.openDriftSyncPanel);
  const closeDriftSyncPanel = useModalStore((s) => s.closeDriftSyncPanel);

  const [lintOpen, setLintOpen] = useState(false);
  const driftRef = useRef<HTMLDivElement>(null);
  const lintFindings = lintResult?.findings ?? [];
  const driftCanvasId = detail?.canvas.id === activeCanvasId && repoStatus?.bound && repoStatus.is_git_repo !== false
    ? activeCanvasId
    : null;
  const driftOpen = Boolean(driftCanvasId && driftSyncCanvasId === driftCanvasId);
  const driftWarningCount = (repoStatus?.stale_code_ref_count ?? 0) + (repoStatus?.missing_code_ref_count ?? 0);
  const driftCount = driftWarningCount + (repoStatus?.dirty_files?.length ?? 0);
  const driftLabel = locale === "zh" ? "同步漂移" : "Drift Sync";

  useEffect(() => {
    if (driftSyncCanvasId && driftSyncCanvasId !== activeCanvasId) closeDriftSyncPanel();
  }, [activeCanvasId, driftSyncCanvasId, closeDriftSyncPanel]);

  useEffect(() => {
    if (!driftOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!driftRef.current?.contains(event.target as Node)) closeDriftSyncPanel();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        isImeComposing(event) ||
        hasOpenModalOrMenu()
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      closeDriftSyncPanel();
      driftRef.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [driftOpen, closeDriftSyncPanel]);

  return (
    <>
      {(embedded || canvasPage) && lintFindings.length > 0 && (
        <CanvasLintPopover
          locale={locale}
          findings={lintFindings}
          open={lintOpen}
          onToggle={() => {
            if (!lintOpen && driftOpen) closeDriftSyncPanel();
            setLintOpen((o) => !o);
          }}
          onClose={() => setLintOpen(false)}
          onHoverNode={setHoveredNodeId}
          onFocusNode={(nodeId) => {
            focusCanvasNode(nodeId);
            setRightPanelMode("auto");
            setRightSidebarOpen(true);
            setLintOpen(false);
          }}
        />
      )}

      {driftCanvasId && (
        <div ref={driftRef}>
          <Button
            size="sm"
            aria-label={driftLabel}
            aria-haspopup="dialog"
            aria-expanded={driftOpen}
            aria-controls={driftOpen ? driftSyncPanelId : undefined}
            title={driftLabel}
            className={embedded ? "px-1.5" : "px-2.5"}
            onClick={() => {
              if (driftOpen) closeDriftSyncPanel();
              else {
                setLintOpen(false);
                openDriftSyncPanel(driftCanvasId);
              }
            }}
          >
            <GitBranch size={14} aria-hidden="true" />
            {!embedded && <span className="hidden max-w-24 truncate md:inline">{repoStatus?.branch || driftLabel}</span>}
            {!embedded && driftCount > 0 && (
              <Badge tone={driftWarningCount > 0 ? "warning" : "neutral"} className="px-1.5 py-0">
                {driftCount}
              </Badge>
            )}
          </Button>
          {driftOpen && (
            <DriftSyncPanel
              key={JSON.stringify([workspace?.workspace_dir, workspace?.repo_root, driftCanvasId])}
              canvasId={driftCanvasId}
              onClose={() => {
                closeDriftSyncPanel();
                driftRef.current?.querySelector("button")?.focus();
              }}
            />
          )}
        </div>
      )}

      <button
        type="button"
        onClick={openWorkspaceTreeModal}
        aria-label={locale === "zh" ? "架构树" : "Tree"}
        className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-border-subtle bg-surface-subtle px-2.5 text-[13px] font-medium text-ink-secondary transition-colors hover:border-border-default hover:text-ink-primary cursor-pointer"
        title={locale === "zh" ? "查看项目全局架构树" : "Open Project Architecture Tree"}
      >
        <GitFork size={14} aria-hidden="true" />
        {!embedded && <span className="hidden md:inline">{locale === "zh" ? "架构树" : "Tree"}</span>}
      </button>
    </>
  );
}
