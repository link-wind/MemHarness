import { ChevronRight, FolderOpen, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { CodingAgentId } from "../../api/types";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import {
  Button,
  Dialog,
  hasOpenModalOrMenu,
  isImeComposing,
  SettingsGroup,
} from "../../components/ui";
import { useModalStore, type SettingsModalTab } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { ShortcutList } from "../modals/KeyboardShortcutsModal";
import { AgentAccounts } from "./AgentAccounts";
import { SettingsNavigation, settingsPanes } from "./SettingsNavigation";
import {
  BackupTab,
  cliIds,
  CodingTab,
  Feedback,
  GeneralPane,
  MemoryTab,
  type Translate,
} from "./SettingsPanes";
import { SettingsDirtyProvider, useSettingsDirtyState } from "./useSettingsDirty";
import "./settings.css";

const DiagnosticsPane = lazy(() =>
  import("./DiagnosticsPane").then((m) => ({ default: m.DiagnosticsPane })),
);

// hasOpenModalOrMenu() includes `.prefs-layout` itself so outer shortcuts stay
// paused while Settings is visible. Ignore `.prefs-layout` when checking whether
// a modal/dialog/menu is open *above* Settings.
function hasNestedOverlayOpen(): boolean {
  if (!hasOpenModalOrMenu()) return false;
  return Boolean(
    document.querySelector(
      "dialog[open], [role='dialog'][aria-modal='true'], [data-mc-modal='true'], .mc-popover-menu, [role='menu'][data-open], [role='listbox'][data-open], [data-slot='popover'][data-open]"
    )
  );
}

function Pane({ id, t, choose }: { id: SettingsModalTab; t: Translate; choose: (id: SettingsModalTab, target?: string) => void }) {
  const api = useWorkspaceStore(s => s.client);
  const zh = useWorkspaceStore(s => s.locale === "zh");
  if (id === "general") return <GeneralPane t={t} />;
  if (id === "shortcuts") {
    return (
      <SettingsGroup data-setting="shortcuts">
        <div className="prefs-card-body">
          <ShortcutList zh={zh} />
        </div>
      </SettingsGroup>
    );
  }
  if (id === "diagnostics") {
    return (
      <ErrorBoundary fallbackTitle={t("诊断与评测", "Diagnostics & Eval")}>
        <Suspense fallback={<Feedback message={t("正在加载诊断与评测…", "Loading diagnostics…")} />}>
          <DiagnosticsPane />
        </Suspense>
      </ErrorBoundary>
    );
  }
  if (!api) return <Feedback message={t("正在连接服务…", "Connecting to server…")} />;
  if (id === "accounts") return <AgentAccounts api={api} t={t} configure={cid => choose("coding", "cli-" + cid)} />;
  if (id === "memory") return <MemoryTab api={api} t={t} />;
  if (id === "coding") return <CodingTab api={api} t={t} />;
  return <BackupTab t={t} />;
}

function SettingsContent({ t }: { t: Translate }) {
  const tab = useModalStore(s => s.settingsModalTab);
  const openTab = useModalStore(s => s.openSettingsModal);
  const zh = useWorkspaceStore(s => s.locale === "zh");
  const workspace = useWorkspaceStore(s => s.workspace);
  const [visited, setVisited] = useState<SettingsModalTab[]>([tab]);
  const [discardOpen, setDiscardOpen] = useState(false);
  const { isDirty } = useSettingsDirtyState();
  const item = useModalStore(s => s.settingsItem);
  const [location, setLocation] = useState<{ id: SettingsModalTab; target: string } | undefined>(
    () => tab === "coding" && item && cliIds.some(id => id === (item as CodingAgentId)) ? { id: tab, target: "cli-" + item } : undefined
  );
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!location || location.id !== tab || !content.current) return;
    const panel = content.current;
    // CLI preferences may arrive after a search jump.
    let located: HTMLElement | undefined;
    const focusTarget = () => {
      const row = panel.querySelector<HTMLElement>('[data-setting="' + location.target + '"]');
      if (!row) return false;
      if (row instanceof HTMLDetailsElement) row.open = true;
      row.scrollIntoView?.({ block: "nearest" });
      located = row;
      row.setAttribute("data-located", "");
      const field = row.querySelector<HTMLElement>("button[aria-pressed=true]") ??
        row.querySelector<HTMLElement>("input:enabled, textarea:enabled, button:enabled");
      if (!field) row.tabIndex = -1;
      (field ?? row).focus({ preventScroll: true });
      return true;
    };
    // A late response must not pull the user back after they move focus.
    const search = panel.closest(".prefs-layout")?.querySelector<HTMLInputElement>(".prefs-search input");
    const previousFocus = document.activeElement?.closest(".prefs-layout") ? document.activeElement : search;
    const previousQuery = search?.value;
    const observer = new MutationObserver(() => {
      if (document.activeElement !== previousFocus || previousQuery !== search?.value || focusTarget()) observer.disconnect();
    });
    if (!focusTarget()) observer.observe(panel, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["data-setting"],
    });
    return () => {
      observer.disconnect();
      located?.removeAttribute("data-located");
    };
  }, [location, tab]);

  const current = settingsPanes.find(p => p.id === tab)!;
  const close = useModalStore(s => s.closeSettingsModal);
  const layoutRef = useRef<HTMLElement>(null);

  const requestClose = useCallback(() => {
    if (isDirty) {
      setDiscardOpen(true);
    } else {
      close();
    }
  }, [isDirty, close]);

  useEffect(() => {
    const search = layoutRef.current?.querySelector<HTMLInputElement>(".prefs-search input");
    if (!location && search && !document.activeElement?.closest(".prefs-layout")) {
      search.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e) || hasNestedOverlayOpen()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        requestClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        const search = layoutRef.current?.querySelector<HTMLInputElement>(".prefs-search input");
        search?.focus();
        search?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [requestClose]);

  function choose(id: SettingsModalTab, target?: string) {
    setVisited(prev => prev.includes(id) ? prev : [...prev, id]);
    setLocation(target ? { id, target } : undefined);
    openTab(id);
  }
  return <main ref={layoutRef} aria-label={t("设置", "Settings")} className="prefs-layout" tabIndex={-1}>
    <div className="prefs-titlebar" data-tauri-drag-region />
    <SettingsNavigation zh={zh} tab={tab} choose={choose} onRequestClose={requestClose} />
    <div className="prefs-content" ref={content}>
      <div className="prefs-breadcrumb" data-tauri-drag-region>
        {t("设置", "Settings")}<ChevronRight size={14} /><strong>{zh ? current.zh : current.en}</strong>
        <button aria-label={t("关闭设置", "Close settings")} onClick={requestClose}><X size={17} /></button>
      </div>
      {settingsPanes.map(({ id, zh: cn, en, group }) => {
        const active = id === tab;
        return <section role="tabpanel" id={"prefs-" + id} aria-label={zh ? cn : en}
          tabIndex={0} key={id} hidden={!active}>
          <header><h2>{id === "accounts" ? t("AI 账户", "AI accounts") : zh ? cn : en}</h2>
            {id === "accounts" && <span>{t("当前设备", "This device")}</span>}
            {(group === "project" || id === "coding") && <span title={workspace?.workspace_dir}><FolderOpen size={14} /><b>{workspace?.name || t("当前项目", "Current project")}</b></span>}
          </header>
          {/* Preserve drafts, but never reuse restore authorization, diagnostics polling, or background account probes. */}
          {(active || (id !== "advanced" && id !== "accounts" && id !== "diagnostics" && visited.includes(id))) && <Pane id={id} t={t} choose={choose} />}
        </section>;
      })}
    </div>
    <Dialog
      open={discardOpen}
      onClose={() => setDiscardOpen(false)}
      size="sm"
      title={t("有未保存的更改", "Discard unsaved changes?")}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={() => setDiscardOpen(false)}>
            {t("继续编辑", "Keep editing")}
          </Button>
          <Button size="sm" variant="danger" onClick={() => { setDiscardOpen(false); close(); }}>
            {t("放弃更改", "Discard changes")}
          </Button>
        </>
      }
    >
      <p className="m-0 text-sm text-ink-secondary">
        {t("有未保存的更改，是否放弃并返回？", "You have unsaved changes. Discard them and return?")}
      </p>
    </Dialog>
  </main>;
}

export function SettingsPage() {
  const workspaceDir = useWorkspaceStore(s => s.workspace?.workspace_dir);
  const locale = useWorkspaceStore(s => s.locale);
  const t: Translate = (zh, en) => locale === "zh" ? zh : en;
  return (
    <SettingsDirtyProvider key={workspaceDir}>
      <SettingsContent t={t} />
    </SettingsDirtyProvider>
  );
}
