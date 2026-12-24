import { create, useStore } from "zustand";
import type { AgentStreamEvent } from "../api/types";
import type { ThreadRun } from "./threadTypes";

interface Timing { start?: number; duration?: number }
interface Streaming {
  textByRun: Record<string, string>;
  reasoningByRun: Record<string, string>;
  phaseByRun: Record<string, string>;
  timingByRun: Record<string, Timing>;
  gapByRun: Record<string, boolean>;
  appendDelta(id: string, content: string, reasoning: string): void;
  setSnapshot(id: string, text: string, reasoning: string, timing?: Timing): void;
  setPhase(id: string, phase: string): void;
  clearRun(id: string): void;
  reset(): void;
}

const MAX_TEXT = 128_000;
const MAX_REASONING = 32_768;

interface PendingDelta {
  content: string;
  reasoning: string;
  overflow: boolean;
  reasoningAt?: number;
  contentAt?: number;
}

const cursors = new Map<string, number>();
const pending = new Map<string, PendingDelta>();
let rafId: number | null = null;
let timerId: ReturnType<typeof setTimeout> | null = null;

const empty = () => ({ textByRun: {}, reasoningByRun: {}, phaseByRun: {}, timingByRun: {}, gapByRun: {} });
function omit<T>(map: Record<string, T>, id: string) {
  if (!(id in map)) return map;
  const next = { ...map };
  delete next[id];
  return next;
}

