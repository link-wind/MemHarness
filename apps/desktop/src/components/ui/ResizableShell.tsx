import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "./cn";
import { ResizeHandle } from "./ResizeHandle";

type SavedWidths = { left?: number; right?: number };

const LEFT_DEFAULT_PX = 252;
const LEFT_MIN_PX = 196;
const LEFT_MAX_PX = 380;
const RIGHT_DEFAULT_PX = 320;
const RIGHT_MIN_PX = 240;
const RIGHT_MAX_PX = 460;

function clampWidth(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function readSavedWidths(storageId: string): SavedWidths {
  try {
    const raw = window.localStorage.getItem(`${storageId}:px`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedWidths;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function readInitialWidths(storageId: string) {
  const saved = readSavedWidths(storageId);
  return {
    left: clampWidth(saved.left, LEFT_DEFAULT_PX, LEFT_MIN_PX, LEFT_MAX_PX),
    right: clampWidth(saved.right, RIGHT_DEFAULT_PX, RIGHT_MIN_PX, RIGHT_MAX_PX),
  };
}

function writeSavedWidths(storageId: string, patch: SavedWidths) {
  try {
    const next = { ...readSavedWidths(storageId), ...patch };
    window.localStorage.setItem(`${storageId}:px`, JSON.stringify(next));
  } catch {
    /* Storage may be unavailable in restricted contexts. */
  }
}

export interface ResizablePaneShellProps {
  storageId: string;
  left?: ReactNode;
  right?: ReactNode;
  leftLabel?: string;
  rightLabel?: string;
  className?: string;
  children: ReactNode;
}

export function ResizablePaneShell({
  storageId,
  left,
  right,
  leftLabel = "Resize sidebar",
  rightLabel = "Resize inspector",
  className,
  children,
}: ResizablePaneShellProps) {
  const [widths, setWidths] = useState(() => readInitialWidths(storageId));
  const lastStorageId = useRef(storageId);

  useEffect(() => {
    if (lastStorageId.current === storageId) return;
    lastStorageId.current = storageId;
    setWidths(readInitialWidths(storageId));
  }, [storageId]);

  const updateWidth = useCallback(
    (side: "left" | "right", next: number) => {
      const clamped =
        side === "left"
          ? clampWidth(next, LEFT_DEFAULT_PX, LEFT_MIN_PX, LEFT_MAX_PX)
          : clampWidth(next, RIGHT_DEFAULT_PX, RIGHT_MIN_PX, RIGHT_MAX_PX);
      setWidths((prev) => (prev[side] === clamped ? prev : { ...prev, [side]: clamped }));
      writeSavedWidths(storageId, { [side]: clamped });
    },
    [storageId],
  );

  return (
    <div
      id={storageId}
      data-slot="resizable-shell"
      className={cn("flex min-h-0 min-w-0 flex-1 flex-row", className)}
    >
      {left && (
        <>
          <div
            id="left"
            data-slot="resizable-pane-left"
            style={{ width: widths.left, flexShrink: 0 }}
            className="flex min-h-0 min-w-0 flex-col"
          >
            {left}
          </div>
          <ResizeHandle
            dataSlot="resizable-seam"
            ariaLabel={leftLabel}
            value={widths.left}
            min={LEFT_MIN_PX}
            max={LEFT_MAX_PX}
            direction={1}
            onResize={(next) => updateWidth("left", next)}
            onReset={() => updateWidth("left", LEFT_DEFAULT_PX)}
          />
        </>
      )}
      <div
        id="main"
        data-slot="resizable-pane-main"
        className="flex min-h-0 min-w-[240px] flex-1 flex-col"
      >
        {children}
      </div>
      {right && (
        <>
          <ResizeHandle
            dataSlot="resizable-seam"
            ariaLabel={rightLabel}
            value={widths.right}
            min={RIGHT_MIN_PX}
            max={RIGHT_MAX_PX}
            direction={-1}
            onResize={(next) => updateWidth("right", next)}
            onReset={() => updateWidth("right", RIGHT_DEFAULT_PX)}
          />
          <div
            id="right"
            data-slot="resizable-pane-right"
            style={{ width: widths.right, flexShrink: 0 }}
            className="flex min-h-0 min-w-0 flex-col"
          >
            {right}
          </div>
        </>
      )}
    </div>
  );
}
