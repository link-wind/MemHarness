import { useEffect, useRef } from "react";
import { hasOpenModalOrMenu, isEditableTarget, isImeComposing } from "../../components/ui";
import { useModalStore } from "../../stores/useModalStore";

export function useDeskKeys(activePage: string, handler: (e: KeyboardEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (activePage !== "bots") return;
    const onKeyDown = (e: KeyboardEvent) => ref.current(e);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePage]);
}

export function handleDeskKeyDown(
  e: KeyboardEvent,
  ctx: {
    deskTool: string | null;
    inGraph: boolean;
    showDirectory: boolean;
    showInspector: boolean;
    memoryPanelOpen: boolean;
    monitor: unknown;
    search: string;
    searchOpen: boolean;
    searchBoxRef: { readonly current: HTMLInputElement | null };
    taskId: string | null;
    main: boolean;
    directory: boolean;
    setLeftSidebarOpen: (v: boolean) => void;
    setRightSidebarOpen: (v: boolean) => void;
    setMemoryPanelOpen: (v: boolean) => void;
    setLeft: (fn: (v: boolean) => boolean) => void;
    setRight: (fn: (v: boolean) => boolean) => void;
    setQuery: (v: string) => void;
    setSearchOpen: (v: boolean) => void;
    setDirectory: (v: boolean) => void;
    back: () => void;
  },
) {
  if (e.defaultPrevented || isImeComposing(e) || hasOpenModalOrMenu()) return;
  if (
    !e.ctrlKey && !e.metaKey && !e.altKey && !isEditableTarget(e.target) &&
    !document.querySelector("[data-mc-overlay='true']") && ["[", "]", "?"].includes(e.key)
  ) {
    e.preventDefault();
    if (e.key === "?") useModalStore.getState().toggleShortcutsModal();
    else if (ctx.inGraph && e.key === "[") ctx.setLeftSidebarOpen(!ctx.showDirectory);
    else if (ctx.inGraph) ctx.setRightSidebarOpen(!ctx.showInspector);
    else if (e.key === "[") ctx.setLeft((v) => !v);
    else if (!ctx.monitor && !ctx.deskTool) ctx.setRight((v) => !v);
    return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (ctx.showDirectory) ctx.setLeftSidebarOpen(false);
    ctx.setLeft(() => true);
    ctx.setSearchOpen(true);
    requestAnimationFrame(() => {
      ctx.searchBoxRef.current?.focus();
      ctx.searchBoxRef.current?.select();
    });
    return;
  }
  if (e.key !== "Escape") return;
  if (e.target === ctx.searchBoxRef.current) {
    e.preventDefault();
    if (ctx.search) ctx.setQuery("");
    else ctx.setSearchOpen(false);
    return;
  }
  if (isEditableTarget(e.target) || document.querySelector("[data-mc-overlay='true']")) return;
  if (ctx.searchOpen && !ctx.search) {
    e.preventDefault();
    ctx.setSearchOpen(false);
    return;
  }
  if (ctx.deskTool === "canvas" && ctx.memoryPanelOpen) {
    e.preventDefault();
    ctx.setMemoryPanelOpen(false);
    return;
  }
  if (ctx.showInspector || ctx.showDirectory) {
    e.preventDefault();
    if (ctx.showInspector) ctx.setRightSidebarOpen(false);
    else ctx.setLeftSidebarOpen(false);
    return;
  }
  if (ctx.deskTool || ctx.monitor || ctx.taskId || !ctx.main) {
    e.preventDefault();
    ctx.back();
  } else if (ctx.search) ctx.setQuery("");
  else if (ctx.directory) ctx.setDirectory(false);
}