function cancelScheduledFlush() {
  if (rafId !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(rafId);
  }
  rafId = null;
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function scheduleFlush() {
  if (rafId !== null || timerId !== null) return;
  if (typeof requestAnimationFrame === "function") {
    rafId = requestAnimationFrame(() => {
      rafId = null;
      flushStreamingDeltas();
    });
  } else {
    timerId = setTimeout(() => {
      timerId = null;
      flushStreamingDeltas();
    }, 16);
  }
}

function applyPending(s: Streaming, entries: Array<[string, PendingDelta]>): Partial<Streaming> | null {
  let textByRun = s.textByRun;
  let reasoningByRun = s.reasoningByRun;
  let timingByRun = s.timingByRun;
  let phaseByRun = s.phaseByRun;
  let gapByRun = s.gapByRun;
  let changed = false;

  for (const [id, delta] of entries) {
    const prevText = textByRun[id] ?? "";
    const prevThought = reasoningByRun[id] ?? "";
    const nextThought =
      delta.reasoning && prevThought.length < MAX_REASONING
        ? (prevThought + delta.reasoning).slice(0, MAX_REASONING)
        : prevThought;
    const thoughtChanged = nextThought !== prevThought;
    const hasContent = delta.content.length > 0 || delta.overflow;
    const phaseChanged = Boolean((hasContent || delta.reasoning) && id in phaseByRun);
    const hasTimingStart = Boolean(delta.reasoning && !prevThought);
    const curTiming = timingByRun[id];
    const hasTimingEnd = Boolean(hasContent && (curTiming?.start != null || hasTimingStart));
    if (!hasContent && !thoughtChanged && !phaseChanged && !hasTimingStart && !hasTimingEnd) continue;

    changed = true;
    const combined = prevText + delta.content;
    const overflow = delta.overflow || combined.length > MAX_TEXT;
    let timing = curTiming;
    if (hasTimingStart) timing = { start: delta.reasoningAt ?? Date.now() };
    if (hasTimingEnd && timing?.start != null) {
      timing = { duration: (delta.contentAt ?? Date.now()) - timing.start };
    }
    if (hasContent) {
      textByRun = textByRun === s.textByRun ? { ...textByRun } : textByRun;
      textByRun[id] = combined.slice(-MAX_TEXT);
    }
    if (thoughtChanged) {
      reasoningByRun = reasoningByRun === s.reasoningByRun ? { ...reasoningByRun } : reasoningByRun;
      reasoningByRun[id] = nextThought;
    }
    if (timing && timing !== curTiming) {
      timingByRun = timingByRun === s.timingByRun ? { ...timingByRun } : timingByRun;
      timingByRun[id] = timing;
    }
    if (phaseChanged) {
      phaseByRun = omit(phaseByRun, id);
    }
    if (overflow) {
      gapByRun = gapByRun === s.gapByRun ? { ...gapByRun } : gapByRun;
      gapByRun[id] = true;
    }
  }

  return changed ? { textByRun, reasoningByRun, timingByRun, phaseByRun, gapByRun } : null;
}

export const useStreamingTextStore = create<Streaming>((set, get) => ({
  ...empty(),
  appendDelta(id, content, reasoning) {
    if (!content && !reasoning) return;
    const s = get();
    const existing = pending.get(id);
    if (!existing && !content) {
      const prevThought = s.reasoningByRun[id] ?? "";
      const canAppendThought = prevThought.length < MAX_REASONING;
      const canClearPhase = id in s.phaseByRun;
      if (!canAppendThought && !canClearPhase) return;
    }
    const entry: PendingDelta = existing ?? { content: "", reasoning: "", overflow: false };
    if (reasoning) {
      if (entry.reasoningAt == null) entry.reasoningAt = Date.now();
      if (entry.reasoning.length < MAX_REASONING) {
        entry.reasoning = (entry.reasoning + reasoning).slice(0, MAX_REASONING);
      }
    }
    if (content) {
      if ((entry.reasoning || s.timingByRun[id]?.start != null) && entry.contentAt == null) {
        entry.contentAt = Date.now();
      }
      const next = entry.content + content;
      if (next.length > MAX_TEXT) {
        entry.content = next.slice(-MAX_TEXT);
        entry.overflow = true;
      } else {
        entry.content = next;
      }
    }
    if (!existing) pending.set(id, entry);
    scheduleFlush();
  },
  setSnapshot(id, text, reasoning, timing = {}) {
    flushStreamingDeltas();
    set(s => ({
      textByRun: { ...s.textByRun, [id]: text.slice(-MAX_TEXT) },
      reasoningByRun: { ...s.reasoningByRun, [id]: reasoning.slice(0, MAX_REASONING) },
      timingByRun: { ...s.timingByRun, [id]: timing },
      phaseByRun: omit(s.phaseByRun, id),
      gapByRun: omit(s.gapByRun, id),
    }));
  },
  setPhase(id, phase) {
    flushStreamingDeltas();
    set(s => ({ phaseByRun: phase ? { ...s.phaseByRun, [id]: phase } : omit(s.phaseByRun, id) }));
  },
  clearRun(id) {
    flushStreamingDeltas();
    cursors.delete(id);
    set(s => ({
      textByRun: omit(s.textByRun, id), reasoningByRun: omit(s.reasoningByRun, id),
      phaseByRun: omit(s.phaseByRun, id), timingByRun: omit(s.timingByRun, id),
      gapByRun: omit(s.gapByRun, id),
    }));
  },
  reset() {
    pending.clear();
    cancelScheduledFlush();
    cursors.clear();
    set(empty());
  },
}));

const stream = useStreamingTextStore.getState;

export function flushStreamingDeltas(): void {
  cancelScheduledFlush();
  if (pending.size === 0) return;
  const entries = Array.from(pending.entries());
  pending.clear();
  const patch = applyPending(stream(), entries);
  if (patch) useStreamingTextStore.setState(patch);
}
// Completed rows stay mounted to preserve selections. Detach their listeners
// entirely so the cost of a token does not grow with the transcript length.
const idle = {
  getState: useStreamingTextStore.getInitialState,
  getInitialState: useStreamingTextStore.getInitialState,
  subscribe: () => () => {},
};

export function useLiveStream<T>(active: boolean, select: (s: Streaming) => T) {
  return useStore(active ? useStreamingTextStore : idle, select);
}

export function cursor(run: ThreadRun) {
  return Math.max(cursors.get(run.id) ?? 0, run.lastSeq);
}

// Only structural events materialize the active step into the thread snapshot.
export function withOutput(run: ThreadRun): ThreadRun {
  flushStreamingDeltas();
  const { id } = run;
  const s = stream();
  const text = s.textByRun[id] ?? run.streamingText;
  const timing = s.timingByRun[id];
  return {
    ...run, lastSeq: cursor(run), gap: run.gap || s.gapByRun[id], streamingText: text,
    streamingReasoning: s.reasoningByRun[id] ?? run.streamingReasoning,
    ...(timing && { reasoningStart: timing.start, reasoningDuration: timing.duration }),
    liveSteps: text === run.streamingText ? run.liveSteps : run.liveSteps.map((step, i) =>
      i === run.liveSteps.length - 1 ? { ...step, assistant_content: text } : step),
  };
}

export function bufferEvent(ev: AgentStreamEvent, gap: boolean) {
  const { run_id: id, payload: p, event_type: type } = ev;
  if (gap) useStreamingTextStore.setState(s => ({ gapByRun: { ...s.gapByRun, [id]: true } }));
  if (type === "llm.delta") {
    if (ev.seq != null) cursors.set(id, ev.seq);
    stream().appendDelta(id, String(p.content ?? ""), String(p.reasoning ?? ""));
    return true;
  }
  flushStreamingDeltas();
  if (type === "coding.phase") {
    if (ev.seq != null) cursors.set(id, ev.seq);
    stream().setPhase(id, String(p.phase ?? ""));
    return true;
  }
  if (type.startsWith("tool.") && stream().phaseByRun[id]) stream().setPhase(id, "");
  return false;
}

export function syncSnapshot(run: ThreadRun) {
  cursors.delete(run.id);
  stream().setSnapshot(run.id, run.streamingText, run.streamingReasoning, {
    start: run.reasoningStart, duration: run.reasoningDuration,
  });
}
