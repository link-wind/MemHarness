import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { MemCanvasApiClient } from "../../api/client";
import { CanvasSlot, CanvasSurface } from "../../components/CanvasSurface";
import { ResizablePaneShell } from "../../components/ui";
import { GitDiffViewer } from "../repo/GitDiffViewer";
import { prunePrefix, readBoundedItem, writeBoundedItem } from "../../platform/storage";
import { flushStreamingDeltas, useStreamingTextStore, withOutput } from "../../stores/useStreamingTextStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import type { ThreadRun } from "../../stores/threadTypes";

const boardLifecycle = vi.hoisted(() => ({ mounts: 0, unmounts: 0 }));

vi.mock("../canvas/CanvasBoard", () => ({
  CanvasBoard() {
    useEffect(() => {
      boardLifecycle.mounts += 1;
      return () => {
        boardLifecycle.unmounts += 1;
      };
    }, []);
    return <div data-testid="mock-board">Board</div>;
  },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  useStreamingTextStore.getState().reset();
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
  boardLifecycle.mounts = 0;
  boardLifecycle.unmounts = 0;
});

describe("Wave 8B frontend perf & shell", () => {
  it("coalesces rapid RAF deltas into one notification and flushes synchronously on withOutput/flushStreamingDeltas", () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const listener = vi.fn();
    const unsub = useStreamingTextStore.subscribe(listener);

    useStreamingTextStore.getState().appendDelta("r1", "hel", "");
    useStreamingTextStore.getState().appendDelta("r1", "lo ", "");
    useStreamingTextStore.getState().appendDelta("r1", "world", "thought");

    // Still pending before animation frame fires.
    expect(listener).not.toHaveBeenCalled();
    expect(rafQueue).toHaveLength(1);

    // Flush via RAF frame -> exactly 1 store notification with all chunks preserved.
    rafQueue.shift()!(16);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(useStreamingTextStore.getState().textByRun.r1).toBe("hello world");
    expect(useStreamingTextStore.getState().reasoningByRun.r1).toBe("thought");

    // withOutput flushes pending deltas synchronously with zero lost tokens.
    useStreamingTextStore.getState().appendDelta("r1", "!", "");
    expect(listener).toHaveBeenCalledTimes(1);
    const run = {
      id: "r1",
      sessionId: "s1",
      canvasId: "c1",
      prompt: "hi",
      status: "running",
      lastSeq: 1,
      streamingText: "",
      streamingReasoning: "",
      liveSteps: [{ step: 1, assistant_content: "" }],
    } as unknown as ThreadRun;
    const materialized = withOutput(run);
    expect(materialized.streamingText).toBe("hello world!");
    expect(listener).toHaveBeenCalledTimes(2);

    // Explicit flushStreamingDeltas also commits pending chunks synchronously.
    useStreamingTextStore.getState().appendDelta("r1", "?", "");
    flushStreamingDeltas();
    expect(useStreamingTextStore.getState().textByRun.r1).toBe("hello world!?");
    expect(listener).toHaveBeenCalledTimes(3);

    unsub();
  });

  it("unmounts offscreen React Flow board after unmountDelayMs and remounts immediately on re-attach", async () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <CanvasSurface mounted unmountDelayMs={500}>
        <CanvasSlot active />
      </CanvasSurface>,
    );
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(screen.getByTestId("mock-board")).toBeInTheDocument();
    expect(boardLifecycle.mounts).toBe(1);
    expect(boardLifecycle.unmounts).toBe(0);

    // Detach slot -> still warm before delay elapses.
    rerender(
      <CanvasSurface mounted unmountDelayMs={500}>
        <CanvasSlot active={false} />
      </CanvasSurface>,
    );
    act(() => vi.advanceTimersByTime(499));
    expect(boardLifecycle.unmounts).toBe(0);

    // Re-attach before timer fires -> cancels unmount cleanly.
    rerender(
      <CanvasSurface mounted unmountDelayMs={500}>
        <CanvasSlot active />
      </CanvasSurface>,
    );
    act(() => vi.advanceTimersByTime(1000));
    expect(boardLifecycle.unmounts).toBe(0);

    // Detach and let delay expire -> unmounts board to reclaim memory.
    rerender(
      <CanvasSurface mounted unmountDelayMs={500}>
        <CanvasSlot active={false} />
      </CanvasSurface>,
    );
    act(() => vi.advanceTimersByTime(500));
    expect(boardLifecycle.unmounts).toBe(1);
    expect(screen.queryByTestId("mock-board")).toBeNull();

    // Re-attach -> remounts immediately.
    rerender(
      <CanvasSurface mounted unmountDelayMs={500}>
        <CanvasSlot active />
      </CanvasSurface>,
    );
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(boardLifecycle.mounts).toBe(2);
    expect(screen.getByTestId("mock-board")).toBeInTheDocument();
  });

  it("virtualizes large diffs (>800 rows) in unified and split views with spacer padding", () => {
    useWorkspaceStore.setState({ locale: "en", pushToast: vi.fn() });
    const lines = ["@@ -1,900 +1,900 @@"];
    for (let i = 1; i <= 900; i++) {
      lines.push(`-const old_${i} = ${i};`);
      lines.push(`+const new_${i} = ${i + 1};`);
    }
    const { container } = render(
      <GitDiffViewer
        diff={{
          is_git_repo: true,
          compare: "working",
          file_kind: "text",
          diff: lines.join("\n"),
          truncated: false,
        }}
      />,
    );
    // Unified view renders a small windowed slice rather than all 1,001 rows.
    const unifiedRendered = container.querySelectorAll(".min-h-5").length;
    expect(unifiedRendered).toBeGreaterThan(20);
    expect(unifiedRendered).toBeLessThan(120);
    expect(container.querySelector('[data-virtual-spacer="bottom"]')).toBeInTheDocument();

    // Switch to split view -> both panes render a small windowed slice.
    fireEvent.click(screen.getByRole("button", { name: /Split/ }));
    const splitRendered = container.querySelectorAll(".min-h-5").length;
    expect(splitRendered).toBeGreaterThan(40);
    expect(splitRendered).toBeLessThan(240);
    expect(container.querySelectorAll('[data-virtual-spacer="bottom"]')).toHaveLength(2);
  });

  it("restores ResizablePaneShell widths synchronously from storage, resizes via keyboard, and resets on double-click", () => {
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    window.localStorage.setItem("w8:shell:px", JSON.stringify({ left: 300, right: 380 }));

    const { container } = render(
      <ResizablePaneShell
        storageId="w8:shell"
        left={<div>Left</div>}
        right={<div>Right</div>}
        leftLabel="Resize left"
        rightLabel="Resize right"
      >
        <div>Main</div>
      </ResizablePaneShell>,
    );

    expect(rafSpy).not.toHaveBeenCalled();
    const leftPane = container.querySelector('[data-slot="resizable-pane-left"]') as HTMLElement;
    const rightPane = container.querySelector('[data-slot="resizable-pane-right"]') as HTMLElement;
    expect(leftPane.style.width).toBe("300px");
    expect(rightPane.style.width).toBe("380px");

    const leftSeam = screen.getByRole("separator", { name: "Resize left" });
    fireEvent.keyDown(leftSeam, { key: "ArrowRight" });
    expect(leftPane.style.width).toBe("316px");
    expect(JSON.parse(window.localStorage.getItem("w8:shell:px")!)).toMatchObject({ left: 316, right: 380 });

    fireEvent.doubleClick(leftSeam);
    expect(leftPane.style.width).toBe("252px");
    const rightSeam = screen.getByRole("separator", { name: "Resize right" });
    fireEvent.doubleClick(rightSeam);
    expect(rightPane.style.width).toBe("320px");
  });

  it("enforces LRU eviction in bounded storage and handles quota errors safely", () => {
    for (let i = 0; i < 6; i++) {
      expect(writeBoundedItem("mc:test:", `mc:test:${i}`, `v${i}`, 3)).toBe(true);
    }
    expect(readBoundedItem("mc:test:0")).toBeNull();
    expect(readBoundedItem("mc:test:1")).toBeNull();
    expect(readBoundedItem("mc:test:2")).toBeNull();
    expect(readBoundedItem("mc:test:3")).toBe("v3");
    expect(readBoundedItem("mc:test:4")).toBe("v4");
    expect(readBoundedItem("mc:test:5")).toBe("v5");

    // Touching mc:test:3 promotes it; inserting mc:test:6 evicts mc:test:4 instead.
    writeBoundedItem("mc:test:", "mc:test:3", "v3-updated", 3);
    writeBoundedItem("mc:test:", "mc:test:6", "v6", 3);
    expect(readBoundedItem("mc:test:4")).toBeNull();
    expect(readBoundedItem("mc:test:3")).toBe("v3-updated");
    expect(readBoundedItem("mc:test:5")).toBe("v5");
    expect(readBoundedItem("mc:test:6")).toBe("v6");

    expect(prunePrefix("mc:test:", 1)).toBe(2);
    expect(readBoundedItem("mc:test:6")).toBe("v6");

    // QuotaExceededError fails safely without throwing.
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(writeBoundedItem("mc:test:", "mc:test:boom", "x", 3)).toBe(false);
  });

  it("omits query tokens from artifactRawUrl", () => {
    const client = new MemCanvasApiClient({
      baseUrl: "http://127.0.0.1:9999",
      token: "secret-token",
      mode: "tauri",
    });
    expect(client.artifactRawUrl("artifacts/img.png")).toBe("http://127.0.0.1:9999/api/artifacts/raw/img.png");
    expect(client.artifactRawUrl("artifacts/img.png")).not.toContain("token");
  });
});
