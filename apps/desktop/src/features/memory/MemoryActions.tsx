import { useEffect, useMemo, useRef, useState } from "react";
import { SendHorizontal } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import type { CodingAgentId, NodeKind } from "../../api/types";
import { Button, isImeComposing, SelectMenu } from "../../components/ui";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { isCanvasReadOnly, useCanvasStore } from "../../stores/useCanvasStore";
import { useSessionDraft } from "../../stores/useSessionDraft";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { dispatchFromCanvas } from "../agents/dispatch";
import { formatExecutorName } from "../canvas/nodeAgentPresence";
import { useComposerMediaStore } from "../chat/composer/useComposerMediaStore";

export function memoryKind(kind: NodeKind, zh: boolean) {
  return zh
    ? ({
        module: "模块",
        decision: "决策",
        evidence: "证据",
        reference: "引用",
        claim: "观点",
        artifact: "产物",
        question: "问题",
        capsule: "胶囊",
      })[kind]
    : kind;
}

const emptySelection: string[] = [];
export function useMemorySelection() {
  return useSessionDraft(["memory", "selection"], emptySelection);
}

export function MemoryActions({
  task,
  sessionId,
  archived,
  zh,
  onDraft,
}: {
  task: string | null;
  sessionId: string;
  archived: boolean;
  zh: boolean;
  onDraft: (ids: string[], goal?: string) => void;
}) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const detail = useCanvasStore((s) => s.detail);
  const selected = useCanvasStore((s) => s.selectedNodeId);
  const readOnly = useCanvasStore(isCanvasReadOnly);
  const { codingAgents, preferredCodingAgent } = useWorkspaceStore(
    useShallow((s) => ({
      codingAgents: s.codingAgents,
      preferredCodingAgent: s.preferredCodingAgent,
    })),
  );
  const dispatchFocusNonce = useCanvasMissionStore((s) => s.dispatchFocusNonce);

  const [picked, setPicked] = useMemorySelection();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [executor, setExecutor] = useState<CodingAgentId>(preferredCodingAgent || "codex");
  const inputRef = useRef<HTMLInputElement>(null);
  const handledNonceRef = useRef(0);

  useEffect(() => {
    setExecutor(preferredCodingAgent || "codex");
  }, [preferredCodingAgent]);

  useEffect(() => {
    if (!dispatchFocusNonce || dispatchFocusNonce === handledNonceRef.current) return;
    handledNonceRef.current = dispatchFocusNonce;
    const mission = useCanvasMissionStore.getState();
    const requested = mission.dispatchNodeIds;
    if (requested.length > 1) {
      setPicked(requested);
    } else if (requested.length === 1) {
      setPicked((prev) => (prev.length ? [] : prev));
    }
    mission.clearDispatchRequest();
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [dispatchFocusNonce, setPicked]);

  const nodes = detail?.nodes.filter((n) => n.status === "active") ?? [];
  const highlighted = nodes.find((n) => n.id === selected);
  const selectedNodes = nodes.filter((n) => picked.includes(n.id));
  const chosen = selectedNodes.length ? selectedNodes : highlighted ? [highlighted] : [];
  const ids = chosen.map((n) => n.id);

  const agentOptions = useMemo(() => {
    const installed = codingAgents.filter((a) => a.available);
    const source = installed.length ? installed : codingAgents;
    if (source.length) {
      return source.map((a) => ({
        value: a.id,
        label: a.name || formatExecutorName(a.id),
      }));
    }
    return [
      { value: "codex" as CodingAgentId, label: "Codex" },
      { value: "claude" as CodingAgentId, label: "Claude" },
    ];
  }, [codingAgents]);

  function reference() {
    if (!detail) return;
    const threads = useAgentThreadsStore.getState();
    if (threads.sessionsById[sessionId]?.canvas_id !== detail.canvas.id) return;
    const media = useComposerMediaStore.getState();
    for (const node of chosen) {
      media.addMemoryRef(sessionId, {
        canvasId: detail.canvas.id,
        nodeId: node.id,
        title: node.title,
        kind: node.kind,
      });
    }
    setPicked([]);
    useWorkspaceStore.getState().showDeskTool(null);
  }

  async function handleDispatch() {
    if (!detail || !ids.length || archived || busy) return;
    const text = prompt.trim();
    if (!text) {
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const created = await dispatchFromCanvas({
        canvasId: detail.canvas.id,
        nodeIds: ids,
        nodeTitles: chosen.map((n) => n.title),
        prompt: text,
        codingAgent: executor,
      });
      if (created) {
        setPrompt("");
        setPicked([]);
      }
    } finally {
      setBusy(false);
    }
  }

  if (readOnly) {
    return (
      <div className="desk-memory-actions">
        <span>{t("历史版本只读，请返回当前画布后派发或引用", "Return to the working canvas to dispatch or reference nodes")}</span>
      </div>
    );
  }

  return (
    <form
      className="desk-memory-actions desk-dispatch-dock"
      onSubmit={(e) => {
        e.preventDefault();
        void handleDispatch();
      }}
    >
      <span
        className="desk-dispatch-target"
        title={chosen.map((n) => n.title).join(" · ")}
      >
        {chosen.length > 1
          ? t(`已选 ${chosen.length} 个节点`, `${chosen.length} nodes`)
          : chosen.length
            ? chosen[0].title
            : t("点选画布节点即可原地派发 Agent", "Select a canvas node to dispatch an agent")}
      </span>

      {highlighted && (
        <Button
          size="xs"
          onClick={() => {
            if (picked.includes(highlighted.id)) {
              setPicked(picked.filter((id) => id !== highlighted.id));
              useCanvasStore.getState().setSelectedNodeId(null);
            } else {
              setPicked([...picked, highlighted.id]);
            }
          }}
        >
          {picked.includes(highlighted.id) ? t("移出", "Remove") : t("+ 多选", "+ Pick")}
        </Button>
      )}
      {!!picked.length && (
        <Button
          size="xs"
          onClick={() => {
            setPicked([]);
            useCanvasStore.getState().setSelectedNodeId(null);
          }}
        >
          {t("清空", "Clear")}
        </Button>
      )}

      {ids.length > 0 && !archived && (
        <>
          <input
            ref={inputRef}
            type="text"
            value={prompt}
            disabled={busy}
            aria-label={t("画布任务指令", "Canvas dispatch instruction")}
            placeholder={t("对所选节点下达任务，回车原地派发…", "Instruct agent on selected node(s)…")}
            className="desk-dispatch-input"
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && isImeComposing(e)) e.preventDefault();
            }}
          />
          <SelectMenu
            size="xs"
            variant="subtle"
            placement="top"
            ariaLabel={t("选择执行器", "Choose agent")}
            value={executor}
            options={agentOptions}
            onSelect={setExecutor}
          />
          <Button
            type="submit"
            size="xs"
            variant="primary"
            disabled={!prompt.trim() || busy}
          >
            <SendHorizontal size={12} aria-hidden="true" />
            {t("原地派发", "Dispatch")}
          </Button>
        </>
      )}

      {!task && ids.length > 0 && (
        <Button size="xs" disabled={archived} onClick={reference}>
          {t("引用", "Quote")}
        </Button>
      )}
      {ids.length > 0 && (
        <Button
          size="xs"
          disabled={archived}
          onClick={() => {
            const draft = useAgentThreadsStore.getState().draftsBySession[sessionId] ?? "";
            const goal =
              prompt.trim() ||
              chosen
                .reduce(
                  (text, n) => text.replaceAll(`@[${n.title}](${n.canvas_id}@HEAD:${n.id})`, ""),
                  draft,
                )
                .trim();
            setPicked([]);
            setPrompt("");
            onDraft(ids, task ? undefined : goal);
          }}
        >
          {task ? t("加入草案", "Add to draft") : t("拆成草案", "Plan draft")}
        </Button>
      )}
    </form>
  );
}
