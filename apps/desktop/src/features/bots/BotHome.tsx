import { useCallback, useEffect, useRef, useState } from "react";
import { Patrol, usePatrol } from "./SuggestionsCard";
import { ComposerBots, ComposerCommands } from "../chat/composer/ComposerAutocompleteMenu";
import { useComposerMediaStore } from "../chat/composer/useComposerMediaStore";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { ArrowLeft, FolderOpen, LoaderCircle } from "lucide-react";
import type { BotView } from "../../api/types";
import { ResizablePaneShell } from "../../components/ui";
import { isMacTauri } from "../../platform/bridge";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useAttentionSync } from "../../stores/useAttentionStore";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { useCommandRegistry } from "../../stores/useCommandRegistry";
import { useModalStore } from "../../stores/useModalStore";
import { useShallow } from "zustand/react/shallow";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { CanvasAgentPeek } from "./CanvasAgentPeek";
import { CanvasDispatchPane } from "./CanvasDispatchPane";
import { CanvasOverlayHost } from "./CanvasOverlayHost";
import { CanvasDetails } from "./CanvasPanels";
import { BotOfferActions } from "./BotOfferCard";
import { ChatHost } from "./ChatHost";
import { CompactRail } from "./CompactRail";
import "./desk.css";
import { DeskDialog } from "./DeskDialog";
import { DeskTabs } from "./DeskTabs";
import { ExecutionDesk } from "./ExecutionDesk";
import { ResourcePanel } from "./ResourcePanel";
import { useBotHome } from "./useBotHome";
import { useDeskNavigation } from "./useDeskNavigation";
import { WorkspaceRail } from "./WorkspaceRail";

export function BotHome({ conversationCanvas }: { conversationCanvas?: string | null }) {
  const { workspace, client, canvases, refreshWorkspaceLists, locale } = useWorkspaceStore(
    useShallow((s) => ({
      workspace: s.workspace,
      client: s.client,
      canvases: s.canvases,
      refreshWorkspaceLists: s.refreshWorkspaceLists,
      locale: s.locale,
    })),
  );
  const { cid, loadingCanvas, selectCanvas } = useCanvasStore(
    useShallow((s) => ({
      cid: conversationCanvas ?? s.activeCanvasId,
      loadingCanvas: s.loadingCanvas,
      selectCanvas: s.selectCanvas,
    })),
  );
  const attemptedDirRef = useRef<string | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const zh = locale === "zh";
  const workspaceDir = workspace?.workspace_dir;

  useEffect(() => {
    setInitError(null);
  }, [workspaceDir]);

  const bootstrapDefaultCanvas = useCallback(async () => {
    if (!workspace || !client || cid || loadingCanvas) return;
    const dir = workspace.workspace_dir;
    attemptedDirRef.current = dir;
    setInitError(null);
    setInitializing(true);
    try {
      const created = await client.createCanvas(workspace.name || "Workspace");
      if (!created?.id) throw new Error(zh ? "无法初始化默认工作区" : "Failed to initialize default workspace.");
      const current = useWorkspaceStore.getState();
      if (current.client !== client || current.workspace?.workspace_dir !== dir) return;
      await refreshWorkspaceLists(client, { skipRepoStatus: true });
      const afterRefresh = useWorkspaceStore.getState();
      if (afterRefresh.client !== client || afterRefresh.workspace?.workspace_dir !== dir) return;
      await selectCanvas(created.id);
    } catch (err) {
      const current = useWorkspaceStore.getState();
      if (current.client !== client || current.workspace?.workspace_dir !== dir) return;
      setInitError(err instanceof Error ? err.message : String(err));
    } finally {
      if (useWorkspaceStore.getState().workspace?.workspace_dir === dir) {
        setInitializing(false);
      }
    }
  }, [workspace, client, cid, loadingCanvas, refreshWorkspaceLists, selectCanvas]);

  useEffect(() => {
    if (!workspace || !client || cid || loadingCanvas || canvases.length > 0) return;
    if (attemptedDirRef.current === workspace.workspace_dir) return;
    void bootstrapDefaultCanvas();
  }, [workspace, client, cid, loadingCanvas, canvases.length, bootstrapDefaultCanvas]);

  if (workspace && cid) return <Workspace cid={cid} dir={workspace.workspace_dir} />;

  const preparing = Boolean(
    workspace && client && !initError &&
    (loadingCanvas || initializing || (canvases.length === 0 && attemptedDirRef.current !== workspaceDir)),
  );
  if (preparing) {
    return (
      <div className="desk desk-empty" data-tauri-drag-region="">
        <p role="status" className="inline-flex items-center gap-2">
          <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden="true" />
          {zh ? "正在准备工作区…" : "Preparing workspace…"}
        </p>
      </div>
    );
  }

  return (
    <div className="desk desk-empty" data-tauri-drag-region="">
      <h1>{workspace?.name || "MemHarness"}</h1>
      {initError && <p role="alert">{initError}</p>}
      <div className="desk-actions">
        {initError && workspace && client && (
          <button className="desk-primary" onClick={() => void bootstrapDefaultCanvas()}>
            {zh ? "重试" : "Retry"}
          </button>
        )}
        <button className={initError ? "desk-link" : "desk-primary"} onClick={() => useModalStore.getState().openWorkspaceModal()}>
          <FolderOpen />
          {zh ? "打开项目" : "Open Project"}
        </button>
      </div>
    </div>
  );
}

