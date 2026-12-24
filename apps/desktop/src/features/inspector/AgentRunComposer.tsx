import { ArrowUp, Lock, Shield, Square, Zap } from "lucide-react";
import { useMemo } from "react";

import type { CodingAgentId, CodingAgentInfo } from "../../api/types";
import { cn, isImeComposing, SegmentedControl, SelectMenu } from "../../components/ui";
import { TRANSLATIONS, type Locale } from "../../i18n/translations";
import type { AgentPermissionMode } from "../../stores/useInspectorStore";
import { ExecutionLocationMenu } from "../agents/ExecutionLocationMenu";

type CopilotMode = "architect" | "code";
type ExecutionLocation = "direct" | "worktree";

export function getStarterActions(locale: Locale) {
  return locale === "zh"
    ? [
        {
          label: "梳理架构与补全开源参照",
          prompt:
            "请梳理当前画布的系统架构，检索成熟的开源参照项目并挂载到对应模块，标注核心依赖关系。",
        },
        {
          label: "检查边界约束与代码漂移",
          prompt:
            "请运行画布体检，检查是否存在未闭合的约束、反例或源码漂移，并给出具体修复建议。",
        },
        {
          label: "细化模块并生成交互原型",
          prompt:
            "请先用选项卡片和我确认要优先细化的模块与目标平台，再生成交互原型挂载到画布上。",
        },
      ]
    : [
        {
          label: "Map architecture & open-source refs",
          prompt:
            "Audit the architecture on this canvas, find mature open-source references, and mount them onto relevant modules.",
        },
        {
          label: "Audit caveats & code drift",
          prompt:
            "Run canvas lint, check undisclosed constraints or stale code_ref drift, and recommend targeted fixes.",
        },
        {
          label: "Design UI mockup & attach",
          prompt:
            "Ask me via option cards which module & platform to prioritize, then attach an interactive HTML prototype onto the canvas.",
        },
      ];
}

