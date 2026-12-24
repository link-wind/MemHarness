import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemCanvasApiClient } from "../../api/client";
import { Popover, Tooltip } from "../../components/ui";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { TimelineViewport, type Reading } from "../bots/TimelineViewport";
import { ShortcutList } from "../modals/KeyboardShortcutsModal";
import { WorkspaceModal } from "../modals/WorkspaceModal";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useModalStore.setState(useModalStore.getInitialState(), true);
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

describe("Wave 4B frontend fixes", () => {
  it("persists sibling <details> open states independently within one [data-run] in TimelineViewport", () => {
    const reading = new Map<string, Reading>();
    const content = (
      <div data-run="run-1">
        <details data-testid="d1">
          <summary>First</summary>
          <div>One</div>
        </details>
        <details data-testid="d2">
          <summary>Second</summary>
          <div>Two</div>
        </details>
      </div>
    );
    const { unmount } = render(
      <TimelineViewport botId="bot-a" reading={reading} visible count={1} messages={[]} zh={false}>
        {content}
      </TimelineViewport>,
    );
    (screen.getByTestId("d2") as HTMLDetailsElement).open = true;
    unmount();

    expect(reading.get("bot-a")?.expanded).toEqual(["run-1:1"]);

    render(
      <TimelineViewport botId="bot-a" reading={reading} visible count={1} messages={[]} zh={false}>
        {content}
      </TimelineViewport>,
    );
    expect((screen.getByTestId("d1") as HTMLDetailsElement).open).toBe(false);
    expect((screen.getByTestId("d2") as HTMLDetailsElement).open).toBe(true);
  });

  it("localizes drag keycap in KeyboardShortcutsModal", () => {
    const { rerender } = render(<ShortcutList zh={false} />);
    expect(screen.getByText("Drag")).toBeInTheDocument();
    expect(screen.queryByText("拖拽")).not.toBeInTheDocument();

    rerender(<ShortcutList zh={true} />);
    expect(screen.getByText("拖拽")).toBeInTheDocument();
  });

  it("portals Popover and Tooltip into the nearest dialog / [data-overlay-root]", async () => {
    render(
      <div data-overlay-root="">
        <Popover open trigger={<button type="button">PopTrigger</button>}>
          <span>PopBody</span>
        </Popover>
        <Tooltip content={<span>TipBody</span>}>
          <button type="button">TipTrigger</button>
        </Tooltip>
      </div>,
    );
    const overlayRoot = document.querySelector("[data-overlay-root]")!;
    expect(overlayRoot.contains(await screen.findByText("PopBody"))).toBe(true);

    fireEvent.focus(screen.getByRole("button", { name: "TipTrigger" }));
    expect(overlayRoot.contains(await screen.findByText("TipBody"))).toBe(true);
  });

  it("omits since_rev=0 on reconnect, sends positive since_rev, and closes half-open WS on missed pong", () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    class FakeSocket {
      static OPEN = 1;
      static CLOSED = 3;
      readyState = 1;
      sent: string[] = [];
      closed = false;
      onopen!: () => void;
      onclose!: () => void;
      onmessage!: (evt: { data: string }) => void;
      onerror!: () => void;
      constructor(readonly url: string) {
        sockets.push(this);
      }
      send(data: string) {
        this.sent.push(data);
      }
      close() {
        this.closed = true;
        this.readyState = 3;
        this.onclose?.();
      }
    }
    vi.stubGlobal("WebSocket", FakeSocket);

    let rev = 0;
    const client = new MemCanvasApiClient({ baseUrl: "http://localhost:8000", token: "", mode: "web" });
    const disconnect = client.connectEvents(vi.fn(), vi.fn(), () => rev);

    sockets[0].onopen();
    // Ping #1 gets a pong, socket stays open
    vi.advanceTimersByTime(25000);
    expect(sockets[0].sent).toEqual(["ping"]);
    expect(sockets[0].closed).toBe(false);
    sockets[0].onmessage({ data: JSON.stringify({ event_type: "pong" }) });

    // Ping #2 gets no pong -> next tick closes half-open socket
    vi.advanceTimersByTime(25000);
    expect(sockets[0].sent).toEqual(["ping", "ping"]);
    expect(sockets[0].closed).toBe(false);
    vi.advanceTimersByTime(25000);
    expect(sockets[0].closed).toBe(true);

    // Reconnect with rev === 0 omits since_rev
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    expect(new URL(sockets[1].url).searchParams.has("since_rev")).toBe(false);

    // Reconnect with rev > 0 includes since_rev
    rev = 42;
    sockets[1].onopen();
    sockets[1].onclose();
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(3);
    expect(new URL(sockets[2].url).searchParams.get("since_rev")).toBe("42");

    disconnect();
  });

  it("passes AbortSignal to switchProject during checkConnection", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/switch")) {
        return new Response(JSON.stringify({ id: "p1", root_path: "/r", name: "r" }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ project_id: "p1", workspace_dir: "/w", name: "w", canvas_count: 0 }),
        { status: 200 },
      );
    });
    const client = new MemCanvasApiClient({ baseUrl: "http://localhost:8000", token: "", mode: "web" });
    await client.checkConnection(1500);
    const switchCall = fetchSpy.mock.calls.find(([url]) => String(url).endsWith("/switch"));
    expect(switchCall?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps client and avoids immediate connectionError on transient web WS drop until retry fails", async () => {
    vi.useFakeTimers();
    const client = new MemCanvasApiClient({ baseUrl: "http://localhost:8000", token: "", mode: "web" });
    const check = vi.spyOn(client, "checkConnection").mockRejectedValue(new Error("timeout"));
    useWorkspaceStore.setState({
      client,
      runtimeMode: "web",
      wsConnected: true,
      connectionState: "ready",
      connectionError: null,
    });

    useWorkspaceStore.getState().setWsConnected(false, client);
    await act(async () => {
      await Promise.resolve();
    });
    expect(useWorkspaceStore.getState().wsConnected).toBe(false);
    expect(useWorkspaceStore.getState().connectionState).toBe("ready");
    expect(useWorkspaceStore.getState().client).toBe(client);
    expect(check).toHaveBeenCalledTimes(1);

    // Delayed retry confirms outage -> sets connectionError without wiping client
    await act(async () => {
      vi.advanceTimersByTime(2500);
      await Promise.resolve();
    });
    expect(check).toHaveBeenCalledTimes(2);
    expect(useWorkspaceStore.getState().connectionState).toBe("connectionError");
    expect(useWorkspaceStore.getState().connectionError).toBe("timeout");
    expect(useWorkspaceStore.getState().client).toBe(client);
  });

  it("uses defaultOpen for WorkspaceModal Advanced disclosure so collapsing persists while typing", () => {
    const client = new MemCanvasApiClient({ baseUrl: "http://localhost:8000", token: "", mode: "web" });
    useWorkspaceStore.setState({ client, locale: "en" });
    useModalStore.setState({ workspaceModalOpen: true, workspaceAdvancedOpen: true });

    render(<WorkspaceModal />);
    const summary = screen.getByText("Advanced");
    const details = summary.closest("details")!;
    expect(details.open).toBe(true);

    fireEvent.click(summary);
    expect(details.open).toBe(false);

    const input = screen.getByLabelText("Local project folder");
    fireEvent.change(input, { target: { value: "/tmp/demo" } });
    expect(details.open).toBe(false);
  });
});
