import type { GitDiff, ManagedCheckout, RepoFile } from "../../api/types";
import { repoDiffKey } from "../../stores/useRepoStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { CheckoutSession } from "./CheckoutSession";
import { CodeViewer, GitDiffViewer } from "./CodeViewer";
import type { WorktreeTab } from "./WorktreeLayout";

export function RepoTabContent({
  tab,
  zh,
  canvas,
  checkoutId,
  activeCheckout,
  file,
  path,
  diff,
  filesByPath,
  diffsByKey,
  onOpenSession,
}: {
  tab: WorktreeTab | undefined;
  zh: boolean;
  canvas: string | null;
  checkoutId?: string;
  activeCheckout?: ManagedCheckout;
  file?: RepoFile;
  path?: string;
  diff?: GitDiff;
  filesByPath: Record<string, RepoFile>;
  diffsByKey: Record<string, GitDiff>;
  onOpenSession?: (id: string) => void;
}) {
  const setActivePage = useWorkspaceStore((s) => s.setActivePage);

  if (tab?.kind === "session") {
    if (
      !activeCheckout ||
      activeCheckout.canvas_id !== canvas ||
      tab.sessionId !== activeCheckout.session_id
    ) {
      return (
        <p role="status" className="m-auto p-3 text-ink-muted">
          {zh ? "关联会话已失效，请重新选择工作树" : "Session unavailable. Reselect a worktree."}
        </p>
      );
    }
    return (
      <CheckoutSession
        checkout={activeCheckout}
        zh={zh}
        key={JSON.stringify([activeCheckout.id, activeCheckout.session_id, activeCheckout.run_id])}
        open={() => {
          if (onOpenSession) onOpenSession(activeCheckout.session_id);
          else {
            setActivePage("bots");
            useWorkspaceStore
              .getState()
              .openAgentsSession(activeCheckout.session_id, activeCheckout.canvas_id);
          }
        }}
      />
    );
  }

  if (tab?.kind === "file") {
    const tabFile = tab.path
      ? (filesByPath[tab.path] ?? (file?.path === tab.path ? file : undefined))
      : file;
    if (tabFile) return <CodeViewer key={tabFile.path} file={tabFile} />;
    return (
      <p role="status" className="m-auto p-3 text-ink-muted">
        {zh ? "加载中…" : "Loading…"}
      </p>
    );
  }

  if (tab?.kind === "diff") {
    const effCompare = tab.compare ?? "working";
    const tabKey = repoDiffKey(tab.path, effCompare, checkoutId);
    const tabDiff =
      diffsByKey[tabKey] ??
      (tab.path === path && diff && (diff.compare ?? "working") === effCompare ? diff : undefined);
    if (tabDiff) return <GitDiffViewer key={tabDiff.content_fingerprint || tabKey} diff={tabDiff} />;
    return (
      <p role="status" className="m-auto p-3 text-ink-muted">
        {zh ? "加载中…" : "Loading…"}
      </p>
    );
  }

  if (file) return <CodeViewer key={file.path} file={file} />;
  if (diff) {
    return (
      <GitDiffViewer
        key={diff.content_fingerprint || repoDiffKey(path, diff.compare, checkoutId)}
        diff={diff}
      />
    );
  }
  return (
    <p className="m-auto text-ink-muted">{zh ? "选择左侧文件或差异" : "Select a file or diff"}</p>
  );
}
