import type { ReactNode } from "react";
import type {
  AutoMemoryUpdate,
  BotEvent,
  BotOffer,
  BotTask,
  ChangedFileStat,
  MemoryHit,
  RideAlongEntry,
} from "../../api/types";
import { Button } from "../../components/ui";
import type { ThreadRun } from "../../stores/useAgentThreadsStore";
import { BotOfferCard } from "../bots/BotOfferCard";
import { Status, statusName } from "../bots/Status";
import { TimelineSystemDivider } from "./HandoffRow";
import { InlineTurnDiff } from "./InlineTurnDiff";
import { MemoryReceiptRow } from "./MemoryReceiptRow";
import { MemoryUpdatedRow } from "./MemoryUpdatedRow";
import { followUps, Message } from "./Message";
import { RideAlongBadge } from "./RideAlongBadge";
import { StreamGap, StreamingMarkdown } from "./StreamingMarkdown";
import { TurnWorkingStatus } from "./TurnWorkingStatus";

export interface TranscriptTurnFooterProps {
  runId: string;
  run?: ThreadRun;
  status: string;
  canvasId: string;
  sessionId?: string;
  zh: boolean;
  offer?: BotOffer | null;
  changedFiles?: ChangedFileStat[];
  taskId?: string;
  worker?: BotTask["attempts"][number];
  reconnectVariant?: "link" | "button";
  reconnect: (runId: string) => Promise<unknown>;
  onReconnectError: (error: unknown) => void;
}

export function TranscriptTurnFooter({
  runId,
  run,
  status,
  canvasId,
  sessionId,
  zh,
  offer,
  changedFiles,
  taskId,
  worker,
  reconnectVariant = "button",
  reconnect,
  onReconnectError,
}: TranscriptTurnFooterProps) {
  return (
    <>
      {offer && <BotOfferCard offer={offer} canvasId={canvasId} runId={runId} zh={zh} />}
      <InlineTurnDiff
        files={changedFiles}
        runId={runId}
        sessionId={sessionId}
        taskId={taskId}
        worker={worker}
        zh={zh}
      />
      <StreamGap running={status === "running"} id={runId} gap={run?.gap} zh={zh} />
      {run?.disconnected &&
        (reconnectVariant === "link" ? (
          <button
            className="desk-link"
            onClick={() => void reconnect(runId).catch(onReconnectError)}
          >
            {zh ? "重新连接" : "Reconnect"}
          </button>
        ) : (
          <Button onClick={() => void reconnect(runId).catch(onReconnectError)}>
            {zh ? "重新连接" : "Reconnect"}
          </Button>
        ))}
    </>
  );
}

export interface TranscriptTurnBodyProps {
  runId: string;
  run?: ThreadRun;
  saved?: BotEvent;
  status: string;
  text: string;
  canvasId: string;
  sessionId?: string;
  latest: boolean;
  zh: boolean;
  peek?: boolean;
  startedAt?: string;
  finishedAt?: string;
  promptNode: ReactNode;
  rideAlong?: RideAlongEntry[];
  memoryHits?: MemoryHit[];
  memoryUpdates?: AutoMemoryUpdate[];
  showStatusIcon?: boolean;
  statusClassName?: string;
  renderStatusAs?: "small" | "p";
  showStatusWhen?: "non_ok_or_empty" | "error_or_terminal";
}

export function TranscriptTurnBody({
  runId,
  run,
  saved,
  status,
  text,
  canvasId,
  sessionId,
  latest,
  zh,
  peek,
  startedAt,
  finishedAt,
  promptNode,
  rideAlong,
  memoryHits,
  memoryUpdates,
  showStatusIcon = false,
  statusClassName = "text-xs text-ink-muted",
  renderStatusAs = "p",
  showStatusWhen = "error_or_terminal",
}: TranscriptTurnBodyProps) {
  const showStatus =
    showStatusWhen === "non_ok_or_empty"
      ? status !== "running" && (!saved?.summary || status !== "completed")
      : Boolean(run?.error) || (status !== "running" && status !== "completed");
  const statusLabel = run?.error || statusName(status, zh);
  const statusContent = (
    <>
      {showStatusIcon && <Status status={status} zh={zh} />}
      {statusLabel}
    </>
  );

  return (
    <>
      <TimelineSystemDivider run={run} saved={saved} zh={zh} />
      {promptNode}
      {followUps(run).map((input) => (
        <Message key={input.id} message={input} sessionId={sessionId} zh={zh} />
      ))}
      {!!rideAlong?.length && <RideAlongBadge entries={rideAlong} zh={zh} />}
      <MemoryReceiptRow rowId={runId} hits={memoryHits} zh={zh} />
      <TurnWorkingStatus
        runId={runId}
        run={run}
        saved={saved}
        running={status === "running"}
        status={status}
        startedAt={startedAt}
        finishedAt={finishedAt}
        zh={zh}
      />
      <StreamingMarkdown
        id={runId}
        text={text}
        streaming={status === "running"}
        canvasId={canvasId}
        sessionId={sessionId}
        latest={latest}
        peek={peek}
        time={finishedAt}
        zh={zh}
      />
      <MemoryUpdatedRow canvasId={canvasId} runId={runId} updates={memoryUpdates} zh={zh} />
      {showStatus &&
        (renderStatusAs === "small" ? (
          <small role="status" className={statusClassName}>
            {statusContent}
          </small>
        ) : (
          <p role="status" className={statusClassName}>
            {statusContent}
          </p>
        ))}
    </>
  );
}
