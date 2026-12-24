import { PanelRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { Button, IconButton } from "../../components/ui";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useRepoStore } from "../../stores/useRepoStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { FileImpactDrawer } from "./FileImpactDrawer";
import { RepoSidebar } from "./RepoSidebar";
import { RepoTabContent } from "./RepoTabContent";
import { WorktreeActions } from "./WorktreeActions";
import { WorktreeSplitContainer, useWorktreeLayout } from "./WorktreeLayout";

export function RepoPage({
  linked = false,
  sourceTaskId,
  onOpenSession,
}: {
  linked?: boolean;
  sourceTaskId?: string | null;
  onOpenSession?: (id: string) => void;
}) {
  const {
    file,
    path,
    diff,
    filesByPath,
    diffsByKey,
    staged,
    mode,
    error,
    busy,
    refresh,
    git,
    openFile,
    openDiff,
    checkouts,
    checkoutId,
  } = useRepoStore(
    useShallow((s) => ({
      file: s.file,
      path: s.path,
      diff: s.diff,
      filesByPath: s.filesByPath,
      diffsByKey: s.diffsByKey,
      staged: s.staged,
      mode: s.mode,
      error: s.error,
      busy: s.busy,
      refresh: s.refresh,
      git: s.git,
      openFile: s.openFile,
      openDiff: s.openDiff,
      checkouts: s.checkouts,
      checkoutId: s.checkoutId,
    }))
  );
  const { client, locale, workspace, repoStatus, setActivePage } = useWorkspaceStore(
    useShallow((s) => ({
      client: s.client,
      locale: s.locale,
      workspace: s.workspace,
      repoStatus: s.repoStatus,
      setActivePage: s.setActivePage,
    }))
  );
  const zh = locale === "zh";
  const canvas = useCanvasStore((s) => s.activeCanvasId);
  const [drawer, showDrawer] = useState(!linked);
  const [browse, setBrowse] = useState(!linked || (!checkoutId && !path && !diff));
  const { layout, openTab, closeTab, split, mergeSingle, resize } = useWorktreeLayout(
    workspace?.workspace_dir ?? "",
    checkoutId
  );
  const targetTabRef = useRef<{ id: string; pane: "primary" | "secondary" } | null>(null);
  const secondaryIdRef = useRef(layout.activeSecondaryId);
  secondaryIdRef.current = layout.activeSecondaryId;
  const primaryIdRef = useRef(layout.activePrimaryId);
  primaryIdRef.current = layout.activePrimaryId;

  useEffect(() => {
    void refresh();
  }, [client, workspace?.workspace_dir, workspace?.repo_root, canvas, refresh, repoStatus]);

  useEffect(() => {
    if (file) {
      const id = `file:${file.path}`;
      const requested = targetTabRef.current;
      const isSecondary =
        (requested?.id === id && requested.pane === "secondary") ||
        (secondaryIdRef.current === id && primaryIdRef.current !== id);
      if (requested?.id === id) targetTabRef.current = null;
      if (!isSecondary) {
        openTab({ id, kind: "file", title: file.path.split("/").pop() || file.path, path: file.path });
      }
    } else if (diff) {
      const id = `diff:${path || "all"}:${diff.compare ?? "working"}`;
      const requested = targetTabRef.current;
      const isSecondary =
        (requested?.id === id && requested.pane === "secondary") ||
        (secondaryIdRef.current === id && primaryIdRef.current !== id);
      if (requested?.id === id) targetTabRef.current = null;
      if (!isSecondary) {
        const label = path ? `${path.split("/").pop()} (diff)` : zh ? "全部差异" : "Full diff";
        openTab({ id, kind: "diff", title: label, path, compare: diff.compare });
      }
    }
  }, [file?.path, diff?.content_fingerprint, path, diff?.compare, openTab, zh]);

  const activeCheckout = checkouts.find((c) => c.id === checkoutId);
  return (
    <div className="flex h-full text-[13px]">
      {browse && <RepoSidebar />}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-1">
          {linked && (
            <Button size="xs" aria-expanded={browse} onClick={() => setBrowse(!browse)}>
              {zh ? "工作树与文件" : "Worktrees & files"}
            </Button>
          )}
          <h1 className="mr-auto truncate font-mono">
            {path || (mode === "git" ? (zh ? "工作区差异" : "Workspace diff") : workspace?.name)}
          </h1>
          {activeCheckout?.attempt_link &&
          activeCheckout.canvas_id === canvas &&
          sourceTaskId !== activeCheckout.attempt_link.task_id ? (
            <Button
              size="xs"
              onClick={() => {
                useWorkspaceStore
                  .getState()
                  .openCoordinationTask(activeCheckout.attempt_link!.task_id);
              }}
            >
              {linked
                ? zh
                  ? "查看来源任务"
                  : "Open source task"
                : zh
                  ? "返回协作任务"
                  : "Return to task"}
            </Button>
          ) : (
            !linked && (
              <Button size="xs" variant="ghost" onClick={() => setActivePage("bots")}>
                {zh ? "返回 Bot 主页" : "Back to Bot Home"}
              </Button>
            )
          )}
          {activeCheckout?.session_id && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                openTab(
                  {
                    id: `session:${activeCheckout.session_id}`,
                    kind: "session",
                    title: activeCheckout.session_title || (zh ? "执行会话" : "Session"),
                    sessionId: activeCheckout.session_id,
                  },
                  "secondary"
                )
              }
            >
              {zh ? "关联会话分屏" : "Split session"}
            </Button>
          )}
          {mode === "git" && !checkoutId && (
            <span className="text-xs text-ink-muted">
              {staged ? (zh ? "已暂存" : "Staged") : zh ? "工作区" : "Working tree"}
            </span>
          )}
          {path && (
            <>
              {git?.is_git_repo && (
                <Button
                  size="xs"
                  onClick={() =>
                    void (mode === "git"
                      ? openFile(path)
                      : openDiff(
                          path,
                          !checkoutId &&
                            git.staged.some((f) => f.path === path) &&
                            !git.unstaged.some((f) => f.path === path)
                        ))
                  }
                >
                  {mode === "files" ? "Diff" : zh ? "源码" : "Source"}
                </Button>
              )}
              {!checkoutId && (
                <IconButton
                  aria-label={zh ? "文件影响" : "File impact"}
                  aria-expanded={drawer}
                  active={drawer}
                  onClick={() => showDrawer(!drawer)}
                >
                  <PanelRight size={16} />
                </IconButton>
              )}
            </>
          )}
        </header>
        {checkoutId && (
          <WorktreeActions key={checkoutId + ":" + (activeCheckout?.head_sha ?? "")} />
        )}
        {error && (
          <p role="alert" className="p-4 text-danger-ink">
            {error}
          </p>
        )}
        {busy && !file && !diff && layout.tabs.length === 0 ? (
          <p role="status" className="m-auto">
            {zh ? "加载中…" : "Loading…"}
          </p>
        ) : file || diff || layout.tabs.length > 0 ? (
          <WorktreeSplitContainer
            layout={layout}
            zh={zh}
            onSelectTab={(tab, pane) => {
              targetTabRef.current = { id: tab.id, pane };
              openTab(tab, pane);
              if (tab.kind === "file" && tab.path) void openFile(tab.path);
              else if (tab.kind === "diff")
                void openDiff(tab.path, tab.compare === "staged", tab.compare);
            }}
            onCloseTab={closeTab}
            onSplit={split}
            onMerge={mergeSingle}
            onResize={resize}
            renderTab={(tab) => (
              <RepoTabContent
                tab={tab}
                zh={zh}
                canvas={canvas}
                checkoutId={checkoutId}
                activeCheckout={activeCheckout}
                file={file}
                path={path}
                diff={diff}
                filesByPath={filesByPath}
                diffsByKey={diffsByKey}
                onOpenSession={onOpenSession}
              />
            )}
          />
        ) : (
          !error && (
            <p className="m-auto text-ink-muted">
              {git && !git.bound
                ? zh
                  ? "请先绑定项目目录"
                  : "Bind a project folder first."
                : zh
                  ? "选择文件查看源码与关联节点"
                  : "Choose a file to inspect its source and linked nodes."}
            </p>
          )
        )}
      </main>
      {!checkoutId && drawer && path && <FileImpactDrawer />}
    </div>
  );
}
