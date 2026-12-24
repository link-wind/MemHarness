import { Layers, Sparkles, X } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui";
import { MemoryCandidateList } from "./MemoryCandidateList";
import { MemoryModuleIndex } from "./MemoryModuleIndex";
import { MemoryVersionCompareCard } from "./MemoryVersionCompareCard";
import { useProjectMemoryReview } from "./useProjectMemoryReview";

export function ProjectMemoryPanel({
  canvasId, zh, onDraftFromModules, onOpenTask, taskId, onGenerate, onClose,
}: {
  canvasId: string; zh: boolean; onDraftFromModules?: (nodeIds: string[]) => void;
  onOpenTask?: (taskId: string) => void; taskId?: string; onGenerate?: () => void; onClose?: () => void;
}) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const [tab, setTab] = useState<"modules" | "candidates">(taskId ? "candidates" : "modules");
  const review = useProjectMemoryReview(canvasId, { zh, taskId });
  const hasDraftEdits = review.candidates.some(
    (c) => review.edits[c.id] && ["pending", "deferred"].includes(c.status),
  );

  return (
    <aside
      aria-label={t("项目记忆与模块索引", "Project Memory & Module Index")}
      className={taskId ? "coord-memory" : "flex h-full w-80 shrink-0 flex-col border-r border-border-subtle bg-surface-subtle text-xs"}
    >
      {taskId ? (
        <div className="coord-card-head">
          <strong>{t("仅采纳的内容会写入画布", "Only accepted entries are saved to the canvas")}</strong>
          <Button size="xs" disabled={review.readOnly || !onGenerate || review.busy || hasDraftEdits} onClick={onGenerate}>
            <Sparkles size={13} /> {t("生成记忆候选", "Generate memory candidates")}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-1 border-b border-border-subtle px-3 py-2">
          <Layers size={14} />
          <strong className="mr-auto">{t("项目解构与记忆", "Project Memory")}</strong>
          <Button size="xs" variant={tab === "modules" ? "primary" : "ghost"} onClick={() => setTab("modules")}>
            {t("模块", "Modules")} ({review.moduleCount})
          </Button>
          <Button size="xs" variant={tab === "candidates" ? "primary" : "ghost"} onClick={() => setTab("candidates")}>
            {t("候选", "Candidates")} ({review.pendingCount})
          </Button>
          {onClose && (
            <button type="button" aria-label={t("关闭", "Close")} onClick={onClose} className="p-1 opacity-70 hover:opacity-100">
              <X size={14} />
            </button>
          )}
        </div>
      )}

      <div className={taskId ? "mt-3" : "min-h-0 flex-1 space-y-3 overflow-auto p-3"}>
        {tab === "modules" && (
          <MemoryModuleIndex
            zh={zh}
            index={review.index}
            busy={review.busy}
            selectedIds={review.selectedIds}
            linked={review.linked}
            onRefreshStatic={() => void review.handleRefreshStatic()}
            onToggleSelect={review.toggleSelect}
            onFocusNode={review.focusNode}
            onDraftFromModules={onDraftFromModules}
            onOpenTask={onOpenTask}
            onOpenCompare={(id, version) => void review.openCompare(id, version)}
            onClose={onClose}
          />
        )}

        {tab === "candidates" && (
          <MemoryCandidateList
            canvasId={canvasId}
            zh={zh}
            taskId={taskId}
            busy={review.busy}
            readOnly={review.readOnly}
            linked={review.linked}
            liveRev={review.liveRev}
            index={review.index}
            nodes={review.nodes}
            candidates={review.candidates}
            edits={review.edits}
            onSetEdit={review.setEdit}
            onInspectTarget={(cand, id, conflict) => void review.inspectTarget(cand, id, conflict)}
            onReview={(cand, action) => void review.handleReview(cand, action)}
            onOpenCompare={(id, version) => void review.openCompare(id, version)}
            onClearSelection={review.clearSelection}
            onClose={onClose}
          />
        )}

        {review.compare && (
          <MemoryVersionCompareCard
            compare={review.compare}
            zh={zh}
            onClose={() => review.setCompare(null)}
          />
        )}
      </div>
    </aside>
  );
}
