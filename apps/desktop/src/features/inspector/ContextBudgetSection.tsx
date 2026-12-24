import { Check, Copy, RefreshCw } from "lucide-react";
import { useState } from "react";

import type { CompiledContextResponse } from "../../api/types";
type CompileReport = NonNullable<CompiledContextResponse["report"]>;
import {
  Button,
  cn,
  Disclosure,
  Input,
  isImeComposing,
} from "../../components/ui";
import { AnimatedNumber } from "../../components/ui/AnimatedNumber";
import type { Locale } from "../../i18n/translations";
import {
  BUCKET_META,
  BUDGET_PRESETS,
  PLAIN_REASON_LABELS,
  stripCapsulePrefix,
} from "./contextBudgetMeta";

export { BUCKET_META, BUDGET_PRESETS, PLAIN_REASON_LABELS, stripCapsulePrefix };

export function ContextBudgetSummary({
  locale,
  activeResult,
  report,
  includedCount,
  omittedCount,
  totalEvaluated,
  hintCount,
  budgetTotal,
  onCopySuccess,
  onCopyError,
}: {
  locale: Locale;
  activeResult: CompiledContextResponse | null;
  report: CompileReport | null;
  includedCount: number;
  omittedCount: number;
  totalEvaluated: number;
  hintCount: number;
  budgetTotal: number;
  onCopySuccess: () => void;
  onCopyError: () => void;
}) {
  const zh = locale === "zh";
  const [copied, setCopied] = useState(false);

  const usedTokens = activeResult?.estimated_tokens ?? 0;
  const remainingTokens = Math.max(0, budgetTotal - usedTokens);
  const usagePct = budgetTotal > 0 ? Math.min(100, Math.round((usedTokens / budgetTotal) * 100)) : 0;

  const handleCopyPrompt = async () => {
    if (!activeResult?.text) return;
    try {
      await navigator.clipboard.writeText(activeResult.text);
      setCopied(true);
      onCopySuccess();
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onCopyError();
    }
  };

  return (
    <section
      aria-label={zh ? "发给 AI 的上下文概览" : "AI context summary"}
      className="space-y-2.5 rounded-md border border-border-subtle bg-surface-subtle p-3"
    >
      <p className="m-0 text-xs leading-relaxed text-ink-secondary">
        {zh
          ? "预览向 Agent 提问时会自动携带哪些画布内容：可点图钉固定必发节点，或一键复制给外部 AI。"
          : "See exactly which canvas nodes are sent to the AI. Pin essentials to keep them in context, or copy the brief for external tools."}
      </p>

      {activeResult && (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-ink-primary">
                {zh ? (
                  <>
                    已选入{" "}
                    <span className="font-mono text-artifact-ink">
                      <AnimatedNumber value={includedCount} />
                    </span>{" "}
                    / <AnimatedNumber value={totalEvaluated} /> 个节点发给 AI
                  </>
                ) : (
                  <>
                    <span className="font-mono text-artifact-ink">
                      <AnimatedNumber value={includedCount} />
                    </span>{" "}
                    / <AnimatedNumber value={totalEvaluated} /> nodes sent to AI
                  </>
                )}
              </div>
              <div className="mc-tabular mt-0.5 font-mono text-[11px] text-ink-muted">
                <strong className="text-ink-secondary">
                  <AnimatedNumber value={usedTokens} />
                </strong>{" "}
                / <AnimatedNumber value={budgetTotal} /> tok (
                <AnimatedNumber value={usagePct} suffix="%" />) ·{" "}
                {zh ? (
                  <>
                    余 <AnimatedNumber value={remainingTokens} />
                  </>
                ) : (
                  <>
                    <AnimatedNumber value={remainingTokens} /> free
                  </>
                )}
              </div>
            </div>
            <Button
              size="xs"
              variant="primary"
              onClick={() => void handleCopyPrompt()}
              disabled={!activeResult.text}
              className="shrink-0"
            >
              {copied ? (
                <Check size={12} aria-hidden="true" />
              ) : (
                <Copy size={12} aria-hidden="true" />
              )}
              <span>
                {copied ? (zh ? "已复制" : "Copied") : zh ? "复制给 AI" : "Copy for AI"}
              </span>
            </Button>
          </div>

          <div
            aria-label={zh ? "Token 预算分配" : "Token budget allocation"}
            role="region"
            className="flex h-2 w-full overflow-hidden rounded-full bg-surface-muted"
          >
            {(report?.buckets ?? []).map((b) => {
              if (b.tokens <= 0 || budgetTotal <= 0) return null;
              const widthPct = Math.max(1.5, (b.tokens / budgetTotal) * 100);
              const meta = BUCKET_META[b.bucket];
              return (
                <div
                  key={b.bucket}
                  className={cn("h-full transition-[width] duration-200", meta.barClass)}
                  style={{ width: `${widthPct}%` }}
                  title={`${meta[locale]}: ${b.tokens} tokens (${b.item_count})`}
                />
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-subtle pt-2 text-[11px] text-ink-secondary">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-[3px] border-[1.5px] border-artifact-accent bg-artifact-bg"
                aria-hidden="true"
              />
              <span>
                {zh ? `绿框 · 发给 AI (${includedCount})` : `Green · Sent (${includedCount})`}
              </span>
            </span>
            {hintCount > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-[3px] border-[1.5px] border-dashed border-capsule-accent bg-capsule-bg"
                  aria-hidden="true"
                />
                <span>
                  {zh ? `紫虚框 · 按需展开 (${hintCount})` : `Purple · Expandable (${hintCount})`}
                </span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-[3px] border border-dashed border-border-strong bg-surface-muted opacity-60"
                aria-hidden="true"
              />
              <span>
                {zh ? `变暗 · 已省略 (${omittedCount})` : `Dimmed · Omitted (${omittedCount})`}
              </span>
            </span>
          </div>
        </>
      )}
    </section>
  );
}

export function ContextQueryControls({
  locale,
  compileQuery,
  compileBudget,
  compileLoading,
  compileError,
  activeCanvasId,
  onQueryChange,
  onRunCompile,
  onPresetBudget,
}: {
  locale: Locale;
  compileQuery: string;
  compileBudget: number;
  compileLoading: boolean;
  compileError: string | null;
  activeCanvasId: string | null;
  onQueryChange: (value: string) => void;
  onRunCompile: (opts?: { useCache?: boolean }) => void;
  onPresetBudget: (preset: number) => void;
}) {
  const zh = locale === "zh";
  return (
    <section className="space-y-2 rounded-md border border-border-subtle bg-surface p-2.5">
      <div className="flex items-center gap-1.5">
        <Input
          fieldSize="sm"
          aria-label={zh ? "模拟提问筛选" : "Simulate a question"}
          value={compileQuery}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isImeComposing(e)) {
              e.preventDefault();
              onRunCompile({ useCache: true });
            }
          }}
          placeholder={
            zh
              ? "模拟你想问 AI 的问题，测试会选中哪些节点…"
              : "Simulate a question to test which nodes get picked…"
          }
          className="min-w-0 flex-1"
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={compileLoading || !activeCanvasId}
          onClick={() => onRunCompile({ useCache: false })}
          title={zh ? "按当前问题重新筛选节点" : "Refresh selection for this question"}
          className="shrink-0"
        >
          <RefreshCw
            size={13}
            className={cn(compileLoading && "animate-spin")}
            aria-hidden="true"
          />
          <span>{zh ? "筛选" : "Test"}</span>
        </Button>
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="shrink-0 font-medium text-ink-muted">
          {zh ? "字数上限" : "Budget"}
        </span>
        <div className="flex items-center gap-1">
          {BUDGET_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              onClick={() => onPresetBudget(preset.value)}
              className={cn(
                "rounded-sm border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors cursor-pointer",
                compileBudget === preset.value
                  ? "border-accent-link bg-module-bg text-accent-link"
                  : "border-border-subtle bg-surface-subtle text-ink-secondary hover:border-border-default hover:text-ink-primary"
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {compileError && (
        <p role="alert" className="m-0 text-xs text-danger-ink">
          {compileError}
        </p>
      )}
    </section>
  );
}

export function ContextBudgetBreakdownDisclosure({
  locale,
  report,
  compileBudget,
  compileLoading,
  onBudgetChange,
  onApplyBudget,
}: {
  locale: Locale;
  report: CompileReport | null;
  compileBudget: number;
  compileLoading: boolean;
  onBudgetChange: (value: number) => void;
  onApplyBudget: () => void;
}) {
  const zh = locale === "zh";
  return (
    <Disclosure
      className="rounded-md border border-border-subtle bg-surface-subtle px-2.5 py-2"
      summary={
        zh
          ? `预算分桶明细与自定义上限${report?.cache_hit ? " · 缓存命中" : ""}`
          : `Budget breakdown & custom limit${report?.cache_hit ? " · Cached" : ""}`
      }
      summaryClassName="text-xs font-medium text-ink-secondary hover:text-ink-primary"
      contentClassName="mt-2 space-y-2.5 border-t border-border-subtle pt-2"
    >
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-secondary">
        {(report?.buckets ?? [])
          .filter((b) => b.tokens > 0)
          .map((b) => {
            const meta = BUCKET_META[b.bucket];
            return (
              <span key={b.bucket} className="inline-flex items-center gap-1.5">
                <span className={cn("h-2 w-2 rounded-full", meta.dotClass)} />
                <span>{meta[locale]}</span>
                <span className="font-mono text-ink-muted">
                  <AnimatedNumber value={b.tokens} />
                </span>
              </span>
            );
          })}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-ink-muted">
          {zh ? "自定义 Token 上限" : "Custom token limit"}
        </span>
        <div className="flex items-center gap-1.5">
          <Input
            fieldSize="xs"
            type="number"
            min={200}
            max={32000}
            step={200}
            aria-label={zh ? "Token 预算" : "Token budget"}
            value={compileBudget}
            onChange={(e) => onBudgetChange(Number(e.target.value) || 1200)}
            className="w-20 shrink-0 font-mono text-right"
          />
          <Button
            size="xs"
            variant="secondary"
            disabled={compileLoading}
            onClick={onApplyBudget}
          >
            {zh ? "应用" : "Apply"}
          </Button>
        </div>
      </div>
    </Disclosure>
  );
}
