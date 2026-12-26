import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentSession, CanvasDetailResponse, NodeModel } from "../../api/types";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { requestNodeDispatch } from "../agents/dispatch";
import { CanvasAgentPeek } from "../bots/CanvasAgentPeek";
import type { DeskNavigation } from "../bots/useDeskNavigation";
import { MemoryActions } from "../memory/MemoryActions";
import { CanvasActiveAgentsBar } from "./CanvasActiveAgentsBar";
import { CanvasNodeAgentStrip } from "./CanvasNodeAgentStrip";
import { useNodeAgentActivities } from "./nodeAgentPresence";

const nodeA: NodeModel = {
  id: "n_auth",
  canvas_id: "c1",
  kind: "module",
  title: "Auth Service",
  content: "JWT refresh & session rotation",
  status: "active",
  progress: "building",
  metadata: {},
  attachments: [],
  version: 1,
} as unknown as NodeModel;

const canvasDetail: CanvasDetailResponse = {
  canvas: { id: "c1", title: "App Architecture" },
  nodes: [nodeA],
  edges: [],
  view_states: [],
} as unknown as CanvasDetailResponse;

function NodePresenceHarness({ canvasId, nodeId }: { canvasId: string; nodeId: string }) {
  const activities = useNodeAgentActivities(canvasId, nodeId, false);
  return <CanvasNodeAgentStrip activities={activities} zh={false} />;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAgentThreadsStore.getState().reset();
  useCanvasMissionStore.getState().reset();
  useCanvasStore.setState(useCanvasStore.getInitialState(), true);
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

describe("Canvas live agent presence and inline dispatch", () => {
  it("shows live running and needs-approval agents on nodes and in the canvas roster, opening live peek on click", () => {
    const runningSession: AgentSession = {
      id: "s_codex",
      canvas_id: "c1",
      title: "Fix refresh lock",
      executor: "codex",
      bound_node_ids: ["n_auth"],
      archived: false,
    } as AgentSession;
    const waitingSession: AgentSession = {
      id: "s_claude",
      canvas_id: "c1",
      title: "Audit token tests",
      executor: "claude",
      bound_node_ids: ["n_auth"],
      archived: false,
    } as AgentSession;

    useAgentThreadsStore.setState({
      sessionsById: {
        s_codex: runningSession,
        s_claude: waitingSession,
      },
      activeRunBySession: { s_codex: "r1", s_claude: "r2" },
      runsById: {
        r1: {
          id: "r1",
          sessionId: "s_codex",
          canvasId: "c1",
          prompt: "Fix lock",
          mode: "coding",
          status: "running",
          lastSeq: 1,
          streamingText: "",
          streamingReasoning: "",
          liveSteps: [
            {
              step: 1,
              compiled_tokens: 100,
              expansion_hint_count: 0,
              assistant_content: "",
              tool_calls: [{ call_id: "t1", name: "edit_file", args: {}, ok: true, token_cost: 0, status: "running" }],
            },
          ],
          selection: { coding_agent: "codex" },
        },
        r2: {
          id: "r2",
          sessionId: "s_claude",
          canvasId: "c1",
          prompt: "Run tests",
          mode: "coding",
          status: "running",
          lastSeq: 1,
          streamingText: "",
          streamingReasoning: "",
          liveSteps: [],
          selection: { coding_agent: "claude" },
        },
      },
      inboxById: {
        "r2:ap1": {
          kind: "approval",
          approval_id: "ap1",
          run_id: "r2",
          session_id: "s_claude",
          canvas_id: "c1",
          name: "codex.command",
          args: {},
        } as never,
      },
    });

    const focusSpy = vi.fn();
    useCanvasStore.setState({ detail: canvasDetail, activeCanvasId: "c1", focusCanvasNode: focusSpy });
    useWorkspaceStore.setState({ activePage: "bots", deskTool: "canvas", memoryViewMode: "graph" });

    render(
      <>
        <CanvasActiveAgentsBar canvasId="c1" zh={false} />
        <NodePresenceHarness canvasId="c1" nodeId="n_auth" />
      </>,
    );

    // Node strip renders both active agents, prioritizing needs-approval first
    const strip = screen.getByLabelText("Active agents on node");
    const buttons = strip.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveTextContent("Claude");
    expect(buttons[0]).toHaveTextContent("Approve · command");
    expect(buttons[1]).toHaveTextContent("Codex");
    expect(buttons[1]).toHaveTextContent("Running edit_file");

    // Clicking the live agent pill on the node opens the right-hand Peek Drawer without leaving canvas
    fireEvent.click(buttons[0]);
    expect(useCanvasMissionStore.getState().peekSessionId).toBe("s_claude");
    expect(useWorkspaceStore.getState().deskTool).toBe("canvas");

    // Clicking a pill in the canvas-wide active roster focuses its node and opens peek
    const roster = screen.getByRole("region", { name: "Active canvas agents" });
    const codexRosterBtn = Array.from(roster.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Codex"),
    );
    expect(codexRosterBtn).toBeTruthy();
    fireEvent.click(codexRosterBtn!);
    expect(focusSpy).toHaveBeenCalledWith("n_auth", "c1");
    expect(useCanvasMissionStore.getState().peekSessionId).toBe("s_codex");
  });

  it("dispatches an agent inline from selected canvas nodes without leaving the canvas", async () => {
    const createdSession: AgentSession = {
      id: "s_new",
      canvas_id: "c1",
      title: "Auth Service",
      executor: "codex",
      bound_node_ids: ["n_auth"],
      archived: false,
    } as AgentSession;
    const createSession = vi.fn().mockResolvedValue(createdSession);
    const launch = vi.fn().mockResolvedValue(undefined);

    useAgentThreadsStore.setState({ createSession, launch });
    useCanvasStore.setState({ detail: canvasDetail, activeCanvasId: "c1", selectedNodeId: "n_auth" });
    useWorkspaceStore.setState({
      activePage: "bots",
      deskTool: "canvas",
      memoryViewMode: "graph",
      preferredCodingAgent: "codex",
    });

    render(
      <MemoryActions
        task={null}
        sessionId="s_home"
        archived={false}
        zh={false}
        onDraft={vi.fn()}
      />,
    );

    const input = screen.getByRole("textbox", { name: "Canvas dispatch instruction" });
    fireEvent.change(input, { target: { value: "Add refresh token rotation lock" } });
    fireEvent.click(screen.getByRole("button", { name: "Dispatch" }));

    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    expect(createSession).toHaveBeenCalledWith("c1", {
      title: "Auth Service",
      bound_node_ids: ["n_auth"],
      executor: "codex",
    });
    expect(launch).toHaveBeenCalledWith("c1", "coding", {
      session_id: "s_new",
      prompt: "Add refresh token rotation lock",
      coding_agent: "codex",
      focused_node_id: "n_auth",
    });
    // User stays on the live canvas and the right-hand Peek Drawer opens automatically
    expect(useWorkspaceStore.getState().deskTool).toBe("canvas");
    expect(useCanvasMissionStore.getState().peekSessionId).toBe("s_new");
  });

  it("handles repeated requestNodeDispatch triggers without causing an infinite render loop (#185)", async () => {
    useCanvasStore.setState({ detail: canvasDetail, activeCanvasId: "c1", selectedNodeId: null });
    useWorkspaceStore.setState({
      activePage: "bots",
      deskTool: "canvas",
      memoryViewMode: "graph",
      preferredCodingAgent: "codex",
    });

    render(
      <MemoryActions
        task={null}
        sessionId="s_home"
        archived={false}
        zh={false}
        onDraft={vi.fn()}
      />,
    );

    requestNodeDispatch(nodeA);
    const input = await screen.findByRole("textbox", { name: "Canvas dispatch instruction" });
    expect(input).toBeVisible();
    expect(useCanvasMissionStore.getState().dispatchNodeIds).toEqual([]);

    // Triggering again for multi-node batch dispatch also stabilizes cleanly
    useCanvasMissionStore.getState().requestDispatch(["n_auth", "n_other"]);
    await waitFor(() => expect(useCanvasMissionStore.getState().dispatchNodeIds).toEqual([]));
  });

  it("mounts CanvasAgentPeek with live AgentsStage without render loops and closes cleanly", async () => {
    const s: AgentSession = {
      id: "s_peek",
      canvas_id: "c1",
      title: "Auth Service",
      executor: "codex",
      bound_node_ids: ["n_auth"],
      archived: false,
      model: "",
      turn_count: 1,
      updated_at: "2026-01-01T00:00:00Z",
    };
    const loadHistory = vi.fn().mockResolvedValue(undefined);
    useAgentThreadsStore.setState({ sessionsById: { s_peek: s }, loadHistory });
    useCanvasStore.setState({ detail: canvasDetail, activeCanvasId: "c1" });
    useWorkspaceStore.setState({ locale: "en", activePage: "bots", deskTool: "canvas", memoryViewMode: "graph" });
    useCanvasMissionStore.getState().openPeek("s_peek");

    const openSession = vi.fn();
    const desk = {
      t: (_cn: string, en: string) => en,
      boardId: "c1",
      plan: { taskForSession: () => undefined },
      tabs: { openSession },
    } as unknown as DeskNavigation;

    render(<CanvasAgentPeek desk={desk} sessionId="s_peek" />);
    const peek = screen.getByRole("complementary", { name: "Live agent peek" });
    expect(peek).toBeVisible();
    expect(peek.querySelector(".desk-peek-exec")).toHaveTextContent("Codex");
    expect(screen.getByRole("button", { name: "Auth Service" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Close agent peek" }));
    expect(useCanvasMissionStore.getState().peekSessionId).toBeNull();
  });
});