type Request = ReturnType<typeof useBotHome>["request"];
function Workspace({ cid, dir }: { cid: string; dir: string }) {
  const { view, request, error } = useBotHome(cid, dir);
  const { locale, setActivePage } = useWorkspaceStore(
    useShallow((s) => ({ locale: s.locale, setActivePage: s.setActivePage })),
  );
  if (!view)
    return (
      <div className="desk desk-empty" data-tauri-drag-region="">
        <p role="status">{error || (locale === "zh" ? "正在读取会话…" : "Loading conversations…")}</p>
        {error && (
          <button className="desk-link" onClick={() => void request()}>
            {locale === "zh" ? "重试" : "Retry"}
          </button>
        )}
        <button className="desk-link" onClick={() => setActivePage("canvas")}>
          <ArrowLeft />
          {locale === "zh" ? "返回画布" : "Back to canvas"}
        </button>
      </div>
    );
  return <Desktop view={view} request={request} />;
}

function Desktop({ view, request }: { view: BotView; request: Request }) {
  const desk = useDeskNavigation(view, request);
  useAttentionSync(desk);
  const { deskTool, showDeskTool, zh, t, bot, workers, independent, sheet, setSheet, root, dual, show, back } =
    desk;
  const { openSettingsModal } = useModalStore.getState();
  const { showDirectory, showInspector, left, right } = desk.layout;
  const { setActiveTaskId, setDraftSeedNodes, setSeedGoal, taskForSession } = desk.plan;
  const { openSession } = desk.tabs;
  const { monitor, storage, watch, startWatch } = desk.watcher;
  const startPlanFromDraft = () => {
    const draft = (useAgentThreadsStore.getState().draftsBySession[bot.home_session_id] ?? "").trim();
    const refs = useComposerMediaStore.getState().memoryRefsBySession[bot.home_session_id] ?? [];
    setActiveTaskId("new");
    if (refs.length) {
      setDraftSeedNodes(refs.map((r) => r.nodeId));
      useComposerMediaStore.getState().clearMemoryRefs(bot.home_session_id);
    }
    if (draft) setSeedGoal(draft);
  };
  const patrol = usePatrol(bot, view.writable, right, () => desk.tabs.chooseBot(bot));
  const actions = [
    { name: "plan", label: t("新建目标分工", "New goal plan"), run: startPlanFromDraft },
    { name: "split", label: dual, run: () => startWatch() },
    ...(bot.archived ? [] : [{ name: "link", label: t("关联独立会话", "Link a session"), run: () => show("link") }]),
    { name: "session", label: t("新建独立会话", "New independent session"), run: () => show("session") },
    { name: "new", label: t("新建独立会话", "New session"), run: () => show("session") },
    { name: "nodes", label: t("按节点分工", "Plan from nodes"), run: () => show("plan") },
    { name: "settings", label: t("配置本机 Agent", "Configure local agents"), run: () => openSettingsModal("coding") },
    { name: "canvas", label: t("查看项目结构", "Project structure"), run: () => showDeskTool("canvas") },
    { name: "files", label: t("文件与 Git", "Files & Git"), run: () => showDeskTool("files") },
    { name: "diff", label: t("查看文件与变更", "Files & Git diff"), run: () => showDeskTool("files") },
    ...(patrol.allowed ? [
      { name: "look-around", label: t("快速巡检", "Quick patrol"), run: () => void patrol.run("quick") },
      { name: "deep-patrol", label: t("深度巡检", "Deep patrol"), run: () => void patrol.run("deep") },
    ] : []),
  ];
  const registryRef = useRef({ actions, openSession });
  registryRef.current = { actions, openSession };
  const deskGroup = t("当前工作台", "Desk");
  const memoryLabel = t("项目记忆", "Project memory");
  const commandSpecs = actions
    .filter((a, idx, list) => a.name !== "new" && list.findIndex((x) => x.label === a.label) === idx)
    .map((a) => ({ id: `desk-${a.name ?? a.label}`, label: a.label, keywords: a.name, group: deskGroup }));
  const seenSessionIds = new Set<string>();
  const sessionEntries: Array<{ id: string; title: string }> = [];
  const pushSession = (id: string | undefined, title: string) => {
    if (!id || seenSessionIds.has(id)) return;
    seenSessionIds.add(id);
    sessionEntries.push({ id, title: title || id });
  };
  const homeSession = desk.sessionsById[bot.home_session_id];
  if (homeSession && !homeSession.archived) {
    pushSession(homeSession.id, homeSession.title || `${bot.name} · ${desk.homeLabel}`);
  }
  for (const s of [...workers, ...independent]) {
    if (!s.archived) pushSession(s.id, s.title || s.id);
  }
  const commandSig = commandSpecs.map((c) => `${c.id}:${c.label}`).join("|");
  const sessionSig = sessionEntries.map((s) => `${s.id}:${s.title}`).join("|");
  useEffect(() => {
    const commands = [
      ...commandSpecs.map((spec) => ({
        ...spec,
        run: () => {
          registryRef.current.actions.find((a) => `desk-${a.name ?? a.label}` === spec.id)?.run();
        },
      })),
      {
        id: "desk-memory",
        label: memoryLabel,
        keywords: "memory canvas graph 记忆 图谱",
        group: deskGroup,
        run: () => useWorkspaceStore.getState().openProjectMemoryList(),
      },
    ];
    const sessions = sessionEntries.map((s) => ({
      id: s.id,
      title: s.title,
      open: () => void registryRef.current.openSession(s.id),
    }));
    useCommandRegistry.getState().setDeskContext(commands, sessions);
  }, [commandSig, sessionSig, deskGroup, memoryLabel]);
  useEffect(() => () => useCommandRegistry.getState().clearDeskContext(), []);
  const { peekSessionId, draftNodeIds } = useCanvasMissionStore(
    useShallow((s) => ({
      peekSessionId: s.peekSessionId,
      draftNodeIds: s.draftNodeIds,
    })),
  );
  const showPeek = desk.deskTool === "canvas" && Boolean(peekSessionId);
  const showDispatch = desk.deskTool === "canvas" && !showPeek && draftNodeIds.length > 0;
  const hasLeft = left || showDirectory;
  const hasRight = showPeek || showDispatch || showInspector || (right && !monitor && !deskTool);
  const rightSlot = showPeek ? (
    <CanvasAgentPeek desk={desk} sessionId={peekSessionId!} />
  ) : showDispatch ? (
    <CanvasDispatchPane desk={desk} nodeIds={draftNodeIds} />
  ) : showInspector ? (
    <CanvasDetails zh={zh} />
  ) : right && !monitor && !deskTool ? (
    <ResourcePanel desk={desk} />
  ) : undefined;
  return (
    <div ref={root} data-overlay-root="" className={"desk" + (isMacTauri() ? " desk-mac" : "")}>
      <BotOfferActions.Provider value={{ writable: view.writable, request: async params => {
        const next = await request(params);
        if (next) {
          desk.watcher.setMonitor(undefined);
          setActiveTaskId(null);
        }
        return next;
      } }}>
      <Patrol.Provider value={patrol}>
      <ComposerBots.Provider value={view}>
      <ComposerCommands.Provider value={actions}>
        <div className="desk-body">
          <CompactRail desk={desk} />
          <ResizablePaneShell
            storageId="mc:desk-shell"
            left={hasLeft ? <WorkspaceRail desk={desk} /> : undefined}
            right={rightSlot}
            leftLabel={t("调整左侧栏宽度", "Resize sidebar")}
            rightLabel={t("调整右侧栏宽度", "Resize inspector")}
          >
            <div
              className={
                "desk-main" +
                (hasRight ? " desk-has-right" : "")
              }
              hidden={!!monitor}
            >
              <DeskTabs desk={desk} />
              <CanvasOverlayHost desk={desk} />
              <ChatHost desk={desk} />
            </div>
            {monitor && (
              <ExecutionDesk
                pair={monitor}
                taskForSession={taskForSession}
                sessions={workers}
                onChange={watch}
                close={back}
                zh={zh}
                storage={storage}
              />
            )}
          </ResizablePaneShell>
        </div>
      </ComposerCommands.Provider>
      </ComposerBots.Provider>
      </Patrol.Provider>
      </BotOfferActions.Provider>
      {sheet && (
        <DeskDialog
          key={sheet.kind}
          sheet={sheet}
          close={() => setSheet(undefined)}
          zh={zh}
          sessions={workers}
          independent={independent}
          request={request}
          change={(kind) => show(kind, sheet.bot)}
          watch={watch}
          startPlan={(ids) => {
            setActiveTaskId("new");
            setDraftSeedNodes(ids);
          }}
          openSession={openSession}
        />
      )}
    </div>
  );
}
