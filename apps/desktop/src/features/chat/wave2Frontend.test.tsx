import { useRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemCanvasApiClient } from "../../api/client";
import type { CanvasDetailResponse, RepoFile, TaskSnapshot } from "../../api/types";
import { Dialog, hasOpenModalOrMenu, ResizeHandle } from "../../components/ui";
import { useCanvasStore } from "../../stores/useCanvasStore";
import { useModalStore } from "../../stores/useModalStore";
import { useRepoStore } from "../../stores/useRepoStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { TaskConversation } from "../coordination/TaskConversation";
import { useApprovalReview } from "../inspector/useApprovalReview";
import { RepoPage } from "../repo/RepoPage";
import { WorktreeSplitContainer } from "../repo/WorktreeLayout";
import { SettingsPage } from "../settings/SettingsPage";
import { ComposerPillBar } from "./composer/ComposerPillBar";
import { printable } from "./composer/editorKeys";
import { useComposerMediaStore, type ComposerAttachmentItem } from "./composer/useComposerMediaStore";
import { usePromptHistory } from "./composer/usePromptHistory";
import { TurnWorkingStatus } from "./TurnWorkingStatus";
import { useThreadFind } from "./useThreadFind";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useComposerMediaStore.getState().resetAll();
  useCanvasStore.setState(useCanvasStore.getInitialState(), true);
  useRepoStore.getState().reset();
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
  useModalStore.setState(useModalStore.getInitialState(), true);
});

