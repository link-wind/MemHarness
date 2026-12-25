import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MemCanvasApiClient } from "../../api/client";
import type { RepoStatusResponse } from "../../api/types";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { UnifiedMemoryWorkspace } from "./UnifiedMemoryWorkspace";

function makeMockClient() {
  return {
    listMemoryItems: vi.fn(async () => ({
      canvas_id: "c1",
      items: [],
      forgotten_count: 0,
    })),
    listForgottenMemories: vi.fn(async () => []),
    getCanvasModules: vi.fn(async () => ({
      canvas_id: "c1",
      working_rev: 1,
      latest_version: 1,
      repo_bound: true,
      static_refreshed: false,
      missing_info: [],
      modules: [],
      inferred_candidates: [],
    })),
    listMemoryCandidates: vi.fn(async () => []),
    latestMemoryTidy: vi.fn(async () => null),
    listMemorySalvage: vi.fn(async () => ({ candidates: [] })),
  };
}

describe("UnifiedMemoryWorkspace", () => {
  beforeEach(() => {
    useCanvasStore.setState({
      activeCanvasId: "c1",
      detail: undefined,
      focusCanvasNode: vi.fn(),
      refreshActiveCanvas: vi.fn().mockResolvedValue(undefined),
    } as never);
    useModalStore.setState(useModalStore.getInitialState(), true);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
    useModalStore.setState(useModalStore.getInitialState(), true);
  });

  it("renders ProjectMemoryListView directly without secondary temporal or diagnostic controls", () => {
    const client = makeMockClient();
    useWorkspaceStore.setState({
      client: client as unknown as MemCanvasApiClient,
      locale: "en",
      repoStatus: null,
      pushToast: vi.fn(),
    });

    render(<UnifiedMemoryWorkspace canvasId="c1" zh={false} />);

    expect(screen.getByRole("region", { name: "Project memory list" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: "Rules & Memory" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Timeline Graph" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Connected CLIs" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Diagnostics" })).toBeNull();
    expect(screen.queryByText("LongMemEval_S")).toBeNull();
    expect(screen.queryByText("Retrieval X-Ray")).toBeNull();
    expect(screen.queryByText("Compiled Context Packet")).toBeNull();
    expect(screen.queryByText("Baseline Metric Comparison")).toBeNull();
    expect(screen.queryByText(/Code reference drift detected/)).toBeNull();
  });

  it("shows a concise drift warning strip and opens drift sync when code refs are stale or missing", () => {
    const client = makeMockClient();
    const repoStatus = {
      bound: true,
      branch: "main",
      dirty_files: [],
      head_sha: "abc123",
      is_git_repo: true,
      missing_code_ref_count: 1,
      stale_code_ref_count: 2,
      repo: null,
      repo_root: "/repo",
    } satisfies RepoStatusResponse;

    useWorkspaceStore.setState({
      client: client as unknown as MemCanvasApiClient,
      locale: "en",
      repoStatus,
      pushToast: vi.fn(),
    });

    render(<UnifiedMemoryWorkspace canvasId="c1" zh={false} />);
    const strip = screen.getByText(/Code reference drift detected/).closest('[role="status"]');
    expect(strip).not.toBeNull();
    expect(strip).toHaveTextContent("2 stale");
    expect(strip).toHaveTextContent("1 missing");

    fireEvent.click(screen.getByRole("button", { name: "Inspect drift" }));
    expect(useModalStore.getState().driftSyncCanvasId).toBe("c1");
  });
});
