import { BrainCircuit, FlaskConical, GitCommitHorizontal, Plug, ScanSearch } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Badge, SegmentedControl, type SegmentedOption } from "../../components/ui";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { CrossToolHubView } from "./CrossToolHubView";
import { LongMemEvalView } from "./LongMemEvalView";
import { RetrievalXRayView } from "./RetrievalXRayView";
import {
  ingestTemporalEpisode,
  seedSampleEvolution,
  syncLocalSessionsApi,
  toggleTemporalEdgeApi,
} from "./temporalApi";
import { TemporalGraphView } from "./TemporalGraphView";
import { buildPreviewSnapshot } from "./temporalMockData";
import { fetchTemporalSnapshot, flattenNamespaces } from "./temporalService";
import type { TemporalHubSnapshot, TemporalTab, ToolSource } from "./temporalTypes";

export function MemoryHubPage() {
  const zh = useWorkspaceStore((s) => s.locale === "zh");
  const client = useWorkspaceStore((s) => s.client);
  const serverConnection = client?.serverConnection ?? null;
  const [tab, setTab] = useState<TemporalTab>("graph");
  const [snapshot, setSnapshot] = useState<TemporalHubSnapshot>(() => buildPreviewSnapshot());
  const [busy, setBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const refreshLive = useCallback(async () => {
    if (!serverConnection?.baseUrl) return;
    const next = await fetchTemporalSnapshot(serverConnection.baseUrl, serverConnection.token ?? undefined);
    setSnapshot(next);
  }, [serverConnection]);

  useEffect(() => {
    let active = true;
    if (!serverConnection?.baseUrl) return;
    void fetchTemporalSnapshot(serverConnection.baseUrl, serverConnection.token ?? undefined).then((next) => {
      if (active) setSnapshot(next);
    });
    return () => {
      active = false;
    };
  }, [serverConnection]);

  const handleToggleEdgeValidity = (edgeId: string) => {
    const target = snapshot.edges.find((e) => e.id === edgeId);
    if (!target) return;
    const invalidate = !target.invalid_at;
    if (!snapshot.isPreviewData && serverConnection) {
      void toggleTemporalEdgeApi(serverConnection, edgeId, invalidate).then((ok) => {
        if (ok) void refreshLive();
      });
      return;
    }
    const nowIso = "2026-12-25T08:00:00Z";
    setSnapshot((prev) => ({
      ...prev,
      edges: prev.edges.map((edge) => {
        if (edge.id !== edgeId) return edge;
        if (edge.invalid_at) return { ...edge, invalid_at: null, expired_at: null };
        return { ...edge, invalid_at: nowIso, expired_at: nowIso };
      }),
    }));
  };

  const handleRemember = async (payload: {
    content: string;
    namespace: string;
    source_tool: ToolSource;
    event_time?: string;
  }): Promise<boolean> => {
    if (!serverConnection || snapshot.isPreviewData) return false;
    setBusy(true);
    try {
      const ok = await ingestTemporalEpisode(serverConnection, payload);
      if (ok) await refreshLive();
      return ok;
    } finally {
      setBusy(false);
    }
  };

  const handleSeedSample = () => {
    if (!serverConnection || snapshot.isPreviewData) return;
    setBusy(true);
    void seedSampleEvolution(serverConnection)
      .then((ok) => {
        if (ok) return refreshLive();
      })
      .finally(() => setBusy(false));
  };

  const handleSyncSessions = () => {
    if (!serverConnection || snapshot.isPreviewData) return;
    setBusy(true);
    setSyncMessage(null);
    void syncLocalSessionsApi(serverConnection)
      .then(async (res) => {
        if (res) {
          setSyncMessage(
            zh
              ? `导入 ${res.imported_episodes} 条 · 去重 ${res.deduplicated_episodes}`
              : `+${res.imported_episodes} imported · ${res.deduplicated_episodes} dedup`,
          );
          await refreshLive();
        }
      })
      .finally(() => setBusy(false));
  };

  const stats = useMemo(() => {
    const activeFacts = snapshot.edges.filter((e) => !e.invalid_at).length;
    const conflicts = snapshot.edges.filter((e) => Boolean(e.invalid_at || e.superseded_by)).length;
    const connectedTools = snapshot.tools.filter((t) => t.status === "connected").length;
    const nsCount = flattenNamespaces(snapshot.namespaces).length;
    return { activeFacts, conflicts, connectedTools, nsCount };
  }, [snapshot]);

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
                ? (zh ? "Preview Dataset · 预备接入 Phase 1/4 后端" : "Preview Dataset · Ready for Phase 1/4 Backend")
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
