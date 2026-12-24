import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Eye,
  History,
  Loader2,
  MessageSquareShare,
  Plus,
  Square,
  XCircle,
} from "lucide-react";

import type { AgentRunRecord, NodeModel } from "../../api/types";
import { Button, Disclosure, IconButton, SelectMenu } from "../../components/ui";
import type { Locale } from "../../i18n/translations";
import { AgentProcessView, type TraceStepView } from "./AgentTraceList";

export function AgentRunHistoryHeader({
  locale,
  selectedNode,
  hasDetail,
  hasSessionView,
  hasCodingSummary,
  canContinueInChat = false,
  agentRunning,
  runHistory,
  activeRunIndex,
  onBackToNode,
  onOpenContext,
  onContinueInChat,
  onNewDraft,
  onSelectRun,
}: {
  locale: Locale;
  selectedNode: NodeModel | null;
  hasDetail: boolean;
  hasSessionView: boolean;
  hasCodingSummary: boolean;
  canContinueInChat?: boolean;
  agentRunning: boolean;
  runHistory: AgentRunRecord[];
  activeRunIndex: number;
  onBackToNode: () => void;
  onOpenContext: () => void;
  onContinueInChat?: () => void;
  onNewDraft: () => void;
  onSelectRun: (index: number) => void;
}) {
  const zh = locale === "zh";
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {selectedNode ? (
          <button type="button" onClick={onBackToNode}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-sm px-2 py-1 text-[13.5px] font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink-primary cursor-pointer">
            <ArrowLeft size={15} className="shrink-0" aria-hidden="true" />
            <span className="max-w-[150px] truncate">{selectedNode.title}</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <span>Agent</span>
            {agentRunning && <span className="h-2 w-2 rounded-full bg-accent-link" aria-hidden="true" />}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {hasDetail && (
          <button type="button" onClick={onOpenContext}
            title={zh ? "预览并调整本次发给 AI 的画布上下文" : "Preview & tune what AI sees from this canvas"}
            className="inline-flex h-7 items-center gap-1 rounded-sm border border-border-subtle bg-surface-subtle px-2 text-xs font-medium text-ink-secondary transition-colors hover:border-border-default hover:text-ink-primary cursor-pointer whitespace-nowrap">
            <Eye size={13} aria-hidden="true" />
            <span>{zh ? "AI 上下文" : "AI Context"}</span>
          </button>
        )}
        {canContinueInChat && onContinueInChat && (
          <button type="button" onClick={onContinueInChat}
            aria-label={zh ? "在主对话中打开" : "Continue in Chat"}
            title={zh ? "在主对话中打开" : "Continue in Chat"}
            className="inline-flex h-7 items-center gap-1 rounded-sm border border-border-subtle bg-surface-subtle px-2 text-xs font-medium text-ink-secondary transition-colors hover:border-border-default hover:text-ink-primary cursor-pointer whitespace-nowrap">
            <MessageSquareShare size={13} aria-hidden="true" />
            <span>{zh ? "主对话" : "Chat"}</span>
          </button>
        )}
        {(hasSessionView || hasCodingSummary) && !agentRunning && (
          <IconButton
            aria-label={locale === "zh" ? "新对话" : "New prompt"}
            title={locale === "zh" ? "新对话" : "New prompt"}
            size="sm"
            onClick={onNewDraft}
          >
            <Plus size={15} aria-hidden="true" />
          </IconButton>
        )}
        {runHistory.length > 0 && !agentRunning && (
          <SelectMenu
            ariaLabel="Run history"
            value={String(activeRunIndex)}
            onSelect={(v) => onSelectRun(Number(v))}
            align="end"
            size="xs"
            variant="ghost"
            leadingIcon={<History size={14} className="text-ink-muted" aria-hidden="true" />}
            triggerLabel={`#${runHistory.length - activeRunIndex}`}
            options={runHistory.map((rec, idx) => ({
              value: String(idx),
              label: `#${runHistory.length - idx} · ${rec.createdAt}`,
              description: rec.prompt.slice(0, 44),
            }))}
          />
        )}
      </div>
    </div>
  );
}

export function AgentRunStepsDisclosure({
  locale,
  agentRunning,
  activeRunId,
  activeRecord,
  liveStatusText,
  changesTotal,
  hasLiveCodingSummary,
  displaySteps,
  activeNodes,
  onCancel,
  onFocusTool,
}: {
  locale: Locale;
  agentRunning: boolean;
  activeRunId?: string | null;
  activeRecord?: AgentRunRecord;
  liveStatusText: string;
  changesTotal: number;
  hasLiveCodingSummary: boolean;
  displaySteps: TraceStepView[];
  activeNodes: NodeModel[];
  onCancel: () => void;
  onFocusTool: (args: Record<string, unknown>, toolName: string) => void;
}) {
  const zh = locale === "zh";
  const summaryLabel = agentRunning
    ? liveStatusText
    : activeRecord
      ? `${zh ? `${activeRecord.result.steps_taken} 步` : `${activeRecord.result.steps_taken} steps`}${changesTotal > 0 ? (zh ? ` · 改动 ${changesTotal} 项` : ` · ${changesTotal} changes`) : ""}${activeRecord.status === "running" ? (zh ? " · 运行中" : " · running") : activeRecord.status === "failed" ? (zh ? " · 失败" : " · failed") : ""}`
      : "";
  return (
    <details className="mc-disclosure">
      <summary className="flex items-center justify-between gap-2 rounded-sm px-1.5 py-1.5 text-xs text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink-primary">
        <span className="flex min-w-0 items-center gap-2">
          <ChevronRight size={13} className="mc-chevron shrink-0 text-icon-muted" aria-hidden="true" />
          {agentRunning || activeRecord?.status === "running" ? (
            <Loader2 size={13} className="shrink-0 animate-spin text-accent-link" aria-hidden="true" />
          ) : activeRecord?.status === "failed" ? (
            <XCircle size={13} className="shrink-0 text-danger-ink" aria-hidden="true" />
          ) : activeRecord?.status === "cancelled" || activeRecord?.status === "interrupted" ? (
            <AlertCircle size={13} className="shrink-0 text-warning-ink" aria-hidden="true" />
          ) : (
            <CheckCircle2 size={13} className="shrink-0 text-success-accent" aria-hidden="true" />
          )}
          <span className="truncate font-medium">{summaryLabel}</span>
        </span>
        {agentRunning && (
          <Button
            variant="danger"
            size="sm"
            className="h-7 shrink-0 px-2.5 text-xs"
            disabled={!activeRunId || hasLiveCodingSummary}
            onClick={(e) => {
              e.preventDefault();
              onCancel();
            }}
          >
            <Square size={10} aria-hidden="true" />
            {zh ? "停止" : "Stop"}
          </Button>
        )}
      </summary>
      <div className="mt-1.5 border-l border-border-subtle py-1 pl-4">
        <AgentProcessView
          steps={displaySteps}
          nodes={activeNodes}
          locale={locale}
          costMeta={
            !agentRunning && activeRecord
              ? {
                  steps: activeRecord.result.steps_taken,
                  tokens:
                    activeRecord.result.cost.prompt_tokens +
                    activeRecord.result.cost.completion_tokens,
                  costUsd: activeRecord.result.cost.estimated_cost_usd,
                  terminatedReason: activeRecord.result.terminated_reason,
                }
              : undefined
          }
          onFocusTool={onFocusTool}
        />
      </div>
    </details>
  );
}

export function AgentAnswerActions({
  zh,
  copied,
  isReplay,
  onCopy,
  onSave,
}: {
  zh: boolean;
  copied: boolean;
  isReplay: boolean;
  onCopy: () => void;
  onSave: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-1 pt-0.5">
      <button
        type="button"
        onClick={onCopy}
        className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
      >
        {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
        <span>{copied ? (zh ? "已复制" : "Copied") : zh ? "复制" : "Copy"}</span>
      </button>
      {!isReplay && (
        <button
          type="button"
          onClick={onSave}
          className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
        >
          <Plus size={12} aria-hidden="true" />
          <span>{zh ? "存为节点" : "Save"}</span>
        </button>
      )}
    </div>
  );
}

export function AgentRunEmptyStatus({
  zh,
  status,
  terminatedReason,
  hasToolCalls,
  onStopRunning,
}: {
  zh: boolean;
  status: AgentRunRecord["status"];
  terminatedReason?: string;
  hasToolCalls: boolean;
  onStopRunning: () => void;
}) {
  if (status === "failed") {
    return (
      <div className="rounded-md border border-danger-border bg-danger-bg px-3.5 py-2.5 text-xs text-danger-ink">
        {zh
          ? `请求失败：${terminatedReason || "请检查模型配置或稍后重试"}`
          : `Request failed: ${terminatedReason || "check the local agent and retry"}`}
      </div>
    );
  }
  if (status === "running") {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-secondary">
        <span>{zh ? "该任务仍在后台等待或执行中。" : "This run is still active in the background."}</span>
        <button
          type="button"
          onClick={onStopRunning}
          className="inline-flex h-7 shrink-0 items-center rounded-sm border border-border-default bg-surface px-2.5 text-xs font-medium text-ink-primary hover:bg-surface-muted cursor-pointer"
        >
          {zh ? "停止" : "Stop"}
        </button>
      </div>
    );
  }
  if (status === "cancelled" || status === "interrupted") {
    return (
      <div className="rounded-md border border-border-subtle bg-surface-subtle px-3.5 py-2 text-xs text-ink-muted">
        {zh ? "本次对话已停止。" : "Conversation stopped."}
      </div>
    );
  }
  if (hasToolCalls) {
    return (
      <div className="rounded-md border border-border-subtle bg-surface-subtle px-3.5 py-2 text-xs text-ink-secondary">
        {zh
          ? "已完成画布操作，可展开上方步骤查看详情。"
          : "Canvas updates completed. Expand the steps above for details."}
      </div>
    );
  }
  return null;
}

export function PriorTurnsDisclosure({
  zh,
  totalRuns,
  priorModeRuns,
  onSelectRun,
}: {
  zh: boolean;
  totalRuns: number;
  priorModeRuns: Array<{ rec: AgentRunRecord; idx: number }>;
  onSelectRun: (index: number) => void;
}) {
  if (priorModeRuns.length === 0) return null;
  return (
    <Disclosure
      className="rounded-md border border-border-subtle bg-surface-subtle/70 px-2.5 py-1.5"
      summary={
        zh
          ? `此前对话轮次（${priorModeRuns.length}）`
          : `Earlier turns (${priorModeRuns.length})`
      }
      summaryClassName="text-xs font-medium text-ink-muted hover:text-ink-primary"
      contentClassName="mt-2 space-y-2 border-t border-border-subtle pt-2"
    >
      <ol className="m-0 list-none space-y-2 p-0">
        {priorModeRuns.map(({ rec, idx }) => {
          const turnNumber = totalRuns - idx;
          const previewAnswer = (rec.result.final_answer || "").trim();
          return (
            <li key={rec.id}>
              <button
                type="button"
                onClick={() => onSelectRun(idx)}
                className="block w-full rounded-sm border border-border-subtle bg-surface px-2.5 py-2 text-left transition-colors hover:border-border-strong cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                  <span className="mc-tabular font-mono font-semibold text-ink-secondary">
                    #{turnNumber}
                  </span>
                  <span className="truncate">
                    {rec.result.steps_taken} {zh ? "步" : "steps"} · {rec.createdAt}
                  </span>
                </div>
                <div className="mt-1 line-clamp-1 text-xs font-medium text-ink-primary">
                  {rec.prompt}
                </div>
                {previewAnswer && (
                  <p className="m-0 mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-ink-secondary">
                    {previewAnswer}
                  </p>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </Disclosure>
  );
}
