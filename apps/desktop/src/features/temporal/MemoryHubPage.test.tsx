import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { MemCanvasApiClient } from "../../api/client";
import { ActivityRail } from "../../components/ActivityRail";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { MemoryHubPage } from "./MemoryHubPage";
import { TemporalGraphCanvas } from "./TemporalGraphCanvas";
import { adaptLiveSnapshot, type ApiTemporalSnapshot } from "./temporalLiveAdapter";
import { MOCK_EDGES } from "./temporalMockEdges";
import { MOCK_ENTITIES, TEMPORAL_MILESTONES } from "./temporalMockGraph";
import { filterGraphAsOf } from "./temporalService";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

it("renders MemoryHubPage in both Chinese and English with preview dataset indicator", () => {
  useWorkspaceStore.setState({ locale: "zh", client: null });
  const { rerender } = render(<MemoryHubPage />);
  expect(screen.getByRole("heading", { name: "时序记忆中枢" })).toBeVisible();
  expect(screen.getByText("Preview Dataset · 离线预览模式")).toBeVisible();
  expect(screen.getByRole("tab", { name: "时序图谱" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "跨工具接入" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "检索 X 光" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "LongMemEval 评测" })).toBeVisible();

  useWorkspaceStore.setState({ locale: "en" });
  rerender(<MemoryHubPage />);
  expect(screen.getByText("Preview Dataset · Backend Offline")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Temporal Memory Hub" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Temporal Graph" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Cross-Tool MCP" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Retrieval X-Ray" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "LongMemEval" })).toBeVisible();
});

it("updates active and invalidated edge counts deterministically when moving the time-travel slider", () => {
  useWorkspaceStore.setState({ locale: "en", client: null });
  render(<MemoryHubPage />);

  const slider = screen.getByRole("slider", { name: "Time-travel slider" });
  const liveExpected = filterGraphAsOf(MOCK_ENTITIES, MOCK_EDGES, TEMPORAL_MILESTONES[4].iso);
  expect(screen.getByTestId("active-edge-count")).toHaveTextContent(`${liveExpected.activeEdges.length} active`);
  expect(screen.getByTestId("invalidated-edge-count")).toHaveTextContent(`${liveExpected.invalidatedEdges.length} invalidated`);

  fireEvent.change(slider, { target: { value: "0" } });
  const earlyExpected = filterGraphAsOf(MOCK_ENTITIES, MOCK_EDGES, TEMPORAL_MILESTONES[0].iso);
  expect(screen.getByTestId("active-edge-count")).toHaveTextContent(`${earlyExpected.activeEdges.length} active`);
  expect(screen.getByTestId("invalidated-edge-count")).toHaveTextContent(`${earlyExpected.invalidatedEdges.length} invalidated`);
  expect(earlyExpected.invalidatedEdges.length).toBeLessThan(liveExpected.invalidatedEdges.length);

  fireEvent.click(screen.getByRole("button", { name: "2026-08" }));
  const augExpected = filterGraphAsOf(MOCK_ENTITIES, MOCK_EDGES, TEMPORAL_MILESTONES[2].iso);
  expect(screen.getByTestId("active-edge-count")).toHaveTextContent(`${augExpected.activeEdges.length} active`);
  expect(screen.getByTestId("invalidated-edge-count")).toHaveTextContent(`${augExpected.invalidatedEdges.length} invalidated`);
});

it("soft-invalidates and restores the selected edge immediately in the inspector", () => {
  useWorkspaceStore.setState({ locale: "en", client: null });
  render(<MemoryHubPage />);

  const beforeActive = filterGraphAsOf(MOCK_ENTITIES, MOCK_EDGES, TEMPORAL_MILESTONES[4].iso).activeEdges.length;
  fireEvent.click(screen.getByRole("button", { name: /Soft-invalidate fact/i }));
  expect(screen.getByTestId("active-edge-count")).toHaveTextContent(`${beforeActive - 1} active`);

  fireEvent.click(screen.getByRole("button", { name: /Restore as active fact/i }));
  expect(screen.getByTestId("active-edge-count")).toHaveTextContent(`${beforeActive} active`);
});

