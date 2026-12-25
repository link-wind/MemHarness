import { FileStack } from "lucide-react";
import { motion } from "motion/react";

import { FAST_TRANSITION, ResizeHandle } from "../../components/ui";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useInspectorStore } from "../../stores/useInspectorStore";
import {
  MAX_RIGHT_SIDEBAR_WIDTH,
  MIN_RIGHT_SIDEBAR_WIDTH,
  useWorkspaceStore,
} from "../../stores/useWorkspaceStore";
import { ContextInspectorTab } from "./ContextInspectorTab";
import { NodeInspectorTab } from "./NodeInspectorTab";

export function RightInspector({ embedded = false }: { embedded?: boolean }) {
  const locale = useWorkspaceStore((s) => s.locale);
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen);
  const rightSidebarWidth = useWorkspaceStore((s) => s.rightSidebarWidth);
  const setRightSidebarWidth = useWorkspaceStore((s) => s.setRightSidebarWidth);
  const resetRightSidebarWidth = useWorkspaceStore((s) => s.resetRightSidebarWidth);
  const selectedNodeId = useCanvasStore((s) => s.selectedNodeId);
  const detail = useCanvasStore((s) => s.detail);
  const rightPanelMode = useInspectorStore((s) => s.rightPanelMode);

  if ((!embedded && !rightSidebarOpen) || !detail) return null;

  const showContextInspector = rightPanelMode === "context";
  const showNodeDetails = !showContextInspector && Boolean(selectedNodeId);
  const viewKey = showContextInspector ? "context" : showNodeDetails ? "node" : "empty";
  const panelLabel =
    locale === "zh"
      ? showContextInspector
        ? "AI 上下文预览"
        : "节点详情"
      : showContextInspector
        ? "AI context preview"
        : "Node details";

  return (
    <>
      {!embedded && <ResizeHandle
        ariaLabel={locale === "zh" ? "调整右侧面板宽度（双击还原）" : "Resize right panel (double-click to reset)"}
        value={rightSidebarWidth}
        min={MIN_RIGHT_SIDEBAR_WIDTH}
        max={MAX_RIGHT_SIDEBAR_WIDTH}
        direction={-1}
        onResize={setRightSidebarWidth}
        onReset={resetRightSidebarWidth}
      />}
      <aside
        aria-label={panelLabel}
        style={embedded ? undefined : { width: `${rightSidebarWidth}px` }}
        className="flex shrink-0 flex-col overflow-hidden border-l border-border-subtle bg-surface"
      >
        <motion.div
          key={viewKey}
          initial={{ opacity: 0, x: showNodeDetails ? 8 : -6 }}
          animate={{ opacity: 1, x: 0 }}
          transition={FAST_TRANSITION}
          className="flex min-h-0 flex-1 flex-col"
        >
          {showContextInspector ? (
            <ContextInspectorTab />
          ) : showNodeDetails ? (
            <NodeInspectorTab embedded={embedded} />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-ink-muted">
              <FileStack size={22} aria-hidden="true" />
              <p>{locale === "zh" ? "选择节点以查看和编辑" : "Select a node to inspect and edit"}</p>
            </div>
          )}
        </motion.div>
      </aside>
    </>
  );
}
