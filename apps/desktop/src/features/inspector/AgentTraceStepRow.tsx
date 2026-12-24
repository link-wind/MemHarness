import {
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Loader2,
  XCircle,
} from "lucide-react";

import type { AgentTraceToolCall } from "../../api/types";
import { cn } from "../../components/ui";
import type { Locale } from "../../i18n/translations";

export function describeToolCall(
  tc: AgentTraceToolCall,
  nodeTitleById: Map<string, string>,
  locale: Locale
): { label: string; detail: string } {
  const args = tc.args || {};
  const summary = tc.summary || {};

  switch (tc.name) {
    case "get_canvas_overview":
      return {
        label: locale === "zh" ? "读取画布全貌" : "Read canvas overview",
        detail: String(args.canvas_id ?? ""),
      };
    case "list_canvases":
      return { label: locale === "zh" ? "列举工作区画布" : "List canvases", detail: "" };
    case "inspect": {
      const ref = typeof args.node_ref === "string" ? args.node_ref : "";
      const bare = ref.includes(":") ? ref.split(":")[1] : ref;
      const target =
        (bare && nodeTitleById.get(bare)) ||
        (typeof args.capsule_id === "string" ? args.capsule_id : bare);
      return {
        label: args.capsule_id
          ? locale === "zh"
            ? "展开胶囊细节"
            : "Expand capsule"
          : locale === "zh"
            ? "读取节点详情"
            : "Inspect node",
        detail: target || "",
      };
    }
    case "search_github": {
      const q = String(args.query ?? "");
      const count = typeof summary.count === "number" ? summary.count : null;
      const suffix = summary.rate_limited
        ? locale === "zh"
          ? " · 限流降级"
          : " · rate limited"
        : count !== null
          ? locale === "zh"
            ? ` · ${count} 条`
            : ` · ${count} hits`
          : "";
      return {
        label: locale === "zh" ? "检索 GitHub" : "Search GitHub",
        detail: q ? `"${q}"${suffix}` : suffix,
      };
    }
    case "search_memory":
    case "search_corpus":
    case "search_arxiv": {
      const labelMap: Record<string, [string, string]> = {
        search_memory: ["检索记忆画布", "Search memory"],
        search_corpus: ["检索本地语料", "Search corpus"],
        search_arxiv: ["检索 arXiv", "Search arXiv"],
      };
      const [zh, en] = labelMap[tc.name] || [tc.name, tc.name];
      return {
        label: locale === "zh" ? zh : en,
        detail: args.query ? `"${String(args.query)}"` : "",
      };
    }
    case "mutate_graph": {
      const nCount = Array.isArray(args.upsert_nodes) ? args.upsert_nodes.length : 0;
      const eCount = Array.isArray(args.link_edges) ? args.link_edges.length : 0;
      const aCount = Array.isArray(args.archive_node_ids) ? args.archive_node_ids.length : 0;
      const parts: string[] = [];
      if (nCount) parts.push(locale === "zh" ? `${nCount} 节点` : `${nCount} nodes`);
      if (eCount) parts.push(locale === "zh" ? `${eCount} 连线` : `${eCount} edges`);
      if (aCount) parts.push(locale === "zh" ? `删除 ${aCount}` : `remove ${aCount}`);
      return {
        label: locale === "zh" ? "更新画布图谱" : "Mutate graph",
        detail: parts.join(" · "),
      };
    }
    case "attach_artifact": {
      const nid = String(args.node_id ?? "");
      const target = nodeTitleById.get(nid) || nid;
      return {
        label: locale === "zh" ? "挂载产物" : "Attach artifact",
        detail: `${String(args.filename || args.title || "")}${target ? ` → ${target}` : ""}`,
      };
    }
    case "ask_user": {
      const qs = Array.isArray(args.questions) ? args.questions.length : 1;
      return {
        label: locale === "zh" ? "向你确认选项" : "Ask user",
        detail: summary.skipped
          ? locale === "zh"
            ? "已跳过"
            : "Skipped"
          : locale === "zh"
            ? `${qs} 个问题`
            : `${qs} questions`,
      };
    }
    case "create_canvas":
      return {
        label: locale === "zh" ? "新建子画布" : "Create sub-canvas",
        detail: String(args.title ?? summary.title ?? ""),
      };
    case "pack_canvas":
      return {
        label: locale === "zh" ? "打包为胶囊" : "Pack into capsule",
        detail: String(summary.capsule_id ?? args.canvas_id ?? ""),
      };
    case "import_capsule":
      return {
        label: locale === "zh" ? "导入胶囊到画布" : "Import capsule",
        detail: String(args.capsule_id ?? ""),
      };
    case "list_repo_files":
      return {
        label: locale === "zh" ? "浏览仓库目录" : "List repo files",
        detail: String(args.subpath ?? summary.subpath ?? "."),
      };
    case "read_repo_file": {
      const path = String(args.path ?? summary.path ?? "");
      const start = args.line_start ?? summary.line_start;
      const end = args.line_end ?? summary.line_end;
      const range = start && end ? `:L${start}-L${end}` : "";
      return {
        label: locale === "zh" ? "读取仓库源码" : "Read repo file",
        detail: `${path}${range}`,
      };
    }
    case "search_repo_code":
      return {
        label: locale === "zh" ? "检索仓库代码" : "Search repo code",
        detail: String(args.query ?? ""),
      };
    case "sync_drift":
      return { label: locale === "zh" ? "检查代码漂移" : "Check code drift", detail: "" };
    case "remember_preference":
      return {
        label: locale === "zh" ? "记录工作区记忆" : "Save workspace memory",
        detail: String(args.category ?? ""),
      };
    case "compact_subcanvas":
      return {
        label: locale === "zh" ? "折叠为子画布" : "Compact sub-canvas",
        detail: String(args.subcanvas_title ?? ""),
      };
    case "lint_canvas":
      return { label: locale === "zh" ? "画布体检" : "Lint canvas", detail: "" };
    case "trace_impact":
      return { label: locale === "zh" ? "波及影响分析" : "Trace impact", detail: "" };
    default:
      return { label: tc.name, detail: "" };
  }
}

