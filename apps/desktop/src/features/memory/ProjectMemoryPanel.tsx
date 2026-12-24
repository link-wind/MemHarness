import { Layers, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { ApiError } from "../../api/client";
import type {
  MemoryCandidateRecord,
  MemoryVersionCompareResponse,
  ModuleIndexResponse,
} from "../../api/types";
import { Button } from "../../components/ui";
import { isCanvasReadOnly, useCanvasStore } from "../../stores/useCanvasStore";
import { useSessionDraft } from "../../stores/useSessionDraft";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { useMemorySelection } from "./MemoryActions";
import { MemoryCandidateList, type MemoryReviewEdit } from "./MemoryCandidateList";
import { MemoryModuleIndex } from "./MemoryModuleIndex";

export function ProjectMemoryPanel({
  canvasId, zh, onDraftFromModules, onOpenTask, taskId, onGenerate, onClose,
}: {
  canvasId: string; zh: boolean; onDraftFromModules?: (nodeIds: string[]) => void;
  onOpenTask?: (taskId: string) => void; taskId?: string; onGenerate?: () => void; onClose?: () => void;
}) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const { client, pushToast } = useWorkspaceStore(useShallow((s) => ({ client: s.client, pushToast: s.pushToast })));
  const focusNode = useCanvasStore((s) => s.focusCanvasNode);
  const [tab, setTab] = useState<"modules" | "candidates">(taskId ? "candidates" : "modules");
  const nodes = useCanvasStore((s) => s.detail?.nodes);
  const readOnly = useCanvasStore(isCanvasReadOnly);
  const liveRev = useCanvasStore((s) => s.detail?.canvas?.working_rev);
  const [edits, saveEdits] = useSessionDraft<Record<string, MemoryReviewEdit>>(["reviews", canvasId], {});
  function setEdit(id: string, next?: MemoryReviewEdit) {
    saveEdits((prev) => {
      const copy = { ...prev };
      if (next) copy[id] = next;
      else delete copy[id];
      return copy;
    });
  }
  const [index, setIndex] = useState<ModuleIndexResponse | null>(null);
  const [candidates, setCandidates] = useState<MemoryCandidateRecord[]>([]);
  const [selectedIds, setSelectedIds] = useMemorySelection();
  const linked = useWorkspaceStore((s) => s.deskTool === "canvas");
  const [compare, setCompare] = useState<MemoryVersionCompareResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!client) return;
    const request = ++requestId.current;
    setBusy(true);
    try {
      const [modIdx, cands] = await Promise.all([
        client.getCanvasModules(canvasId),
        taskId ? client.listMemoryCandidates(canvasId, taskId) : client.listMemoryCandidates(canvasId),
      ]);
      if (request !== requestId.current) return;
      setIndex(modIdx);
      setCandidates(cands);
    } catch (err) {
      if (request === requestId.current) pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (request === requestId.current) setBusy(false);
    }
  }, [canvasId, client, pushToast, taskId]);

  useEffect(() => {
    void load();
    return () => { requestId.current += 1; };
  }, [load, liveRev]);

  async function handleRefreshStatic() {
    if (!client || busy) return;
    setBusy(true);
    try {
      const modIdx = await client.refreshCanvasModules(canvasId);
      setIndex(modIdx);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function inspectTarget(cand: MemoryCandidateRecord, id: string, conflict = false) {
    if (!client) return;
    const edit = edits[cand.id];
    setBusy(true);
    try {
      const { current } = await client.compareMemoryVersion(canvasId, id, {});
      if (!current?.hash || current.status !== "active") {
        pushToast(t("原决策已不可用，请保留为新证据", "The decision is unavailable. Keep as new evidence."), "error");
        return;
      }
      const target = { id, hash: current.hash, rev: current.working_rev, title: current.title, content: current.content };
      if (conflict && edit) setEdit(cand.id, { ...edit, latest: target, conflict: true });
      else setEdit(cand.id, {
        id: cand.id, title: edit?.title ?? target.title, content: edit?.content ?? cand.content,
        target, rev: target.rev,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(
    cand: MemoryCandidateRecord,
    action: "accept" | "reject" | "defer",
  ) {
    if (!client || busy || readOnly) return;
    const edit = edits[cand.id];
    if (action === "accept" && edit?.conflict) return;
    setBusy(true);
    try {
      await client.reviewMemoryCandidate(canvasId, cand.id, {
        action,
        ...(action === "accept" && edit?.id === cand.id
          ? { title: edit.title.trim(), content: edit.content.trim() } : {}),
        expected_rev: edit?.rev ?? cand.current_working_rev ?? index?.working_rev ?? 0,
        expected_target_hash: edit?.target?.hash ?? cand.target_hash,
        ...(edit?.target ? { update_decision_id: edit.target.id, kind: "decision" as const } : {}),
        ...(edit?.modules ? { applicable_modules: edit.modules } : {}),
      });
      setEdit(cand.id);
      if (useWorkspaceStore.getState().client !== client) return;
      await load();
      if (useCanvasStore.getState().activeCanvasId === canvasId && action === "accept") {
        await useCanvasStore.getState().refreshActiveCanvas();
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        if (edit?.target) {
          setEdit(cand.id, { ...edit, conflict: true });
          await inspectTarget(cand, edit.target.id, true);
        } else if (edit) setEdit(cand.id, { ...edit, conflict: true });
        await load();
        pushToast(err.details?.reason === "unmerged_source"
          ? t("来源提交尚未合入，暂不能写回", "Merge the source commit before accepting")
          : t("记忆已变化，保留了草稿，请重新核对", "Memory changed. Review the saved draft again."), "error");
      } else pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function openCompare(nodeId: string, snapshotVersion?: number) {
    if (!client) return;
    try {
      const res = await client.compareMemoryVersion(canvasId, nodeId, { snapshotVersion });
      setCompare(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  return (
    <aside
      aria-label={t("项目记忆与模块索引", "Project Memory & Module Index")}
      className={taskId ? "coord-memory" : "flex h-full w-80 shrink-0 flex-col border-r border-border-subtle bg-surface-subtle text-xs"}
    >
      {taskId ? (
        <div className="coord-card-head">
          <strong>{t("仅采纳的内容会写入画布", "Only accepted entries are saved to the canvas")}</strong>
          <Button size="xs" disabled={readOnly || !onGenerate || busy || candidates.some((c) => edits[c.id] && ["pending", "deferred"].includes(c.status))} onClick={onGenerate}>
            <Sparkles size={13} /> {t("生成记忆候选", "Generate memory candidates")}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-1 border-b border-border-subtle px-3 py-2">
          <Layers size={14} />
          <strong className="mr-auto">{t("项目解构与记忆", "Project Memory")}</strong>
          <Button size="xs" variant={tab === "modules" ? "primary" : "ghost"} onClick={() => setTab("modules")}>
            {t("模块", "Modules")} ({index?.modules.length ?? 0})
          </Button>
          <Button size="xs" variant={tab === "candidates" ? "primary" : "ghost"} onClick={() => setTab("candidates")}>
            {t("候选", "Candidates")} ({candidates.filter((c) => c.status === "pending").length})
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
            index={index}
            busy={busy}
            selectedIds={selectedIds}
            linked={linked}
            onRefreshStatic={() => void handleRefreshStatic()}
            onToggleSelect={(id, checked) =>
              setSelectedIds((prev) => (checked ? [...prev, id] : prev.filter((item) => item !== id)))
            }
            onFocusNode={focusNode}
            onDraftFromModules={onDraftFromModules}
            onOpenTask={onOpenTask}
            onOpenCompare={(id, version) => void openCompare(id, version)}
            onClose={onClose}
          />
        )}

        {tab === "candidates" && (
          <MemoryCandidateList
            canvasId={canvasId}
            zh={zh}
            taskId={taskId}
            busy={busy}
            readOnly={readOnly}
            linked={linked}
            liveRev={liveRev}
            index={index}
            nodes={nodes}
            candidates={candidates}
            edits={edits}
            onSetEdit={setEdit}
            onInspectTarget={(cand, id, conflict) => void inspectTarget(cand, id, conflict)}
            onReview={(cand, action) => void handleReview(cand, action)}
            onOpenCompare={(id, version) => void openCompare(id, version)}
            onClearSelection={() => setSelectedIds([])}
            onClose={onClose}
          />
        )}

        {compare && (
          <div className="space-y-1.5 rounded border border-border-default bg-surface p-2" data-testid="memory-version-compare">
            <div className="flex items-center justify-between">
              <strong>{t("只读版本对照", "Read-only Version Compare")}</strong>
              <button type="button" onClick={() => setCompare(null)} aria-label={t("关闭对照", "Close compare")}>
                <X size={12} />
              </button>
            </div>
            <p className="text-[11px] text-ink-muted">
              {t("历史版本：", "Historical: ")} {compare.historical?.content ?? t("无历史记录", "None")}
            </p>
            <p className="text-[11px] text-ink-primary">
              {t("当前版本：", "Current: ")} {compare.current?.content ?? t("已删除", "Deleted")}
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
