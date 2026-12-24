import { useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { Button, Dialog } from "../../components/ui";
import { useRepoStore } from "../../stores/useRepoStore";
import { useSessionDraft } from "../../stores/useSessionDraft";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";

export function WorktreeActions() {
  const {
    checkouts,
    checkoutId,
    changing,
    changeCheckout,
    discardFiles,
    diff,
    openDiff,
    preflight,
    runPreflight,
    reconcileCandidate,
    markRetested,
    releaseExecutor,
    refresh,
  } = useRepoStore(
    useShallow((s) => ({
      checkouts: s.checkouts,
      checkoutId: s.checkoutId,
      changing: s.changing,
      changeCheckout: s.changeCheckout,
      discardFiles: s.discardFiles,
      diff: s.diff,
      openDiff: s.openDiff,
      preflight: s.preflight,
      runPreflight: s.runPreflight,
      reconcileCandidate: s.reconcileCandidate,
      markRetested: s.markRetested,
      releaseExecutor: s.releaseExecutor,
      refresh: s.refresh,
    }))
  );
  const { client, locale, pushToast } = useWorkspaceStore(
    useShallow((s) => ({ client: s.client, locale: s.locale, pushToast: s.pushToast }))
  );
  const zh = locale === "zh";
  const [confirm, setConfirm] = useState(false);
  const [commitOpen, setCommitOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const checkout = checkouts.find((c) => c.id === checkoutId);
  const scope = ["checkout", checkoutId, checkout?.head_sha ?? undefined];
  const [retest, setRetest] = useSessionDraft([...scope, "retest"], "");
  const [selection, setSelectedFiles] = useSessionDraft<string[] | undefined>(
    [...scope, "selection"],
    undefined
  );
  const selectedFiles = (checkout?.uncommitted_files ?? []).filter(
    (f) => !selection || selection.includes(f)
  );
  const [commitMsg, setCommitMsg] = useSessionDraft([...scope, "message"], "");
  const [previewFps, setPreviewFps] = useState<Record<string, string> | null>(null);
  if (!checkout || checkout.error) return null;
  const retested =
    checkout.candidate_verified && checkout.candidate_tested_sha === checkout.head_sha;
  const available = !changing && !saving && !checkout.running && checkout.status !== "merged";
  const current = () =>
    useRepoStore.getState().checkoutId === checkoutId &&
    useWorkspaceStore.getState().client === client;
  const close = () => {
    setConfirm(false);
    useRepoStore.setState({ discardFiles: undefined });
  };

  async function handleCommitPreview() {
    if (!available || !client || !checkoutId || !selectedFiles.length) return;
    setSaving(true);
    setPreviewFps(null);
    try {
      const res = await client.commitCheckoutFiles(checkoutId, {
        files: selectedFiles,
        preview: true,
      });
      if (current() && res.checkout_id === checkoutId && res.will_push === false) {
        setPreviewFps((res.fingerprints as Record<string, string>) ?? null);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleCommitExecute() {
    if (!available || !client || !checkoutId || !selectedFiles.length || !commitMsg.trim() || !previewFps)
      return;
    setSaving(true);
    try {
      await client.commitCheckoutFiles(checkoutId, {
        files: selectedFiles,
        message: commitMsg.trim(),
        preview: false,
        expected_fingerprints: previewFps,
      });
      if (!current()) return;
      setCommitOpen(false);
      setSelectedFiles(undefined);
      setCommitMsg("");
      setPreviewFps(null);
      useRepoStore.setState({ preflight: undefined });
      await Promise.all([refresh(), openDiff()]);
      if (current()) await runPreflight();
    } catch (err) {
      setPreviewFps(null);
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-2 border-b border-border-subtle bg-surface-subtle px-4 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          {checkout.attempt_link && (
            <p className="my-1 flex items-center gap-1.5 text-ink-secondary" data-testid="git-attempt">
              <strong>{checkout.session_title}</strong>
              {zh ? "分工" : "Plan"} v{checkout.attempt_link.draft_revision} ·{" "}
              {zh ? "尝试" : "Attempt"} #{checkout.attempt_link.attempt}
            </p>
          )}
          <p className="break-all font-mono">
            {checkout.branch_name} → {checkout.target_branch}
            {checkout.parent_checkout_id && (
              <span className="ml-2 rounded bg-surface-muted px-1.5 py-0.5 text-[11px]">
                {zh ? "重放候选" : "Reconciled candidate"}
                {retested ? (zh ? " · 已复测" : " · Retested") : zh ? " · 待复测" : " · Needs retest"}
              </span>
            )}
          </p>
          <p className="select-text break-all text-ink-muted">{checkout.worktree_path}</p>
          {diff?.committed_files && (
            <p>
              {zh ? "已提交文件" : "Committed files"} · {diff.committed_files.length}
              {" / "}
              {zh ? "未提交文件" : "Uncommitted files"} · {diff.uncommitted_files?.length ?? 0}
            </p>
          )}
        </div>
        <Button size="xs" onClick={() => void openDiff()}>
          {zh ? "全部差异" : "Full diff"}
        </Button>
        <Button size="xs" disabled={!available} onClick={() => void runPreflight()}>
          {zh ? "合入预检" : "Preflight"}
        </Button>
        {!!checkout.uncommitted_files?.length && (
          <Button
            size="xs"
            disabled={!available}
            onClick={() => {
              setPreviewFps(null);
              setCommitOpen((v) => !v);
            }}
          >
            {zh ? "选定本地提交" : "Local commit"}
          </Button>
        )}
        {preflight?.diverged && (
          <Button size="xs" disabled={!available || !!checkout.dirty} onClick={() => void reconcileCandidate()}>
            {zh ? "生成重放候选" : "Create candidate"}
          </Button>
        )}
        {checkout.status !== "merged" && (
          <Button
            size="xs"
            disabled={!available || !preflight?.can_fast_forward}
            onClick={() => void changeCheckout("merge")}
          >
            {zh ? "快进合并" : "Merge fast-forward"}
          </Button>
        )}
        {!!checkout.active_leases?.length && !checkout.running && (
          <Button size="xs" variant="ghost" disabled={changing} onClick={() => void releaseExecutor()}>
            {zh ? "释放空闲执行器" : "Release executor"}
          </Button>
        )}
        <Button
          size="xs"
          variant="danger"
          disabled={changing || saving || checkout.running}
          onClick={() => setConfirm(true)}
        >
          {zh ? "丢弃" : "Discard"}
        </Button>
      </div>
      {checkout.parent_checkout_id && !retested && checkout.head_sha && checkout.status !== "merged" && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="min-w-48 flex-1">
            {zh ? "复测结果" : "Retest result"} · <code>{checkout.head_sha.slice(0, 8)}</code>
            <input
              className="mt-1 w-full rounded border border-border-default bg-surface px-2 py-1.5"
              placeholder={
                zh
                  ? "填写已运行的测试和结果，合入后将随交接发送给下游"
                  : "Tests and results shared with downstream workers after merge"
              }
              maxLength={1200}
              value={retest}
              onChange={(e) => setRetest(e.target.value)}
            />
          </label>
          <Button
            size="xs"
            disabled={!available || !!checkout.dirty || !retest.trim()}
            onClick={() => void markRetested(checkout.head_sha!, retest.trim())}
          >
            {zh ? "确认已复测" : "Confirm retest"}
          </Button>
        </div>
      )}
      {retested && checkout.candidate_test_summary && (
        <p className="break-words">
          {zh ? "复测记录" : "Retest record"} · {checkout.candidate_test_summary}
        </p>
      )}
      {preflight && (
        <div className="rounded border border-border-subtle bg-surface px-3 py-1.5" data-testid="checkout-preflight">
          <span>
            {preflight.can_fast_forward ? (
              <>
                {zh ? "可快进合入" : "Ready to merge"} ·{" "}
                <code>
                  {preflight.target_sha?.slice(0, 8)} → {preflight.source_sha?.slice(0, 8)}
                </code>
              </>
            ) : (
              preflight.reasons
                .map(
                  (r) =>
                    (zh &&
                      ({
                        non_fast_forward: "目标分支已前进，请生成重放候选并复测",
                        candidate_retest_required: "请在候选工作树完成复测并记录结果",
                        dirty_target: "目标分支有未提交的更改",
                        dirty_worktree: "请先提交工作树中的更改",
                        merge_conflict_likely: "存在合并冲突，请检查差异",
                        no_commits: "没有可合入的新提交",
                      } as Record<string, string>)[r.code]) ||
                    r.message
                )
                .join(" · ")
            )}
          </span>
        </div>
      )}
      {commitOpen && (
        <div className="space-y-2 rounded border border-border-subtle bg-surface p-2">
          <div className="flex flex-wrap gap-2">
            {(checkout.uncommitted_files ?? []).map((f) => (
              <label key={f} className="inline-flex items-center gap-1 font-mono">
                <input
                  type="checkbox"
                  disabled={saving}
                  checked={selectedFiles.includes(f)}
                  onChange={(e) => {
                    setPreviewFps(null);
                    setSelectedFiles(
                      e.target.checked
                        ? [...selectedFiles, f]
                        : selectedFiles.filter((p) => p !== f)
                    );
                  }}
                />
                {f}
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              className="flex-1 rounded border border-border-default bg-surface-subtle px-2 py-1 text-xs"
              placeholder={zh ? "本地提交说明（不自动推送）" : "Local commit message (never pushes)"}
              value={commitMsg}
              onChange={(e) => setCommitMsg(e.target.value)}
            />
            <Button
              size="xs"
              disabled={!available || !selectedFiles.length}
              onClick={() => void handleCommitPreview()}
            >
              {previewFps ? (zh ? "已核对 " : "Checked ") + selectedFiles.length : zh ? "预览选中文件" : "Preview files"}
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={!available || !previewFps || !selectedFiles.length || !commitMsg.trim()}
              onClick={() => void handleCommitExecute()}
            >
              {zh ? "提交选中文件" : "Commit selected"}
            </Button>
          </div>
        </div>
      )}
      <Dialog
        open={confirm || !!discardFiles}
        onClose={close}
        size="sm"
        title={
          discardFiles
            ? zh
              ? "永久删除未提交文件？"
              : "Delete uncommitted files?"
            : zh
              ? "删除工作树及分支？"
              : "Remove worktree and branch?"
        }
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              {zh ? "取消" : "Cancel"}
            </Button>
            <Button
              variant="danger"
              disabled={changing}
              onClick={() => {
                setConfirm(false);
                void changeCheckout("discard", !!discardFiles);
              }}
            >
              {discardFiles ? (zh ? "强制删除" : "Force discard") : zh ? "确认删除" : "Confirm discard"}
            </Button>
          </>
        }
      >
        <p className="break-all font-mono">{checkout.branch_name}</p>
        <ul className="max-h-60 overflow-auto">
          {discardFiles?.map((file) => (
            <li key={file}>{file}</li>
          ))}
        </ul>
      </Dialog>
    </section>
  );
}