export function AgentTraceToolRow({
  callKey,
  toolCall: tc,
  nodeTitleById,
  locale,
  expanded,
  copied,
  onToggleExpand,
  onCopyArgs,
  onFocusTool,
}: {
  callKey: string;
  toolCall: AgentTraceToolCall;
  nodeTitleById: Map<string, string>;
  locale: Locale;
  expanded: boolean;
  copied: boolean;
  onToggleExpand: () => void;
  onCopyArgs: (serialized: string) => void;
  onFocusTool: (args: Record<string, unknown>, toolName: string) => void;
}) {
  const desc = describeToolCall(tc, nodeTitleById, locale);
  const isRunning = tc.status === "running";
  const serializedArgs = JSON.stringify(tc.args, null, 2);
  const isTruncated = serializedArgs.length > 1500;
  const durationLabel =
    typeof tc.duration_ms === "number"
      ? tc.duration_ms >= 1000
        ? `${(tc.duration_ms / 1000).toFixed(1)}s`
        : `${Math.round(tc.duration_ms)}ms`
      : "";

  return (
    <details
      className={cn(
        "mc-disclosure rounded-sm border bg-surface",
        !isRunning && !tc.ok ? "border-danger-border/70 bg-danger-bg/30" : "border-border-subtle"
      )}
    >
      <summary className="flex items-center gap-2 px-2.5 py-2 text-xs hover:bg-surface-subtle">
        <ChevronRight
          size={13}
          className="mc-chevron shrink-0 text-icon-muted"
          aria-hidden="true"
        />
        {isRunning ? (
          <Loader2
            size={13}
            className="shrink-0 animate-spin text-accent-link"
            aria-hidden="true"
          />
        ) : tc.ok ? (
          <CheckCircle2
            size={13}
            className="shrink-0 text-success-accent"
            aria-hidden="true"
          />
        ) : (
          <XCircle
            size={13}
            className="shrink-0 text-danger-ink"
            aria-hidden="true"
          />
        )}
        <span className="shrink-0 font-medium text-ink-primary">{desc.label}</span>
        {desc.detail && (
          <span className="min-w-0 flex-1 truncate text-ink-muted">{desc.detail}</span>
        )}
        {durationLabel && (
          <span className="mc-tabular ml-auto shrink-0 font-mono text-ink-muted">
            {durationLabel}
          </span>
        )}
      </summary>

      <div className="space-y-2 border-t border-border-subtle bg-surface-subtle p-2.5 text-xs">
        {tc.error && (
          <div className="rounded-sm border border-danger-border bg-danger-bg px-2 py-1.5 text-danger-ink">
            {tc.error}
          </div>
        )}
        <pre
          data-call-key={callKey}
          className="m-0 max-h-56 overflow-auto rounded-sm border border-border-subtle bg-surface p-2 font-mono text-[12px] leading-[18px] text-ink-secondary"
        >
          {isTruncated && !expanded ? `${serializedArgs.slice(0, 1500)}\n…` : serializedArgs}
        </pre>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isTruncated && (
              <button
                type="button"
                onClick={onToggleExpand}
                className="text-xs font-medium text-accent-link hover:underline cursor-pointer"
              >
                {expanded
                  ? locale === "zh"
                    ? "收起参数"
                    : "Collapse JSON"
                  : locale === "zh"
                    ? `展开完整参数 (${serializedArgs.length} 字符)`
                    : `Show full JSON (${serializedArgs.length} chars)`}
              </button>
            )}
            <button
              type="button"
              onClick={() => onCopyArgs(serializedArgs)}
              className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink-primary cursor-pointer"
            >
              {copied ? (
                <Check size={12} aria-hidden="true" />
              ) : (
                <Copy size={12} aria-hidden="true" />
              )}
              <span>
                {copied
                  ? locale === "zh"
                    ? "已复制"
                    : "Copied"
                  : locale === "zh"
                    ? "复制 JSON"
                    : "Copy JSON"}
              </span>
            </button>
          </div>
          {(typeof tc.args.node_id === "string" || typeof tc.args.capsule_id === "string") && (
            <button
              type="button"
              onClick={() => onFocusTool(tc.args, tc.name)}
              className="text-xs font-medium text-accent-link hover:underline cursor-pointer"
            >
              {locale === "zh" ? "在画布中定位 →" : "Locate on canvas →"}
            </button>
          )}
        </div>
      </div>
    </details>
  );
}
