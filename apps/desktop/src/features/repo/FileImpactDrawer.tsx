import { useShallow } from "zustand/react/shallow";
import { Button } from "../../components/ui";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useModalStore } from "../../stores/useModalStore";
import { useRepoStore } from "../../stores/useRepoStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";

export function FileImpactDrawer() {
  const { path, file, files, git, lookupSymbols, symbols, trace, impact, openFile } = useRepoStore(
    useShallow((s) => ({
      path: s.path, file: s.file, files: s.files, git: s.git,
      lookupSymbols: s.lookupSymbols, symbols: s.symbols, trace: s.trace, impact: s.impact, openFile: s.openFile,
    })),
  );
  const { locale, focusCanvasNode } = useWorkspaceStore(
    useShallow((s) => ({ locale: s.locale, focusCanvasNode: s.focusCanvasNode })),
  );
  const zh = locale === "zh";
  const detail = useCanvasStore((s) => s.detail);
  const links = files.find((f) => f.path === path)?.nodes ?? file?.nodes ?? [];
  return (
    <aside
      aria-label={zh ? "文件影响" : "File impact"}
      className="w-60 shrink-0 space-y-4 overflow-auto border-l border-border-subtle bg-surface-subtle p-4 xl:w-72"
    >
      <h2 className="font-semibold">
        {zh ? "关联节点" : "Linked nodes"} · {links.length}
      </h2>
      {links.map((n) => (
        <div key={n.canvas_id + n.node_id} className="flex items-center justify-between gap-2">
          <button
            className="truncate text-accent-link hover:underline"
            title={n.title}
            onClick={() => focusCanvasNode(n.node_id, n.canvas_id)}
          >
            {n.title}
          </button>
          <Button size="xs" onClick={() => void trace(n.node_id)}>
            {zh ? "影响" : "Trace"}
          </Button>
        </div>
      ))}
      {impact && (
        <div className="space-y-1 text-xs">
          <h3>{zh ? "受影响节点" : "Affected nodes"} · {impact.affected_node_ids.length}</h3>
          {detail?.nodes.filter((n) => impact.affected_node_ids.includes(n.id)).map((n) => (
            <button key={n.id} className="block text-accent-link hover:underline"
              onClick={() => focusCanvasNode(n.id, n.canvas_id)}>{n.title}</button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2 border-t border-border-subtle pt-3">
        <Button size="xs" onClick={() => void lookupSymbols()}>
          {zh ? "符号与反向依赖" : "Symbols & importers"}
        </Button>
        {git?.is_git_repo && detail && (
          <Button
            size="xs"
            onClick={() => {
              const desk = useWorkspaceStore.getState();
              if (desk.activePage === "bots") desk.showDeskTool("canvas");
              useModalStore.getState().openDriftSyncPanel(detail.canvas.id);
            }}
          >
            {zh ? "同步漂移" : "Sync drift"}
          </Button>
        )}
      </div>
      {symbols && (
        <section className="space-y-2 text-xs">
          <h3>
            {zh ? "符号" : "Symbols"} · {symbols.matched_symbols.length}
          </h3>
          {symbols.matched_symbols.map((s) => (
            <p className="break-all font-mono" key={s.name + s.line_start}>
              {s.name} · L{s.line_start}
            </p>
          ))}
          <h3>{zh ? "反向依赖" : "Importers"}</h3>
          {[...new Set([...symbols.direct_importers, ...symbols.transitive_importers])].map((p) => (
            <button
              className="block break-all text-left text-accent-link hover:underline"
              key={p}
              onClick={() => void openFile(p)}
            >
              {p}
            </button>
          ))}
        </section>
      )}
    </aside>
  );
}
