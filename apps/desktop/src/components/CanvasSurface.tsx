import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ErrorBoundary } from "./ErrorBoundary";

const Board = lazy(() => import("../features/canvas/CanvasBoard").then(m => ({ default: m.CanvasBoard })));

interface CanvasSurfaceContextValue {
  host: HTMLDivElement;
  attachSlot: () => () => void;
}

const CanvasHost = createContext<CanvasSurfaceContextValue | null>(null);

// Keep one React Flow tree across layout swaps; unmount after idle delay when no slot is active.
export function CanvasSurface({
  children,
  mounted,
  unmountDelayMs = 60_000,
}: {
  children: ReactNode;
  mounted: boolean;
  unmountDelayMs?: number;
}) {
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.className = "absolute inset-0";
    return element;
  });
  const [slotWarm, setSlotWarm] = useState(false);
  const activeSlotsRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const delayRef = useRef(unmountDelayMs);
  delayRef.current = unmountDelayMs;

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  const contextValue = useMemo<CanvasSurfaceContextValue>(
    () => ({
      host,
      attachSlot() {
        activeSlotsRef.current += 1;
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        setSlotWarm(true);
        let detached = false;
        return () => {
          if (detached) return;
          detached = true;
          activeSlotsRef.current = Math.max(0, activeSlotsRef.current - 1);
          if (activeSlotsRef.current === 0 && timerRef.current === null) {
            timerRef.current = setTimeout(() => {
              timerRef.current = null;
              if (activeSlotsRef.current === 0) setSlotWarm(false);
            }, delayRef.current);
          }
        };
      },
    }),
    [host],
  );

  return (
    <CanvasHost.Provider value={contextValue}>
      {children}
      {mounted && slotWarm && createPortal(
        <ErrorBoundary fallbackTitle="Canvas Error">
          <Suspense fallback={null}><Board /></Suspense>
        </ErrorBoundary>,
        host,
      )}
    </CanvasHost.Provider>
  );
}

export function CanvasSlot({ active }: { active: boolean }) {
  const slot = useRef<HTMLDivElement>(null);
  const ctx = useContext(CanvasHost);
  useLayoutEffect(() => {
    if (!ctx || !slot.current || !active) return;
    slot.current.append(ctx.host);
    const detach = ctx.attachSlot();
    return () => {
      detach();
      ctx.host.remove();
    };
  }, [active, ctx]);
  return <div className="relative h-full min-h-0 flex-1" ref={slot} />;
}
