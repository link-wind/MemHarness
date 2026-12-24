import { useCallback, useEffect, useState, type RefObject, type UIEvent } from "react";

const VIRTUAL_THRESHOLD = 800;
const DEFAULT_VIEWPORT_HEIGHT = 600;

export interface VirtualRowsOptions {
  rowHeight?: number;
  overscan?: number;
  threshold?: number;
}

export interface VirtualRowsWindow {
  start: number;
  end: number;
  topSpacer: number;
  bottomSpacer: number;
  onScroll: (e: UIEvent<HTMLElement>) => void;
}

export function useVirtualRows(
  scrollRef: RefObject<HTMLElement | null>,
  rowCount: number,
  options: VirtualRowsOptions = {},
): VirtualRowsWindow {
  const rowHeight = options.rowHeight ?? 20;
  const overscan = options.overscan ?? 30;
  const threshold = options.threshold ?? VIRTUAL_THRESHOLD;
  const active = rowCount > threshold;

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);

  useEffect(() => {
    if (!active) return;
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setViewportHeight(el.clientHeight > 0 ? el.clientHeight : DEFAULT_VIEWPORT_HEIGHT);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [active, scrollRef]);

  const onScroll = useCallback(
    (e: UIEvent<HTMLElement>) => {
      if (!active) return;
      setScrollTop(e.currentTarget.scrollTop);
    },
    [active],
  );

  if (!active) {
    return { start: 0, end: rowCount, topSpacer: 0, bottomSpacer: 0, onScroll };
  }

  const maxScroll = Math.max(0, rowCount * rowHeight - viewportHeight);
  const clampedTop = Math.max(0, Math.min(scrollTop, maxScroll));
  const visibleStart = Math.floor(clampedTop / rowHeight);
  const visibleEnd = Math.ceil((clampedTop + viewportHeight) / rowHeight);
  const start = Math.max(0, visibleStart - overscan);
  const end = Math.min(rowCount, visibleEnd + overscan);

  return {
    start,
    end,
    topSpacer: start * rowHeight,
    bottomSpacer: Math.max(0, (rowCount - end) * rowHeight),
    onScroll,
  };
}