export function AgentRunComposer({
  locale,
  gitBound,
  isCode,
  hasInteractiveSlot,
  agentRunning,
  agentPrompt,
  promptLabel,
  canRun,
  copilotMode,
  codingAgents,
  selectedCodingAgent,
  location,
  codingPermission,
  supportedPermissions,
  onPromptChange,
  onSelectCodingAgent,
  onCopilotModeChange,
  onLocationChange,
  onPermissionChange,
  onRun,
  onCancel,
}: {
  locale: Locale;
  gitBound: boolean;
  isCode: boolean;
  hasInteractiveSlot: boolean;
  agentRunning: boolean;
  agentPrompt: string;
  promptLabel: string;
  canRun: boolean;
  copilotMode: CopilotMode;
  codingAgents: CodingAgentInfo[];
  selectedCodingAgent: CodingAgentId;
  location: ExecutionLocation;
  codingPermission: AgentPermissionMode;
  supportedPermissions: AgentPermissionMode[];
  onPromptChange: (value: string) => void;
  onSelectCodingAgent: (id: CodingAgentId) => void;
  onCopilotModeChange: (mode: CopilotMode) => void;
  onLocationChange: (loc: ExecutionLocation) => void;
  onPermissionChange: (mode: AgentPermissionMode) => void;
  onRun: () => void;
  onCancel?: () => void;
}) {
  const zh = locale === "zh";
  const t = TRANSLATIONS[locale];

  const permissionOptions = useMemo(
    () => [
      {
        value: "read-only" as AgentPermissionMode,
        label: zh ? "只读" : "Read-only",
        icon: <Lock size={12} aria-hidden="true" />,
      },
      {
        value: "ask" as AgentPermissionMode,
        label: zh ? "审批" : "Ask",
        icon: <Shield size={12} className="text-accent-link" aria-hidden="true" />,
      },
      {
        value: "auto" as AgentPermissionMode,
        label: zh ? "自动" : "Auto",
        icon: <Zap size={12} className="text-question-ink" aria-hidden="true" />,
      },
    ],
    [zh]
  );

  return (
    <div
      className={cn(
        "shrink-0 border-t border-border-subtle bg-surface",
        hasInteractiveSlot ? "px-3.5 py-2" : "p-3.5"
      )}
    >
      <div
        className={cn(
          "rounded-md border border-border-default bg-surface-subtle transition-colors focus-within:border-accent-primary focus-within:bg-surface",
          hasInteractiveSlot ? "p-2" : "p-2.5"
        )}
      >
        <label htmlFor="agent-prompt-input" className="sr-only">
          {promptLabel}
        </label>
        <textarea
          id="agent-prompt-input"
          rows={hasInteractiveSlot ? 1 : 2}
          value={agentPrompt}
          onChange={(e) => onPromptChange(e.target.value)}
          placeholder={
            isCode
              ? zh
                ? "描述要实现或修复的内容…"
                : "Describe what to implement or fix…"
              : zh
                ? "输入指令，⌘Enter 发送..."
                : "Ask Agent, ⌘Enter to send..."
          }
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.defaultPrevented && !isImeComposing(e)) {
              if (agentRunning && onCancel) {
                e.preventDefault();
                e.stopPropagation();
                onCancel();
              } else {
                e.currentTarget.blur();
              }
              return;
            }
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !isImeComposing(e) && canRun) {
              e.preventDefault();
              onRun();
            }
          }}
          className={cn(
            "w-full max-h-40 resize-none overflow-y-auto border-none bg-transparent text-[14px] leading-relaxed text-ink-primary placeholder:text-ink-placeholder focus:outline-none [field-sizing:content]",
            hasInteractiveSlot ? "min-h-[1.75rem]" : "min-h-[2.75rem]"
          )}
        />

        {!isCode && !hasInteractiveSlot && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-ink-secondary">
            <SelectMenu
              ariaLabel={zh ? "分析 Agent" : "Analysis agent"}
              placement="top"
              size="xs"
              value={selectedCodingAgent}
              onSelect={onSelectCodingAgent}
              options={codingAgents.map((a) => ({
                value: a.id,
                label: a.name,
                disabled:
                  agentRunning || !a.available || !a.supported_permissions.includes("read-only"),
              }))}
            />
            <span>{zh ? "只读分析" : "Read-only analysis"}</span>
          </div>
        )}

        <div className="mt-2 flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
          <fieldset
            disabled={agentRunning}
            className="m-0 flex min-w-0 flex-wrap items-center gap-1.5 border-0 p-0"
          >
            {gitBound && (
              <SegmentedControl
                ariaLabel={zh ? "Copilot 模式" : "Copilot mode"}
                value={copilotMode}
                onChange={onCopilotModeChange}
                size="xs"
                options={[
                  { value: "architect", label: zh ? "架构" : "Architect" },
                  { value: "code", label: zh ? "编码" : "Code" },
                ]}
              />
            )}
            {isCode && (
              <ExecutionLocationMenu value={location} onSelect={onLocationChange} />
            )}
            {isCode && (
              <SelectMenu
                ariaLabel={zh ? "权限模式" : "Safety mode"}
                value={codingPermission}
                options={permissionOptions.map((option) => ({
                  ...option,
                  disabled: !supportedPermissions.includes(option.value),
                }))}
                onSelect={onPermissionChange}
                placement="top"
                align="end"
                size="xs"
                variant="subtle"
              />
            )}
          </fieldset>

          {agentRunning ? (
            <button
              type="button"
              aria-label={zh ? "停止运行" : "Stop run"}
              title={zh ? "停止运行 (Esc)" : "Stop run (Esc)"}
              disabled={!onCancel}
              onClick={() => onCancel?.()}
              className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-danger-border bg-danger-bg text-danger-ink transition-colors hover:border-danger-ink cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <Square size={12} fill="currentColor" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              aria-label={t.runAgentBtn}
              disabled={!canRun}
              onClick={onRun}
              className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-primary text-accent-primary-ink transition-colors hover:bg-accent-primary-hover cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <ArrowUp size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
