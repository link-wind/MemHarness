import {
  AlertTriangle,
  FlaskConical,
  GitCommitHorizontal,
  NotebookText,
  Plug,
} from "lucide-react";
import { useState } from "react";

import { Badge, Button, SegmentedControl, type SegmentedOption } from "../../components/ui";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { CrossToolHubView } from "../temporal/CrossToolHubView";
import { TemporalGraphView } from "../temporal/TemporalGraphView";
import { useTemporalLiveSnapshot } from "../temporal/useTemporalLiveSnapshot";
import { ProjectMemoryListView } from "./ProjectMemoryListView";

export type UnifiedMemoryTab = "rules" | "timeline" | "tools";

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
  const [tab, setTab] = useState<UnifiedMemoryTab>("rules");
  const repoStatus = useWorkspaceStore((s) => s.repoStatus);
  const temporal = useTemporalLiveSnapshot();

  const staleCount = repoStatus?.stale_code_ref_count ?? 0;
  const missingCount = repoStatus?.missing_code_ref_count ?? 0;
  const driftCount = staleCount + missingCount;

  const t = (cn: string, en: string) => (zh ? cn : en);

  const tabs: Array<SegmentedOption<UnifiedMemoryTab>> = [
    {
      value: "rules",
      label: t("规则与记忆", "Rules & Memory"),
      icon: <NotebookText size={14} aria-hidden="true" />,
    },
    {
      value: "timeline",
      label: t("时序演进", "Timeline Graph"),
      icon: <GitCommitHorizontal size={14} aria-hidden="true" />,
    },
    {
      value: "tools",
      label: t("跨工具同步", "Connected CLIs"),
      icon: <Plug size={14} aria-hidden="true" />,
    },
  ];

  const driftSummary = [
    staleCount > 0 ? t(`${staleCount} 处过期引用`, `${staleCount} stale`) : null,
    missingCount > 0 ? t(`${missingCount} 处缺失引用`, `${missingCount} missing`) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface px-3 py-2">
        <SegmentedControl<UnifiedMemoryTab>
          ariaLabel={t("记忆工作台视图", "Memory workspace views")}
          value={tab}
          onChange={setTab}
          options={tabs}
        />

        <div className="flex flex-wrap items-center gap-2">
          {tab !== "rules" && (
            <Badge tone={temporal.snapshot.isPreviewData ? "warning" : "success"} pill>
              {temporal.snapshot.isPreviewData
                ? t("离线预览", "Preview")
                : t("实时同步", "Live")}
            </Badge>
          )}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => useModalStore.getState().openSettingsModal("diagnostics")}
          >
            <FlaskConical size={13} aria-hidden="true" />
            {t("诊断与评测", "Diagnostics")}
          </Button>
        </div>
      </header>

      {tab === "rules" && (
        <div role="tabpanel" className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
      )}

      {tab === "timeline" && (
        <div role="tabpanel" className="flex min-h-0 flex-1 flex-col overflow-auto bg-surface-canvas p-3">
          <TemporalGraphView
            zh={zh}
            isLive={!temporal.snapshot.isPreviewData}
            isEmptyLive={temporal.snapshot.isEmptyLive}
            busy={temporal.busy}
            entities={temporal.snapshot.entities}
            edges={temporal.snapshot.edges}
            episodes={temporal.snapshot.episodes}
            onToggleEdgeValidity={temporal.handleToggleEdgeValidity}
            onRemember={temporal.handleRemember}
            onSeedSample={temporal.handleSeedSample}
            onSyncSessions={temporal.handleSyncSessions}
          />
        </div>
      )}

      {tab === "tools" && (
        <div role="tabpanel" className="flex min-h-0 flex-1 flex-col overflow-auto bg-surface-canvas p-3">
          <CrossToolHubView
            zh={zh}
            isLive={!temporal.snapshot.isPreviewData}
            syncing={temporal.busy}
            syncMessage={temporal.syncMessage}
            onSyncSessions={temporal.handleSyncSessions}
            tools={temporal.snapshot.tools}
            namespaces={temporal.snapshot.namespaces}
            episodes={temporal.snapshot.episodes}
            edges={temporal.snapshot.edges}
          />
        </div>
      )}
    </div>
  );
}
