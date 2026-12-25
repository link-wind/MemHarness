import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { ActivityRail } from "../../components/ActivityRail";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { MemoryHubPage } from "./MemoryHubPage";
import { MOCK_EDGES, } from "./temporalMockEdges";
import { MOCK_ENTITIES, TEMPORAL_MILESTONES } from "./temporalMockGraph";
import { filterGraphAsOf } from "./temporalService";

afterEach(() => {
  cleanup();
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

it("renders MemoryHubPage in both Chinese and English with preview dataset indicator", () => {
  useWorkspaceStore.setState({ locale: "zh", client: null });
  const { rerender } = render(<MemoryHubPage />);
  expect(screen.getByRole("heading", { name: "时序记忆中枢" })).toBeVisible();
  expect(screen.getByText(/Preview Dataset/)).toBeVisible();
  expect(screen.getByRole("tab", { name: "时序图谱" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "跨工具接入" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "检索 X 光" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "LongMemEval 评测" })).toBeVisible();

  useWorkspaceStore.setState({ locale: "en" });
  rerender(<MemoryHubPage />);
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
  expect(useWorkspaceStore.getState().activePage).toBe("memory");
});
