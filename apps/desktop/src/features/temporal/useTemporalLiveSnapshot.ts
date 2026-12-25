import { useEffect, useMemo, useRef, useState } from "react";
import type { ServerConnection } from "../../platform/bridge";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import {
  ingestTemporalEpisode, seedSampleEvolution, syncLocalSessionsApi,
  toggleTemporalEdgeApi, type IngestEpisodePayload,
} from "./temporalApi";
import { buildPreviewSnapshot } from "./temporalMockData";
import { fetchTemporalSnapshot, flattenNamespaces } from "./temporalService";
import type { TemporalHubSnapshot } from "./temporalTypes";

export function useTemporalLiveSnapshot() {
  const zh = useWorkspaceStore((s) => s.locale === "zh");
  const client = useWorkspaceStore((s) => s.client);
  const serverConnection = client?.serverConnection ?? null;
  const workspaceDir = useWorkspaceStore((s) => s.workspace?.workspace_dir ?? null);
  const projectId = useWorkspaceStore((s) => s.workspace?.project_id ?? s.client?.projectId ?? null);
  const [snapshot, setSnapshot] = useState<TemporalHubSnapshot>(() => buildPreviewSnapshot());
  const [busy, setBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const liveRefresh = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    setSyncMessage(null);
    setBusy(false);
    setSnapshot(buildPreviewSnapshot());
    if (!serverConnection?.baseUrl) return;
    let latest = 0;
    const refresh = async () => {
      const request = ++latest;
      const next = await fetchTemporalSnapshot(serverConnection.baseUrl, serverConnection.token ?? undefined);
      if (request === latest) setSnapshot(next);
    };
    liveRefresh.current = refresh;
    void refresh();
    window.addEventListener("memharness:temporal-updated", refresh);
    return () => {
      latest++;
      liveRefresh.current = null;
      window.removeEventListener("memharness:temporal-updated", refresh);
    };
  }, [serverConnection, workspaceDir, projectId]);

  // Each effect owns a distinct refresh function, even when the connection is reused.
  const runMutation = async <T,>(
    mutate: (connection: ServerConnection) => Promise<T>,
    onSuccess?: (result: NonNullable<T>) => void,
  ): Promise<boolean> => {
    const refresh = liveRefresh.current;
    if (!refresh || !serverConnection || snapshot.isPreviewData) return false;
    setBusy(true);
    try {
      const result = await mutate(serverConnection);
      if (!result || refresh !== liveRefresh.current) return false;
      onSuccess?.(result);
      await refresh();
      return refresh === liveRefresh.current;
    } finally {
      if (refresh === liveRefresh.current) setBusy(false);
    }
  };

  const handleToggleEdgeValidity = (edgeId: string) => {
    const target = snapshot.edges.find((e) => e.id === edgeId);
    if (!target) return;
    const invalidate = !target.invalid_at;
    if (!snapshot.isPreviewData && serverConnection) {
      void runMutation((conn) => toggleTemporalEdgeApi(conn, edgeId, invalidate));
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

  const handleRemember = (payload: IngestEpisodePayload) =>
    runMutation((conn) => ingestTemporalEpisode(conn, payload));
  const handleSeedSample = () => { void runMutation(seedSampleEvolution); };
  const handleSyncSessions = () => {
    setSyncMessage(null);
    void runMutation(syncLocalSessionsApi, (res) => {
      setSyncMessage(
        zh
          ? `导入 ${res.imported_episodes} 条 · 去重 ${res.deduplicated_episodes}`
          : `+${res.imported_episodes} imported · ${res.deduplicated_episodes} dedup`,
      );
    });
  };
  const stats = useMemo(() => ({
    activeFacts: snapshot.edges.filter((e) => !e.invalid_at).length,
    conflicts: snapshot.edges.filter((e) => Boolean(e.invalid_at || e.superseded_by)).length,
    connectedTools: snapshot.tools.filter((t) => t.status === "connected").length,
    nsCount: flattenNamespaces(snapshot.namespaces).length,
  }), [snapshot]);

  return {
    zh, serverConnection, snapshot, busy, syncMessage, stats,
    handleToggleEdgeValidity, handleRemember, handleSeedSample, handleSyncSessions,
  };
}
