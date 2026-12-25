import { useMemo } from "react";

import { downloadBlob } from "../../api/client";
import type { WorkspaceTreeCanvas } from "../../api/types";
import { TRANSLATIONS } from "../../i18n/translations";
import { isCanvasReadOnly, useCanvasStore } from "../../stores/useCanvasStore";
import { useCommandRegistry } from "../../stores/useCommandRegistry";
import { useInspectorStore } from "../../stores/useInspectorStore";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";

export interface PaletteItem {
  id: string;
  label: string;
  group: string;
  searchText?: string;
  run: () => void;
}

export function usePaletteItems(treeCanvases: WorkspaceTreeCanvas[]): PaletteItem[] {
  const openPackModal = useModalStore((s) => s.openPackModal);
  const openCreateCanvasModal = useModalStore((s) => s.openCreateCanvasModal);
  const openQuickAddNodeModal = useModalStore((s) => s.openQuickAddNodeModal);
  const openWorkspaceTreeModal = useModalStore((s) => s.openWorkspaceTreeModal);
  const openSettingsModal = useModalStore((s) => s.openSettingsModal);
  const openWorkspaceModal = useModalStore((s) => s.openWorkspaceModal);
  const openShortcutsModal = useModalStore((s) => s.openShortcutsModal);
  const openDriftSyncPanel = useModalStore((s) => s.openDriftSyncPanel);

  const locale = useWorkspaceStore((s) => s.locale);
  const activePage = useWorkspaceStore((s) => s.activePage);
  const canvases = useWorkspaceStore((s) => s.canvases);
  const client = useWorkspaceStore((s) => s.client);
  const backupWorkspace = useWorkspaceStore((s) => s.backupWorkspace);
  const exportMarkdown = useWorkspaceStore((s) => s.exportActiveCanvasMarkdown);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const gitBound = useWorkspaceStore((s) => Boolean(s.repoStatus?.bound && s.repoStatus.is_git_repo !== false));
  const setRightSidebarOpen = useWorkspaceStore((s) => s.setRightSidebarOpen);
  const setLeftSidebarOpen = useWorkspaceStore((s) => s.setLeftSidebarOpen);
  const setLeftTab = useWorkspaceStore((s) => s.setLeftTab);
  const toggleMiniMap = useWorkspaceStore((s) => s.toggleMiniMap);
  const toggleLocale = useWorkspaceStore((s) => s.toggleLocale);
  const toggleThemeQuick = useWorkspaceStore((s) => s.toggleThemeQuick);

  const detail = useCanvasStore((s) => s.detail);
  const activeCanvasId = useCanvasStore((s) => s.activeCanvasId);
  const isReplay = useCanvasStore(isCanvasReadOnly);
  const enterSnapshotReplay = useCanvasStore((s) => s.enterSnapshotReplay);
  const selectCanvas = useCanvasStore((s) => s.selectCanvas);
  const focusCanvasNode = useCanvasStore((s) => s.focusCanvasNode);
  const runTraceImpact = useCanvasStore((s) => s.runTraceImpact);

  const setRightPanelMode = useInspectorStore((s) => s.setRightPanelMode);
  const deskCommands = useCommandRegistry((s) => s.deskCommands);
  const deskSessions = useCommandRegistry((s) => s.deskSessions);

  const t = TRANSLATIONS[locale];

  return useMemo<PaletteItem[]>(() => {
    const zh = locale === "zh";
    const group = zh ? "工作区" : "Workspace";
    const showError = (err: unknown) => pushToast(err instanceof Error ? err.message : String(err), "error");

    const actions: PaletteItem[] = [
      { id: "act-memory-hub", label: zh ? "打开时序记忆中枢" : "Open Temporal Memory Hub", group, run: () => useWorkspaceStore.getState().setActivePage("memory") },
      { id: "act-settings", label: zh ? "打开设置" : "Open Settings", group, run: () => openSettingsModal() },
      ...(isReplay
        ? [{
            id: "act-exit-replay",
            label: zh ? "退出只读回放（返回 HEAD）" : "Exit Read-Only Replay (Back to HEAD)",
            group: zh ? "操作" : "Action",
            run: () => void enterSnapshotReplay(null),
          }]
        : [
            { id: "act-new-node", label: t.newNode, group: zh ? "操作" : "Action", run: () => openQuickAddNodeModal() },
            { id: "act-pack", label: t.packModalTitle, group: zh ? "胶囊" : "Capsule", run: () => openPackModal() },
          ]),
      { id: "act-impact", label: t.traceImpact, group: zh ? "分析" : "Analysis", run: () => void runTraceImpact() },
      { id: "act-workspace-tree", label: zh ? "打开项目全局架构树" : "Open Project Architecture Tree", group: zh ? "视图" : "View", run: () => openWorkspaceTreeModal() },
      { id: "act-open-project", label: zh ? "打开项目" : "Open Project", group, run: () => openWorkspaceModal() },
      { id: "act-new-canvas", label: t.newCanvas, group: t.canvases, run: () => openCreateCanvasModal() },
      { id: "act-tab-agent", label: t.tabAgent, group: zh ? "面板" : "View", run: () => { setRightPanelMode("agent"); setRightSidebarOpen(true); } },
      ...(detail
        ? [{
            id: "act-ai-context",
            label: zh ? "预览发给 AI 的画布上下文" : "Preview AI Context (Sent Nodes & Budget)",
            group: zh ? "面板" : "View",
            run: () => { setRightPanelMode("context"); setRightSidebarOpen(true); },
          }]
        : []),
      { id: "act-tab-assets", label: t.tabCorpus, group: zh ? "面板" : "View", run: () => { setLeftTab("assets"); setLeftSidebarOpen(true); } },
      { id: "act-minimap", label: zh ? "切换画布小地图" : "Toggle MiniMap", group: zh ? "视图" : "View", run: () => toggleMiniMap() },
      { id: "act-theme", label: zh ? "切换深色 / 浅色外观" : "Toggle Dark / Light Theme", group: zh ? "偏好" : "Settings", run: () => toggleThemeQuick() },
      { id: "act-locale", label: zh ? "Switch to English" : "切换为中文", group: zh ? "偏好" : "Settings", run: () => toggleLocale() },
      { id: "act-shortcuts", label: zh ? "查看键盘快捷键 (?)" : "Keyboard Shortcuts (?)", group: zh ? "帮助" : "Help", run: () => openShortcutsModal() },
    ];

    if (client) {
      actions.push({
        id: "act-backup-workspace",
        label: zh ? "备份工作区 ZIP" : "Backup Workspace ZIP",
        group,
        run: () => void backupWorkspace().catch(showError),
      });
    }
    if (client && activeCanvasId) {
      actions.push({
        id: "act-export-canvas",
        label: zh ? "导出画布 Markdown" : "Export Canvas Markdown",
        group,
        run: () =>
          void exportMarkdown(activeCanvasId)
            .then(({ markdown, filename }) => {
              downloadBlob(new Blob([markdown], { type: "text/markdown;charset=utf-8" }), filename);
            })
            .catch(showError),
      });
    }
    if (!isReplay && activeCanvasId && detail?.canvas.id === activeCanvasId && gitBound) {
      actions.unshift({
        id: "act-sync-drift",
        label: zh ? "同步代码漂移" : "Sync Code Drift",
        group: zh ? "分析" : "Analysis",
        run: () => openDriftSyncPanel(activeCanvasId),
      });
    }

    const deskCommandItems: PaletteItem[] = deskCommands.map((cmd) => ({
      id: `desk-cmd-${cmd.id}`,
      label: cmd.label,
      group: cmd.group ?? (zh ? "当前工作台" : "Desk"),
      searchText: cmd.keywords?.toLowerCase(),
      run: cmd.run,
    }));
    const deskSessionItems: PaletteItem[] = deskSessions.map((session) => ({
      id: `desk-sess-${session.id}`,
      label: session.title,
      group: zh ? "会话" : "Sessions",
      searchText: session.id.toLowerCase(),
      run: session.open,
    }));

    const canvasItems: PaletteItem[] = canvases.map((c) => ({
      id: `cvs-${c.id}`,
      label: c.title,
      group: t.canvases,
      searchText: c.description.toLowerCase(),
      run: () => {
        useWorkspaceStore.getState().showDeskTool("canvas");
        if (useCanvasStore.getState().activeCanvasId !== c.id) void selectCanvas(c.id);
      },
    }));

    const currentCanvas = detail
      ? [
          {
            id: detail.canvas.id,
            title: detail.canvas.title,
            nodes: detail.nodes
              .filter((node) => node.status !== "archived")
              .map((node) => ({
                ...node,
                attachment_paths: node.attachments?.map((attachment) => attachment.uri),
              })),
          },
        ]
      : [];
    const searchableCanvases = [
      ...currentCanvas,
      ...treeCanvases.filter((canvas) => canvas.id !== detail?.canvas.id),
    ];
    const nodeItems: PaletteItem[] = searchableCanvases.flatMap((canvas) =>
      canvas.nodes.map((node) => ({
        id: `node-${canvas.id}-${node.id}`,
        label: node.title,
        group: `${t.nodeKinds[node.kind] ?? node.kind} · ${canvas.title}`,
        searchText: [node.kind, node.content ?? "", ...(node.attachment_paths ?? [])].join("\n").toLowerCase(),
        run: async () => {
          if (useCanvasStore.getState().detail?.canvas.id !== canvas.id) await selectCanvas(canvas.id);
          if (useCanvasStore.getState().detail?.canvas.id !== canvas.id) return;
          focusCanvasNode(node.id);
          setRightPanelMode("auto");
          setRightSidebarOpen(true);
        },
      })),
    );

    if (activePage === "bots" && deskCommandItems.length > 0) {
      return [...deskCommandItems, ...actions, ...deskSessionItems, ...canvasItems, ...nodeItems];
    }
    return [...actions, ...deskCommandItems, ...deskSessionItems, ...canvasItems, ...nodeItems];
  }, [
    t, locale, activePage, canvases, detail, activeCanvasId, isReplay, enterSnapshotReplay,
    gitBound, openQuickAddNodeModal, openPackModal, openWorkspaceTreeModal, openWorkspaceModal,
    openSettingsModal, openShortcutsModal, client, backupWorkspace, exportMarkdown, pushToast,
    openDriftSyncPanel, runTraceImpact, openCreateCanvasModal, setRightPanelMode,
    setRightSidebarOpen, setLeftTab, setLeftSidebarOpen, toggleMiniMap, toggleLocale,
    toggleThemeQuick, selectCanvas, focusCanvasNode, treeCanvases, deskCommands, deskSessions,
  ]);
}
