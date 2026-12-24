import { FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { MemoryCandidateList } from "./MemoryCandidateList";
import { MemoryItemsSection } from "./MemoryItemsSection";
import { MemoryModuleIndex } from "./MemoryModuleIndex";
import { MemoryVersionCompareCard } from "./MemoryVersionCompareCard";
import { useProjectMemoryReview } from "./useProjectMemoryReview";

type Section = "items" | "candidates" | "modules";

export function ProjectMemoryListView({
  canvasId,
  zh,
  onDraftFromModules,
}: {
  canvasId: string;
  zh: boolean;
  onDraftFromModules?: (nodeIds: string[]) => void;
}) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const highlight = useWorkspaceStore((s) => s.memoryHighlight);
  const review = useProjectMemoryReview(canvasId, { zh });
  const [section, setSection] = useState<Section>("items");
  const [itemCount, setItemCount] = useState(0);

  useEffect(() => {
    if (highlight) setSection("items");
  }, [highlight]);

  const tabClass = (active: boolean) =>
    active
      ? "rounded-md bg-surface-muted px-2.5 py-1 text-xs font-medium text-ink-primary transition-colors"
      : "rounded-md px-2.5 py-1 text-xs text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink-primary";

  const tabBtn = (key: Section, label: string) => (
    <button
      key={key}
      type="button"
      role="tab"
      aria-selected={section === key}
      onClick={() => setSection(key)}
      className={tabClass(section === key)}
    >
      {label}
    </button>
  );

  return (
    <section className="memory-scroll" aria-label={t("项目记忆清单", "Project memory list")}>
      <div className="memory-list">
        <div
          role="tablist"
          aria-label={t("项目记忆工作台", "Project memory workbench")}
          className="flex min-w-0 flex-wrap items-center gap-1 border-b border-border-subtle pb-2"
        >
          {tabBtn("items", `${t("记忆条目", "Entries")} (${itemCount})`)}
          {tabBtn(
            "candidates",
            review.pendingCount > 0
              ? `${t("待审候选", "Candidates")} (${review.pendingCount})`
              : t("待审候选", "Candidates"),
          )}
          {tabBtn("modules", `${t("模块索引", "Modules")} (${review.moduleCount})`)}
          <button
            type="button"
            onClick={() => useModalStore.getState().openSettingsModal("memory")}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-accent-link transition-colors hover:bg-surface-muted"
          >
            <FileText size={13} aria-hidden />
            MEMORY.md
          </button>
        </div>

        {section === "items" && (
          <MemoryItemsSection canvasId={canvasId} zh={zh} onCountChange={setItemCount} />
        )}

        {section === "candidates" && (
          <div className="space-y-3 text-xs">
            <MemoryCandidateList
              canvasId={canvasId}
              zh={zh}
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
            />
            {review.compare && (
              <MemoryVersionCompareCard
                compare={review.compare}
                zh={zh}
                onClose={() => review.setCompare(null)}
              />
            )}
          </div>
        )}

        {section === "modules" && (
          <div className="space-y-3 text-xs">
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
              onOpenCompare={(id, version) => void review.openCompare(id, version)}
            />
            {review.compare && (
              <MemoryVersionCompareCard
                compare={review.compare}
                zh={zh}
                onClose={() => review.setCompare(null)}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
