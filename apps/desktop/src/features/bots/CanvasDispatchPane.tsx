import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, SendHorizontal, Sparkles, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import type { CodingAgentId, CodingPermissionMode, ExecutionLocation } from "../../api/types";
import { Button, isImeComposing, SelectMenu } from "../../components/ui";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useAgentCatalogEntry } from "../../stores/useCatalogStore";
import { codingRunOptions } from "../../stores/useInspectorStore";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { dispatchFromCanvas } from "../agents/dispatch";
import { formatExecutorName } from "../canvas/nodeAgentPresence";
import { defaultEffort, effortLabel } from "../chat/composer/EffortSlider";
import { rememberedModel, resolveModel } from "../modelCatalog";
import type { DeskNavigation } from "./useDeskNavigation";

export function CanvasDispatchPane({
  desk,
  nodeIds,
}: {
  desk: DeskNavigation;
  nodeIds: string[];
}) {
  const { zh, t, boardId, cid, archived, view } = desk;
  const { draftTarget, closed, activeTaskId, setActiveTaskId, setSeedGoal, setDraftSeedNodes } = desk.plan;
  const { returnToOrigin } = desk.tabs;

  const detail = useCanvasStore((s) => s.detail);
  const selectedNodeId = useCanvasStore((s) => s.selectedNodeId);
  const { addDraftNode, removeDraftNode, closeDispatch } = useCanvasMissionStore.getState();
  const {
    codingAgents,
    preferredCodingAgent,
    lastUsedAgent,
    lastUsedModels,
    lastUsedEfforts,
    repoStatus,
  } = useWorkspaceStore(
    useShallow((s) => ({
      codingAgents: s.codingAgents,
      preferredCodingAgent: s.preferredCodingAgent,
      lastUsedAgent: s.lastUsedAgent,
      lastUsedModels: s.lastUsedModels,
      lastUsedEfforts: s.lastUsedEfforts,
      repoStatus: s.repoStatus,
    })),
  );

  const otherActive = useAgentThreadsStore((s) =>
    Object.keys(s.activeRunBySession).some((id) => s.sessionsById[id]?.canvas_id === boardId),
  );

  const initialAgent: CodingAgentId = lastUsedAgent ?? preferredCodingAgent ?? "codex";
  const [executor, setExecutor] = useState<CodingAgentId>(initialAgent);
  const [modelOverride, setModelOverride] = useState<string>("");
  const [effortOverride, setEffortOverride] = useState<string | null | undefined>(undefined);
  const [permOverride, setPermOverride] = useState<CodingPermissionMode | undefined>(undefined);
  const [locOverride, setLocOverride] = useState<ExecutionLocation | undefined>(undefined);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [nodeIds.length]);

  const activeNodes = detail?.nodes.filter((n) => n.status === "active") ?? [];
  const targetNodes = useMemo(
    () => nodeIds.map((id) => activeNodes.find((n) => n.id === id)).filter((n): n is NonNullable<typeof n> => Boolean(n)),
    [nodeIds, activeNodes],
  );
  const addableSelected = useMemo(
    () => (selectedNodeId && !nodeIds.includes(selectedNodeId) ? activeNodes.find((n) => n.id === selectedNodeId) : undefined),
    [selectedNodeId, nodeIds, activeNodes],
  );
  const codeRefCount = useMemo(
    () => targetNodes.reduce((sum, n) => sum + (n.attachments?.filter((a) => a.type === "code_ref" || a.type === "repo").length ?? 0), 0),
    [targetNodes],
  );

  const catalogEntry = useAgentCatalogEntry(executor, executor);
  const adapter = codingAgents.find((a) => a.id === executor);
  const git = Boolean(repoStatus?.is_git_repo);
  const boundFolder = Boolean(repoStatus?.bound && repoStatus?.repo_root);
  const defaultPerm: CodingPermissionMode = git || boundFolder ? "ask" : "read-only";
  const requestedPerm = permOverride ?? defaultPerm;
  const runOpts = codingRunOptions(adapter, "auto", requestedPerm);
  const permissions = git || boundFolder
    ? runOpts.permissions
    : runOpts.permissions.filter((p) => p === "read-only");
  const permission = permissions.includes(requestedPerm) ? requestedPerm : (permissions[0] ?? "read-only");
  const autoLocation: ExecutionLocation = permission !== "read-only" && otherActive ? "worktree" : "direct";
  const location: ExecutionLocation = git && permission !== "read-only" ? (locOverride ?? autoLocation) : "direct";

  const chosenModel =
    modelOverride.trim() ||
    rememberedModel(catalogEntry, lastUsedModels[executor]) ||
    resolveModel(catalogEntry)?.id ||
    "";
  const resolvedModel = resolveModel(catalogEntry, chosenModel);
  const model = runOpts.supportsModel ? chosenModel : "";
  const rememberedEffort = lastUsedEfforts[executor];
  const reasoningEffort = runOpts.supportsModel
    ? effortOverride !== undefined
      ? effortOverride
      : resolvedModel?.efforts.includes(rememberedEffort)
        ? rememberedEffort
        : defaultEffort(catalogEntry, resolvedModel)
    : null;

  const agentOptions = useMemo(() => {
    const installed = codingAgents.filter((a) => a.available);
    const source = installed.length ? installed : codingAgents;
    if (source.length) {
      return source.map((a) => ({ value: a.id, label: a.name || formatExecutorName(a.id) }));
    }
    return [
      { value: "codex" as CodingAgentId, label: "Codex" },
      { value: "claude" as CodingAgentId, label: "Claude Code" },
    ];
  }, [codingAgents]);

  const modelOptions = useMemo(
    () => (catalogEntry?.models ?? []).map((m) => ({ value: m.id, label: m.label || m.id })),
    [catalogEntry?.models],
  );
  const effortOptions = useMemo(
    () => (resolvedModel?.efforts ?? []).map((e) => ({ value: e, label: effortLabel(e, zh) })),
    [resolvedModel?.efforts, zh],
  );
  const permLabels: Record<CodingPermissionMode, string> = {
    "read-only": t("只读分析", "Read-only"),
    ask: t("修改前询问", "Ask to edit"),
    auto: t("自动执行", "Auto edit"),
  };
  const agentUnavailable = adapter ? !adapter.available : false;

  const quickTemplates = [
    {
      label: t("实现 / 修改", "Implement"),
      text: t("请结合绑定节点的记忆与代码引用，实现或更新该模块：", "Using the bound node memory and code refs, implement or update this module: "),
    },
    {
      label: t("代码审查", "Review"),
      text: t("请审查该节点关联的代码实现，指出潜在问题与设计漂移：", "Review the code linked to this node for bugs and design drift: "),
    },
    {
      label: t("排查修复", "Debug & fix"),
      text: t("请排查该节点相关问题，完成修复并运行验证：", "Investigate and fix issues in this area, then verify: "),
    },
  ];

  async function submit() {
    if (!detail || !targetNodes.length || archived || busy || agentUnavailable) return;
    const text = prompt.trim();
    if (!text) {
      textareaRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await dispatchFromCanvas({
        canvasId: detail.canvas.id,
        nodeIds: targetNodes.map((n) => n.id),
        nodeTitles: targetNodes.map((n) => n.title),
        prompt: text,
        codingAgent: executor,
        model: model || undefined,
        reasoningEffort,
        permissionMode: permission,
        executionLocation: location,
        transport: runOpts.transport,
      });
    } finally {
      setBusy(false);
    }
  }

  function startPlanDraft() {
    if (!targetNodes.length || boardId !== cid || archived || !view.writable) return;
    if (!draftTarget) setActiveTaskId("new");
    setSeedGoal(closed && activeTaskId ? "" : prompt.trim());
    setDraftSeedNodes(targetNodes.map((n) => n.id));
    closeDispatch();
    returnToOrigin();
  }

  return (
    <aside
      className="desk-resources desk-agent-peek"
      aria-label={t("派发给智能体", "Dispatch to agent")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          closeDispatch();
        }
      }}
    >
      <div className="desk-bar desk-peek-bar">
        <Sparkles size={14} className="shrink-0 text-accent-link" aria-hidden="true" />
        <strong className="desk-peek-title">{t("派发给智能体", "Dispatch to agent")}</strong>
        <button
          type="button"
          className="desk-icon ml-auto"
          aria-label={t("关闭派发面板", "Close dispatch drawer")}
          onClick={closeDispatch}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="desk-dispatch-body">
        <section className="desk-dispatch-section">
          <div className="desk-dispatch-label">
            <span>{t("绑定记忆节点", "Bound memory nodes")}</span>
            <small>{targetNodes.length}</small>
          </div>
          <div className="desk-dispatch-chips">
            {targetNodes.map((n) => (
              <span key={n.id} className="desk-dispatch-chip">
                <button
                  type="button"
                  onClick={() => useCanvasStore.getState().focusCanvasNode(n.id, n.canvas_id)}
                  title={t("定位到画布节点", "Focus on canvas")}
                >
                  {n.title}
                </button>
                {targetNodes.length > 1 && (
                  <button
                    type="button"
                    aria-label={t(`移出 ${n.title}`, `Remove ${n.title}`)}
                    onClick={() => removeDraftNode(n.id)}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
              </span>
            ))}
            {addableSelected && (
              <button
                type="button"
                className="desk-dispatch-add"
                onClick={() => addDraftNode(addableSelected.id)}
              >
                <Plus size={11} aria-hidden="true" />
                <span>{addableSelected.title}</span>
              </button>
            )}
          </div>
          <p className="desk-dispatch-hint">
            {codeRefCount > 0
              ? t(
                  `派发时自动注入节点记忆、${codeRefCount} 处代码锚点与关联约束`,
                  `Auto-injects node memory, ${codeRefCount} code ref(s), and linked constraints`,
                )
              : t(
                  "派发时自动注入节点记忆与上游关联约束",
                  "Auto-injects node memory and linked architectural constraints",
                )}
          </p>
        </section>

        <section className="desk-dispatch-section">
          <div className="desk-dispatch-templates">
            {quickTemplates.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                className="desk-dispatch-tpl"
                onClick={() => {
                  setPrompt((prev) => (prev.trim() ? prev : tpl.text));
                  textareaRef.current?.focus();
                }}
              >
                {tpl.label}
              </button>
            ))}
          </div>
          <textarea
            ref={textareaRef}
            rows={5}
            value={prompt}
            disabled={busy || archived}
            aria-label={t("派发任务指令", "Dispatch task instruction")}
            placeholder={t(
              "描述要让智能体完成的目标、边界或验收要求…（⌘↵ 立即派发）",
              "Describe the goal, constraints, or acceptance criteria… (⌘↵ to dispatch)",
            )}
            className="desk-dispatch-textarea"
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
            }}
          />
        </section>

        <section className="desk-dispatch-controls">
          <div className="desk-dispatch-row">
            <SelectMenu
              size="xs"
              variant="subtle"
              ariaLabel={t("选择执行器", "Choose agent")}
              value={executor}
              options={agentOptions}
              onSelect={(next) => {
                setExecutor(next);
                setModelOverride("");
                setEffortOverride(undefined);
              }}
            />
            {runOpts.supportsModel && modelOptions.length > 0 && (
              <SelectMenu
                size="xs"
                variant="subtle"
                ariaLabel={t("选择模型", "Choose model")}
                value={model}
                options={modelOptions}
                onSelect={(m) => {
                  setModelOverride(m);
                  setEffortOverride(undefined);
                }}
              />
            )}
            {runOpts.supportsModel && effortOptions.length > 0 && reasoningEffort && (
              <SelectMenu
                size="xs"
                variant="subtle"
                ariaLabel={t("思考深度", "Reasoning effort")}
                value={reasoningEffort}
                options={effortOptions}
                onSelect={setEffortOverride}
              />
            )}
          </div>
          <div className="desk-dispatch-row">
            <SelectMenu
              size="xs"
              variant="subtle"
              ariaLabel={t("权限模式", "Permission mode")}
              value={permission}
              options={permissions.map((p) => ({ value: p, label: permLabels[p] }))}
              onSelect={setPermOverride}
            />
            {git && permission !== "read-only" && (
              <SelectMenu
                size="xs"
                variant="subtle"
                ariaLabel={t("执行工作区", "Execution workspace")}
                value={location}
                options={[
                  { value: "worktree" as ExecutionLocation, label: t("隔离 Worktree", "Isolated worktree") },
                  { value: "direct" as ExecutionLocation, label: t("当前工作区", "Current repo") },
                ]}
                onSelect={setLocOverride}
              />
            )}
          </div>
          {agentUnavailable && (
            <div className="desk-dispatch-warn" role="status">
              <span>{t("当前所选智能体未就绪", "Selected agent is not available")}</span>
              <button
                type="button"
                onClick={() => useModalStore.getState().openSettingsModal("coding", executor)}
              >
                {t("去配置", "Configure")}
              </button>
            </div>
          )}
        </section>

        <div className="desk-dispatch-footer">
          {boardId === cid && !archived && view.writable && (
            <Button size="xs" variant="ghost" disabled={!targetNodes.length || busy} onClick={startPlanDraft}>
              {t("拆成并行草案", "Plan draft")}
            </Button>
          )}
          <Button
            size="sm"
            variant="primary"
            className="ml-auto"
            disabled={!prompt.trim() || !targetNodes.length || archived || busy || agentUnavailable}
            onClick={() => void submit()}
          >
            <SendHorizontal size={13} aria-hidden="true" />
            {busy ? t("正在派发…", "Dispatching…") : t("派发并运行", "Dispatch & run")}
          </Button>
        </div>
      </div>
    </aside>
  );
}
