import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useRef } from "react";

import type { CanvasLintFinding } from "../api/types";
import type { Locale } from "../i18n/translations";
import { Badge, cn, hasOpenModalOrMenu, isImeComposing } from "./ui";

const CRITICAL_LINT_CODES = new Set([
  "STALE_CODE_REF",
  "MISSING_CODE_REF",
  "DEPENDENCY_CYCLE",
  "DANGLING_EDGE",
  "STALE_CAPSULE_IMPORT",
  "UNREPORTED_CONTRADICTION",
  "DIAMOND_VERSION_SKEW",
  "CONSTRAINT_KEY_CONFLICT",
  "UNSATISFIED_ASSUMPTION",
  "SEMANTIC_CONTRACT_CONFLICT",
]);

const LINT_CODE_LABELS: Record<string, { zh: string; en: string }> = {
  STALE_CODE_REF: { zh: "源码指纹漂移", en: "Code drift" },
  MISSING_CODE_REF: { zh: "源码文件缺失", en: "Missing code file" },
  DEPENDENCY_CYCLE: { zh: "循环依赖", en: "Dependency cycle" },
  DANGLING_EDGE: { zh: "悬空连线", en: "Dangling edge" },
  STALE_CAPSULE_IMPORT: { zh: "胶囊版本过期", en: "Outdated capsule" },
  UNREPORTED_CONTRADICTION: { zh: "未披露冲突", en: "Unreported conflict" },
  DIAMOND_VERSION_SKEW: { zh: "菱形依赖版本冲突", en: "Diamond version skew" },
  CONSTRAINT_KEY_CONFLICT: { zh: "跨胶囊约束冲突", en: "Constraint conflict" },
  UNSATISFIED_ASSUMPTION: { zh: "前置假设未满足", en: "Unsatisfied assumption" },
  SEMANTIC_CONTRACT_CONFLICT: { zh: "语义契约冲突", en: "Semantic conflict" },
  DUPLICATE_EDGE: { zh: "重复连线", en: "Duplicate edge" },
  SELF_LOOP_EDGE: { zh: "自环连线", en: "Self-loop edge" },
  SEMANTIC_RELATION_MISMATCH: { zh: "关系类型建议", en: "Relation mismatch" },
  ISOLATED_NODE: { zh: "孤立节点", en: "Isolated node" },
  STALE_NODE_CITATION: { zh: "节点引用过期", en: "Stale citation" },
  OVERLOADED_MODULE: { zh: "模块信息偏密", en: "Dense module" },
  UNGROUNDED_EVIDENCE: { zh: "证据缺少出处", en: "Ungrounded evidence" },
  UNSUPPORTED_CLAIM: { zh: "主张缺少支撑", en: "Unsupported claim" },
  NO_CAVEAT_OR_COUNTEREVIDENCE: { zh: "缺少边界或反例", en: "Missing caveat" },
  CANVAS_NEEDS_COMPACT: { zh: "建议折叠为胶囊", en: "Consider compacting" },
  UNREPORTED_QUALIFIER: { zh: "未披露限定条件", en: "Unreported qualifier" },
  SUPERSEDED_NODE_EXPORTED: { zh: "导出了已替代节点", en: "Superseded export" },
};

export function isCriticalFinding(f: CanvasLintFinding): boolean {
  return f.severity === "error" || CRITICAL_LINT_CODES.has(f.code);
}

export function formatLintLabel(code: string, locale: Locale): string {
  return LINT_CODE_LABELS[code]?.[locale] ?? code;
}

export interface CanvasLintPopoverProps {
  locale: Locale;
  findings: CanvasLintFinding[];
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onHoverNode: (nodeId: string | null) => void;
  onFocusNode: (nodeId: string) => void;
}

