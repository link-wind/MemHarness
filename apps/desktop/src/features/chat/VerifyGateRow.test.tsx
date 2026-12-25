import { createRef } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MemCanvasApiClient } from "../../api/client";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { NoteSender, type SendFileNotes } from "./diffNotes";
import { InlineTurnDiff } from "./InlineTurnDiff";
import { VerifyGateRow } from "./VerifyGateRow";

const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function liveClient() {
  return {
    serverConnection: { baseUrl: "http://127.0.0.1:4000", token: "tok" },
    projectId: "proj-1",
    getTurnDiff: vi.fn().mockResolvedValue({ diff: "" }),
  } as unknown as MemCanvasApiClient;
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  useWorkspaceStore.setState({
    locale: "zh",
    client: liveClient(),
    pushToast: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

it("stays silent when no live serverConnection exists", () => {
  useWorkspaceStore.setState({ client: {} as MemCanvasApiClient });
  const { container } = render(<VerifyGateRow runId="r1" zh />);
  expect(container).toBeEmptyDOMElement();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("degrades quietly to unconfigured when config fetch returns 404 or fails", async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Not found" }, 404));
  render(<VerifyGateRow runId="r1" zh={false} />);
  expect(await screen.findByRole("button", { name: "Set verify check" })).toBeVisible();
});

it("prefills suggested command, saves and runs with checkoutId, and shows passed pill", async () => {
  fetchMock
    .mockResolvedValueOnce(
      jsonResponse({
        command: "",
        timeout_seconds: 120,
        repo_bound: true,
        suggested_command: "uv run pytest",
      }),
    )
    .mockResolvedValueOnce(
      jsonResponse({
        command: "uv run pytest -q",
        timeout_seconds: 120,
        repo_bound: true,
        suggested_command: "",
      }),
    )
    .mockResolvedValueOnce(
      jsonResponse({
        passed: true,
        exit_code: 0,
        timed_out: false,
        duration_ms: 1230,
        command: "uv run pytest -q",
        cwd: "/wt/check",
        output_tail: "3 passed in 1.2s\n",
      }),
    );

  render(
    <InlineTurnDiff
      zh
      runId="run-1"
      sessionId="sess-1"
      files={[{ path: "app.py", additions: 2, deletions: 1, checkout_id: "wt_123" }]}
    />,
  );

  fireEvent.click(await screen.findByRole("button", { name: "配置验证" }));
  const input = screen.getByLabelText("验证命令");
  expect(input).toHaveValue("uv run pytest");
  fireEvent.change(input, { target: { value: "uv run pytest -q" } });
  fireEvent.click(screen.getByRole("button", { name: "保存并运行" }));

  const pill = await screen.findByRole("button", { name: /验证通过 \(1\.2s\)/ });
  expect(pill).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(pill);
  expect(screen.getByText(/3 passed in 1\.2s/)).toBeVisible();

  expect(fetchMock.mock.calls[1][0]).toBe("http://127.0.0.1:4000/api/verify/config");
  expect(fetchMock.mock.calls[2][0]).toBe("http://127.0.0.1:4000/api/verify/run");
  expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({
    command: "uv run pytest -q",
    checkout_id: "wt_123",
  });
  const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
  expect(headers.Authorization).toBe("Bearer tok");
  expect(headers["X-MemCanvas-Project"]).toBe("proj-1");
});

it("shows failure pill, output tail, and sends concise repair prompt via NoteSender", async () => {
  const sendNotes = vi.fn<SendFileNotes>().mockResolvedValue(undefined);
  const sender = createRef<SendFileNotes>();
  sender.current = sendNotes;

  fetchMock
    .mockResolvedValueOnce(
      jsonResponse({
        command: "npm test",
        timeout_seconds: 120,
        repo_bound: true,
        suggested_command: "",
      }),
    )
    .mockResolvedValueOnce(
      jsonResponse({
        passed: false,
        exit_code: 1,
        timed_out: false,
        duration_ms: 850,
        command: "npm test",
        cwd: "/repo",
        output_tail: "AssertionError: expected 2 to equal 3",
      }),
    );

  render(
    <NoteSender.Provider value={sender}>
      <InlineTurnDiff
        zh={false}
        runId="run-2"
        sessionId="sess-2"
        files={[{ path: "src/calc.ts", additions: 1, deletions: 1, checkout_id: "wt_456" }]}
      />
    </NoteSender.Provider>,
  );

  fireEvent.click(await screen.findByRole("button", { name: "Run verify" }));
  expect(await screen.findByRole("button", { name: /Failed \(exit 1\)/ })).toBeVisible();
  expect(screen.getByText(/AssertionError: expected 2 to equal 3/)).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Ask Agent to Fix" }));
  await waitFor(() => expect(sendNotes).toHaveBeenCalledOnce());
  const [note] = sendNotes.mock.calls[0][0];
  expect(note.runId).toBe("run-2");
  expect(note.comment).toContain("npm test");
  expect(note.comment).toContain("exit code 1");
  expect(note.comment).toContain("AssertionError: expected 2 to equal 3");
});
