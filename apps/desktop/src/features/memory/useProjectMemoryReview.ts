import { useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { ApiError } from "../../api/client";
import type {
  MemoryCandidateRecord,
  MemoryVersionCompareResponse,
  ModuleIndexResponse,
} from "../../api/types";
import { runtimeSync } from "../../runtime/runtimeSync";
import { isCanvasReadOnly, useCanvasStore } from "../../stores/useCanvasStore";
import { useSessionDraft } from "../../stores/useSessionDraft";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { useMemorySelection } from "./MemoryActions";
import type { MemoryReviewEdit } from "./MemoryCandidateList";

export interface UseProjectMemoryReviewOptions {
  zh: boolean;
  taskId?: string;
}

export function useProjectMemoryReview(
  canvasId: string,
  { zh, taskId }: UseProjectMemoryReviewOptions,
) {
  const t = useCallback((cn: string, en: string) => (zh ? cn : en), [zh]);
  const { client, pushToast } = useWorkspaceStore(
    useShallow((s) => ({ client: s.client, pushToast: s.pushToast })),
  );
  const focusNode = useCanvasStore((s) => s.focusCanvasNode);
  const nodes = useCanvasStore((s) => (s.detail?.canvas?.id === canvasId ? s.detail.nodes : undefined));
  const readOnly = useCanvasStore((s) => (s.detail?.canvas?.id === canvasId ? isCanvasReadOnly(s) : false));
  const liveRev = useCanvasStore((s) => (s.detail?.canvas?.id === canvasId ? s.detail.canvas.working_rev : undefined));
  const linked = useWorkspaceStore((s) => s.deskTool === "canvas");
  const [selectedIds, setSelectedIds] = useMemorySelection();
  const [edits, saveEdits] = useSessionDraft<Record<string, MemoryReviewEdit>>(
    ["reviews", canvasId],
    {},
    canvasId,
  );
  const [index, setIndex] = useState<ModuleIndexResponse | null>(null);
  const [candidates, setCandidates] = useState<MemoryCandidateRecord[]>([]);
  const [compare, setCompare] = useState<MemoryVersionCompareResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncRev, setSyncRev] = useState(0);
  const requestId = useRef(0);
  const suppressSelfSync = useRef(false);

  const setEdit = useCallback((id: string, next?: MemoryReviewEdit) => {
    saveEdits((prev) => {
      const copy = { ...prev };
      if (next) copy[id] = next;
      else delete copy[id];
      return copy;
    });
  }, [saveEdits]);

  const load = useCallback(async () => {
    if (!client) return;
    const hasModules = typeof client.getCanvasModules === "function";
    const hasCandidates = typeof client.listMemoryCandidates === "function";
    if (!hasModules && !hasCandidates) return;
    const request = ++requestId.current;
    setBusy(true);
    try {
      const [modIdx, cands] = await Promise.all([
        hasModules ? client.getCanvasModules(canvasId) : Promise.resolve(null),
        hasCandidates
          ? (taskId ? client.listMemoryCandidates(canvasId, taskId) : client.listMemoryCandidates(canvasId))
          : Promise.resolve([]),
      ]);
      if (request !== requestId.current) return;
      setIndex(modIdx);
      setCandidates(cands);
    } catch (err) {
      if (request === requestId.current) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (request === requestId.current) setBusy(false);
    }
  }, [canvasId, client, pushToast, taskId]);

  useEffect(() => {
    return runtimeSync.onHome(canvasId, () => {
      if (suppressSelfSync.current) return;
      setSyncRev((n) => n + 1);
    });
  }, [canvasId]);

  useEffect(() => {
    void load();
    return () => { requestId.current += 1; };
  }, [load, liveRev, syncRev]);

  const handleRefreshStatic = useCallback(async () => {
    if (!client || busy || typeof client.refreshCanvasModules !== "function") return;
    setBusy(true);
    try {
      const modIdx = await client.refreshCanvasModules(canvasId);
      setIndex(modIdx);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }, [busy, canvasId, client, pushToast]);

  const inspectTarget = useCallback(async (cand: MemoryCandidateRecord, id: string, conflict = false) => {
    if (!client) return;
    const edit = edits[cand.id];
    setBusy(true);
    try {
      const { current } = await client.compareMemoryVersion(canvasId, id, {});
      if (!current?.hash || current.status !== "active") {
        pushToast(t("原决策已不可用，请保留为新证据", "The decision is unavailable. Keep as new evidence."), "error");
        return;
      }
      const target = {
        id,
        hash: current.hash,
        rev: current.working_rev,
        title: current.title,
        content: current.content,
      };
      if (conflict && edit) {
        setEdit(cand.id, { ...edit, latest: target, conflict: true });
      } else {
        setEdit(cand.id, {
          id: cand.id,
          title: edit?.title ?? target.title,
          content: edit?.content ?? cand.content,
          target,
          rev: target.rev,
        });
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }, [canvasId, client, edits, pushToast, setEdit, t]);

  const handleReview = useCallback(async (
    cand: MemoryCandidateRecord,
    action: "accept" | "reject" | "defer",
  ) => {
    if (!client || busy || readOnly) return;
    const edit = edits[cand.id];
    if (action === "accept" && edit?.conflict) return;
    setBusy(true);
    try {
      await client.reviewMemoryCandidate(canvasId, cand.id, {
        action,
        ...(action === "accept" && edit?.id === cand.id
          ? { title: edit.title.trim(), content: edit.content.trim() }
          : {}),
        expected_rev: edit?.rev ?? cand.current_working_rev ?? index?.working_rev ?? 0,
        expected_target_hash: edit?.target?.hash ?? cand.target_hash,
        ...(edit?.target ? { update_decision_id: edit.target.id, kind: "decision" as const } : {}),
        ...(edit?.modules ? { applicable_modules: edit.modules } : {}),
      });
      setEdit(cand.id);
      if (useWorkspaceStore.getState().client !== client) return;
      await load();
      if (action === "accept") {
        suppressSelfSync.current = true;
        try {
          runtimeSync.homeChanged(canvasId);
        } finally {
          suppressSelfSync.current = false;
        }
        if (useCanvasStore.getState().activeCanvasId === canvasId) {
          await useCanvasStore.getState().refreshActiveCanvas();
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        if (edit?.target) {
          setEdit(cand.id, { ...edit, conflict: true });
          await inspectTarget(cand, edit.target.id, true);
        } else if (edit) {
          setEdit(cand.id, { ...edit, conflict: true });
        }
        await load();
        pushToast(
          err.details?.reason === "unmerged_source"
            ? t("来源提交尚未合入，暂不能写回", "Merge the source commit before accepting")
            : t("记忆已变化，保留了草稿，请重新核对", "Memory changed. Review the saved draft again."),
          "error",
        );
      } else {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      setBusy(false);
    }
  }, [busy, canvasId, client, edits, index?.working_rev, inspectTarget, load, pushToast, readOnly, setEdit, t]);

  const openCompare = useCallback(async (nodeId: string, snapshotVersion?: number) => {
    if (!client) return;
    try {
      const res = await client.compareMemoryVersion(canvasId, nodeId, { snapshotVersion });
      setCompare(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  }, [canvasId, client, pushToast]);

  const toggleSelect = useCallback((id: string, checked: boolean) => {
    setSelectedIds((prev) => (checked ? [...prev, id] : prev.filter((item) => item !== id)));
  }, [setSelectedIds]);

  const clearSelection = useCallback(() => setSelectedIds([]), [setSelectedIds]);
  const pendingCount = candidates.filter((c) => c.status === "pending").length;
  const moduleCount = index?.modules.length ?? 0;

  return {
    index,
    candidates,
    pendingCount,
    moduleCount,
    compare,
    setCompare,
    busy,
    nodes,
    readOnly,
    liveRev,
    linked,
    selectedIds,
    edits,
    setEdit,
    load,
    handleRefreshStatic,
    inspectTarget,
    handleReview,
    openCompare,
    toggleSelect,
    clearSelection,
    focusNode,
  };
}
