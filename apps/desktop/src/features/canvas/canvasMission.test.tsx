import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentSession, CanvasDetailResponse, NodeModel } from "../../api/types";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { requestNodeDispatch } from "../agents/dispatch";
import { CanvasAgentPeek } from "../bots/CanvasAgentPeek";
import { CanvasDispatchPane } from "../bots/CanvasDispatchPane";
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

  it("opens the right-hand CanvasDispatchPane from MemoryActions and dispatches with full options without leaving canvas", async () => {
    const createdSession: AgentSession = {
      id: "s_new",
      canvas_id: "c1",
      title: "Auth Service",
      executor: "codex",
      bound_node_ids: ["n_auth"],
      archived: false,
      model: "",
      turn_count: 0,
      updated_at: "2026-01-01T00:00:00Z",
    };
    const createSession = vi.fn().mockResolvedValue(createdSession);
    const launch = vi.fn().mockResolvedValue(undefined);

    useAgentThreadsStore.setState({ createSession, launch });
    useCanvasStore.setState({ detail: canvasDetail, activeCanvasId: "c1", selectedNodeId: "n_auth" });
    useWorkspaceStore.setState({
      locale: "en",
      activePage: "bots",
      deskTool: "canvas",
      memoryViewMode: "graph",
      preferredCodingAgent: "codex",
      repoStatus: {
        bound: true,
        repo_root: "/tmp/repo",
        is_git_repo: true,
        dirty_files: [],
      } as never,
      codingAgents: [
        {
          id: "codex",
          name: "Codex",
          available: true,
          supports_model_override: true,
          supports_read_only: true,
          supports_dangerous_auto: true,
          supports_acp: false,
          supports_stream_json: true,
          supports_resume: true,
          supported_permissions: ["read-only", "ask", "auto"],
          acp_supported_permissions: [],
          acp_supports_model_override: false,
          description: "",
          executable: "codex",
          permission_notes: null,
          version: "1.0",
        },
      ],
    });

    const desk = {
      zh: false,
      t: (_cn: string, en: string) => en,
      boardId: "c1",
      cid: "c1",
      archived: false,
      view: { writable: true },
      plan: {
        draftTarget: undefined,
        closed: false,
        activeTaskId: null,
        setActiveTaskId: vi.fn(),
        setSeedGoal: vi.fn(),
        setDraftSeedNodes: vi.fn(),
        taskForSession: () => undefined,
      },
      tabs: { returnToOrigin: vi.fn(), openSession: vi.fn() },
    } as unknown as DeskNavigation;

    const { rerender } = render(
      <MemoryActions
        task={null}
        sessionId="s_home"
        archived={false}
        zh={false}
        onDraft={vi.fn()}
      />,
    );

    // Bottom bar has no cramped inline textbox — clicking Dispatch agent opens the right-hand drawer
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dispatch agent" }));
    expect(useCanvasMissionStore.getState().draftNodeIds).toEqual(["n_auth"]);

    // Render the right-hand CanvasDispatchPane for those draft nodes
    rerender(<CanvasDispatchPane desk={desk} nodeIds={useCanvasMissionStore.getState().draftNodeIds} />);
    const textarea = screen.getByRole("textbox", { name: "Dispatch task instruction" });
    fireEvent.change(textarea, { target: { value: "Add refresh token rotation lock\nInclude unit tests" } });
    fireEvent.click(screen.getByRole("button", { name: "Dispatch & run" }));

    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    expect(createSession).toHaveBeenCalledWith("c1", expect.objectContaining({
      title: "Auth Service",
      bound_node_ids: ["n_auth"],
      executor: "codex",
    }));
    expect(launch).toHaveBeenCalledWith(
      "c1",
      "coding",
      expect.objectContaining({
        session_id: "s_new",
        prompt: "Add refresh token rotation lock\nInclude unit tests",
        coding_agent: "codex",
        permission_mode: "ask",
        execution_location: "direct",
        focused_node_id: "n_auth",
      }),
    );
    // Drawer transitions seamlessly from draft -> live peek without leaving canvas
    expect(useWorkspaceStore.getState().deskTool).toBe("canvas");
    expect(useCanvasMissionStore.getState().draftNodeIds).toEqual([]);
    expect(useCanvasMissionStore.getState().peekSessionId).toBe("s_new");
  });

  it("handles repeated requestNodeDispatch and openDispatch triggers cleanly without render loops (#185)", () => {
    useCanvasStore.setState({ detail: canvasDetail, activeCanvasId: "c1", selectedNodeId: null });
    useWorkspaceStore.setState({
      activePage: "bots",
      deskTool: "canvas",
      memoryViewMode: "graph",
      preferredCodingAgent: "codex",
    });

    requestNodeDispatch(nodeA);
    requestNodeDispatch(nodeA);
    expect(useCanvasMissionStore.getState().draftNodeIds).toEqual(["n_auth"]);

    useCanvasMissionStore.getState().addDraftNode("n_other");
    expect(useCanvasMissionStore.getState().draftNodeIds).toEqual(["n_auth", "n_other"]);
    useCanvasMissionStore.getState().removeDraftNode("n_other");
    expect(useCanvasMissionStore.getState().draftNodeIds).toEqual(["n_auth"]);
    useCanvasMissionStore.getState().closeDispatch();
    expect(useCanvasMissionStore.getState().draftNodeIds).toEqual([]);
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
