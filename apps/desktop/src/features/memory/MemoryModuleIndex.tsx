import { RefreshCw, Sparkles } from "lucide-react";

import type { ModuleIndexResponse } from "../../api/types";
import { Button } from "../../components/ui";

export interface MemoryModuleIndexProps {
  zh: boolean;
  index: ModuleIndexResponse | null;
  busy: boolean;
  selectedIds: string[];
  linked: boolean;
  onRefreshStatic: () => void;
  onToggleSelect: (id: string, checked: boolean) => void;
  onFocusNode: (id: string) => void;
  onDraftFromModules?: (nodeIds: string[]) => void;
  onOpenTask?: (taskId: string) => void;
  onOpenCompare: (nodeId: string, snapshotVersion: number) => void;
  onClose?: () => void;
}

export function MemoryModuleIndex({
  zh,
  index,
  busy,
  selectedIds,
  linked,
  onRefreshStatic,
  onToggleSelect,
  onFocusNode,
  onDraftFromModules,
  onOpenTask,
  onOpenCompare,
  onClose,
}: MemoryModuleIndexProps) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const provenanceLabel = (p: string) =>
    p === "code_analysis"
      ? t("代码分析", "Code analysis")
      : p === "model_inferred"
        ? t("模型推断", "Inferred")
        : t("人工决策", "Human decision");

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" disabled={busy} onClick={onRefreshStatic}>
          <RefreshCw size={12} /> {t("增量刷新结构", "Incremental refresh")}
        </Button>
        {selectedIds.length > 0 && onDraftFromModules && (
          <Button
            size="xs"
            variant="primary"
            onClick={() => { onClose?.(); onDraftFromModules(selectedIds); }}
          >
            <Sparkles size={12} /> {t(`从 ${selectedIds.length} 个模块发起草案`, `Draft from ${selectedIds.length}`)}
          </Button>
        )}
      </div>
      {!!index?.missing_info.length && (
        <p className="text-ink-muted">
          {index.missing_info.map((reason) => reason === "no_repo_bound"
            ? t("项目未绑定代码仓库，显示已有画布记录。", "No repository linked. Showing existing nodes.")
            : reason === "static_index_deferred" ? t("刷新结构以查看代码模块。", "Refresh to inspect code modules.") : reason).join(" ")}
        </p>
      )}
      <div className="space-y-2">
        {(index?.modules ?? []).map((m) => (
          <div key={m.id} className="rounded border border-border-subtle bg-surface p-2">
            <div className="flex items-center gap-1.5">
              <input
                type="checkbox"
                aria-label={m.title}
                checked={selectedIds.includes(m.id)}
                onChange={(e) => onToggleSelect(m.id, e.target.checked)}
              />
              <button
                type="button"
                className="truncate font-medium text-ink-primary hover:underline"
                onClick={() => { onFocusNode(m.id); if (linked) onClose?.(); }}
              >
                {m.title}
              </button>
              <span className="ml-auto rounded bg-surface-muted px-1.5 py-0.5 text-[10px]">
                {provenanceLabel(m.provenance)}
              </span>
            </div>
            {m.entrypoints.length > 0 && (
              <p className="mt-1 truncate font-mono text-[11px] text-ink-muted">
                {m.entrypoints.join(", ")}
              </p>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
              <span>{t(`依赖 ${m.dependencies.length}`, `Deps ${m.dependencies.length}`)}</span>
              <span>{t(`任务 ${m.linked_tasks.length}`, `Tasks ${m.linked_tasks.length}`)}</span>
              {onOpenTask && m.linked_tasks.map((lt) => (
                <button
                  key={lt.task_id}
                  type="button"
                  className="text-accent-link hover:underline"
                  onClick={() => { onClose?.(); onOpenTask(lt.task_id); }}
                >
                  #{lt.task_number}
                </button>
              ))}
              {index && index.latest_version > 0 && (
                <button
                  type="button"
                  className="text-accent-link hover:underline"
                  onClick={() => onOpenCompare(m.id, index.latest_version)}
                >
                  {t("对比历史版本", "Compare snapshot")}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {!!index?.inferred_candidates.length && (
        <div className="space-y-1 border-t border-border-subtle pt-2">
          <p className="font-medium text-ink-muted">
            {t("静态分析候选模块（未覆写人工决策）", "Static candidates (non-destructive)")}
          </p>
          {index.inferred_candidates.map((c) => (
            <div key={c.module_key} className="rounded border border-dashed border-border-default p-2">
              <strong>{c.title}</strong> · {c.file_count} {t("文件", "files")}
              <p className="truncate font-mono text-[11px] text-ink-muted">{c.entrypoints.join(", ")}</p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
