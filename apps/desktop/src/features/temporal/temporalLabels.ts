import type { BadgeTone } from "../../components/ui";
import type {
  BilingualText,
  EntityKind,
  LongMemEvalAxis,
  LongMemEvalBaseline,
  ToolSource,
} from "./temporalTypes";

export function bi(text: BilingualText, zh: boolean): string {
  return zh ? text.zh : text.en;
}

export function formatShortDate(iso: string | null): string {
  if (!iso) return "—";
  return iso.slice(0, 10);
}

export function formatTimestamp(iso: string | null): string {
  if (!iso) return "—";
  return iso.replace("T", " ").replace("Z", " UTC").slice(0, 16);
}

export const TOOL_META: Record<ToolSource, { label: string; tone: BadgeTone; short: string }> = {
  claude_code: { label: "Claude Code", tone: "module", short: "CC" },
  codex: { label: "Codex CLI", tone: "artifact", short: "CX" },
  cursor: { label: "Cursor", tone: "capsule", short: "CU" },
  t3_code: { label: "T3 Code", tone: "evidence", short: "T3" },
  manual: { label: "Manual", tone: "neutral", short: "MN" },
};

export const ENTITY_META: Record<
  EntityKind,
  {
    label: BilingualText;
    tone: BadgeTone;
    fillVar: string;
    strokeVar: string;
    inkVar: string;
    badgeBgVar: string;
  }
> = {
  user: {
    label: { zh: "用户", en: "User" },
    tone: "reference",
    fillVar: "var(--color-reference-card)",
    strokeVar: "var(--color-reference-border)",
    inkVar: "var(--color-reference-ink)",
    badgeBgVar: "var(--color-reference-bg)",
  },
  project: {
    label: { zh: "项目", en: "Project" },
    tone: "capsule",
    fillVar: "var(--color-capsule-card)",
    strokeVar: "var(--color-capsule-border)",
    inkVar: "var(--color-capsule-ink)",
    badgeBgVar: "var(--color-capsule-bg)",
  },
  module: {
    label: { zh: "模块", en: "Module" },
    tone: "module",
    fillVar: "var(--color-module-card)",
    strokeVar: "var(--color-module-border)",
    inkVar: "var(--color-module-ink)",
    badgeBgVar: "var(--color-module-bg)",
  },
  decision: {
    label: { zh: "决策", en: "Decision" },
    tone: "decision",
    fillVar: "var(--color-decision-card)",
    strokeVar: "var(--color-decision-border)",
    inkVar: "var(--color-decision-ink)",
    badgeBgVar: "var(--color-decision-bg)",
  },
  tool: {
    label: { zh: "工具", en: "Tool" },
    tone: "evidence",
    fillVar: "var(--color-evidence-card)",
    strokeVar: "var(--color-evidence-border)",
    inkVar: "var(--color-evidence-ink)",
    badgeBgVar: "var(--color-evidence-bg)",
  },
};

export const EVAL_AXES: Array<{ key: LongMemEvalAxis; label: BilingualText; short: BilingualText }> = [
  { key: "info_extraction", label: { zh: "信息抽取", en: "Information Extraction" }, short: { zh: "抽取", en: "IE" } },
  { key: "multi_session", label: { zh: "跨会话推理", en: "Multi-Session" }, short: { zh: "跨会话", en: "MS" } },
  { key: "knowledge_updates", label: { zh: "知识更新", en: "Knowledge Updates" }, short: { zh: "更新", en: "KU" } },
  { key: "temporal_reasoning", label: { zh: "时序推理", en: "Temporal Reasoning" }, short: { zh: "时序", en: "TR" } },
  { key: "abstention", label: { zh: "拒答保护", en: "Abstention" }, short: { zh: "拒答", en: "AB" } },
];

export const BASELINE_STROKE: Record<LongMemEvalBaseline["id"], { stroke: string; fill: string; dash?: string }> = {
  full_context: { stroke: "var(--color-edge-default)", fill: "var(--color-edge-default)", dash: "4 3" },
  flat_vector: { stroke: "var(--color-danger-accent)", fill: "var(--color-danger-accent)", dash: "2 3" },
  bm25_vector: { stroke: "var(--color-warning-accent)", fill: "var(--color-warning-accent)" },
  memharness_bitemporal: { stroke: "var(--color-module-accent)", fill: "var(--color-module-accent)" },
};

export const RELATION_LABELS: Record<string, BilingualText> = {
  LIVES_IN: { zh: "居住于", en: "LIVES_IN" },
  WORKS_AT: { zh: "任职于", en: "WORKS_AT" },
  WORKS_ON: { zh: "参与", en: "WORKS_ON" },
  PREFERS: { zh: "偏好", en: "PREFERS" },
  REQUIRES: { zh: "需要", en: "REQUIRES" },
  RECORDED_NOTE: { zh: "记录笔记", en: "RECORDED_NOTE" },
  USES: { zh: "使用", en: "USES" },
  DECIDED: { zh: "决策", en: "DECIDED" },
  STORED_IN: { zh: "存储于", en: "STORED_IN" },
  LOCATED_IN: { zh: "位于", en: "LOCATED_IN" },
  CONNECTS_VIA: { zh: "接入方式", en: "CONNECTS_VIA" },
  EVALUATED_BY: { zh: "评测于", en: "EVALUATED_BY" },
  ENFORCES: { zh: "约束", en: "ENFORCES" },
  RETRIEVES_WITH: { zh: "检索策略", en: "RETRIEVES_WITH" },
  DEPENDS_ON: { zh: "依赖", en: "DEPENDS_ON" },
};
