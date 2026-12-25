import {
  Check,
  ChevronRight,
  FolderOpen,
  Languages,
  Map as MapIcon,
  Moon,
  PanelLeft,
  PanelRight,
  Search,
  Sun,
  WifiOff,
} from "lucide-react";

import { TRANSLATIONS } from "../i18n/translations";
import { isMacTauri } from "../platform/bridge";
import { SwitchCancelledError } from "../runtime/switchGuard";
import { useCanvasStore } from "../stores/useCanvasStore";
import { useModalStore } from "../stores/useModalStore";
import { useWorkspaceStore } from "../stores/useWorkspaceStore";
import { buildCanvasHierarchyTree } from "./canvasHierarchy";
import { CanvasUtilities } from "./CanvasUtilities";
import {
  cn,
  IconButton,
  resolveTheme,
  runCanvasViewTransition,
  SelectMenu,
  type SelectMenuOption,
} from "./ui";

export { CanvasUtilities };

export function TopBar() {
  const locale = useWorkspaceStore((s) => s.locale);
  const connectionState = useWorkspaceStore((s) => s.connectionState);
  const workspace = useWorkspaceStore((s) => s.workspace);
  const wsConnected = useWorkspaceStore((s) => s.wsConnected);
  const leftSidebarOpen = useWorkspaceStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen);
  const showMiniMap = useWorkspaceStore((s) => s.showMiniMap);
  const toggleLeftSidebar = useWorkspaceStore((s) => s.toggleLeftSidebar);
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar);
  const toggleMiniMap = useWorkspaceStore((s) => s.toggleMiniMap);
  const toggleLocale = useWorkspaceStore((s) => s.toggleLocale);
  const themePreference = useWorkspaceStore((s) => s.themePreference);
  const systemTheme = useWorkspaceStore((s) => s.systemTheme);
  const toggleThemeQuick = useWorkspaceStore((s) => s.toggleThemeQuick);
  const resolvedTheme = resolveTheme(themePreference, systemTheme);
  const openWorkspaceDir = useWorkspaceStore((s) => s.openWorkspaceDir);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const detail = useCanvasStore((s) => s.detail);
  const breadcrumbs = useCanvasStore((s) => s.breadcrumbs);
  const selectCanvas = useCanvasStore((s) => s.selectCanvas);
  const navigateBreadcrumb = useCanvasStore((s) => s.navigateBreadcrumb);

  const openCommandPalette = useModalStore((s) => s.openCommandPalette);
  const canvasPage = useWorkspaceStore((s) => s.activePage === "canvas");
  const openWorkspaceModal = useModalStore((s) => s.openWorkspaceModal);
  const t = TRANSLATIONS[locale];

  const knownWorkspaces = workspace?.known_workspaces ?? [];
  const workspaceMenuOptions: Array<SelectMenuOption<string>> = [
    ...knownWorkspaces.map((wsItem) => {
      const isCur = wsItem.workspace_dir === workspace?.workspace_dir;
      return {
        value: `ws:${wsItem.workspace_dir}`,
        label: wsItem.name,
        description: isCur
          ? locale === "zh"
            ? "当前工作区"
            : "Current workspace"
          : wsItem.workspace_dir,
        icon: isCur ? (
          <Check size={13} className="text-accent-link" aria-hidden="true" />
        ) : (
          <FolderOpen size={13} aria-hidden="true" />
        ),
      };
    }),
    {
      value: "open_project",
      label: locale === "zh" ? "打开项目…" : "Open Project…",
      icon: <FolderOpen size={13} aria-hidden="true" />,
      dividerBefore: knownWorkspaces.length > 0,
    },
    {
      value: "toggle_minimap",
      label: showMiniMap
        ? locale === "zh"
          ? "隐藏小地图"
          : "Hide MiniMap"
        : locale === "zh"
          ? "显示小地图"
          : "Show MiniMap",
      icon: <MapIcon size={13} aria-hidden="true" />,
      dividerBefore: true,
    },
    {
      value: "toggle_locale",
      label: locale === "zh" ? "Switch to English" : "切换为中文",
      icon: <Languages size={13} aria-hidden="true" />,
    },
  ];

  const handleWorkspaceAction = (action: string) => {
    if (action.startsWith("ws:")) {
      const targetDir = action.slice(3);
      if (targetDir && targetDir !== workspace?.workspace_dir) {
        void openWorkspaceDir(targetDir)
          .then((canvases) => {
            const edges = useWorkspaceStore.getState().workspace?.hierarchy_edges ?? [];
            return selectCanvas(buildCanvasHierarchyTree(canvases, edges)[0]?.canvas.id ?? canvases[0]?.id ?? null);
          })
          .catch((err) => { if (!(err instanceof SwitchCancelledError)) pushToast(err instanceof Error ? err.message : String(err), "error"); });
      }
    } else if (action === "open_project") openWorkspaceModal();
    else if (action === "toggle_minimap") toggleMiniMap();
    else if (action === "toggle_locale") toggleLocale();
  };

  const macOverlay = isMacTauri();

  return (
    <header
      data-tauri-drag-region={macOverlay ? "" : undefined}
      className={cn(
        "flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-surface pr-3",
        macOverlay ? "pl-[76px]" : "pl-3"
      )}
    >
      {/* Left: sidebar toggle + workspace menu + interactive drill-down breadcrumbs */}
      <div className="flex min-w-0 items-center gap-1.5">
        {canvasPage && (
          <IconButton
            aria-label={locale === "zh" ? "切换左侧边栏" : "Toggle left sidebar"}
            size="sm"
            active={leftSidebarOpen}
            onClick={toggleLeftSidebar}
          >
            <PanelLeft size={16} aria-hidden="true" />
          </IconButton>
        )}

        <SelectMenu
          ariaLabel={locale === "zh" ? "工作区菜单" : "Workspace menu"}
          options={workspaceMenuOptions}
          onSelect={handleWorkspaceAction}
          showCheckmark={false}
          variant="ghost"
          size="sm"
          className="px-2 text-ink-primary"
          menuClassName="w-64"
          triggerLabel={
            <span className="inline-flex min-w-0 items-center gap-2" title={workspace?.workspace_dir}>
              <img
                src="/favicon.png"
                alt=""
                aria-hidden="true"
                className="h-6 w-6 shrink-0 rounded-[6px]"
              />
              <span className="hidden text-xs font-medium text-ink-muted sm:inline">
                MemHarness
              </span>
              <span className="max-w-[160px] truncate rounded-sm border border-border-subtle bg-surface-subtle px-2 py-0.5 text-xs font-semibold text-ink-primary">
                {workspace?.name ?? "default_workspace"}
              </span>
            </span>
          }
        />

        {canvasPage && detail && (
          <nav
            data-tauri-drag-region={macOverlay ? "" : undefined}
            aria-label={locale === "zh" ? "画布层级导航" : "Canvas breadcrumb"}
            className="flex min-w-0 items-center gap-1"
          >
            <ChevronRight size={14} className="shrink-0 text-icon-muted" aria-hidden="true" />
            {breadcrumbs.map((crumb) => (
              <span key={crumb.id} className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void runCanvasViewTransition("out", () => navigateBreadcrumb(crumb.id))}
                  className="max-w-[180px] truncate rounded-sm px-2 py-1 text-[13.5px] font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
                >
                  {crumb.title}
                </button>
                <ChevronRight size={14} className="shrink-0 text-icon-muted" aria-hidden="true" />
              </span>
            ))}
            <span
              data-tauri-drag-region={macOverlay ? "" : undefined}
              aria-current="page"
              className="truncate px-1 text-[13.5px] font-semibold text-ink-primary"
            >
              {detail.canvas.title}
            </span>
          </nav>
        )}
      </div>

      {/* Right: full lint diagnostics, Command Palette, right panel toggle */}
      <div className="flex shrink-0 items-center gap-2">
        <CanvasUtilities />
        {connectionState === "ready" && !wsConnected && (
          <span
            className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-danger-border bg-danger-bg px-2.5 text-[13px] font-medium text-danger-ink"
            title={t.wsOffline}
          >
            <WifiOff size={14} aria-hidden="true" />
            <span>{t.wsOffline}</span>
          </span>
        )}

        <button
          type="button"
          onClick={openCommandPalette}
          aria-label={t.commandPaletteHint}
          className="inline-flex h-8 items-center gap-2 rounded-sm border border-border-subtle bg-surface-subtle px-3 text-[13px] text-ink-muted transition-colors hover:border-border-default hover:text-ink-primary cursor-pointer"
        >
          <Search size={14} aria-hidden="true" />
          <kbd className="font-mono text-xs text-ink-muted">⌘K</kbd>
        </button>

        <IconButton
          aria-label={
            resolvedTheme === "dark"
              ? locale === "zh"
                ? "切换到浅色外观"
                : "Switch to light theme"
              : locale === "zh"
                ? "切换到深色外观"
                : "Switch to dark theme"
          }
          title={
            resolvedTheme === "dark"
              ? locale === "zh"
                ? "切换到浅色外观"
                : "Switch to light theme"
              : locale === "zh"
                ? "切换到深色外观"
                : "Switch to dark theme"
          }
          size="sm"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            toggleThemeQuick({
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            });
          }}
        >
          {resolvedTheme === "dark" ? (
            <Sun size={15} aria-hidden="true" />
          ) : (
            <Moon size={15} aria-hidden="true" />
          )}
        </IconButton>

        {canvasPage && (
          <IconButton
            aria-label={locale === "zh" ? "切换右侧面板" : "Toggle right panel"}
            size="sm"
            active={rightSidebarOpen}
            onClick={toggleRightSidebar}
          >
            <PanelRight size={16} aria-hidden="true" />
          </IconButton>
        )}
      </div>
    </header>
  );
}
