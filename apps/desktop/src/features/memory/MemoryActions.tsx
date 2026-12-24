import { useAgentThreadsStore } from "../../stores/useAgentThreadsStore";
import { isCanvasReadOnly, useCanvasStore } from "../../stores/useCanvasStore";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { useSessionDraft } from "../../stores/useSessionDraft";
import { useComposerMediaStore } from "../chat/composer/useComposerMediaStore";
import { Button } from "../../components/ui";
import type { NodeKind } from "../../api/types";

export function memoryKind(kind: NodeKind, zh: boolean) {
  return zh ? ({ module: "模块", decision: "决策", evidence: "证据", reference: "引用", claim: "观点",
    artifact: "产物", question: "问题", capsule: "胶囊" })[kind] : kind;
}

const emptySelection: string[] = [];
export function useMemorySelection() {
  return useSessionDraft(["memory", "selection"], emptySelection);
}

export function MemoryActions({ task, sessionId, archived, zh, onDraft }: {
  task: string | null; sessionId: string; archived: boolean; zh: boolean;
  onDraft: (ids: string[], goal?: string) => void;
}) {
  const t = (cn: string, en: string) => zh ? cn : en;
  const detail = useCanvasStore(s => s.detail);
  const selected = useCanvasStore(s => s.selectedNodeId);
  const readOnly = useCanvasStore(isCanvasReadOnly);
  const [picked, setPicked] = useMemorySelection();
  const nodes = detail?.nodes.filter(n => n.status === "active") ?? [];
  const highlighted = nodes.find(n => n.id === selected);
  const selectedNodes = nodes.filter(n => picked.includes(n.id));
  const chosen = selectedNodes.length ? selectedNodes : highlighted ? [highlighted] : [];
  const ids = chosen.map(n => n.id);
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
  return <div className="desk-memory-actions">
    {readOnly ? <span>{t("历史版本只读，请返回当前画布后引用", "Return to the working canvas to reference nodes")}</span> :
      <>
        <span title={chosen.map(n => n.title).join(" · ")}>
          {chosen.length > 1 ? t(`已选 ${chosen.length} 条`, `${chosen.length} selected`) :
            chosen.length ? chosen[0].title : t("选择画布节点或从模块列表勾选", "Select a node or choose modules")}
        </span>
        {highlighted && <Button size="xs" onClick={() => {
          if (picked.includes(highlighted.id)) {
            setPicked(picked.filter(id => id !== highlighted.id));
            useCanvasStore.getState().setSelectedNodeId(null);
          } else setPicked([...picked, highlighted.id]);
        }}>{picked.includes(highlighted.id) ? t("移出选择", "Remove") : t("加入选择", "Add to selection")}</Button>}
        {!!picked.length && <Button size="xs" onClick={() => {
          setPicked([]);
          useCanvasStore.getState().setSelectedNodeId(null);
        }}>{t("清空", "Clear")}</Button>}
        {!task && <Button size="xs" disabled={!ids.length || archived} onClick={reference}>
          {t("引用到对话", "Add to chat")}
        </Button>}
        <Button size="xs" variant="primary" disabled={!ids.length || archived} onClick={() => {
          const draft = useAgentThreadsStore.getState().draftsBySession[sessionId] ?? "";
          const goal = chosen.reduce((text, n) =>
            text.replaceAll(`@[${n.title}](${n.canvas_id}@HEAD:${n.id})`, ""), draft).trim();
          setPicked([]);
          onDraft(ids, task ? undefined : goal);
        }}>{task ? t("引用到草案", "Add to draft") : t("发起草案", "Start draft")}</Button>
      </>}
  </div>;
}