export function CanvasLintPopover({
  locale,
  findings,
  open,
  onToggle,
  onClose,
  onHoverNode,
  onFocusNode,
}: CanvasLintPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const criticalFindings = findings.filter(isCriticalFinding);
  const hintFindings = findings.filter((f) => !isCriticalFinding(f));
  const warningFindings = findings.filter(
    (f) => f.severity === "warning" || f.severity === "error"
  );
  const badgeCount = findings.length > 99 ? "99+" : String(findings.length);
  const summaryLabel =
    locale === "zh"
      ? criticalFindings.length > 0
        ? `画布诊断：${criticalFindings.length} 项风险，${hintFindings.length} 条建议`
        : `画布诊断：${findings.length} 条结构建议`
      : criticalFindings.length > 0
        ? `Canvas diagnostics: ${criticalFindings.length} risks, ${hintFindings.length} hints`
        : `Canvas diagnostics: ${findings.length} hints`;

  useEffect(() => {
    if (!open) return;
    const onDocClick = (ev: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(ev.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        isImeComposing(event) ||
        hasOpenModalOrMenu()
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onClose();
      popoverRef.current?.querySelector("button")?.focus();
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose]);

  return (
    <div ref={popoverRef} className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-label={summaryLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={summaryLabel}
        className={cn(
          "relative inline-flex h-8 w-8 items-center justify-center rounded-sm border transition-colors cursor-pointer",
          open
            ? "border-border-strong bg-surface-muted text-ink-primary"
            : "border-border-subtle bg-surface-subtle text-ink-secondary hover:border-border-default hover:text-ink-primary"
        )}
      >
        {criticalFindings.length > 0 ? (
          <ShieldAlert size={15} className="text-danger-ink" aria-hidden="true" />
        ) : (
          <ShieldCheck size={15} aria-hidden="true" />
        )}
        <span
          aria-hidden="true"
          className={cn(
            "mc-tabular absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none text-accent-primary-ink ring-2 ring-surface",
            criticalFindings.length > 0
              ? "bg-danger-accent"
              : warningFindings.length > 0
                ? "bg-warning-accent"
                : "bg-ink-muted"
          )}
        >
          {badgeCount}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          data-mc-overlay="true"
          aria-label={locale === "zh" ? "画布结构与语义诊断" : "Canvas Diagnostics"}
          className="absolute right-0 top-10 z-40 w-[396px] max-w-[90vw] rounded-md border border-border-default bg-surface p-3 shadow-md"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
            <span className="text-[13px] font-semibold text-ink-primary">
              {locale === "zh" ? "画布诊断" : "Canvas Diagnostics"}
            </span>
            <div className="flex items-center gap-1.5">
              {criticalFindings.length > 0 && (
                <Badge tone="danger">
                  {locale === "zh"
                    ? `${criticalFindings.length} 风险`
                    : `${criticalFindings.length} risks`}
                </Badge>
              )}
              {hintFindings.length > 0 && (
                <Badge tone="neutral">
                  {locale === "zh"
                    ? `${hintFindings.length} 建议`
                    : `${hintFindings.length} hints`}
                </Badge>
              )}
            </div>
          </div>

          <div className="max-h-72 space-y-3 overflow-y-auto pr-0.5">
            {[
              {
                key: "critical",
                title: locale === "zh" ? "需关注风险" : "Action Required",
                items: criticalFindings,
              },
              {
                key: "hints",
                title: locale === "zh" ? "结构建议" : "Structure Hints",
                items: hintFindings,
              },
            ]
              .filter((group) => group.items.length > 0)
              .map((group) => (
                <div key={group.key} className="space-y-1.5">
                  {criticalFindings.length > 0 && hintFindings.length > 0 && (
                    <div className="px-0.5 text-[11px] font-semibold text-ink-muted">
                      {group.title}
                    </div>
                  )}
                  <ul className="m-0 list-none space-y-1.5 p-0">
                    {group.items.map((f, idx) => (
                      <li
                        key={`${f.code}-${f.node_id ?? idx}-${idx}`}
                        onMouseEnter={() => {
                          if (f.node_id) onHoverNode(f.node_id);
                        }}
                        onMouseLeave={() => {
                          if (f.node_id) onHoverNode(null);
                        }}
                        className="rounded-sm border border-border-subtle bg-surface-subtle p-2.5 text-xs transition-colors hover:border-border-default"
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <Badge
                            tone={
                              isCriticalFinding(f)
                                ? "danger"
                                : f.severity === "warning"
                                  ? "warning"
                                  : "neutral"
                            }
                            title={f.code}
                          >
                            {formatLintLabel(f.code, locale)}
                          </Badge>
                          {f.node_id && (
                            <button
                              type="button"
                              onClick={() => onFocusNode(f.node_id!)}
                              className="font-medium text-accent-link hover:underline cursor-pointer"
                            >
                              {locale === "zh" ? "定位节点 →" : "Focus →"}
                            </button>
                          )}
                        </div>
                        <p className="m-0 leading-relaxed text-ink-secondary">{f.message}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
