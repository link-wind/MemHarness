import { AlertTriangle } from "lucide-react";

import { Button } from "../../components/ui";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { ProjectMemoryListView } from "./ProjectMemoryListView";

export interface UnifiedMemoryWorkspaceProps {
  canvasId: string;
  zh: boolean;
  onDraftFromModules?: (nodeIds: string[]) => void;
}

export function UnifiedMemoryWorkspace({
  canvasId,
  zh,
  onDraftFromModules,
}: UnifiedMemoryWorkspaceProps) {
  const repoStatus = useWorkspaceStore((s) => s.repoStatus);

  const staleCount = repoStatus?.stale_code_ref_count ?? 0;
  const missingCount = repoStatus?.missing_code_ref_count ?? 0;
  const driftCount = staleCount + missingCount;

  const t = (cn: string, en: string) => (zh ? cn : en);

  const driftSummary = [
    staleCount > 0 ? t(`${staleCount} 处过期引用`, `${staleCount} stale`) : null,
    missingCount > 0 ? t(`${missingCount} 处缺失引用`, `${missingCount} missing`) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
      {driftCount > 0 && (
        <div
          role="status"
          className="mx-3 mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-xs text-warning-ink"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
            <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
            <span>
              {t(
                `检测到代码引用漂移（${driftSummary}）`,
                `Code reference drift detected (${driftSummary})`,
              )}
            </span>
          </span>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => useModalStore.getState().openDriftSyncPanel(canvasId)}
          >
            {t("检查漂移", "Inspect drift")}
          </Button>
        </div>
      )}
      <ProjectMemoryListView
        canvasId={canvasId}
        zh={zh}
        onDraftFromModules={onDraftFromModules}
      />
    </div>
  );
}
