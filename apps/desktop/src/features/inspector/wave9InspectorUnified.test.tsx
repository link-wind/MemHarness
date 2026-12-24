import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MemCanvasApiClient } from "../../api/client";
import type { CanvasDetailResponse, CodingAgentInfo, PersistedAgentRun } from "../../api/types";
import { useAgentThreadsStore, type ThreadRun } from "../../stores/useAgentThreadsStore";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useInspectorStore } from "../../stores/useInspectorStore";
import { flushStreamingDeltas, useStreamingTextStore } from "../../stores/useStreamingTextStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { AgentRunComposer } from "./AgentRunComposer";
import { AgentRunTab } from "./AgentRunTab";
import { InspectorAnswer, InspectorReasoning } from "./InspectorOutput";

const canvasId = "canvas-w9";
const workspaceDir = "/work/w9";

const detail: CanvasDetailResponse = {
  canvas: {
    id: canvasId,
    title: "Wave 9 Canvas",
    description: "",
    working_rev: 3,
    latest_version: 0,
    owner_scope: "human",
    created_at: "",
    updated_at: "",
  },
  nodes: [],
  edges: [],
  imports: [],
  imported_capsules: {},
  view_states: [],
};

const codexAgent: CodingAgentInfo = {
  id: "codex",
  name: "Codex",
  available: true,
  executable: "/bin/codex",
  version: "1.0.0",
  supports_stream_json: true,
  supports_resume: true,
  supports_acp: false,
  description: "",
  supported_permissions: ["read-only", "ask", "auto"],
  supports_read_only: true,
  supports_model_override: true,
  supports_dangerous_auto: true,
  acp_supported_permissions: [],
  acp_supports_model_override: false,
  permission_notes: null,
};

function makeThreadRun(overrides: Partial<ThreadRun> = {}): ThreadRun {
  return {
    id: "run-live-1",
    sessionId: "sess-live-1",
    canvasId,
    prompt: "Audit architecture",
    mode: "agent",
    status: "running",
    lastSeq: 1,
    liveSteps: [],
    streamingText: "",
    streamingReasoning: "",
    ...overrides,
  };
}

