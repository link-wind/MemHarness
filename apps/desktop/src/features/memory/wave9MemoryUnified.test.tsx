import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemCanvasApiClient } from "../../api/client";
import type { MemoryCandidateRecord, MemoryItem, ModuleIndexResponse } from "../../api/types";
import { runtimeSync } from "../../runtime/runtimeSync";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { ProjectMemoryListView } from "./ProjectMemoryListView";
import { ProjectMemoryPanel } from "./ProjectMemoryPanel";

const sampleItem: MemoryItem = {
  id: "item-1",
  kind: "decision",
  category: "decision",
  title: "Use local SQLite index",
  content: "Keep indexing local for offline startup.",
  provenance: "human_decision",
  auto_captured: false,
  source_run_id: null,
  source_refs: ["src/index.ts"],
  drifted: false,
  drifted_files: [],
  pinned: false,
  created_at: "2026-12-20T00:00:00Z",
  updated_at: new Date().toISOString(),
};

const sampleModules: ModuleIndexResponse = {
  canvas_id: "c1",
  working_rev: 3,
  latest_version: 2,
  repo_bound: true,
  static_refreshed: false,
  missing_info: [],
  modules: [
    {
      id: "m1",
      kind: "module",
      title: "Memory Core",
      purpose: "Stores project memory nodes",
      provenance: "human_decision",
      status: "active",
      entrypoints: ["src/memory.ts"],
      code_refs: [],
      dependencies: [],
      linked_tasks: [],
      layout_pinned: true,
      position: { x: 0, y: 0 },
      content_hash: "h1",
    },
  ],
  inferred_candidates: [],
};

function makeCandidate(status: MemoryCandidateRecord["status"] = "pending"): MemoryCandidateRecord {
  return {
    id: "mc1",
    canvas_id: "c1",
    task_id: "t1",
    item_id: "i1",
    attempt_id: "a1",
    run_id: "r1",
    kind: "decision",
    title: "Prefer unified memory bar",
    content: "Group entries, candidates and modules together.",
    old_value: null,
    applicable_modules: ["m1"],
    source_run_id: "run_1234567890",
    source_commit_sha: "abc1234567",
    requires_merged_sha: null,
    test_summary: "passed",
    base_working_rev: 3,
    target_node_id: null,
    target_hash: null,
    status,
    accepted_node_id: status === "accepted" ? "node-1" : null,
    snapshot_version: status === "accepted" ? 2 : null,
    current_working_rev: 3,
    created_at: "2026-12-20T00:00:00Z",
    updated_at: "2026-12-20T00:00:00Z",
  };
}

function makeMockClient() {
  let candidates = [makeCandidate("pending")];
  return {
    listMemoryItems: vi.fn(async () => ({
      canvas_id: "c1",
      items: [sampleItem],
      forgotten_count: 0,
    })),
    listForgottenMemories: vi.fn(async () => []),
    addMemoryItem: vi.fn(async () => ({})),
    updateMemoryItem: vi.fn(async () => ({})),
    forgetMemoryItem: vi.fn(async () => ({ forgotten_id: "f1" })),
    restoreForgottenMemory: vi.fn(async () => ({})),
    latestMemoryTidy: vi.fn(async () => null),
    listMemorySalvage: vi.fn(async () => ({ candidates: [] })),
    getCanvasModules: vi.fn(async () => sampleModules),
    refreshCanvasModules: vi.fn(async () => ({ ...sampleModules, static_refreshed: true })),
    listMemoryCandidates: vi.fn(async () => candidates),
    reviewMemoryCandidate: vi.fn(async (_cid: string, id: string, body: { action: string }) => {
      if (body.action === "accept") {
        candidates = candidates.map((c) =>
          c.id === id ? { ...c, status: "accepted", accepted_node_id: "node-1", snapshot_version: 2 } : c,
        );
      }
      return { status: body.action === "accept" ? "accepted" : body.action };
    }),
    compareMemoryVersion: vi.fn(async () => ({
      canvas_id: "c1",
      node_id: "m1",
      read_only: true,
      historical: { source: "canvas_snapshot", version: 2, hash: "old", title: "Old", content: "old snapshot" },
      current: { working_rev: 3, hash: "new", title: "New", content: "current snapshot", status: "active" },
      changed: true,
    })),
  };
}

