import { CheckCircle2, FlaskConical, XCircle } from "lucide-react";
import { useState } from "react";

import { Badge, cn } from "../../components/ui";
import { LongMemEvalRadar } from "./LongMemEvalRadar";
import { bi, EVAL_AXES } from "./temporalLabels";
import type { LongMemEvalBaseline, LongMemEvalReport } from "./temporalTypes";

interface LongMemEvalViewProps {
  zh: boolean;
  report: LongMemEvalReport;
}

export function LongMemEvalView({ zh, report }: LongMemEvalViewProps) {
  const [highlightedId, setHighlightedId] = useState<LongMemEvalBaseline["id"] | null>(null);
  const [selectedCaseId, setSelectedCaseId] = useState(report.cases[0]?.id ?? "");
  const bestScore = Math.max(...report.baselines.map((b) => b.overall_accuracy));
  const activeCase = report.cases.find((c) => c.id === selectedCaseId) ?? report.cases[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <FlaskConical size={15} className="text-module-ink" aria-hidden="true" />
          <span className="text-xs font-semibold text-ink-primary">{bi(report.dataset_label, zh)}</span>
        </div>
        <Badge tone={report.is_preview ? "warning" : "success"} pill>
          {report.is_preview
            ? (zh ? "Preview Benchmark Layout · 等待实跑数据" : "Preview Benchmark Layout · Offline Fallback")
            : (zh
                ? `Verified Official LongMemEval_S · ${report.total_questions || 500} 题实测`
                : `Verified Official LongMemEval_S · ${report.total_questions || 500} Questions`)}
        </Badge>
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[410px_minmax(0,1fr)]">
        <LongMemEvalRadar
          zh={zh}
          baselines={report.baselines}
          highlightedId={highlightedId}
          onHighlight={setHighlightedId}
        />

        <section className="flex flex-col gap-2.5 overflow-x-auto rounded-md border border-border-subtle bg-surface p-3.5">
          <h3 className="text-xs font-semibold text-ink-primary">
            {zh ? "四组基线指标横向对比" : "Baseline Metric Comparison"}
          </h3>
          <table className="w-full min-w-[520px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border-default text-[11px] text-ink-muted">
                <th className="py-2 pr-3 font-medium">{zh ? "方案" : "Baseline"}</th>
                <th className="py-2 px-2 font-medium text-right">
                  {report.eval_mode === "qa_end_to_end"
                    ? (zh ? "总准确率" : "Overall Acc")
                    : (zh ? "检索综合分" : "Retrieval Score")}
                </th>
                <th className="py-2 px-2 font-medium text-right">Recall@5</th>
                <th className="py-2 px-2 font-medium text-right">{zh ? "平均 Token" : "Avg Tokens"}</th>
                {EVAL_AXES.map((axis) => (
                  <th key={axis.key} className="py-2 px-1.5 font-medium text-right">{bi(axis.short, zh)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.baselines.map((b) => {
                const isBest = b.overall_accuracy === bestScore;
                // Older reports counted the entire haystack in avg_context_tokens.
                const contextTokens = b.id === "full_context" && b.window_tokens ? b.window_tokens : b.avg_context_tokens;
                return (
                  <tr
                    key={b.id}
                    onMouseEnter={() => setHighlightedId(b.id)}
                    onMouseLeave={() => setHighlightedId(null)}
                    className={cn(
                      "border-b border-border-subtle transition-colors",
                      isBest ? "bg-module-bg/45 font-semibold text-ink-primary" : "text-ink-secondary hover:bg-surface-subtle",
                    )}
                  >
                    <td className="py-2.5 pr-3 whitespace-nowrap">{bi(b.label, zh)}</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">{b.overall_accuracy.toFixed(1)}%</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">{b.recall_at_5.toFixed(1)}%</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">{contextTokens.toLocaleString()}</td>
                    {EVAL_AXES.map((axis) => (
                      <td key={axis.key} className="py-2.5 px-1.5 text-right font-mono tabular-nums">
                        {b.scores[axis.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-[11px] text-ink-muted">
            {report.is_preview
              ? (zh
                  ? "注：将鼠标悬停于表格行或图例可高亮对应雷达多边形。后端 /api/temporal/eval 在线时自动替换为实测数据。"
                  : "Hover rows or legend items to isolate a baseline on the radar chart. Live metrics replace this layout when /api/temporal/eval is reachable.")
              : (zh
                  ? `评测模式：${report.eval_mode ?? "retrieval_bitemporal"}（xiaowu0162/longmemeval-cleaned）。IE/TR=Recall@5，MS=All-Recall@5，KU=最新加权 NDCG@5，AB=拒答率；平均全量上下文约 ${(report.avg_full_haystack_tokens ?? 0).toLocaleString()} tok。`
                  : `Mode: ${report.eval_mode ?? "retrieval_bitemporal"} (xiaowu0162/longmemeval-cleaned). IE/TR=Recall@5, MS=All-Recall@5, KU=latest-weighted NDCG@5, AB=Abstention Accuracy; full haystack avg ${(report.avg_full_haystack_tokens ?? 0).toLocaleString()} tok.`)}
          </p>
        </section>
      </div>

      {activeCase && (
        <section className="flex flex-col gap-3 rounded-md border border-border-subtle bg-surface p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink-primary">
              {zh ? "典型用例对比器 (Flat RAG vs 双时态图谱)" : "Case Inspector (Flat RAG vs Bi-Temporal Graph)"}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {report.cases.map((item) => {
                const axisLabel = EVAL_AXES.find((a) => a.key === item.axis);
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={item.id === activeCase.id}
                    onClick={() => setSelectedCaseId(item.id)}
                    className={cn(
                      "rounded-sm border px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer",
                      item.id === activeCase.id
                        ? "border-module-border bg-module-bg text-module-ink"
                        : "border-border-subtle bg-surface-subtle text-ink-secondary hover:text-ink-primary",
                    )}
                  >
                    {axisLabel ? bi(axisLabel.label, zh) : item.axis}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-sm border border-border-subtle bg-surface-subtle p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
              <span className="font-mono">as_of={activeCase.as_of}</span>
              <span>{zh ? "标准答案" : "Ground truth"}: <strong className="text-ink-primary">{bi(activeCase.ground_truth, zh)}</strong></span>
            </div>
            <p className="mt-1.5 text-sm font-semibold text-ink-primary">{bi(activeCase.question, zh)}</p>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-2 rounded-sm border border-danger-border/70 bg-danger-bg p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-danger-ink">
                  <XCircle size={14} aria-hidden="true" />
                  Flat Vector RAG
                </span>
                <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">{activeCase.flat_rag_tokens} tok</span>
              </div>
              <p className="text-ink-primary">{bi(activeCase.flat_rag_answer, zh)}</p>
            </div>
            <div className="space-y-2 rounded-sm border border-success-border/70 bg-success-bg p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-success-ink">
                  <CheckCircle2 size={14} aria-hidden="true" />
                  MemHarness Bi-Temporal
                </span>
                <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">{activeCase.bitemporal_tokens} tok</span>
              </div>
              <p className="text-ink-primary">{bi(activeCase.bitemporal_answer, zh)}</p>
              {activeCase.cited_edge_ids.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {activeCase.cited_edge_ids.map((eid) => (
                    <Badge key={eid} tone="neutral">{eid}</Badge>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
