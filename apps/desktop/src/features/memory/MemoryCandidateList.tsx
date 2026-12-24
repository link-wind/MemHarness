import { Check, Clock, GitCommit, X } from "lucide-react";

import type {
  MemoryCandidateRecord,
  ModuleIndexResponse,
  NodeModel,
} from "../../api/types";
import { Button } from "../../components/ui";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";

export type MemoryReviewTarget = {
  id: string;
  hash: string;
  title: string;
  content: string;
  rev: number;
};

export type MemoryReviewEdit = {
  id: string;
  title: string;
  content: string;
  rev: number;
  target?: MemoryReviewTarget;
  conflict?: boolean;
  latest?: MemoryReviewTarget;
  modules?: string[];
};

export interface MemoryCandidateListProps {
  canvasId: string;
  zh: boolean;
  taskId?: string;
  busy: boolean;
  readOnly: boolean;
  linked: boolean;
  liveRev?: number;
  index: ModuleIndexResponse | null;
  nodes?: NodeModel[];
  candidates: MemoryCandidateRecord[];
  edits: Record<string, MemoryReviewEdit>;
  onSetEdit: (id: string, next?: MemoryReviewEdit) => void;
  onInspectTarget: (cand: MemoryCandidateRecord, id: string, conflict?: boolean) => void;
  onReview: (cand: MemoryCandidateRecord, action: "accept" | "reject" | "defer") => void;
  onOpenCompare: (nodeId: string, snapshotVersion: number) => void;
  onClearSelection: () => void;
  onClose?: () => void;
}

