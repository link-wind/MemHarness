import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemCanvasApiClient } from "../../api/client";
import type { AgentSession, CanvasSnapshotDetail } from "../../api/types";
import { TopBar } from "../../components/TopBar";
import { requestSwitch, SwitchCancelledError, useSwitchGuard } from "../../runtime/switchGuard";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { AgentsPage } from "../agents/AgentsPage";
import { AgentsStage } from "../agents/AgentsStage";
import { useComposerMediaStore } from "./composer/useComposerMediaStore";
import { TranscriptTurnBody, TranscriptTurnFooter } from "./TranscriptTurns";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useSwitchGuard.setState({ pending: undefined });
  useComposerMediaStore.setState(useComposerMediaStore.getInitialState(), true);
  useAgentThreadsStore.setState(useAgentThreadsStore.getInitialState(), true);
  useCanvasStore.setState(useCanvasStore.getInitialState(), true);
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

describe("Wave 5A frontend refactoring", () => {
  it("renders shared TranscriptTurns with Chinese status translation in standalone AgentsStage", () => {
    const session: AgentSession = {
      id: "s1",
      canvas_id: "c1",
      title: "Session 1",
      executor: "builtin",
      model: "",
      turn_count: 1,
      bound_node_ids: [],
      archived: false,
      updated_at: "2026-01-01T00:00:00Z",
    };
    useWorkspaceStore.setState({ locale: "zh" });
    useAgentThreadsStore.setState({
      sessionsById: { s1: session },
      runsById: {
        r1: {
          id: "r1",
          sessionId: "s1",
          canvasId: "c1",
          prompt: "hello",
          mode: "agent",
          status: "failed",
          streamingText: "",
          streamingReasoning: "",
          liveSteps: [],
          lastSeq: 0,
          startedAt: "2026-01-01T00:00:00Z",
        },
      },
    });
    const { container } = render(<AgentsStage session={session} compact={false} />);
    expect(container.querySelector('article [role="status"]')).toHaveTextContent("失败");
  });

  it("supports direct TranscriptTurnBody and TranscriptTurnFooter reuse", () => {
    render(
      <>
        <TranscriptTurnBody
          runId="r_direct"
          status="cancelled"
          text="partial answer"
          canvasId="c1"
          latest
          zh
          promptNode={<p>prompt text</p>}
        />
        <TranscriptTurnFooter
          runId="r_direct"
          status="cancelled"
          canvasId="c1"
          zh
          reconnect={vi.fn()}
          onReconnectError={vi.fn()}
        />
      </>,
    );
    expect(screen.getByText("prompt text")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("已取消");
  });

  it("falls back to the next non-archived session when archiving the active session in AgentsPage", async () => {
    const s1: AgentSession = {
      id: "s1",
      canvas_id: "c1",
      title: "First",
      executor: "builtin",
      model: "",
      turn_count: 0,
      bound_node_ids: [],
      archived: false,
      updated_at: "2026-01-01T00:00:00Z",
    };
    const s2: AgentSession = { ...s1, id: "s2", title: "Second" };
    const updateSession = vi.fn(async (id: string, patch: Partial<AgentSession>) => {
      const updated = { ...useAgentThreadsStore.getState().sessionsById[id], ...patch };
      useAgentThreadsStore.setState((s) => ({
        sessionsById: { ...s.sessionsById, [id]: updated },
      }));
    });
    useWorkspaceStore.setState({
      locale: "zh",
      activeSessionId: "s1",
      client: {
        listSessions: vi.fn().mockResolvedValue([s1, s2]),
        listAgentRuns: vi.fn().mockResolvedValue([]),
      } as unknown as MemCanvasApiClient,
    });
    useCanvasStore.setState({ activeCanvasId: "c1" });
    useAgentThreadsStore.setState({
      sessionsById: { s1, s2 },
      updateSession,
      loadHistory: vi.fn().mockResolvedValue(undefined),
    });

    render(<AgentsPage />);
    const archiveButtons = screen.getAllByRole("button", { name: "归档" });
    fireEvent.click(archiveButtons[0]);

    await waitFor(() => expect(useWorkspaceStore.getState().activeSessionId).toBe("s2"));
    expect(screen.queryByText(/原会话不可用/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Second" })).toBeVisible();
  });

  it("ignores SwitchCancelledError in TopBar and detects media/memoryRef drafts in SwitchGuard", async () => {
    const pushToast = vi.fn();
    const client = {
      workspaceActivity: vi.fn().mockResolvedValue({}),
      openWorkspace: vi.fn(),
    } as unknown as MemCanvasApiClient;
    useWorkspaceStore.setState({
      locale: "zh",
      client,
      pushToast,
      workspace: {
        workspace_dir: "/ws-a",
        name: "A",
        canvas_count: 1,
        capsule_count: 0,
        known_workspaces: [
          { workspace_dir: "/ws-a", name: "A" },
          { workspace_dir: "/ws-b", name: "B" },
        ],
      },
      canvases: [],
    });
    useComposerMediaStore.setState({
      memoryRefsBySession: {
        s1: [{ nodeId: "m1", kind: "decision", title: "D", canvasId: "c1" }],
      },
    });

    render(<TopBar />);
    const pendingPromise = requestSwitch(client, "zh");
    await waitFor(() => expect(useSwitchGuard.getState().pending?.drafts).toBe(1));
    useSwitchGuard.getState().pending!.finish(false);
    await expect(pendingPromise).rejects.toBeInstanceOf(SwitchCancelledError);
    expect(pushToast).not.toHaveBeenCalled();

    // External workspace switch clears any pending switch prompt cleanly.
    const secondPromise = requestSwitch(client, "zh");
    await waitFor(() => expect(useSwitchGuard.getState().pending).toBeTruthy());
    useWorkspaceStore.setState({
      workspace: {
        workspace_dir: "/ws-c",
        name: "C",
        canvas_count: 1,
        capsule_count: 0,
      },
    });
    await expect(secondPromise).rejects.toBeInstanceOf(SwitchCancelledError);
    expect(useSwitchGuard.getState().pending).toBeUndefined();
  });

  it("guards enterSnapshotReplay against out-of-order stale responses", async () => {
    let resolveV1!: (value: CanvasSnapshotDetail) => void;
    let resolveV2!: (value: CanvasSnapshotDetail) => void;
    const makeSnap = (version: number): CanvasSnapshotDetail => ({
      version,
      canvas_id: "c1",
      commit_msg: `v${version}`,
      parent_version: version > 1 ? version - 1 : null,
      created_at: "2026-01-01T00:00:00Z",
      nodes: [],
      edges: [],
      diff: { added_node_ids: [], modified_node_ids: [], removed_node_ids: [] },
    });
    const getSnapshotDetail = vi.fn((_cid: string, version: number) =>
      new Promise<CanvasSnapshotDetail>((resolve) => {
        if (version === 1) resolveV1 = resolve;
        else resolveV2 = resolve;
      }),
    );
    useWorkspaceStore.setState({
      client: { getSnapshotDetail } as unknown as MemCanvasApiClient,
      pushToast: vi.fn(),
    });
    useCanvasStore.setState({ activeCanvasId: "c1", loadingReplay: false, replaySnapshot: null });

    const p1 = useCanvasStore.getState().enterSnapshotReplay(1);
    const p2 = useCanvasStore.getState().enterSnapshotReplay(2);
    resolveV2(makeSnap(2));
    await p2;
    resolveV1(makeSnap(1));
    await p1;

    expect(useCanvasStore.getState().replaySnapshot?.version).toBe(2);
    expect(useCanvasStore.getState().loadingReplay).toBe(false);
  });
});
