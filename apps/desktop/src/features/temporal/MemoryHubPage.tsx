import { BrainCircuit, FlaskConical, GitCommitHorizontal, Plug, ScanSearch } from "lucide-react";
import { useState } from "react";

import { Badge, SegmentedControl, type SegmentedOption } from "../../components/ui";
import { CrossToolHubView } from "./CrossToolHubView";
import { LongMemEvalView } from "./LongMemEvalView";
import { RetrievalXRayView } from "./RetrievalXRayView";
import { TemporalGraphView } from "./TemporalGraphView";
import type { TemporalTab } from "./temporalTypes";
import { useTemporalLiveSnapshot } from "./useTemporalLiveSnapshot";

export function MemoryHubPage() {
  const [tab, setTab] = useState<TemporalTab>("graph");
  const {
    zh,
    serverConnection,
    snapshot,
    busy,
    syncMessage,
    stats,
    handleToggleEdgeValidity,
    handleRemember,
    handleSeedSample,
    handleSyncSessions,
  } = useTemporalLiveSnapshot();

  const tabs: Array<SegmentedOption<TemporalTab>> = [
    { value: "graph", label: zh ? "时序图谱" : "Temporal Graph", icon: <GitCommitHorizontal size={14} aria-hidden="true" /> },
    { value: "tools", label: zh ? "跨工具接入" : "Cross-Tool MCP", icon: <Plug size={14} aria-hidden="true" /> },
    { value: "xray", label: zh ? "检索 X 光" : "Retrieval X-Ray", icon: <ScanSearch size={14} aria-hidden="true" /> },
    { value: "eval", label: zh ? "LongMemEval 评测" : "LongMemEval", icon: <FlaskConical size={14} aria-hidden="true" /> },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden bg-surface-canvas p-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface px-4 py-3 shadow-xs">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <BrainCircuit size={18} className="shrink-0 text-accent-link" aria-hidden="true" />
            <h1 className="text-[15px] font-semibold text-ink-primary">
              {zh ? "时序记忆中枢" : "Temporal Memory Hub"}
            </h1>
            <Badge tone={snapshot.isPreviewData ? "warning" : "success"} pill>
              {snapshot.isPreviewData
                ? (zh ? "Preview Dataset · 离线预览模式" : "Preview Dataset · Backend Offline")
                : (zh ? "Live API Connected" : "Live API Connected")}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <Badge tone="artifact" pill>
              <span className="tabular-nums">{zh ? `活跃事实 ${stats.activeFacts}` : `${stats.activeFacts} Active Facts`}</span>
            </Badge>
            <Badge tone="danger" pill>
              <span className="tabular-nums">{zh ? `历史冲突演进 ${stats.conflicts}` : `${stats.conflicts} Evolutions`}</span>
            </Badge>
            <Badge tone="module" pill>
              <span className="tabular-nums">{zh ? `已挂载工具 ${stats.connectedTools}/${snapshot.tools.length}` : `${stats.connectedTools}/${snapshot.tools.length} Tools`}</span>
            </Badge>
            <Badge tone="capsule" pill>
              <span className="tabular-nums">{zh ? `命名空间 ${stats.nsCount}` : `${stats.nsCount} Namespaces`}</span>
            </Badge>
          </div>
        </div>

        <SegmentedControl<TemporalTab>
          ariaLabel={zh ? "记忆中枢视图" : "Memory Hub views"}
          value={tab}
          onChange={setTab}
          options={tabs}
        />
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden" role="tabpanel">
        {tab === "graph" && (
          <TemporalGraphView
            zh={zh}
            isLive={!snapshot.isPreviewData}
            isEmptyLive={snapshot.isEmptyLive}
            busy={busy}
            entities={snapshot.entities}
            edges={snapshot.edges}
            episodes={snapshot.episodes}
            onToggleEdgeValidity={handleToggleEdgeValidity}
            onRemember={handleRemember}
            onSeedSample={handleSeedSample}
            onSyncSessions={handleSyncSessions}
          />
        )}
        {tab === "tools" && (
          <CrossToolHubView
            zh={zh}
            isLive={!snapshot.isPreviewData}
            syncing={busy}
            syncMessage={syncMessage}
            onSyncSessions={handleSyncSessions}
            tools={snapshot.tools}
            namespaces={snapshot.namespaces}
            episodes={snapshot.episodes}
            edges={snapshot.edges}
          />
        )}
        {tab === "xray" && (
          <RetrievalXRayView
            zh={zh}
            isLive={!snapshot.isPreviewData}
            serverConnection={serverConnection}
            entities={snapshot.entities}
            edges={snapshot.edges}
          />
        )}
        {tab === "eval" && (
          <LongMemEvalView zh={zh} report={snapshot.evalReport} />
        )}
      </div>
    </div>
  );
}
