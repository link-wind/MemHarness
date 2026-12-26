import { useState } from "react";
import { Plus, Search } from "lucide-react";

import { ActionMenu } from "../../components/ui/ActionMenu";
import { useEntityEntry } from "../../stores/keyed";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useAttentionStore } from "../../stores/useAttentionStore";
import { useModalStore } from "../../stores/useModalStore";
import { reportError } from "../agents/dispatch";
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
    view, request, deskTool, activeRunBySession, zh, t, bot, cid, home, workers,
    independent, dual, show, back, archived,
  } = desk;
  const { byBot, related, forBot, count, ordered } = desk.model;
  const { openWorkspaceModal } = useModalStore.getState();

  const {
    directory, showDirectory, query, setQuery, searchOpen, setSearchOpen,
    left, searchBox, search, match,
  } = desk.layout;
  const { taskSource, activeTaskId, jump } = desk.plan;
  const { tools, active, main, openSession, chooseBot } = desk.tabs;
  const { monitor, startWatch } = desk.watcher;
  const [creating, setCreating] = useState(false);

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
  const showRolePresets = view.bots.filter((b) => !b.archived).length > 1;
  const activeThreads = workers.filter((s) => !s.archived && match(s.title || s.id));
  const homeTitle = home?.title?.trim() || t("默认对话", "Main chat");
  const showHomeRow = !search || match(homeTitle) || match(bot.name);
  const homeRunning = Boolean(activeRunBySession[bot.home_session_id]);
  const homeNeedsYou = forBot(bot).some(
    (row) => row.item.session_id === bot.home_session_id || !row.item.session_id,
  );
  const homeCurrent = main && !monitor && !activeTaskId && !deskTool;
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

  async function createNewChat() {
    if (creating || archived) return;
    setCreating(true);
    try {
      const session = await useAgentThreadsStore.getState().createSession(cid, {
        title: t("新对话", "New thread"),
      });
      if (session) void openSession(session.id);
    } catch (err) {
      reportError(err);
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      {showDirectory && <CanvasDirectory zh={zh} />}
      {left && (
        <aside className="desk-side" hidden={showDirectory} aria-label={t("工作台侧栏", "Workspace sidebar")}>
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
                placeholder={t("筛选对话或任务…", "Filter threads or tasks…")}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
          {!archived && (
            <button
              type="button"
              className="desk-new-chat"
              disabled={creating}
              onClick={() => void createNewChat()}
            >
              <Plus size={14} aria-hidden="true" />
              <span>{t("新建对话", "New thread")}</span>
            </button>
          )}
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
                add={() => void createNewChat()}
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
                    <span>{t("对话", "Threads")}</span>
                  </div>
                  {showHomeRow && (
                    <ActionMenu
                      items={[
                        { label: dual, run: () => startWatch(bot) },
                        { label: t("新建对话", "New thread"), run: () => void createNewChat() },
                        { label: t("配置默认角色", "Configure default agent"), disabled: !!bot.archived, run: () => show("edit", bot) },
                      ]}
                      trigger={
                        <button
                          type="button"
                          className="desk-row"
                          data-bot={bot.id}
                          aria-current={homeCurrent ? "page" : undefined}
                          title={homeTitle}
                          onClick={() => chooseBot(bot)}
                        >
                          {homeNeedsYou ? (
                            <Status status="needs_you" zh={zh} />
                          ) : homeRunning ? (
                            <Status status="running" zh={zh} />
                          ) : (
                            <i className="desk-session-dot" aria-hidden />
                          )}
                          <span>{homeTitle}</span>
                          {!homeCurrent && <BotUnreadDot botId={bot.id} zh={zh} />}
                        </button>
                      }
                    />
                  )}
                  {activeThreads.map((session) => (
                    <SessionRow key={session.id} session={session} desk={desk} />
                  ))}
                </div>

                {showRolePresets && visibleBots.length > 0 && (
                  <div className="desk-group-block">
                    <div className="desk-heading">
                      <span>{t("角色预设", "Agent profiles")}</span>
                      <span className="desk-hover-action ml-auto">
                        <Icon label={t("新建角色", "New profile")} onClick={() => show("create")}>
                          <Plus />
                        </Icon>
                      </span>
                    </div>
                    {visibleBots.map((b) => {
                      const isSelected = b.id === bot.id && homeCurrent;
                      const isRunning =
                        Boolean(activeRunBySession[b.home_session_id]) ||
                        workers.some((s) => related(b).has(s.id) && Boolean(activeRunBySession[s.id]));
                      const summary = count(b);
                      return (
                        <ActionMenu
                          key={b.id}
                          items={[
                            { label: dual, run: () => startWatch(b) },
                            { label: t("编辑角色", "Edit profile"), disabled: !!b.archived, run: () => show("edit", b) },
                            { label: t("归档角色", "Archive profile"), disabled: !!b.coordinator || !!b.archived, run: () => show("archive", b) },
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
                                <i className="desk-live-dot" role="status" aria-label={t("运行中", "Running")} />
                              ) : (
                                <BotUnreadDot botId={b.id} zh={zh} />
                              )}
                            </button>
                          }
                        />
                      );
                    })}
                  </div>
                )}

                {search && !showHomeRow && !activeThreads.length && !taskResults.length && (
                  <p className="desk-note">{t("没有匹配的记录", "No results")}</p>
                )}
              </>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
