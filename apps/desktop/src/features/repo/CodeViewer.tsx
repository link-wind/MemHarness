import { memo, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import type { RepoFile } from "../../api/types";
import { Button, SelectMenu, cn } from "../../components/ui";
import { isCanvasReadOnly, useCanvasStore } from "../../stores/useCanvasStore";
import { useRepoStore } from "../../stores/useRepoStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { loadHighlight, type Highlight, type Token } from "../inspector/codeHighlight";

export { GitDiffViewer } from "./GitDiffViewer";

const MAX_HIGHLIGHT_LINES = 1500;

const EXT_TO_LANG: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  py: "python",
  rs: "rust",
  json: "json",
  css: "css",
  html: "html",
  htm: "html",
  md: "markdown",
  markdown: "markdown",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  sql: "sql",
  go: "go",
  diff: "diff",
  patch: "diff",
};

export function languageForPath(path: string): string | undefined {
  const dot = path.lastIndexOf(".");
  if (dot < 0 || dot === path.length - 1) return undefined;
  const ext = path.slice(dot + 1).toLowerCase();
  return EXT_TO_LANG[ext];
}

const HighlightedCodeLine = memo(function HighlightedCodeLine({
  tokens,
}: {
  tokens: Token[];
}) {
  return (
    <>
      {tokens.map((token, i) => (
        <span key={i} style={token.color ? { color: token.color } : undefined}>
          {token.content}
        </span>
      ))}
    </>
  );
});

export function CodeViewer({ file }: { file: RepoFile }) {
  const { selection, selectLine, attach, checkoutId } = useRepoStore(
    useShallow((s) => ({
      selection: s.selection,
      selectLine: s.selectLine,
      attach: s.attach,
      checkoutId: s.checkoutId,
    }))
  );
  const selected = useCanvasStore((s) => s.selectedNodeId);
  const nodes = useCanvasStore((s) => s.detail?.nodes)?.filter((n) => n.status === "active") ?? [];
  const readOnly = useCanvasStore(isCanvasReadOnly);
  const zh = useWorkspaceStore((s) => s.locale === "zh");
  const [target, setTarget] = useState(selected);
  const [saving, setSaving] = useState(false);
  const [scroll, setScroll] = useState(0);
  const [highlightState, setHighlightState] = useState<{
    lang: string;
    fn: Highlight;
  } | null>(null);

  const normalized = useMemo(
    () => file.content.replace(/\r?\n$/, "").replace(/\r\n?/g, "\n"),
    [file.content]
  );
  const lines = useMemo(() => normalized.split("\n"), [normalized]);
  const lang = useMemo(() => languageForPath(file.path), [file.path]);
  const shouldHighlight = Boolean(lang && lines.length <= MAX_HIGHLIGHT_LINES);

  useEffect(() => {
    if (!shouldHighlight || !lang) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Defer applying tokens past the current paint/microtask so initial file
    // lines always render immediately and tab switches stay snappy.
    void loadHighlight(lang)
      .then((fn) => {
        if (!active || !fn) return;
        timer = setTimeout(() => {
          if (active) setHighlightState({ lang, fn });
        }, 0);
      })
      .catch(() => {
        /* Keep plain monospace source when Shiki fails to load. */
      });
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [lang, shouldHighlight]);

  const tokenLines = useMemo(() => {
    if (!shouldHighlight || !lang || highlightState?.lang !== lang) return null;
    try {
      return highlightState.fn(normalized);
    } catch {
      return null;
    }
  }, [shouldHighlight, lang, highlightState, normalized]);

  const first = Math.max(0, Math.floor(scroll / 22) - 40);
  const id = nodes.find((n) => n.id === target)?.id;
  const start = selection && Math.min(...selection);
  const end = selection && Math.max(...selection);

  return (
    <div className="mc-code-block flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2 text-xs text-ink-secondary">
        <span className="mr-auto">
          {start
            ? `L${start}–L${end}`
            : zh
              ? "点击行号，按住 Shift 扩选"
              : "Select a line, Shift-click to extend"}
        </span>
        {!checkoutId && (
          <>
            <SelectMenu
              ariaLabel={zh ? "目标节点" : "Target node"}
              placeholder={zh ? "选择节点" : "Choose node"}
              value={id}
              onSelect={setTarget}
              options={nodes.map((n) => ({ value: n.id, label: n.title }))}
              size="xs"
              className="max-w-48"
            />
            <Button
              size="xs"
              variant="primary"
              disabled={!id || !selection || readOnly || saving}
              onClick={() => {
                if (id) {
                  setSaving(true);
                  void attach(id).finally(() => setSaving(false));
                }
              }}
            >
              {zh ? "挂载选中行" : "Attach lines"}
            </Button>
          </>
        )}
      </div>
      <div
        className="min-h-0 flex-1 overflow-auto py-2 font-mono text-xs text-ink-primary"
        onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
      >
        <div
          className="w-max min-w-full"
          style={{ height: lines.length * 22, paddingTop: first * 22 }}
        >
          {lines.slice(first, first + 240).map((text, index) => {
            const lineIndex = first + index;
            const line = lineIndex + 1;
            const active = !!start && !!end && line >= start && line <= end;
            const tokens = tokenLines?.[lineIndex];
            return (
              <div
                key={line}
                onClick={(e) => selectLine(line, e.shiftKey)}
                className={cn(
                  "flex h-[22px] items-center whitespace-pre pr-4 hover:bg-surface-muted",
                  active && "bg-surface-active"
                )}
              >
                <button
                  className="mr-4 w-14 shrink-0 select-none border-r border-border-subtle pr-3 text-right text-ink-muted"
                  aria-label={zh ? `第 ${line} 行` : `Line ${line}`}
                  aria-pressed={active}
                >
                  {line}
                </button>
                <code className="mc-code-line">
                  {tokens ? <HighlightedCodeLine tokens={tokens} /> : text}
                </code>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
