import { Sparkles } from "lucide-react";

import type { NodeKind } from "../../api/types";
import { Button } from "../../components/ui";
import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { useCanvasMissionStore } from "../../stores/useCanvasMissionStore";
import { isCanvasReadOnly, useCanvasStore } from "../../stores/useCanvasStore";
import { useSessionDraft } from "../../stores/useSessionDraft";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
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
  const [picked, setPicked] = useMemorySelection();

  const nodes = detail?.nodes.filter((n) => n.status === "active") ?? [];
  const highlighted = nodes.find((n) => n.id === selected);
  const selectedNodes = nodes.filter((n) => picked.includes(n.id));
  const chosen = selectedNodes.length ? selectedNodes : highlighted ? [highlighted] : [];
  const ids = chosen.map((n) => n.id);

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

  if (readOnly) {
    return (
      <div className="desk-memory-actions">
        <span>{t("历史版本只读，请返回当前画布后派发或引用", "Return to the working canvas to dispatch or reference nodes")}</span>
      </div>
    );
  }

  return (
    <div className="desk-memory-actions">
      <span title={chosen.map((n) => n.title).join(" · ")}>
        {chosen.length > 1
          ? t(`已选 ${chosen.length} 个节点`, `${chosen.length} nodes selected`)
          : chosen.length
            ? chosen[0].title
            : t("点选节点可派发智能体或引用到对话", "Select a node to dispatch an agent or quote to chat")}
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
          {picked.includes(highlighted.id) ? t("移出选择", "Remove") : t("+ 多选", "+ Pick")}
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
      {!task && ids.length > 0 && (
        <Button size="xs" disabled={archived} onClick={reference}>
          {t("引用到对话", "Quote")}
        </Button>
      )}
      {ids.length > 0 && (
        <Button
          size="xs"
          disabled={archived}
          onClick={() => {
            const draft = useAgentThreadsStore.getState().draftsBySession[sessionId] ?? "";
            const goal = chosen
              .reduce(
                (text, n) => text.replaceAll(`@[${n.title}](${n.canvas_id}@HEAD:${n.id})`, ""),
                draft,
              )
              .trim();
            setPicked([]);
            onDraft(ids, task ? undefined : goal);
          }}
        >
          {task ? t("加入草案", "Add to draft") : t("拆成草案", "Plan draft")}
        </Button>
      )}
      {ids.length > 0 && (
        <Button
          size="xs"
          variant="primary"
          disabled={archived}
          onClick={() => {
            useCanvasMissionStore.getState().openDispatch(ids);
            if (picked.length) setPicked([]);
          }}
        >
          <Sparkles size={12} aria-hidden="true" />
          {t("派发智能体", "Dispatch agent")}
        </Button>
      )}
    </div>
  );
}