describe("Wave 9A Unified Project Memory Workbench", () => {
  beforeEach(() => {
    useCanvasStore.setState({
      activeCanvasId: "c1",
      detail: undefined,
      focusCanvasNode: vi.fn(),
      refreshActiveCanvas: vi.fn().mockResolvedValue(undefined),
    } as never);
    useModalStore.setState({ settingsModalOpen: false, settingsModalTab: "general" });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
    useModalStore.setState({ settingsModalOpen: false, settingsModalTab: "general" });
  });

  it("renders Items by default with add/search/filter controls intact", async () => {
    const client = makeMockClient();
    useWorkspaceStore.setState({ client: client as unknown as MemCanvasApiClient, pushToast: vi.fn() });

    render(<ProjectMemoryListView canvasId="c1" zh />);
    expect(screen.getByRole("region", { name: "项目记忆清单" })).toBeVisible();
    expect(await screen.findByText("Use local SQLite index")).toBeVisible();
    expect(screen.getByLabelText("添加项目记忆")).toBeVisible();
    expect(screen.getByLabelText("搜索项目记忆")).toBeVisible();
    expect(screen.getByRole("button", { name: "全部" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("tab", { name: /记忆条目/ })).toHaveAttribute("aria-selected", "true");
  });

  it("shows pending candidate count, switches to Candidates tab, accepts candidate, and syncs live", async () => {
    const client = makeMockClient();
    useWorkspaceStore.setState({ client: client as unknown as MemCanvasApiClient, pushToast: vi.fn() });

    render(<ProjectMemoryListView canvasId="c1" zh />);
    const candTab = await screen.findByRole("tab", { name: "待审候选 (1)" });
    fireEvent.click(candTab);

    expect(await screen.findByText("Prefer unified memory bar")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /采纳/ }));

    await waitFor(() => expect(client.reviewMemoryCandidate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("tab", { name: "待审候选" })).toBeVisible());
    expect(useCanvasStore.getState().refreshActiveCanvas).toHaveBeenCalledTimes(1);

    // Triggering runtimeSync.homeChanged reloads live counts/modules
    const callsBefore = client.listMemoryCandidates.mock.calls.length;
    runtimeSync.homeChanged("c1");
    await waitFor(() => expect(client.listMemoryCandidates.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("switches to Modules tab, lists modules, and invokes onDraftFromModules", async () => {
    const client = makeMockClient();
    const onDraftFromModules = vi.fn();
    useWorkspaceStore.setState({ client: client as unknown as MemCanvasApiClient, pushToast: vi.fn() });

    render(<ProjectMemoryListView canvasId="c1" zh onDraftFromModules={onDraftFromModules} />);
    const modTab = await screen.findByRole("tab", { name: "模块索引 (1)" });
    fireEvent.click(modTab);

    expect(await screen.findByText("Memory Core")).toBeVisible();
    fireEvent.click(screen.getByLabelText("Memory Core"));
    fireEvent.click(screen.getByRole("button", { name: /从 1 个模块发起草案/ }));
    expect(onDraftFromModules).toHaveBeenCalledWith(["m1"]);

    fireEvent.click(screen.getByRole("button", { name: /对比历史版本/ }));
    await waitFor(() => expect(screen.getByTestId("memory-version-compare")).toHaveTextContent("old snapshot"));
  });

  it("opens Settings modal on memory tab when clicking MEMORY.md", async () => {
    const client = makeMockClient();
    useWorkspaceStore.setState({ client: client as unknown as MemCanvasApiClient, pushToast: vi.fn() });

    render(<ProjectMemoryListView canvasId="c1" zh />);
    fireEvent.click(screen.getByRole("button", { name: /MEMORY\.md/ }));

    expect(useModalStore.getState().settingsModalOpen).toBe(true);
    expect(useModalStore.getState().settingsModalTab).toBe("memory");
  });

  it("renders ProjectMemoryPanel and reviews candidates using the shared hook", async () => {
    const client = makeMockClient();
    useWorkspaceStore.setState({ client: client as unknown as MemCanvasApiClient, pushToast: vi.fn() });

    render(<ProjectMemoryPanel canvasId="c1" zh />);
    await waitFor(() => expect(screen.getByText("Memory Core")).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: /候选 \(1\)/ }));
    expect(await screen.findByText("Prefer unified memory bar")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /采纳/ }));
    await waitFor(() => expect(client.reviewMemoryCandidate).toHaveBeenCalledTimes(1));
  });
});