it("switches across all 4 flagship sub-tabs and triggers Abstention Guard on unknown queries", () => {
  useWorkspaceStore.setState({ locale: "en", client: null });
  render(<MemoryHubPage />);

  fireEvent.click(screen.getByRole("tab", { name: "Cross-Tool MCP" }));
  expect(screen.getByRole("heading", { name: "Claude Code" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Codex CLI" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Cursor" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "T3 Code" })).toBeVisible();
  expect(screen.getByText("OpenViking Namespaces")).toBeVisible();

  fireEvent.click(screen.getByRole("tab", { name: "Retrieval X-Ray" }));
  expect(screen.getByText("Compiled Context Packet")).toBeVisible();
  expect(screen.getByText(/Filtered Out by Bi-Temporal Guard/)).toBeVisible();
  const input = screen.getByRole("textbox", { name: "Retrieval query" });
  fireEvent.change(input, { target: { value: "quantum flux capacitor secret key" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Abstention Guard Triggered");

  fireEvent.click(screen.getByRole("tab", { name: "LongMemEval" }));
  expect(screen.getByRole("img", { name: "LongMemEval 5-axis radar chart" })).toBeVisible();
  expect(screen.getByText(/Preview Benchmark Layout/)).toBeVisible();
  expect(screen.getByText("Baseline Metric Comparison")).toBeVisible();
});

it("places Memory Hub first in ActivityRail while keeping existing navigation buttons intact", () => {
  useWorkspaceStore.setState({ locale: "en", activePage: "bots" });
  render(<ActivityRail />);
  const navButtons = screen.getAllByRole("button");
  expect(navButtons[0]).toHaveAccessibleName("Memory Hub");
  expect(navButtons[1]).toHaveAccessibleName("Bot home");
  expect(navButtons[2]).toHaveAccessibleName("Canvas");
  expect(navButtons[3]).toHaveAccessibleName("Agents");
  expect(navButtons[4]).toHaveAccessibleName("Files & Git");

  fireEvent.click(navButtons[0]);
  expect(useWorkspaceStore.getState()).toMatchObject({
    activePage: "bots",
    deskTool: "canvas",
    memoryViewMode: "list",
  });
});

it("shows live empty-graph banner, opens Remember drawer, posts episodes, and syncs CLI sessions", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/temporal/snapshot") && method === "GET") {
      return new Response(
        JSON.stringify({
          is_live: true,
          as_of: "2026-12-25T08:00:00Z",
          entities: [],
          edges: [],
          active_edges: [],
          invalidated_edges: [],
          episodes: [],
          namespaces: [],
          tools: [
            {
              tool: "claude_code",
              display_name: "Claude Code",
              status: "idle",
              episode_count: 0,
              last_synced_at: "",
              transport: "stdio",
              config_path: "/tmp/.claude.json",
              config_detected: false,
              cli_command: "memharness mcp-install --target claude",
              mcp_snippet: "{}",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/api/temporal/episodes") && method === "POST") {
      return new Response(JSON.stringify({ deduplicated: false }), { status: 200 });
    }
    if (url.endsWith("/api/temporal/sync-sessions") && method === "POST") {
      return new Response(
        JSON.stringify({
          source: "all",
          scanned_files: 1,
          imported_episodes: 2,
          deduplicated_episodes: 0,
          skipped_turns: 0,
          created_edges: 2,
          errors: [],
          by_tool: { claude_code: 2 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("{}", { status: 404 });
  });

  const client = new MemCanvasApiClient({ mode: "web", baseUrl: "http://127.0.0.1:8765", token: "tok-test" });
  useWorkspaceStore.setState({ locale: "en", client });
  render(<MemoryHubPage />);

  await waitFor(() => {
    expect(screen.getByText(/Live API Connected/)).toBeVisible();
  });
  expect(screen.getByText(/Empty Graph/)).toBeVisible();

  fireEvent.click(screen.getAllByRole("button", { name: "Add Memory" })[0]);
  fireEvent.change(screen.getByRole("textbox", { name: "Memory content" }), {
    target: { value: "MemHarness uses WAL mode." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => {
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:8765/api/temporal/episodes",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer tok-test" }),
      }),
    );
  });

  fireEvent.click(screen.getByRole("tab", { name: "Cross-Tool MCP" }));
  fireEvent.click(screen.getByRole("button", { name: "Sync CLI Sessions" }));
  await waitFor(() => {
    expect(screen.getByText(/\+2 imported/)).toBeVisible();
  });
});

it("separates parallel curved edge labels in TemporalGraphCanvas so they do not overlap", () => {
  const pairEntities = [
    {
      id: "n1",
      kind: "module" as const,
      name: { zh: "A", en: "A" },
      namespace: "mem://test",
      summary: { zh: "A", en: "A" },
      created_at: "2026-01-01T00:00:00Z",
      x: 200,
      y: 260,
    },
    {
      id: "n2",
      kind: "decision" as const,
      name: { zh: "B", en: "B" },
      namespace: "mem://test",
      summary: { zh: "B", en: "B" },
      created_at: "2026-01-01T00:00:00Z",
      x: 700,
      y: 260,
    },
  ];
  const baseEdge = {
    source_id: "n1",
    target_id: "n2",
    relation: "USES" as const,
    valid_at: "2026-01-01T00:00:00Z",
    created_at: "2026-01-01T00:00:00Z",
    expired_at: null,
    superseded_by: null,
    source_tool: "claude_code" as const,
    namespace: "mem://test",
    confidence: 0.9,
    source_episode_id: "ep1",
    keywords: [],
  };
  const { container } = render(
    <TemporalGraphCanvas
      zh={false}
      entities={pairEntities}
      activeEdges={[{ ...baseEdge, id: "e-new", fact: { zh: "New fact", en: "New fact" }, invalid_at: null }]}
      invalidatedEdges={[{ ...baseEdge, id: "e-old", fact: { zh: "Old fact", en: "Old fact" }, invalid_at: "2026-05-01T00:00:00Z" }]}
      showInvalidated
      selectedEdgeId={null}
      selectedEntityId={null}
      onSelectEdge={() => {}}
      onSelectEntity={() => {}}
    />,
  );
  const groups = Array.from(container.querySelectorAll('g[role="button"] g[transform^="translate("]'));
  expect(groups.length).toBe(2);
  const coords = groups.map((g) => {
    const match = (g.getAttribute("transform") ?? "").match(/translate\(([-\d.]+),\s*([-\d.]+)\)/);
    return { x: Number(match?.[1] ?? 0), y: Number(match?.[2] ?? 0) };
  });
  const dist = Math.hypot(coords[1].x - coords[0].x, coords[1].y - coords[0].y);
  expect(dist).toBeGreaterThan(60);
});

it.each([
  ["retrieval_bitemporal", "Retrieval Score"],
  ["qa_end_to_end", "Overall Acc"],
])("renders LongMemEval_S metrics for %s", async (mode, header) => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/api/temporal/eval")) {
      return new Response(
        JSON.stringify({
          run_id: "longmemeval-s-500-live",
          generated_at: "2026-12-25T08:45:00Z",
          dataset: "xiaowu0162/longmemeval-cleaned",
          dataset_label: {
            zh: "官方 LongMemEval_S · 500 题真实检索与双时态评测",
            en: "Official LongMemEval_S · 500 Questions (Retrieval + Bi-Temporal Eval)",
          },
          total_questions: 500,
          eval_mode: mode,
          is_preview: false,
          avg_full_haystack_tokens: 112000,
          baselines: [
            {
              id: "full_context",
              label: { zh: "最近窗口 (4k)", en: "Recency Window (4k)" },
              overall_accuracy: 10.0,
              recall_at_5: 12.0,
              avg_context_tokens: 112000,
              window_tokens: 3074,
              scores: { info_extraction: 10, multi_session: 5, knowledge_updates: 8, temporal_reasoning: 9, abstention: 0 },
            },
            {
              id: "memharness_bitemporal",
              label: { zh: "MemHarness 双时态图谱 (生产引擎)", en: "MemHarness Bi-Temporal (Live Engine)" },
              overall_accuracy: 81.2,
              recall_at_5: 88.5,
              avg_context_tokens: 920,
              scores: { info_extraction: 89, multi_session: 74, knowledge_updates: 84, temporal_reasoning: 80, abstention: 67 },
            },
          ],
          cases: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("{}", { status: 404 });
  });

  const client = new MemCanvasApiClient({ mode: "web", baseUrl: "http://127.0.0.1:8765", token: "tok-eval" });
  useWorkspaceStore.setState({ locale: "en", client });
  render(<MemoryHubPage />);
  fireEvent.click(screen.getByRole("tab", { name: "LongMemEval" }));

  await waitFor(() => {
    expect(screen.getByText("Verified Official LongMemEval_S · 500 Questions")).toBeVisible();
  });
  expect(screen.getByRole("columnheader", { name: header })).toBeVisible();
  expect(screen.getByRole("cell", { name: (3074).toLocaleString() })).toBeVisible();
  expect(screen.getByText("81.2%")).toBeVisible();
  expect(screen.getByText("920")).toBeVisible();
});

function liveSnapshot(label: string): ApiTemporalSnapshot {
  return {
    is_live: true, as_of: "2026-12-25T08:00:00Z", entities: [], edges: [], episodes: [],
    active_edges: [], invalidated_edges: [], tools: [],
    namespaces: [{ uri: "mem://" + label, label, count: 0, children: [] }],
  };
}

const workspace = { workspace_dir: "/first", name: "Project", canvas_count: 0, capsule_count: 0 };

async function renderLiveHub() {
  const snapshot = vi.fn(async () => Response.json(liveSnapshot("First namespace")));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).endsWith("/api/temporal/snapshot") ? snapshot() : new Response(null, { status: 404 }),
  );
  const client = new MemCanvasApiClient({ mode: "web", baseUrl: "http://localhost", token: null });
  useWorkspaceStore.setState({ client, workspace, locale: "en" });
  render(<MemoryHubPage />);
  fireEvent.click(screen.getByRole("tab", { name: "Cross-Tool MCP" }));
  expect(await screen.findByText("First namespace")).toBeVisible();
  return snapshot;
}

it("reloads the same connection on directory and project changes and ignores late snapshots", async () => {
  const snapshot = await renderLiveHub();
  let finish!: (response: Response) => void;
  snapshot.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
  act(() => { window.dispatchEvent(new Event("memharness:temporal-updated")); });
  expect(snapshot).toHaveBeenCalledTimes(2);

  const second = { ...workspace, workspace_dir: "/second" };
  snapshot.mockResolvedValueOnce(Response.json(liveSnapshot("Second namespace")));
  act(() => useWorkspaceStore.setState({ workspace: second }));
  expect(await screen.findByText("Second namespace")).toBeVisible();
  await act(async () => finish(Response.json(liveSnapshot("Stale namespace"))));
  expect(screen.getByText("Second namespace")).toBeVisible();

  snapshot.mockResolvedValueOnce(Response.json(liveSnapshot("Another project")));
  act(() => useWorkspaceStore.setState({ workspace: { ...second, project_id: "another" } }));
  expect(await screen.findByText("Another project")).toBeVisible();
  expect(snapshot).toHaveBeenCalledTimes(4);
});

it("refreshes on temporal updates and removes the listener on unmount", async () => {
  const snapshot = await renderLiveHub();
  snapshot.mockResolvedValueOnce(Response.json(liveSnapshot("Updated namespace")));
  fireEvent(window, new Event("memharness:temporal-updated"));
  expect(await screen.findByText("Updated namespace")).toBeVisible();
  cleanup();
  fireEvent(window, new Event("memharness:temporal-updated"));
  expect(snapshot).toHaveBeenCalledTimes(2);
});

it("preserves extractor predicates, normalizes custom relations and defaults only blank input", () => {
  const api = liveSnapshot("Facts");
  const known = ["LIVES_IN", "WORKS_AT", "WORKS_ON", "PREFERS", "REQUIRES", "RECORDED_NOTE"];
  api.edges = [...known, "REPLACED_BY", " replaced   by ", "  "].map((predicate, i) => ({
    id: String(i), predicate, source_id: "a", target_id: "b", source_name: "A", target_name: "B",
    fact_text: "A relates to B", namespace: "mem://Facts", source_tool: "manual", source_episode_id: "ep",
    confidence: 1, valid_at: api.as_of, created_at: api.as_of, invalid_at: null, expired_at: null, superseded_by: null,
  }));
  expect(adaptLiveSnapshot(api).edges.map((edge) => edge.relation)).toEqual([
    ...known, "REPLACED_BY", "REPLACED_BY", "USES",
  ]);
});