describe("Wave 2 Frontend P0 & P1 regressions", () => {
  it("fetches authenticated blob previews without leaking bare attachment URLs and supports Escape close", async () => {
    const createSpy = vi.fn().mockResolvedValue("blob:auth-preview-1");
    const urlSpy = vi.fn().mockReturnValue("http://localhost/bare-should-not-be-used");
    const revokeSpy = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { revokeObjectURL: revokeSpy }));
    useWorkspaceStore.setState({
      locale: "en",
      client: {
        fetchComposerAttachmentBlobUrl: createSpy,
        composerAttachmentUrl: urlSpy,
      } as unknown as MemCanvasApiClient,
    });
    const item: ComposerAttachmentItem = {
      id: "att-1",
      name: "restored.png",
      kind: "image",
      media_type: "image/png",
      size_bytes: 128,
      url: "http://localhost/bare",
      created_at: "2026-01-01T00:00:00Z",
      status: "ready",
    };
    useComposerMediaStore.getState().addAttachment("s1", item);

    let preview: ComposerAttachmentItem | null = null;
    const setPreview = vi.fn((next: ComposerAttachmentItem | null) => {
      preview = next;
    });
    const { rerender } = render(
      <ComposerPillBar
        sessionId="s1"
        canvasId="c1"
        prompt=""
        notes={[]}
        zh={false}
        uploads={{ uploading: false, uploadFiles: vi.fn(), handlePaste: vi.fn(), retry: vi.fn(), markRawPaste: vi.fn() }}
        preview={preview}
        setPreview={setPreview}
      />,
    );

    await waitFor(() => expect(createSpy).toHaveBeenCalledWith("c1", "att-1"));
    expect(urlSpy).not.toHaveBeenCalled();
    const img = await screen.findByAltText("restored.png");
    expect(img).toHaveAttribute("src", "blob:auth-preview-1");

    // Open preview modal and verify aria-modal, data-mc-modal, hasOpenModalOrMenu(), and Escape close
    rerender(
      <ComposerPillBar
        sessionId="s1"
        canvasId="c1"
        prompt=""
        notes={[]}
        zh={false}
        uploads={{ uploading: false, uploadFiles: vi.fn(), handlePaste: vi.fn(), retry: vi.fn(), markRawPaste: vi.fn() }}
        preview={item}
        setPreview={setPreview}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "restored.png" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("data-mc-modal", "true");
    expect(hasOpenModalOrMenu()).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(setPreview).toHaveBeenCalledWith(null);
  });

  it("records archiveNode undo/redo history and emits a single toast", async () => {
    const pushToast = vi.fn();
    const refreshWorkspaceLists = vi.fn().mockResolvedValue(undefined);
    const lintCanvas = vi.fn().mockResolvedValue(null);
    const node = {
      id: "n1",
      canvas_id: "c1",
      kind: "module" as const,
      title: "Auth",
      content: "spec",
      source_ref: null,
      status: "active" as const,
      progress: "planned" as const,
      attachments: [],
      metadata: {},
      created_at: "",
      updated_at: "",
    };
    let rev = 1;
    const upsertNode = vi.fn().mockImplementation(async (_cid: string, payload: { status?: string }) => ({
      node: { ...node, status: payload.status ?? "active" },
      working_rev: ++rev,
    }));
    useWorkspaceStore.setState({
      locale: "en",
      pushToast,
      refreshWorkspaceLists,
      workspace: { workspace_dir: "/ws", name: "ws" } as never,
      client: { upsertNode, lintCanvas } as unknown as MemCanvasApiClient,
    });
    useCanvasStore.setState({
      activeCanvasId: "c1",
      detail: {
        canvas: { id: "c1", title: "Main", working_rev: 1, latest_version: 0 },
        nodes: [node],
        edges: [],
        view_states: [],
        imported_capsules: {},
        imports: [],
      } as unknown as CanvasDetailResponse,
    });

    const ok = await useCanvasStore.getState().archiveNode("n1");
    expect(ok).toBe(true);
    expect(pushToast).toHaveBeenCalledTimes(1);
    expect(useCanvasStore.getState().canUndo).toBe(true);
    expect(useCanvasStore.getState().detail?.nodes[0].status).toBe("archived");

    await useCanvasStore.getState().undo();
    expect(useCanvasStore.getState().detail?.nodes[0].status).toBe("active");
    expect(useCanvasStore.getState().canRedo).toBe(true);

    await useCanvasStore.getState().redo();
    expect(useCanvasStore.getState().detail?.nodes[0].status).toBe("archived");
  });

  it("renders distinct cached files in RepoPage split panes", async () => {
    const fileA: RepoFile = { path: "a.ts", uri: "/ws/a.ts", content: "const alpha = 1;\n", node_ids: [], nodes: [], drift_status: "ok" };
    const fileB: RepoFile = { path: "b.ts", uri: "/ws/b.ts", content: "const beta = 2;\n", node_ids: [], nodes: [], drift_status: "ok" };
    const client = {
      getGitStatus: vi.fn().mockResolvedValue({ bound: true, is_git_repo: false, branch: "", clean: true, ahead: 0, behind: 0, staged: [], unstaged: [], untracked: [] }),
      getRepoFiles: vi.fn().mockResolvedValue({ bound: true, files: [fileA, fileB] }),
      getRepoFile: vi.fn().mockImplementation(async (p: string) => (p === "a.ts" ? fileA : fileB)),
    } as unknown as MemCanvasApiClient;
    useWorkspaceStore.setState({ client, locale: "en", workspace: { workspace_dir: "/ws", name: "ws" } as never });
    localStorage.setItem(
      JSON.stringify(["mc:wt-layout:v1", "/ws", "main"]),
      JSON.stringify({
        tabs: [
          { id: "file:a.ts", kind: "file", title: "a.ts", path: "a.ts" },
          { id: "file:b.ts", kind: "file", title: "b.ts", path: "b.ts" },
        ],
        activePrimaryId: "file:a.ts",
        splitDirection: "row",
        activeSecondaryId: "file:b.ts",
        ratio: 0.5,
      }),
    );
    await useRepoStore.getState().openFile("b.ts");
    await useRepoStore.getState().openFile("a.ts");
    render(<RepoPage />);
    expect(await screen.findByText("const alpha = 1;")).toBeVisible();
    expect(screen.getByText("const beta = 2;")).toBeVisible();
  });

  it("supports vertical ResizeHandle orientation and WorktreeLayout vertical split scaling", () => {
    const onResize = vi.fn();
    render(
      <WorktreeSplitContainer
        layout={{
          tabs: [
            { id: "t1", kind: "file", title: "one.ts", path: "one.ts" },
            { id: "t2", kind: "file", title: "two.ts", path: "two.ts" },
          ],
          activePrimaryId: "t1",
          splitDirection: "column",
          activeSecondaryId: "t2",
          ratio: 0.5,
        }}
        zh={false}
        onSelectTab={vi.fn()}
        onCloseTab={vi.fn()}
        onSplit={vi.fn()}
        onMerge={vi.fn()}
        onResize={onResize}
        renderTab={(tab) => <div>{tab?.title}</div>}
      />,
    );
    const sep = screen.getByRole("separator", { name: "Resize worktree split" });
    expect(sep).toHaveAttribute("aria-orientation", "horizontal");
    expect(sep.className).toContain("cursor-row-resize");
    expect(sep.nextElementSibling?.className).toContain("border-t");

    const rhResize = vi.fn();
    render(<ResizeHandle ariaLabel="vert" orientation="vertical" value={200} min={100} max={400} direction={1} onResize={rhResize} onReset={vi.fn()} />);
    const vert = screen.getByRole("separator", { name: "vert" });
    fireEvent.pointerDown(vert, { button: 0, clientY: 100 });
    fireEvent.pointerMove(vert, { clientY: 150 });
    expect(rhResize).toHaveBeenCalledWith(250);
  });

  it("guards TaskConversation against missing observations payload", async () => {
    const snapshot = {
      task: { id: "t1", canvas_id: "c1", goal: "test", status: "running", cancel_requested: false },
      items: [],
      attempts: [],
      event_watermark: 1,
    } as unknown as TaskSnapshot;
    const client = {
      listTaskMessages: vi.fn().mockResolvedValue({
        events: [
          {
            event_id: "ev1",
            task_id: "t1",
            canvas_id: "c1",
            cursor: 1,
            message_type: "coordinator.review",
            sender_kind: "system",
            sender_id: "sys",
            recipient_kind: "task",
            recipient_id: "t1",
            plan_revision: 1,
            delivery_status: "recorded",
            content: "Review without observations",
            payload: { coding_agent: "codex" },
            created_at: "2026-01-01T00:00:00Z",
          },
        ],
        next_cursor: 1,
        has_more: false,
      }),
    } as unknown as MemCanvasApiClient;
    useWorkspaceStore.setState({ client, locale: "en" });
    render(<TaskConversation snapshot={snapshot} zh={false} renderItem={() => null} open={vi.fn()} receipt={null} />);
    fireEvent.click(await screen.findByText(/Previous review/));
    expect(screen.getByText("Review without observations")).toBeVisible();
  });

  it("approves on Cmd/Ctrl+Enter when activePage is bots", async () => {
    const onRespond = vi.fn().mockResolvedValue(undefined);
    useWorkspaceStore.setState({ activePage: "bots", locale: "en" });
    function Host() {
      useApprovalReview({
        page: "bots",
        pending: { approval_id: "a1", run_id: "r1", call_id: "c1", name: "upsert_node", args: {} },
        nodes: [],
        locale: "en",
        onRespond,
      });
      return <div>approval-host</div>;
    }
    render(<Host />);
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(onRespond).toHaveBeenCalledWith(true, "", false));
  });

  it("handles window-level Escape and Cmd/Ctrl+F in SettingsPage and indexes cli-gemini", () => {
    const closeSpy = vi.fn();
    useModalStore.setState({ settingsModalOpen: true, settingsModalTab: "general", closeSettingsModal: closeSpy });
    useWorkspaceStore.setState({ locale: "en" });
    render(<SettingsPage />);
    const search = screen.getByRole("searchbox", { name: "Search settings" });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: "gemini" } });
    expect(screen.getByText("Gemini CLI path")).toBeVisible();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(search).toHaveFocus();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("does not hijack [, ], ? into composer and removes Dialog data-closing on reopen", () => {
    for (const key of ["[", "]", "?"]) {
      expect(printable(new KeyboardEvent("keydown", { key }))).toBe(false);
    }
    const { rerender, container } = render(
      <Dialog open={false} onClose={vi.fn()} title="Test">
        <p>body</p>
      </Dialog>,
    );
    rerender(
      <Dialog open onClose={vi.fn()} title="Test">
        <p>body</p>
      </Dialog>,
    );
    const dlg = container.querySelector("dialog")!;
    dlg.setAttribute("data-closing", "");
    rerender(<Dialog open={false} onClose={vi.fn()} title="Test"><p>body</p></Dialog>);
    rerender(<Dialog open onClose={vi.fn()} title="Test"><p>body</p></Dialog>);
    expect(container.querySelector("dialog")).not.toHaveAttribute("data-closing");
  });

  it("uses ProseMirror bounds for prompt history arrows with inline pills", () => {
    useComposerMediaStore.getState().pushHistory("s-hist", "prev prompt");
    let recalled: string | null = null;
    function Host() {
      const history = usePromptHistory("s-hist");
      return (
        <button
          onClick={() => {
            recalled = history.handleArrow("ArrowUp", "x", 5, 5, { atStart: true, atEnd: false });
          }}
        >
          up
        </button>
      );
    }
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "up" }));
    expect(recalled).toBe("prev prompt");
  });

  it("isolates CSS.highlights across dual panes in useThreadFind", () => {
    const highlights = new Map<string, Set<Range>>();
    class FakeHighlight extends Set<Range> {}
    vi.stubGlobal("Highlight", FakeHighlight);
    vi.stubGlobal("CSS", { highlights });

    function Pane({ id, text }: { id: string; text: string }) {
      const ref = useRef<HTMLDivElement>(null);
      const find = useThreadFind(ref, id, vi.fn());
      return (
        <div className="mc-chat-pane">
          <div ref={ref}><div><p>{text}</p></div></div>
          <button onClick={() => { find.change("needle"); }}>find-{id}</button>
          <button onClick={find.close}>close-{id}</button>
        </div>
      );
    }
    render(<><Pane id="p1" text="alpha needle" /><Pane id="p2" text="beta needle" /></>);
    const panes = document.querySelectorAll(".mc-chat-pane p");
    fireEvent.keyDown(panes[0], { key: "f", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "find-p1" }));
    fireEvent.keyDown(panes[1], { key: "f", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "find-p2" }));
    expect(highlights.get("thread-find")?.size).toBe(2);

    act(() => { fireEvent.click(screen.getByRole("button", { name: "close-p1" })); });
    expect(highlights.get("thread-find")?.size).toBe(1);
  });

  it("shows disconnected status alongside tool calls in TurnWorkingStatus", () => {
    const run = {
      id: "r-disc",
      sessionId: "s1",
      canvasId: "c1",
      status: "running",
      prompt: "run",
      disconnected: true,
      streamingText: "",
      streamingReasoning: "",
      lastSeq: 1,
      mode: "coding" as const,
      liveSteps: [
        {
          step: 1,
          compiled_tokens: 0,
          expansion_hint_count: 0,
          assistant_content: "",
          tool_calls: [{ name: "shell", args: {}, ok: true, duration_ms: 100, token_cost: 0 }],
        },
      ],
    };
    render(<TurnWorkingStatus runId="r-disc" running status="running" run={run} zh={false} />);
    expect(screen.getByText(/shell/)).toBeVisible();
    expect(screen.getByText(/Disconnected/)).toBeVisible();
  });
});
