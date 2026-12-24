import type { CompileBucketName } from "../../api/types";

export const BUDGET_PRESETS = [
  { value: 1200, label: "1.2k" },
  { value: 2400, label: "2.4k" },
  { value: 4800, label: "4.8k" },
  { value: 8000, label: "8k" },
] as const;

export const BUCKET_META: Record<
  CompileBucketName,
  { zh: string; en: string; barClass: string; dotClass: string }
> = {
  header_and_conflicts: {
    zh: "画布摘要与冲突",
    en: "Summary & Conflicts",
    barClass: "bg-ink-muted",
    dotClass: "bg-ink-muted",
  },
  pinned: {
    zh: "常驻重点",
    en: "Pinned",
    barClass: "bg-accent-link",
    dotClass: "bg-accent-link",
  },
  caveats_and_conflicts: {
    zh: "约束与反例",
    en: "Caveats",
    barClass: "bg-danger-accent",
    dotClass: "bg-danger-accent",
  },
  decisions_and_modules: {
    zh: "核心决策与模块",
    en: "Decisions & Modules",
    barClass: "bg-module-accent",
    dotClass: "bg-module-accent",
  },
  capsules: {
    zh: "子画布胶囊摘要",
    en: "Capsule Summaries",
    barClass: "bg-capsule-accent",
    dotClass: "bg-capsule-accent",
  },
  evidence_and_artifacts: {
    zh: "证据与产物",
    en: "Evidence & Artifacts",
    barClass: "bg-artifact-accent",
    dotClass: "bg-artifact-accent",
  },
  relations_and_hints: {
    zh: "连线关系与展开提示",
    en: "Relations & Hints",
    barClass: "bg-question-accent",
    dotClass: "bg-question-accent",
  },
};

export const PLAIN_REASON_LABELS: Record<string, { zh: string; en: string }> = {
  pinned_floor_protected: { zh: "已固定常驻，优先发送", en: "Pinned — always included" },
  caveat_floor_protected: { zh: "关键边界/冲突，强制保留", en: "Key caveat — always included" },
  decision_floor_protected: { zh: "核心决策与主干，优先保留", en: "Core decision/module priority" },
  capsule_floor_protected: { zh: "子画布摘要，自动保留", en: "Capsule summary preserved" },
  direct_small_graph: { zh: "当前画布较精简，全部发送", en: "Compact canvas — sent in full" },
  score_ranked_fill: { zh: "与当前提问高度相关", en: "Relevant to your question" },
  token_budget_exceeded: { zh: "超出预算暂未发送（点图钉可强制保留）", en: "Over budget — pin to keep" },
};

export function stripCapsulePrefix(title?: string): string {
  return (title ?? "").replace(/^\[Capsule\]\s*/i, "").trim();
}
