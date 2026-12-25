import { useShallow } from "zustand/react/shallow";
import { BrainCircuit, GitBranch, Plus, Search, Settings, SunMoon } from "lucide-react";

import { ActionMenu } from "../../components/ui/ActionMenu";
import { useEntityEntry } from "../../stores/keyed";
import { useAttentionStore } from "../../stores/useAttentionStore";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { CanvasDirectory } from "./CanvasPanels";
import { Avatar, Icon, SessionRow } from "./DeskControls";
import { ProjectPicker } from "./ProjectPicker";
import { SessionDirectory } from "./SessionDirectory";
import { Status } from "./Status";
import type { DeskNavigation } from "./useDeskNavigation";

function BotUnreadDot({ botId, zh }: { botId: string; zh: boolean }) {
  const unread = useEntityEntry(useAttentionStore, "unreadDoneByBot", botId) ?? 0;
  if (!unread) return null;
  return (
    <i
      className="desk-unread-dot"
      data-unread-done="true"
      role="status"
      aria-label={zh ? "有已完成更新" : "Unread completion"}
    />
  );
}

export function WorkspaceRail({ desk }: { desk: DeskNavigation }) {
  const {
    view, request, deskTool, showDeskTool, activeRunBySession, zh, t, bot, workers,
    independent, dual, show, back, busy,
  } = desk;
  const { byBot, related, forBot, mine, count, ordered } = desk.model;
  const { wsConnected, repoStatus, toggleThemeQuick } = useWorkspaceStore(
    useShallow((s) => ({
      wsConnected: s.wsConnected,
      repoStatus: s.repoStatus,
      toggleThemeQuick: s.toggleThemeQuick,
    })),
  );
  const { openWorkspaceModal, openSettingsModal } = useModalStore.getState();

  const {
    directory, showDirectory, query, setQuery, searchOpen, setSearchOpen,
    left, searchBox, search, match,
  } = desk.layout;
  const { taskSource, activeTaskId, jump } = desk.plan;
  const { tools, active, main, openSession, chooseBot } = desk.tabs;
  const { monitor, startWatch } = desk.watcher;

  const taskResults = search
    ? ordered.filter(
        (task) =>
          match("#" + task.number + " " + task.title) ||
          match(view.bots.find((b) => b.id === task.bot_id)?.name ?? ""),
      )
    : [];
  const visibleBots = view.bots.filter(
    (b) =>
      (!b.archived || search || bot.id === b.id) &&
      (match(b.name + " " + b.role) ||
        byBot(b).some((a) => match("#" + a.number + " " + a.title)) ||
        workers.some((s) => related(b).has(s.id) && match(s.title))),
  );
  const botWorkers = workers.filter((s) => mine.has(s.id));
  const visibleIndependent = independent.filter((s) => match(s.title));
  const dirtyCount = repoStatus?.dirty_files.length ?? 0;
  const driftCount = (repoStatus?.stale_code_ref_count ?? 0) + (repoStatus?.missing_code_ref_count ?? 0);
  const canGoBack = Boolean(deskTool || monitor || activeTaskId || taskSource || !main || tools.length > 0);
  const showingSearch = Boolean(searchOpen || search);

  function toggleSearch() {
    if (showingSearch) {
      setQuery("");
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
      requestAnimationFrame(() => {
        searchBox.current?.focus();
        searchBox.current?.select();
      });
    }
  }

  const sidebarSettings = (
    <div className="desk-tools">
      {(!wsConnected || busy > 0) && (
        <span className="desk-live-chip" role="status">
          <i className={"desk-live-dot" + (!wsConnected ? " is-offline" : "")} aria-hidden />
          {!wsConnected
            ? t("正在重连", "Reconnecting")
            : t(`${busy} 运行中`, `${busy} running`)}
        </span>
      )}
      <div className="ml-auto" />
      <Icon label={t("切换主题", "Toggle theme")} onClick={() => toggleThemeQuick()}>
        <SunMoon />
      </Icon>
      <Icon label={t("设置", "Settings")} onClick={() => openSettingsModal()}>
        <Settings />
      </Icon>
    </div>
  );

  return (
    <>
      {showDirectory && <CanvasDirectory zh={zh}>{sidebarSettings}</CanvasDirectory>}
      {left && (
        <aside className="desk-side" hidden={showDirectory}>
          <div className="desk-mac-drag" data-tauri-drag-region="" />
          <ProjectPicker
            zh={zh}
            add={() => openWorkspaceModal()}
            searchOpen={showingSearch}
            onToggleSearch={toggleSearch}
            back={canGoBack ? back : undefined}
          />
          {showingSearch && (
            <label className="desk-search">
              <Search />
              <input
                ref={searchBox}
                type="search"
                value={query}
                aria-label={t("搜索", "Search")}
                placeholder={t("筛选会话或任务…", "Filter chats or tasks…")}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
          <nav className="desk-nav" aria-label={t("项目视图", "Project views")}>
            <button
              className="desk-row"
              aria-pressed={deskTool === "canvas"}
              onClick={() => useWorkspaceStore.getState().openProjectMemoryList()}
            >
              <BrainCircuit />
              <span>{t("项目记忆", "Memory")}</span>
              {driftCount > 0 && (
                <i
                  className="desk-nav-dot is-warn"
                  aria-hidden
                  title={t(`${driftCount} 处引用漂移`, `${driftCount} drifted`)}
                />
              )}
            </button>
            <button
              className="desk-row"
              aria-label={t("文件与 Git", "Files & Git")}
              aria-pressed={deskTool === "files"}
              onClick={() => showDeskTool("files")}
            >
              <GitBranch />
              <span>{t("文件与 Git", "Files & Git")}</span>
              <small>{dirtyCount || ""}</small>
            </button>
          </nav>
          <div className="desk-list">
            {directory ? (
              <SessionDirectory
                bots={view.bots}
                workers={workers}
                independent={independent}
                related={related}
                match={match}
                zh={zh}
                renderSession={(session) => <SessionRow key={session.id} session={session} desk={desk} />}
                active={activeTaskId || deskTool || monitor ? null : active}
                openHome={(b) => void openSession(b.home_session_id)}
                add={() => show("session")}
              />
            ) : (
              <>
                {taskResults.length > 0 && (
                  <div className="desk-group-block">
                    <div className="desk-heading">{t("任务", "Tasks")}</div>
                    {taskResults.map((task) => (
                      <button
                        key={task.number}
                        className="desk-row"
                        onClick={async () => {
                          if (task.bot_id !== bot.id && !(await request({ bot_id: task.bot_id }))) return;
                          jump(task);
                        }}
                      >
                        <Status status={task.status} zh={zh} />
                        <span>
                          #{task.number} {task.title}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="desk-group-block">
                  <div className="desk-heading">
                    <span>{t("工作台", "Agents")}</span>
                    <span className="desk-hover-action ml-auto">
                      <Icon label={t("新建 Bot", "New bot")} onClick={() => show("create")}>
                        <Plus />
                      </Icon>
                    </span>
                  </div>
                  {visibleBots.map((b) => {
                    const isSelected = b.id === bot.id && main && !monitor && !activeTaskId && !deskTool;
                    const isRunning =
                      Boolean(activeRunBySession[b.home_session_id]) ||
                      workers.some((s) => related(b).has(s.id) && Boolean(activeRunBySession[s.id]));
                    const summary = count(b);
                    return (
                      <div key={b.id}>
                        <ActionMenu
                          items={[
                            { label: dual, run: () => startWatch(b) },
                            { label: t("新建独立会话", "New independent session"), run: () => show("session") },
                            { label: t("编辑 Bot", "Edit bot"), disabled: !!b.archived, run: () => show("edit", b) },
                            { label: t("关联独立会话", "Link a session"), disabled: !!b.archived, run: () => show("link", b) },
                            { label: t("归档 Bot", "Archive bot"), disabled: !!b.coordinator || !!b.archived, run: () => show("archive", b) },
                          ]}
                          trigger={
                            <button
                              className="desk-bot"
                              data-bot={b.id}
                              aria-pressed={b.id === bot.id}
                              aria-current={isSelected ? "page" : undefined}
                              title={summary ? `${b.name} · ${summary}` : b.name}
                              onClick={() => chooseBot(b)}
                            >
                              <Avatar bot={b} />
                              <span>{b.name}</span>
                              {forBot(b).length > 0 ? (
                                <Status status="needs_you" zh={zh} />
                              ) : isRunning ? (
                                <i
                                  className="desk-live-dot"
                                  role="status"
                                  aria-label={t("运行中", "Running")}
                                />
                              ) : (
                                <BotUnreadDot botId={b.id} zh={zh} />
                              )}
                            </button>
                          }
                        />
                        {b.id === bot.id && botWorkers.length > 0 && (
                          <div className="desk-children">
                            {botWorkers.map((session) => (
                              <SessionRow key={session.id} session={session} desk={desk} />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {visibleIndependent.length > 0 && (
                  <div className="desk-group-block">
                    <div className="desk-heading">
                      <span>{t("独立会话", "Sessions")}</span>
                      <span className="desk-hover-action ml-auto">
                        <Icon label={t("新建独立会话", "New independent session")} onClick={() => show("session")}>
                          <Plus />
                        </Icon>
                      </span>
                    </div>
                    {visibleIndependent.map((session) => (
                      <SessionRow key={session.id} session={session} desk={desk} />
                    ))}
                  </div>
                )}
                {search && !visibleBots.length && !visibleIndependent.length && !taskResults.length && (
                  <p className="desk-note">{t("没有匹配的记录", "No results")}</p>
                )}
              </>
            )}
          </div>
          {sidebarSettings}
        </aside>
      )}
    </>
  );
}
