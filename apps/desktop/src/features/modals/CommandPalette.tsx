import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import type { WorkspaceTreeCanvas } from "../../api/types";
import { Badge, cn, Dialog, isImeComposing } from "../../components/ui";
import { TRANSLATIONS } from "../../i18n/translations";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { type PaletteItem, usePaletteItems } from "./usePaletteItems";

const CANVAS_ACTION_IDS = new Set([
  "act-new-node",
  "act-impact",
  "act-tab-agent",
  "act-ai-context",
  "act-tab-assets",
  "act-pack",
  "act-minimap",
  "act-exit-replay",
  "act-sync-drift",
]);

export function CommandPalette() {
  const open = useModalStore((s) => s.commandPaletteOpen);
  const close = useModalStore((s) => s.closeCommandPalette);
  const locale = useWorkspaceStore((s) => s.locale);
  const workspaceDir = useWorkspaceStore((s) => s.workspace?.workspace_dir);
  const client = useWorkspaceStore((s) => s.client);

  const t = TRANSLATIONS[locale];
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [treeCanvases, setTreeCanvases] = useState<WorkspaceTreeCanvas[]>([]);
  const [searchState, setSearchState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    inputRef.current?.focus();
    setTreeCanvases([]);
    setSearchState(client && workspaceDir ? "loading" : "ready");
    let current = true;
    if (client && workspaceDir) {
      void client
        .getWorkspaceTree(true)
        .then((tree) => {
          if (!current || tree.workspace.workspace_dir !== workspaceDir) return;
          setTreeCanvases(tree.canvases);
          setSearchState("ready");
        })
        .catch(() => {
          if (current) setSearchState("error");
        });
    }
    return () => {
      current = false;
    };
  }, [open, client, workspaceDir]);

  const items = usePaletteItems(treeCanvases);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 12);
    const terms = q.split(/\s+/);
    return items
      .filter((it) => {
        const text = `${it.label.toLowerCase()}\n${it.group.toLowerCase()}\n${it.searchText ?? ""}`;
        return terms.every((term) => text.includes(term));
      })
      .sort((a, b) => Number(b.label.toLowerCase().includes(q)) - Number(a.label.toLowerCase().includes(q)));
  }, [items, query]);

  const highlightedIndex = Math.min(activeIndex, filtered.length - 1);
  const activeOptionId = highlightedIndex >= 0 ? `cmdk-option-${highlightedIndex}` : undefined;

  useEffect(() => {
    if (open && activeOptionId) {
      document.getElementById(activeOptionId)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [open, activeOptionId]);

  const activate = (item: PaletteItem) => {
    close();
    if (item.id.startsWith("node-") || CANVAS_ACTION_IDS.has(item.id)) {
      useWorkspaceStore.getState().showDeskTool("canvas");
    }
    item.run();
  };

  return (
    <Dialog open={open} onClose={close} title={t.commandPaletteHint} size="sm">
      <div className="flex items-center gap-2 border-b border-border-subtle px-4 py-2.5">
        <Search size={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
        <label htmlFor="cmdk-search" className="sr-only">
          {t.commandPalettePlaceholder}
        </label>
        <input
          id="cmdk-search"
          ref={inputRef}
          autoFocus
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls="cmdk-results"
          aria-activedescendant={activeOptionId}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          placeholder={t.commandPalettePlaceholder}
          onKeyDown={(e) => {
            if (!filtered.length || isImeComposing(e)) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActiveIndex((highlightedIndex + step + filtered.length) % filtered.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              activate(filtered[highlightedIndex]);
            }
          }}
          className="w-full rounded-sm border-none bg-transparent text-[13.5px] text-ink-primary placeholder:text-ink-placeholder focus-visible:outline-2 focus-visible:outline-accent-link"
        />
      </div>

      <div id="cmdk-results" role="listbox" aria-label={t.commandPalettePlaceholder} className="max-h-72 overflow-y-auto p-1.5">
        {filtered.length === 0 ? (
          <p role="status" className="py-6 text-center text-xs text-ink-muted">
            {searchState === "loading"
              ? (locale === "zh" ? "正在加载项目节点…" : "Loading project nodes…")
              : searchState === "error"
                ? (locale === "zh" ? "无法读取其他画布，重新打开搜索可重试。" : "Could not load other canvases. Reopen search to retry.")
                : (locale === "zh" ? "没有匹配的结果" : "No matching results")}
          </p>
        ) : (
          filtered.map((item, index) => (
            <button
              id={`cmdk-option-${index}`}
              key={item.id}
              type="button"
              role="option"
              aria-selected={index === highlightedIndex}
              tabIndex={-1}
              onClick={() => activate(item)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-sm px-2.5 py-2 text-left text-xs transition-colors hover:bg-surface-muted cursor-pointer",
                index === highlightedIndex && "bg-surface-active"
              )}
            >
              <span className="truncate font-medium text-ink-primary">{item.label}</span>
              <Badge tone="neutral">{item.group}</Badge>
            </button>
          ))
        )}
      </div>
    </Dialog>
  );
}
