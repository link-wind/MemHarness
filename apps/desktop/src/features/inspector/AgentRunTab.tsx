import { Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { NodeModel } from "../../api/types";
import { Button, cn } from "../../components/ui";
import { TRANSLATIONS } from "../../i18n/translations";
import { isCanvasReadOnly, useCanvasStore } from "../../stores/useCanvasStore";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { codingRunOptions, useInspectorStore } from "../../stores/useInspectorStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { AgentRunComposer, getStarterActions } from "./AgentRunComposer";
import {
  AgentAnswerActions,
  AgentRunEmptyStatus,
  AgentRunHistoryHeader,
  AgentRunStepsDisclosure,
  PriorTurnsDisclosure,
} from "./AgentRunHistoryHeader";
import {
  describeToolCall,
  extractCanvasChanges,
  type TraceStepView,
} from "./AgentTraceList";
import { ApprovalReviewCard } from "./ApprovalReviewCard";
import { CodeModeControls } from "./CodeModeControls";
import { CodingSummaryCard } from "./CodingSummaryCard";
import { InspectorAnswer, InspectorReasoning } from "./InspectorOutput";
import { QuestionOptionCard } from "./QuestionOptionCard";

export function AgentRunTab() {
  const locale = useWorkspaceStore((s) => s.locale);
  const client = useWorkspaceStore((s) => s.client);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const gitBound = useWorkspaceStore((s) => Boolean(s.repoStatus?.bound && s.repoStatus.is_git_repo !== false));
  const codingAgents = useWorkspaceStore((s) => s.codingAgents);

  const activeCanvasId = useCanvasStore((s) => s.activeCanvasId);
  const selectCanvas = useCanvasStore((s) => s.selectCanvas);
  const detail = useCanvasStore((s) => s.detail);
  const isReplay = useCanvasStore(isCanvasReadOnly);
  const selectedNodeId = useCanvasStore((s) => s.selectedNodeId);
  const setSelectedNodeId = useCanvasStore((s) => s.setSelectedNodeId);
  const setHoveredNodeId = useCanvasStore((s) => s.setHoveredNodeId);
  const expandCapsule = useCanvasStore((s) => s.expandCapsule);
  const upsertNode = useCanvasStore((s) => s.upsertNode);

  const agentPrompt = useInspectorStore((s) => s.agentPrompt);
  const activeRunPrompt = useInspectorStore((s) => s.activeRunPrompt);
  const agentRunning = useInspectorStore((s) => s.agentRunning);
  const runScope = useInspectorStore((s) => s.runScope);
  const activeRunId = runScope?.runId;
  const copilotMode = useInspectorStore((s) => s.copilotMode);
  const selectedCodingAgent = useInspectorStore((s) => s.selectedCodingAgent);
  const liveCodingSummary = useInspectorStore((s) => s.liveCodingSummary);
  const codingPermissionMode = useInspectorStore((s) => s.codingPermissionMode);
  const setCodingPermissionMode = useInspectorStore((s) => s.setCodingPermissionMode);
  const location = useInspectorStore((s) => s.executionLocation);
  const codingTransport = useInspectorStore((s) => s.codingTransport);
  const liveSteps = useInspectorStore((s) => s.liveSteps);
  const pendingApproval = useInspectorStore((s) => s.pendingApproval);
  const pendingQuestion = useInspectorStore((s) => s.pendingQuestion);
  const draftMode = useInspectorStore((s) => s.draftMode);
  const runHistory = useInspectorStore((s) => s.runHistory);
  const activeRunIndex = useInspectorStore((s) => s.activeRunIndex);
  const runSessionById = useInspectorStore((s) => s.runSessionById);
  const sessionByCanvas = useInspectorStore((s) => s.sessionByCanvas);
  const liveSessionId = useAgentThreadsStore((s) =>
    activeRunId ? s.runsById[activeRunId]?.sessionId ?? null : null
  );

  const setAgentPrompt = useInspectorStore((s) => s.setAgentPrompt);
  const setCopilotMode = useInspectorStore((s) => s.setCopilotMode);
  const setRightPanelMode = useInspectorStore((s) => s.setRightPanelMode);
  const setActiveRunIndex = useInspectorStore((s) => s.setActiveRunIndex);
  const startNewAgentDraft = useInspectorStore((s) => s.startNewAgentDraft);
  const loadCanvasRuns = useInspectorStore((s) => s.loadCanvasRuns);
  const runAgent = useInspectorStore((s) => s.runAgent);
  const cancelActiveRun = useInspectorStore((s) => s.cancelActiveRun);
  const respondApproval = useInspectorStore((s) => s.respondApproval);
  const answerQuestion = useInspectorStore((s) => s.answerQuestion);

  const codingOptions = codingRunOptions(
    codingAgents.find((agent) => agent.id === selectedCodingAgent),
    codingTransport,
    codingPermissionMode,
  );
  const t = TRANSLATIONS[locale];
  const zh = locale === "zh";
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [copiedAnswer, setCopiedAnswer] = useState(false);
  const [remoteApproval, setRemoteApproval] = useState<{ approvalId: string; nodes: NodeModel[] } | null>(null);

  const approvalCanvasId = runScope?.canvasId;
  const detailCanvasId = detail?.canvas.id;
  const approvalId = pendingApproval?.approval_id;
  useEffect(() => {
    if (!client || !approvalId || !approvalCanvasId || approvalCanvasId === detailCanvasId) return;
    let current = true;
    void client.getCanvasDetail(approvalCanvasId).then(({ nodes }) => {
      if (current) setRemoteApproval({ approvalId, nodes: nodes.filter((node) => node.status !== "archived") });
    }).catch(() => {});
    return () => { current = false; };
  }, [client, approvalId, approvalCanvasId, detailCanvasId]);

  useEffect(() => {
    if (activeCanvasId && !useInspectorStore.getState().agentRunning) {
      void loadCanvasRuns(activeCanvasId);
    }
  }, [activeCanvasId, loadCanvasRuns]);

  useEffect(() => { setPromptExpanded(false); }, [activeRunIndex, agentRunning]);

  const activeNodes = useMemo(
    () => (detail ? detail.nodes.filter((n) => n.status !== "archived") : []),
    [detail]
  );
  const nodeTitleById = useMemo(() => new Map(activeNodes.map((n) => [n.id, n.title])), [activeNodes]);
  const selectedNode = useMemo(() => activeNodes.find((n) => n.id === selectedNodeId) ?? null, [activeNodes, selectedNodeId]);

  const isCode = agentRunning && runScope ? runScope.mode === "code" : gitBound && copilotMode === "code";
  const selectedRecord = !draftMode ? runHistory[activeRunIndex] : undefined;
  const savedCodingSummary = selectedRecord?.result.coding_summary ?? selectedRecord?.result.cost?.coding_summary;
  const recordMode = selectedRecord?.mode ?? (savedCodingSummary ? "code" : "architect");
  const activeRecord = recordMode === (isCode ? "code" : "architect") ? selectedRecord : undefined;
  const codingSummary = isCode && !draftMode ? liveCodingSummary ?? savedCodingSummary : null;
  const canRun = !agentRunning && Boolean(activeCanvasId && agentPrompt.trim()) &&
    codingAgents.some(agent => agent.id === selectedCodingAgent && agent.available &&
      (gitBound || ["codex", "claude"].includes(agent.id)) &&
      (isCode || agent.supported_permissions.includes("read-only")));
  const promptLabel = isCode ? (zh ? "编码任务" : "Coding task") : t.agentPlaceholder;

  const displaySteps: TraceStepView[] = useMemo(
    () => (agentRunning ? liveSteps : activeRecord?.result.traces ?? []),
    [agentRunning, liveSteps, activeRecord]
  );
  const canvasChanges = useMemo(() => extractCanvasChanges(displaySteps, activeNodes), [displaySteps, activeNodes]);
  const starterActions = useMemo(() => getStarterActions(locale), [locale]);

  const priorModeRuns = useMemo(() => {
    const targetMode = isCode ? "code" : "architect";
    return runHistory
      .map((rec, idx) => ({ rec, idx }))
      .filter(({ rec, idx }) => {
        const recSummary = rec.result.coding_summary ?? rec.result.cost?.coding_summary;
        const m = rec.mode ?? (recSummary ? "code" : "architect");
        if (m !== targetMode || rec.id === activeRunId) return false;
        if (!agentRunning && !draftMode && idx === activeRunIndex) return false;
        return true;
      })
      .reverse();
  }, [runHistory, isCode, agentRunning, draftMode, activeRunIndex, activeRunId]);

  const liveStatusText = useMemo(() => {
    if (pendingQuestion) return zh ? "等待你的选项确认…" : "Waiting for your selection…";
    if (pendingApproval) return zh ? "等待批准写入…" : "Waiting for write approval…";
    let latest = null;
    for (let i = liveSteps.length - 1; i >= 0; i -= 1) {
      if (liveSteps[i].tool_calls.length > 0) {
        latest = liveSteps[i].tool_calls[liveSteps[i].tool_calls.length - 1];
        break;
      }
    }
    if (latest) {
      const desc = describeToolCall(latest, nodeTitleById, locale);
      return latest.status === "running"
        ? `${desc.label}${desc.detail ? ` · ${desc.detail}` : ""}`
        : zh ? `已完成 ${desc.label}，继续整理…` : `Finished ${desc.label}, synthesizing…`;
    }
    return isCode ? (zh ? "编码 Agent 正在运行…" : "Coding agent is running…") : zh ? "正在分析画布与指令…" : "Analyzing canvas…";
  }, [pendingQuestion, pendingApproval, liveSteps, nodeTitleById, locale, isCode, zh]);

  const focusNodeById = (nodeId: string) => {
    if (activeNodes.some((n) => n.id === nodeId)) {
      setSelectedNodeId(nodeId);
      setRightPanelMode("auto");
    }
  };
  const focusFromToolArgs = (args: Record<string, unknown>, toolName: string) => {
    const nodeId = typeof args.node_id === "string" ? args.node_id
      : typeof args.capsule_node_id === "string" ? args.capsule_node_id : null;
    if (nodeId && activeNodes.some((n) => n.id === nodeId)) {
      setSelectedNodeId(nodeId);
      setRightPanelMode("auto");
      pushToast(`${toolName}`, "info");
      return;
    }
    const capsuleId = typeof args.capsule_id === "string" ? args.capsule_id : null;
    if (capsuleId) {
      const capNode = activeNodes.find((n) => n.metadata.capsule_id === capsuleId);
      if (capNode) setSelectedNodeId(capNode.id);
      void expandCapsule(capsuleId);
    }
  };
  const handleCopyFinalAnswer = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAnswer(true);
      window.setTimeout(() => setCopiedAnswer(false), 1500);
    } catch {
      pushToast(zh ? "复制失败" : "Copy failed", "error");
    }
  };

  const hasSessionView = agentRunning || Boolean(activeRecord);
  const currentPromptText = agentRunning ? activeRunPrompt : activeRecord?.prompt ?? "";
  const activeAnswerText = agentRunning ? "" : activeRecord?.result.final_answer ?? "";
  const hasInteractiveSlot = Boolean(pendingQuestion || pendingApproval);
  const targetCanvasId = agentRunning && runScope?.canvasId ? runScope.canvasId : activeCanvasId;
  const bridgeSessionId =
    (agentRunning ? liveSessionId : null) ||
    (activeRecord?.id ? runSessionById[activeRecord.id] || useAgentThreadsStore.getState().runsById[activeRecord.id]?.sessionId : null) ||
    (targetCanvasId ? sessionByCanvas[targetCanvasId] : null) ||
    null;
  const handleContinueInChat = () => {
    const ws = useWorkspaceStore.getState();
    if (targetCanvasId && targetCanvasId !== activeCanvasId) void selectCanvas(targetCanvasId);
    if (ws.activePage === "bots" && (!ws.canvasOriginId || ws.canvasOriginId === targetCanvasId)) ws.showDeskTool(null);
    else ws.setActivePage("bots");
    if (bridgeSessionId && targetCanvasId) {
      useWorkspaceStore.setState({ pendingDeskSession: { id: bridgeSessionId, canvasId: targetCanvasId }, activeSessionId: bridgeSessionId });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AgentRunHistoryHeader
        locale={locale}
        selectedNode={selectedNode}
        hasDetail={Boolean(detail)}
        hasSessionView={hasSessionView}
        hasCodingSummary={Boolean(codingSummary)}
        canContinueInChat={Boolean(bridgeSessionId || targetCanvasId)}
        agentRunning={agentRunning}
        runHistory={runHistory}
        activeRunIndex={activeRunIndex}
        onBackToNode={() => setRightPanelMode("auto")}
        onOpenContext={() => setRightPanelMode("context")}
        onContinueInChat={handleContinueInChat}
        onNewDraft={startNewAgentDraft}
        onSelectRun={setActiveRunIndex}
      />

      <div className="min-h-[140px] flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
        {agentRunning && runScope && runScope.canvasId !== activeCanvasId && (
          <div className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface-subtle px-3 py-2">
            <p role="status" className="m-0 min-w-0 truncate text-xs text-ink-secondary" title={runScope.canvasTitle}>
              {zh ? `运行所在画布 · ${runScope.canvasTitle}` : `Run started on ${runScope.canvasTitle}`}
            </p>
            <Button size="sm" className="shrink-0" onClick={() => void selectCanvas(runScope.canvasId)}>
              {zh ? "返回运行画布" : "Return to run canvas"}
            </Button>
          </div>
        )}
        {isCode && !agentRunning && <CodeModeControls />}
        {hasSessionView ? (
          <div className="space-y-3">
            <PriorTurnsDisclosure zh={zh} totalRuns={runHistory.length} priorModeRuns={priorModeRuns} onSelectRun={setActiveRunIndex} />
            {currentPromptText && (
              <button
                type="button"
                onClick={() => setPromptExpanded((v) => !v)}
                className="block w-full rounded-md bg-surface-muted px-3.5 py-2.5 text-left text-[13.5px] leading-relaxed text-ink-primary transition-colors hover:bg-surface-muted/80 cursor-pointer"
              >
                <span className={cn(!promptExpanded && "line-clamp-2")}>{currentPromptText}</span>
              </button>
            )}
            <AgentRunStepsDisclosure
              locale={locale}
              agentRunning={agentRunning}
              activeRunId={activeRunId}
              activeRecord={activeRecord}
              liveStatusText={liveStatusText}
              changesTotal={canvasChanges.total}
              hasLiveCodingSummary={Boolean(liveCodingSummary)}
              displaySteps={displaySteps}
              activeNodes={activeNodes}
              onCancel={() => void cancelActiveRun()}
              onFocusTool={focusFromToolArgs}
            />

            {agentRunning && <InspectorReasoning id={activeRunId} streaming={agentRunning} fallback="" locale={locale} />}

            {agentRunning || activeAnswerText.trim() ? (
              <div className="space-y-2.5">
                <div className="px-0.5 py-0.5">
                  <InspectorAnswer id={agentRunning ? activeRunId : null} streaming={agentRunning}
                    content={activeAnswerText} nodes={activeNodes} onFocusNode={focusNodeById} onHoverNode={setHoveredNodeId} />
                </div>
                {!agentRunning && activeRecord && (
                  <AgentAnswerActions
                    zh={zh}
                    copied={copiedAnswer}
                    isReplay={isReplay}
                    onCopy={() => void handleCopyFinalAnswer(activeAnswerText)}
                    onSave={async () => {
                      const created = await upsertNode({
                        kind: "decision",
                        progress: "verified",
                        title: activeRecord.prompt.slice(0, 48),
                        content: activeAnswerText.slice(0, 800),
                      });
                      if (created) pushToast(created.title, "success");
                    }}
                  />
                )}
              </div>
            ) : !agentRunning && activeRecord && (!codingSummary || activeRecord.status === "failed") ? (
              <AgentRunEmptyStatus
                zh={zh}
                status={activeRecord.status}
                terminatedReason={activeRecord.result.terminated_reason}
                hasToolCalls={displaySteps.some((s) => s.tool_calls.length > 0)}
                onStopRunning={() => {
                  const c = useWorkspaceStore.getState().client;
                  if (c) {
                    void c
                      .cancelAgentRun(activeRecord.id)
                      .then(() => {
                        if (activeCanvasId) void loadCanvasRuns(activeCanvasId);
                      })
                      .catch(() => {});
                  }
                }}
              />
            ) : null}
          </div>
        ) : !isCode ? (
          <div className="flex h-full flex-col justify-end gap-2 pb-1">
            {starterActions.map((act) => (
              <button key={act.label} type="button" onClick={() => setAgentPrompt(act.prompt)}
                className="flex items-center gap-2.5 rounded-md border border-border-subtle bg-surface-subtle px-3.5 py-2.5 text-left text-[13.5px] font-medium text-ink-secondary transition-colors hover:border-border-default hover:bg-surface hover:text-ink-primary cursor-pointer">
                <Sparkles size={15} className="shrink-0 text-icon-muted" aria-hidden="true" />
                <span className="truncate">{act.label}</span>
              </button>
            ))}
          </div>
        ) : null}
        {codingSummary && <CodingSummaryCard key={activeRecord?.id ?? activeRunId} summary={codingSummary} status={activeRecord?.status} />}
      </div>

      {pendingQuestion ? (
        <QuestionOptionCard key={pendingQuestion.question_id} canvasId={runScope?.canvasId} pending={pendingQuestion} locale={locale} onSubmit={answerQuestion} />
      ) : pendingApproval ? (
        <ApprovalReviewCard pending={pendingApproval}
          nodes={approvalCanvasId && approvalCanvasId !== detailCanvasId
            ? (remoteApproval?.approvalId === approvalId ? remoteApproval?.nodes ?? [] : [])
            : activeNodes}
          locale={locale} onRespond={respondApproval} />
      ) : null}

      <AgentRunComposer
        locale={locale} gitBound={gitBound} isCode={isCode} hasInteractiveSlot={hasInteractiveSlot}
        agentRunning={agentRunning} agentPrompt={agentPrompt} promptLabel={promptLabel} canRun={canRun}
        copilotMode={copilotMode} codingAgents={codingAgents} selectedCodingAgent={selectedCodingAgent}
        location={location} codingPermission={codingOptions.permission} supportedPermissions={codingOptions.permissions}
        onPromptChange={setAgentPrompt} onSelectCodingAgent={useInspectorStore.getState().setSelectedCodingAgent}
        onCopilotModeChange={setCopilotMode}
        onLocationChange={(executionLocation) => useInspectorStore.setState({ executionLocation })}
        onPermissionChange={setCodingPermissionMode}
        onRun={() => void runAgent()}
        onCancel={() => void cancelActiveRun()}
      />
    </div>
  );
}
