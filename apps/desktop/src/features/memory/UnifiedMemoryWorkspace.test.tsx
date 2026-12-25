import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MemCanvasApiClient } from "../../api/client";
import type { RepoStatusResponse } from "../../api/types";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useModalStore } from "../../stores/useModalStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { SettingsPage } from "../settings/SettingsPage";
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
    getHostMcpServers: vi.fn(async () => ({
      builtin_memcanvas_enabled: true,
      servers: [],
      shadowed_by_agent: {},
    })),
  };
}

describe("UnifiedMemoryWorkspace & Diagnostics relocation", () => {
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

  it("switches across all 3 daily tabs without rendering LongMemEval or Retrieval X-Ray inline", async () => {
    const client = makeMockClient();
    useWorkspaceStore.setState({
      client: client as unknown as MemCanvasApiClient,
      locale: "en",
      repoStatus: null,
      pushToast: vi.fn(),
    });

    render(<UnifiedMemoryWorkspace canvasId="c1" zh={false} />);

    // Default tab: Rules & Memory
    expect(screen.getByRole("tab", { name: "Rules & Memory" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "Project memory list" })).toBeVisible();
    expect(screen.queryByText("LongMemEval_S")).toBeNull();
    expect(screen.queryByText("Retrieval X-Ray")).toBeNull();
    expect(screen.queryByText("Compiled Context Packet")).toBeNull();
    expect(screen.queryByText("Baseline Metric Comparison")).toBeNull();

    // Timeline Graph tab
    fireEvent.click(screen.getByRole("tab", { name: "Timeline Graph" }));
    expect(screen.getByTestId("active-edge-count")).toBeVisible();
    expect(screen.getByTestId("invalidated-edge-count")).toBeVisible();
    expect(screen.queryByText("Compiled Context Packet")).toBeNull();
    expect(screen.queryByText("Baseline Metric Comparison")).toBeNull();

    // Connected CLIs tab
    fireEvent.click(screen.getByRole("tab", { name: "Connected CLIs" }));
    expect(screen.getByRole("heading", { name: "Claude Code" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Codex CLI" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Cursor" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "T3 Code" })).toBeVisible();
    expect(screen.queryByText("Compiled Context Packet")).toBeNull();
    expect(screen.queryByText("Baseline Metric Comparison")).toBeNull();
  });

  it("shows a concise drift warning strip on Rules & Memory when code refs are stale or missing", async () => {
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

  it("opens Settings on diagnostics tab where Retrieval X-Ray and LongMemEval_S render cleanly", async () => {
    const client = makeMockClient();
    useWorkspaceStore.setState({
      client: client as unknown as MemCanvasApiClient,
      locale: "en",
      repoStatus: null,
      pushToast: vi.fn(),
    });

    render(<UnifiedMemoryWorkspace canvasId="c1" zh={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));

    expect(useModalStore.getState().settingsModalOpen).toBe(true);
    expect(useModalStore.getState().settingsModalTab).toBe("diagnostics");

    cleanup();
    render(<SettingsPage />);

    expect(screen.getByRole("tab", { name: "Diagnostics & Eval" })).toHaveAttribute("aria-selected", "true");

    await waitFor(() => {
      expect(screen.getByText("Compiled Context Packet")).toBeVisible();
    });
    expect(screen.getByRole("tab", { name: "Retrieval X-Ray" })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("tab", { name: "LongMemEval_S" }));
    expect(screen.getByRole("img", { name: "LongMemEval 5-axis radar chart" })).toBeVisible();
    expect(screen.getByText("Baseline Metric Comparison")).toBeVisible();

    const search = screen.getByRole("searchbox", { name: "Search settings" });
    fireEvent.change(search, { target: { value: "longmemeval" } });
    expect(screen.getByRole("option", { name: /Diagnostics & Eval/ })).toBeVisible();
  });
});