export function MemoryCandidateList({
  canvasId,
  zh,
  taskId,
  busy,
  readOnly,
  linked,
  liveRev,
  index,
  nodes,
  candidates,
  edits,
  onSetEdit,
  onInspectTarget,
  onReview,
  onOpenCompare,
  onClearSelection,
  onClose,
}: MemoryCandidateListProps) {
  const t = (cn: string, en: string) => (zh ? cn : en);

  return (
    <div className="space-y-2">
      {busy && <p role="status">{t("正在更新…", "Updating…")}</p>}
      {!busy && candidates.length === 0 && (
        <p className="text-ink-muted">{t("暂无待审记忆候选", "No memory candidates yet")}</p>
      )}
      {readOnly && <p>{t("历史版本只读，返回当前画布后可审核。", "Return to the working canvas to review.")}</p>}
      {candidates.map((cand) => {
        const pending = !readOnly && (cand.status === "pending" || cand.status === "deferred");
        const edit = pending ? edits[cand.id] : undefined;
        const modules = edit?.modules ?? cand.applicable_modules;
        const decisionTargets = nodes?.filter((n) => cand.applicable_modules.includes(n.id) &&
          n.kind === "decision" && n.status === "active" && !n.metadata.constraint && n.metadata.severity !== "hard") ?? [];
        const rev = cand.current_working_rev ?? index?.working_rev ?? 0;
        const currentRev = Math.max(rev, liveRev ?? 0);
        const changed = !!edit && (edit.conflict || currentRev > edit.rev);
        const name = (id: string) => index?.modules.find((m) => m.id === id)?.title ?? id;
        return (
          <div key={cand.id} className={taskId ? "space-y-2 border-t border-border-subtle py-3" : "space-y-1.5 rounded border border-border-subtle bg-surface p-2"} data-candidate={cand.id}>
            <div className="flex items-center gap-1.5">
              <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px]">
                {zh ? ({ evidence: "证据", decision: "决策", constraint: "约束", open_question: "问题" })[cand.kind] : cand.kind}
              </span>
              <strong className="truncate">{cand.title}</strong>
              <span className="ml-auto shrink-0 text-xs text-ink-muted">
                {zh
                  ? ({ pending: "待审阅", accepted: "已采纳", rejected: "已拒绝", deferred: "已延后" })[cand.status]
                  : cand.status}
              </span>
            </div>
            {modules.length > 0 && (
              <p className="text-xs text-ink-muted">
                {t("关联", "Linked")} · {modules.map(name).join(" / ")}
              </p>
            )}
            {pending && cand.target_node_id && (
              <div className="text-xs text-ink-muted">
                {t("将更新原记录", "Updating")} · {name(cand.target_node_id)}
                <p className="whitespace-pre-wrap">{cand.old_value}</p>
              </div>
            )}
            {pending && !cand.target_node_id && (cand.kind === "evidence" || cand.kind === "decision") && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-ink-muted">
                  {edit?.target ? t("更新原决策", "Update decision") :
                    cand.kind === "decision" ? t("新增决策，保留原记录", "Add decision and keep the original") :
                      modules.length ? t("新增关联证据，保留原记录", "Add evidence and keep the original") : t("新增证据", "Add evidence")}
                </span>
                {decisionTargets.length > 0 && (
                  <select
                    className="min-w-0 max-w-full rounded-[5px] border border-border-default bg-surface px-2 py-1 text-xs text-ink-primary"
                    disabled={busy}
                    aria-label={t("写回方式", "Write-back mode")}
                    value={edit?.target?.id ?? ""}
                    onChange={(e) => {
                      const id = e.target.value;
                      if (id) onInspectTarget(cand, id);
                      else if (edit) onSetEdit(cand.id, { id: cand.id, title: cand.title, content: edit.content, rev });
                    }}
                  >
                    <option value="">{cand.kind === "decision" ? t("新增决策", "Add decision") : t("新增证据", "Add evidence")}</option>
                    {decisionTargets.map((n) => <option key={n.id} value={n.id}>{t("更新决策", "Update")} · {n.title}</option>)}
                  </select>
                )}
              </div>
            )}
            {edit?.target && (
              <div className="coord-review-version space-y-1.5 break-words rounded-[5px] bg-surface-subtle px-3 py-2 text-xs leading-relaxed [&_p]:mb-2 [&_p]:whitespace-pre-wrap">
                <strong>{t("原决策", "Original decision")} · r{edit.target.rev} · {edit.target.title}</strong>
                <p>{edit.target.content}</p>
                {edit.latest && (
                  <>
                    <strong>{t("当前决策", "Current decision")} · r{edit.latest.rev} · {edit.latest.title}</strong>
                    <p>{edit.latest.content}</p>
                  </>
                )}
                <strong>{t("拟写入内容", "Proposed content")}</strong>
              </div>
            )}
            {edit && changed && (
              <div role="alert" className="flex flex-wrap items-center gap-2">
                {t("画布已变化，请重新核对。", "The canvas changed. Review again.")}
                {edit.target && (!edit.latest || edit.latest.rev < currentRev) ? (
                  <Button size="xs" disabled={busy} onClick={() => onInspectTarget(cand, edit.target!.id, true)}>
                    {t("查看最新决策", "Show current decision")}
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    disabled={busy}
                    onClick={() => onSetEdit(cand.id, {
                      ...edit,
                      conflict: false,
                      target: edit.latest,
                      latest: undefined,
                      rev: edit.latest?.rev ?? currentRev,
                    })}
                  >
                    {t("已重新核对", "Reviewed changes")}
                  </Button>
                )}
              </div>
            )}
            {edit && !edit.target && !cand.target_node_id && !!index?.modules.length && (
              <details>
                <summary>{t("选择关联记录", "Choose related nodes")}</summary>
                {index.modules.map((m) => (
                  <label className="flex gap-2 py-1" key={m.id}>
                    <input
                      type="checkbox"
                      checked={modules.includes(m.id)}
                      onChange={(e) => onSetEdit(cand.id, {
                        ...edit,
                        modules: e.target.checked ? [...modules, m.id] : modules.filter((id) => id !== m.id),
                      })}
                    />
                    {m.title}
                  </label>
                ))}
              </details>
            )}
            {edit?.id === cand.id ? (
              <div className="grid gap-2">
                <input
                  aria-label={t("记忆标题", "Memory title")}
                  className="min-w-0 max-w-full rounded-[5px] border border-border-default bg-surface px-2 py-1 text-xs text-ink-primary"
                  maxLength={240}
                  value={edit.title}
                  onChange={(e) => onSetEdit(cand.id, { ...edit, title: e.target.value })}
                />
                <textarea
                  aria-label={t("记忆内容", "Memory content")}
                  className="min-w-0 max-w-full resize-y rounded-[5px] border border-border-default bg-surface px-2 py-1 text-xs text-ink-primary"
                  rows={5}
                  maxLength={16000}
                  value={edit.content}
                  onChange={(e) => onSetEdit(cand.id, { ...edit, content: e.target.value })}
                />
              </div>
            ) : <p className="whitespace-pre-wrap break-words text-ink-secondary">{cand.content}</p>}
            {taskId && !!cand.test_summary && <p className="text-xs text-ink-muted">{t("验证记录", "Checks")} · {cand.test_summary}</p>}
            <div className="flex flex-wrap gap-2 font-mono text-[10px] text-ink-muted">
              {cand.source_run_id && <span>run:{cand.source_run_id.slice(0, 10)}</span>}
              {cand.source_commit_sha && (
                <span className="inline-flex items-center gap-0.5">
                  <GitCommit size={10} /> {cand.source_commit_sha.slice(0, 7)}
                </span>
              )}
              {cand.snapshot_version && (
                <button
                  type="button"
                  className="text-accent-link hover:underline"
                  onClick={() => cand.accepted_node_id && onOpenCompare(cand.accepted_node_id, cand.snapshot_version!)}
                >
                  v{cand.snapshot_version}
                </button>
              )}
            </div>
            {cand.status === "accepted" && cand.accepted_node_id && (
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs text-accent-link hover:bg-surface-muted hover:underline"
                onClick={() => {
                  onClose?.();
                  onClearSelection();
                  useWorkspaceStore.getState().focusCanvasNode(cand.accepted_node_id!, canvasId);
                }}
              >
                {t("在画布定位", "Show on canvas")} · {cand.title}
              </button>
            )}
            {pending && cand.target_changed && (
              <p role="alert">{t("原记录已变化，无法覆盖。请重新生成候选。", "The original changed. Create a new candidate.")}</p>
            )}
            {pending && (
              <div className="flex flex-wrap gap-1 pt-1">
                {(taskId || linked) && (
                  <Button
                    size="xs"
                    disabled={busy}
                    onClick={() => onSetEdit(cand.id, edit ? undefined : {
                      id: cand.id,
                      title: cand.title,
                      content: cand.content,
                      rev: cand.current_working_rev ?? index?.working_rev ?? 0,
                    })}
                  >
                    {edit?.id === cand.id ? t("取消编辑", "Cancel edit") : t("编辑后采纳", "Edit before accepting")}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="primary"
                  disabled={busy || changed || cand.target_changed || (!!edit && (!edit.title.trim() || !edit.content.trim()))}
                  onClick={() => onReview(cand, "accept")}
                >
                  <Check size={12} /> {edit?.target ? t("确认更新原决策", "Confirm decision update") : t("采纳", "Accept")}
                </Button>
                <Button size="xs" disabled={busy || !!edit} onClick={() => onReview(cand, "reject")}>
                  <X size={12} /> {t("拒绝", "Reject")}
                </Button>
                {cand.status === "pending" && (
                  <Button size="xs" variant="ghost" disabled={busy || !!edit} onClick={() => onReview(cand, "defer")}>
                    <Clock size={12} /> {t("延后", "Defer")}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