describe("Wave 9C unified Canvas Copilot", () => {
  const client = {
    listAgentRuns: vi.fn<MemCanvasApiClient["listAgentRuns"]>(),
    getCanvasDetail: vi.fn<MemCanvasApiClient["getCanvasDetail"]>(),
    listCanvasEvents: vi.fn<MemCanvasApiClient["listCanvasEvents"]>(),
    getRepoStatus: vi.fn<MemCanvasApiClient["getRepoStatus"]>(),
    lintCanvas: vi.fn(),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    client.listAgentRuns.mockResolvedValue([]);
    client.getCanvasDetail.mockResolvedValue(detail);
    client.listCanvasEvents.mockResolvedValue([]);
    client.getRepoStatus.mockResolvedValue({
      bound: true,
      is_git_repo: true,
      repo: null,
      repo_root: "/repo",
      branch: "main",
      head_sha: "",
      dirty_files: [],
      stale_code_ref_count: 0,
      missing_code_ref_count: 0,
    });
    client.lintCanvas.mockResolvedValue(null);

    useStreamingTextStore.getState().reset();
    useAgentThreadsStore.getState().reset();
    useInspectorStore.setState(useInspectorStore.getInitialState());
    useWorkspaceStore.setState({
      ...useWorkspaceStore.getInitialState(),
      client: client as unknown as MemCanvasApiClient,
      workspace: { workspace_dir: workspaceDir, name: "W9", canvas_count: 1, capsule_count: 0, repo_root: "/repo" },
      canvases: [detail.canvas],
      codingAgents: [codexAgent],
      locale: "en",
      activePage: "canvas",
      deskTool: null,
      pushToast: vi.fn(),
    });
    useCanvasStore.setState({ ...useCanvasStore.getInitialState(), activeCanvasId: canvasId, detail });
  });

  afterEach(() => {
    cleanup();
    useStreamingTextStore.getState().reset();
    useInspectorStore.getState().resetForContextSwitch();
  });

  it("streams InspectorAnswer and InspectorReasoning via useLiveStream and detaches when idle", () => {
    const runId = "run-stream-test";
    const { rerender } = render(
      <>
        <InspectorAnswer id={runId} streaming content="initial answer" />
        <InspectorReasoning id={runId} streaming fallback="initial thought" locale="en" />
      </>
    );

    expect(screen.getByText("initial answer")).toBeVisible();
    expect(screen.getByText("initial thought")).toBeInTheDocument();

    act(() => {
      useStreamingTextStore.getState().appendDelta(runId, "Live token chunk", "Live reasoning chunk");
      flushStreamingDeltas();
    });

    expect(screen.getByText("Live token chunk")).toBeVisible();
    expect(screen.getByText("Live reasoning chunk")).toBeInTheDocument();
    expect(useInspectorStore.getState().streamingText).toBe("");
    expect(useInspectorStore.getState().streamingReasoning).toBe("");

    rerender(
      <>
        <InspectorAnswer id={runId} streaming={false} content="Final saved answer" />
        <InspectorReasoning id={runId} streaming={false} fallback="Final saved thought" locale="en" />
      </>
    );

    expect(screen.getByText("Final saved answer")).toBeVisible();
    expect(screen.getByText("Final saved thought")).toBeInTheDocument();

    act(() => {
      useStreamingTextStore.getState().appendDelta(runId, " ignored-late", " ignored-thought");
      flushStreamingDeltas();
    });

    expect(screen.getByText("Final saved answer")).toBeVisible();
    expect(screen.queryByText(/ignored-late/)).not.toBeInTheDocument();
    expect(screen.getByText("Final saved thought")).toBeInTheDocument();
    expect(screen.queryByText(/ignored-thought/)).not.toBeInTheDocument();
  });

  it("skips redundant useInspectorStore updates on non-structural text changes while projecting HITL and completion", async () => {
    const initialSteps: ThreadRun["liveSteps"] = [
      { step: 1, assistant_content: "", tool_calls: [], compiled_tokens: 0, expansion_hint_count: 0 },
    ];
    const baseRun = makeThreadRun({ liveSteps: initialSteps });
    useInspectorStore.setState({
      agentRunning: true,
      liveSteps: initialSteps,
      runSessionById: { [baseRun.id]: baseRun.sessionId },
      runScope: {
        workspaceDir,
        canvasId,
        canvasTitle: detail.canvas.title,
        mode: "architect",
        runId: baseRun.id,
        restored: true,
      },
    });
    useAgentThreadsStore.setState({ runsById: { [baseRun.id]: baseRun } });

    const listener = vi.fn();
    const unsubscribe = useInspectorStore.subscribe(listener);

    act(() => {
      useAgentThreadsStore.setState({
        runsById: {
          [baseRun.id]: {
            ...baseRun,
            streamingText: "token 1 token 2",
            streamingReasoning: "thinking...",
          },
        },
      });
    });

    expect(listener).not.toHaveBeenCalled();
    expect(useInspectorStore.getState().streamingText).toBe("");
    expect(useInspectorStore.getState().streamingReasoning).toBe("");

    const approval = {
      kind: "approval" as const,
      run_id: baseRun.id,
      session_id: baseRun.sessionId,
      canvas_id: canvasId,
      call_id: "c1",
      approval_id: "ap-1",
      name: "upsert_node",
      args: {},
    };
    act(() => {
      useAgentThreadsStore.setState({ inboxById: { [`${baseRun.id}:ap-1`]: approval } });
    });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(useInspectorStore.getState().pendingApproval).toEqual(approval);

    const question = {
      kind: "question" as const,
      run_id: baseRun.id,
      session_id: baseRun.sessionId,
      canvas_id: canvasId,
      call_id: "c2",
      question_id: "q-1",
      questions: [{ question: "Proceed?", options: [{ label: "Yes" }] }],
    };
    act(() => {
      useAgentThreadsStore.setState({
        inboxById: { [`${baseRun.id}:q-1`]: question },
      });
    });

    expect(useInspectorStore.getState().pendingApproval).toBeNull();
    expect(useInspectorStore.getState().pendingQuestion).toEqual(question);

    act(() => {
      useAgentThreadsStore.setState({
        runsById: { [baseRun.id]: { ...baseRun, status: "completed" } },
      });
    });

    expect(useInspectorStore.getState().agentRunning).toBe(false);
    expect(useInspectorStore.getState().runScope).toBeNull();
    expect(useInspectorStore.getState().pendingQuestion).toBeNull();
    await waitFor(() => expect(client.listAgentRuns).toHaveBeenCalledWith(canvasId, 15));
    unsubscribe();
  });

  it("renders an enabled Stop button in AgentRunComposer during agentRunning and cancels on click or Escape", () => {
    const onCancel = vi.fn();
    const onRun = vi.fn();
    const { rerender } = render(
      <AgentRunComposer
        locale="en"
        gitBound
        isCode={false}
        hasInteractiveSlot={false}
        agentRunning
        agentPrompt=""
        promptLabel="Ask Agent"
        canRun={false}
        copilotMode="architect"
        codingAgents={[codexAgent]}
        selectedCodingAgent="codex"
        location="direct"
        codingPermission="ask"
        supportedPermissions={["read-only", "ask", "auto"]}
        onPromptChange={vi.fn()}
        onSelectCodingAgent={vi.fn()}
        onCopilotModeChange={vi.fn()}
        onLocationChange={vi.fn()}
        onPermissionChange={vi.fn()}
        onRun={onRun}
        onCancel={onCancel}
      />
    );

    const stopBtn = screen.getByRole("button", { name: "Stop run" });
    expect(stopBtn).toBeEnabled();
    fireEvent.click(stopBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);

    const textarea = screen.getByRole("textbox", { name: "Ask Agent" });
    fireEvent.keyDown(textarea, { key: "Escape", isComposing: true });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);

    rerender(
      <AgentRunComposer
        locale="zh"
        gitBound
        isCode={false}
        hasInteractiveSlot={false}
        agentRunning
        agentPrompt=""
        promptLabel="输入指令"
        canRun={false}
        copilotMode="architect"
        codingAgents={[codexAgent]}
        selectedCodingAgent="codex"
        location="direct"
        codingPermission="ask"
        supportedPermissions={["read-only", "ask", "auto"]}
        onPromptChange={vi.fn()}
        onSelectCodingAgent={vi.fn()}
        onCopilotModeChange={vi.fn()}
        onLocationChange={vi.fn()}
        onPermissionChange={vi.fn()}
        onRun={onRun}
        onCancel={onCancel}
      />
    );

    const zhStopBtn = screen.getByRole("button", { name: "停止运行" });
    expect(zhStopBtn).toBeEnabled();
    fireEvent.click(zhStopBtn);
    expect(onCancel).toHaveBeenCalledTimes(3);
  });

  it("bridges a saved inspector session into the main desk chat via Continue in Chat", async () => {
    const savedRun: PersistedAgentRun = {
      id: "run-saved-1",
      session_id: "sess-saved-1",
      canvas_id: canvasId,
      actor_id: "human",
      model: "codex",
      prompt: "Summarize this canvas",
      status: "completed",
      final_answer: "Here is the summary.",
      steps_taken: 1,
      terminated_reason: "completed",
      cost: {
        llm_calls: 1,
        prompt_tokens: 10,
        completion_tokens: 20,
        cache_hit_tokens: 0,
        tool_calls: 0,
        expand_calls: 0,
        estimated_cost_usd: 0,
      },
      traces: [],
      config: { mode: "architect" },
      created_at: "2026-12-24T10:00:00Z",
      finished_at: "2026-12-24T10:00:05Z",
    };
    client.listAgentRuns.mockResolvedValue([savedRun]);

    render(<AgentRunTab />);
    expect(await screen.findByText("Here is the summary.")).toBeVisible();

    const bridgeBtn = screen.getByRole("button", { name: "Continue in Chat" });
    fireEvent.click(bridgeBtn);

    expect(useWorkspaceStore.getState()).toMatchObject({
      activePage: "bots",
      deskTool: null,
      activeSessionId: "sess-saved-1",
      pendingDeskSession: { id: "sess-saved-1", canvasId },
    });
  });

  it("bridges a live inspector session from embedded canvas back to BotHome chat", () => {
    const liveRun = makeThreadRun({ id: "run-live-bridge", sessionId: "sess-live-bridge" });
    useWorkspaceStore.setState({ activePage: "bots", deskTool: "canvas", canvasOriginId: canvasId, locale: "zh" });
    useAgentThreadsStore.setState({ runsById: { [liveRun.id]: liveRun } });
    useInspectorStore.setState({
      agentRunning: true,
      runScope: {
        workspaceDir,
        canvasId,
        canvasTitle: detail.canvas.title,
        mode: "architect",
        runId: liveRun.id,
      },
    });

    render(<AgentRunTab />);
    fireEvent.click(screen.getByRole("button", { name: "在主对话中打开" }));

    expect(useWorkspaceStore.getState()).toMatchObject({
      activePage: "bots",
      deskTool: null,
      activeSessionId: "sess-live-bridge",
      pendingDeskSession: { id: "sess-live-bridge", canvasId },
    });
  });
});
