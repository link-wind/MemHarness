import { useRef, useState } from "react";

import { cn } from "./cn";

export interface ResizeHandleProps {
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  /** Direction in which increasing clientX (or clientY when vertical) grows the panel. */
  direction: 1 | -1;
  /** "horizontal" (default) splits side-by-side panes along X; "vertical" splits stacked panes along Y. */
  orientation?: "horizontal" | "vertical";
  onResize: (nextSize: number) => void;
  onReset: () => void;
  dataSlot?: string;
}

export function ResizeHandle({
  ariaLabel,
  value,
  min,
  max,
  direction,
  orientation = "horizontal",
  onResize,
  onReset,
  dataSlot,
}: ResizeHandleProps) {
  const vertical = orientation === "vertical";
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ startPos: number; startSize: number } | null>(null);

  const clamp = (w: number) => Math.max(min, Math.min(max, Math.round(w)));

  return (
    <div
      role="separator"
      data-slot={dataSlot}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-label={ariaLabel}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title={ariaLabel}
      onDoubleClick={(e) => {
        e.preventDefault();
        onReset();
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        dragOrigin.current = { startPos: vertical ? e.clientY : e.clientX, startSize: value };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!dragOrigin.current) return;
        const pos = vertical ? e.clientY : e.clientX;
        const delta = (pos - dragOrigin.current.startPos) * direction;
        onResize(clamp(dragOrigin.current.startSize + delta));
      }}
      onPointerUp={(e) => {
        if (!dragOrigin.current) return;
        e.currentTarget.releasePointerCapture?.(e.pointerId);
        dragOrigin.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        dragOrigin.current = null;
        setDragging(false);
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        const incKey = vertical ? "ArrowDown" : "ArrowRight";
        const decKey = vertical ? "ArrowUp" : "ArrowLeft";
        if (e.key === incKey) {
          e.preventDefault();
          onResize(clamp(value + step * direction));
        } else if (e.key === decKey) {
          e.preventDefault();
          onResize(clamp(value - step * direction));
        } else if (e.key === "Home") {
          e.preventDefault();
          onResize(min);
        } else if (e.key === "End") {
          e.preventDefault();
          onResize(max);
        } else if (e.key === "Enter") {
          e.preventDefault();
          onReset();
        }
      }}
      className={cn(
        vertical
          ? "group relative z-20 -my-1 h-2 shrink-0 cursor-row-resize select-none focus-visible:outline-none after:pointer-events-none after:absolute after:inset-x-0 after:top-1/2 after:-translate-y-1/2 after:transition-[height,background-color] after:duration-150"
          : "group relative z-20 -mx-1 w-2 shrink-0 cursor-col-resize select-none focus-visible:outline-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:-translate-x-1/2 after:transition-[width,background-color] after:duration-150",
        dragging
          ? vertical
            ? "after:h-[2.5px] after:bg-accent-link"
            : "after:w-[2.5px] after:bg-accent-link"
          : vertical
            ? "after:h-px after:bg-transparent hover:after:h-[2px] hover:after:bg-accent-link/70 focus-visible:after:h-[2.5px] focus-visible:after:bg-accent-link"
            : "after:w-px after:bg-transparent hover:after:w-[2px] hover:after:bg-accent-link/70 focus-visible:after:w-[2.5px] focus-visible:after:bg-accent-link"
      )}
    />
  );
}
