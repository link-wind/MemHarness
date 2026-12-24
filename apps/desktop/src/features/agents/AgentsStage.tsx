import { useTimelineScroll } from "../chat/useTimelineScroll";
import { useThreadFind, FindActive } from "../chat/useThreadFind";
import { ThreadFindBar } from "../chat/ThreadFindBar";
import { useStageRuns, useSessionInbox } from "../../stores/threadSelectors";
import { useEntityEntry } from "../../stores/keyed";
import { NoteSender, type SendFileNotes } from "../chat/diffNotes";
import { Message, followUps } from "../chat/Message";
import { JumpToLatestButton } from "../chat/JumpToLatestButton";
import { MessageRail } from "../chat/MessageRail";
import { DockedPromptCard } from "../chat/DockedPromptCard";
import { ChevronRight, GitBranch, PanelRight } from "lucide-react";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentSession, BotTask } from "../../api/types";
import { IconButton } from "../../components/ui";
import { useAgentThreadsStore, type ThreadRun } from "../../stores/useAgentThreadsStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { stripBotOffer } from "../bots/BotOfferCard";
import { PendingMessage } from "../chat/PendingMessage";
import { TranscriptTurnBody, TranscriptTurnFooter } from "../chat/TranscriptTurns";
import { InboxPrompt } from "./InboxPrompt";
import { reportError } from "./dispatch";
import { BoundNodes, ThreadContextDrawer } from "./ThreadContextDrawer";
import { ThreadComposer } from "./ThreadComposer";

export { InboxPrompt } from "./InboxPrompt";

function RunPrompt({
  run,
  rewind,
  task,
  zh,
  sessionId,
}: {
  sessionId?: string;
  run: ThreadRun;
  rewind: boolean;
  task?: BotTask;
  zh: boolean;
}) {
  const attempt = task?.attempts.find((a) => a.session_id === run.sessionId && a.run_id === run.id);
  if (!task || !attempt) {
    return (
      <Message
        attachments={run.selection?.attachments ?? run.record?.config?.attachments}
        message={{ id: run.id, text: run.prompt }}
        zh={zh}
        runId={rewind ? run.id : undefined}
        time={run.startedAt}
        sessionId={sessionId}
      />
    );
  }
  return (
    <div className="desk-assignment">
      <p title={task.title}>
        #{task.number} {task.title}
      </p>
      <div>
        <strong>{attempt.title || attempt.item_key}</strong>
        <span>
          {zh ? "尝试" : "Attempt"} #{attempt.attempt}
        </span>
        {attempt.current === false && <span>{zh ? "历史" : "History"}</span>}
        {attempt.checkout_id && (
          <code title={attempt.checkout_id}>
            <GitBranch size={13} />
            {attempt.checkout_id.slice(0, 11)}
          </code>
        )}
      </div>
      <details className="desk-work">
        <summary>
          <ChevronRight size={14} />
          {zh ? "派工原文与输入" : "Original assignment and inputs"}
        </summary>
        <pre>{run.prompt}</pre>
      </details>
    </div>
  );
}

