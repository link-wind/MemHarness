import { ShieldAlert, Sparkles } from "lucide-react";

import type { CompositionFinding } from "../../api/types";
import { Badge, Button, cn } from "../../components/ui";
import type { Locale } from "../../i18n/translations";

export function ContextConflictsSection({
  locale,
  findings,
  mountedCapsuleCount,
  l3ReviewLoading,
  onRunReview,
  onHoverNode,
  onFocusNode,
}: {
  locale: Locale;
  findings: CompositionFinding[];
  mountedCapsuleCount: number;
  l3ReviewLoading: boolean;
  onRunReview: () => void;
  onHoverNode: (nodeId: string | null) => void;
  onFocusNode: (nodeId: string) => void;
}) {
  const zh = locale === "zh";
  if (findings.length === 0 && mountedCapsuleCount < 2) return null;

  return (
    <section
      className={cn(
        "space-y-2 rounded-md border p-2.5",
        findings.length > 0
          ? "border-danger-border bg-danger-bg/60"
          : "border-border-subtle bg-surface-subtle"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div
          className={cn(
            "flex items-center gap-1.5 text-xs font-semibold",
            findings.length > 0 ? "text-danger-ink" : "text-ink-primary"
          )}
        >
          <ShieldAlert size={13} aria-hidden="true" />
          <span>
            {findings.length > 0
              ? zh
                ? `发现 ${findings.length} 处跨胶囊冲突`
                : `${findings.length} Capsule Conflicts Found`
              : zh
                ? "多胶囊一致性检查"
                : "Multi-Capsule Conflict Check"}
          </span>
        </div>
        {mountedCapsuleCount >= 2 && (
          <Button
            size="xs"
            variant="secondary"
            disabled={l3ReviewLoading}
            onClick={onRunReview}
            title={
              zh
                ? "让 AI 深度比对多个子画布胶囊之间是否存在隐含的假设或约束冲突"
                : "Ask AI to review mounted capsules for hidden semantic conflicts"
            }
          >
            <Sparkles size={12} aria-hidden="true" />
            <span>
              {l3ReviewLoading
                ? zh
                  ? "检查中…"
                  : "Checking…"
                : zh
                  ? "AI 深度查冲突"
                  : "Check Hidden Conflicts"}
            </span>
          </Button>
        )}
      </div>

      {findings.length > 0 && (
        <ul className="m-0 list-none space-y-1.5 p-0">
          {findings.map((f, idx) => (
            <li
              key={`${f.tier}-${f.code}-${idx}`}
              onMouseEnter={() => {
                if (f.node_ids[0]) onHoverNode(f.node_ids[0]);
              }}
              onMouseLeave={() => onHoverNode(null)}
              className="rounded-sm border border-border-subtle bg-surface px-2.5 py-2 text-xs transition-colors hover:border-border-default"
            >
              <div className="mb-1 flex items-center justify-between gap-1.5">
                <Badge tone={f.severity === "error" ? "danger" : "warning"}>
                  {f.tier} · {f.code}
                </Badge>
                {f.node_ids[0] && (
                  <button
                    type="button"
                    onClick={() => onFocusNode(f.node_ids[0])}
                    className="text-[11px] font-medium text-accent-link hover:underline cursor-pointer"
                  >
                    {zh ? "定位节点 →" : "Focus →"}
                  </button>
                )}
              </div>
              <p className="m-0 leading-relaxed text-ink-secondary">{f.message}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