export function AgentsStage({
  session,
  compact = false,
  parallel = false,
  peek = false,
  visible = true,
  composerId,
  task,
}: {
  session: AgentSession;
  compact?: boolean;
  parallel?: boolean;
  peek?: boolean;
  visible?: boolean;
  composerId?: string;
  task?: BotTask;
}) {
  const sender = useRef<SendFileNotes>(null);
  const mainSender = useContext(NoteSender);
  const [drawer, showDrawer] = useState(false);
  const locale = useWorkspaceStore((s) => s.locale);
  const zh = locale === "zh";
  const nodes = useCanvasStore((s) => s.detail?.nodes) ?? [];
  const bound = nodes.filter((n) => session.bound_node_ids.includes(n.id));
  const inboxById = useSessionInbox(session.id);
  const reconnect = useAgentThreadsStore((s) => s.reconnect);
  const runs = useStageRuns(session.id);
  const latest = runs.at(-1);
  const latestAnswer = runs
    .filter((r) => r.status === "running" || r.result?.final_answer || r.record?.final_answer || r.streamingText)
    .at(-1);
  const delivery = useAgentThreadsStore((s) => s.deliveryBySession[session.id]);
  const sessionId = peek ? composerId : session.archived ? undefined : session.id;
  const messages = useMemo(
    () =>
      runs.flatMap((run) => [
        ...(task?.attempts.some((a) => a.run_id === run.id && a.session_id === run.sessionId)
          ? []
          : [{ id: run.id, text: run.prompt }]),
        ...followUps(run),
      ]),
    [task, runs],
  );
  const pending = Object.entries(inboxById);
  const activeRunId = useEntityEntry(useAgentThreadsStore, "activeRunBySession", session.id);
  const scroll = useRef<HTMLDivElement>(null);
  const snap = delivery?.body.idempotency_key ?? activeRunId;
  const { follow, setFollowing, detach, away, spacer, jumpToLatest, fit } = useTimelineScroll(
    scroll,
    session.id,
    snap,
    visible,
  );
  const find = useThreadFind(scroll, session.id, setFollowing);
  const [unread, setUnread] = useState(0);
  const previousCount = useRef(runs.length);

  useLayoutEffect(() => {
    if (!visible) return;
    if (follow.current) fit();
    else if (runs.length > previousCount.current) setUnread((n) => n + runs.length - previousCount.current);
    previousCount.current = runs.length;
  }, [runs.length, latest?.streamingText, latest?.status, visible, follow, fit]);

  useLayoutEffect(() => {
    if (!away && follow.current) setUnread(0);
  }, [away, snap, follow]);

  return (
    <NoteSender.Provider value={peek ? mainSender : sender}>
      <main className="mc-chat-pane flex min-w-0 flex-1 flex-col">
        {!compact && (
          <header className="flex min-h-12 items-center gap-2 border-b border-border-subtle px-5">
            <h1 className="truncate text-sm font-semibold">
              {session.title || (zh ? "新会话" : "New session")}
            </h1>
            <BoundNodes nodes={bound} />
            <IconButton
              className="ml-auto"
              aria-label={zh ? "上下文" : "Context"}
              aria-expanded={drawer}
              active={drawer}
              onClick={() => showDrawer(!drawer)}
            >
              <PanelRight size={16} />
            </IconButton>
          </header>
        )}
        <div className="mc-transcript relative flex flex-1 flex-col">
          <div data-thread={session.id} ref={scroll} className="min-h-0 flex-1 overflow-auto">
            <div className="chat-column space-y-6 py-5">
              <FindActive.Provider value={find.open}>
                {runs.map((r) => {
                  const summary =
                    r.result?.coding_summary ??
                    r.result?.cost?.coding_summary ??
                    r.record?.cost?.coding_summary;
                  const offer = summary?.bot_offer;
                  const text = stripBotOffer(
                    r.result?.final_answer || r.record?.final_answer || r.streamingText || "",
                    offer,
                  );
                  return (
                    <article key={r.id} data-run-status={r.status} className="space-y-3">
                      <TranscriptTurnBody
                        runId={r.id}
                        run={r}
                        status={r.status}
                        text={text}
                        canvasId={session.canvas_id}
                        sessionId={sessionId}
                        latest={r === latestAnswer}
                        peek={peek}
                        finishedAt={r.finishedAt ?? r.record?.finished_at ?? undefined}
                        zh={zh}
                        promptNode={
                          <RunPrompt
                            run={r}
                            task={task}
                            rewind={
                              !peek &&
                              !activeRunId &&
                              r.status !== "running" &&
                              (!task || task.kind === "session") &&
                              !r.record?.follow_up_of_attempt_id &&
                              !r.record?.artifacts?.coordination_attempt_id
                            }
                            zh={zh}
                            sessionId={sessionId}
                          />
                        }
                        rideAlong={summary?.ride_along}
                        memoryHits={r.record?.memory_hits ?? r.memoryHits}
                        memoryUpdates={summary?.memory_updates}
                        statusClassName="text-xs text-ink-muted"
                        renderStatusAs="p"
                        showStatusWhen="error_or_terminal"
                      />
                      <TranscriptTurnFooter
                        runId={r.id}
                        run={r}
                        status={r.status}
                        canvasId={session.canvas_id}
                        sessionId={sessionId}
                        zh={zh}
                        offer={offer}
                        changedFiles={summary?.changed_file_stats}
                        taskId={task?.kind === "task" ? task.source_id : undefined}
                        worker={task?.attempts.find((a) => a.run_id === r.id)}
                        reconnectVariant="button"
                        reconnect={reconnect}
                        onReconnectError={reportError}
                      />
                    </article>
                  );
                })}
              </FindActive.Provider>
              <PendingMessage sid={session.id} zh={zh} />
              {!latest && !delivery && (
                <p className="pt-16 text-center text-ink-muted">
                  {zh ? "输入第一条消息开始会话" : "Send a message to begin."}
                </p>
              )}
            </div>
            <div ref={spacer} aria-hidden="true" />
          </div>
          <ThreadFindBar find={find} zh={zh} />
          <MessageRail messages={messages} viewport={scroll} zh={zh} onJump={detach} />
          <JumpToLatestButton visible={away} unread={unread} zh={zh} onClick={jumpToLatest} />
        </div>
        <div className="mc-chat-dock">
          {!peek && (
            <DockedPromptCard
              items={pending}
              zh={zh}
              restoreFocus={!parallel}
              renderItem={(item) => <InboxPrompt item={item} />}
            />
          )}
          {!peek && !session.archived && (
            <ThreadComposer session={session} compact={compact} parallel={parallel || !!task} />
          )}
        </div>
      </main>
      {drawer && <ThreadContextDrawer session={session} run={latest} nodes={bound} />}
    </NoteSender.Provider>
  );
}
