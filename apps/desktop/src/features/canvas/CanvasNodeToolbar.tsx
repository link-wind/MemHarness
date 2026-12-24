import { NodeToolbar, Position } from "@xyflow/react";
import { Bot, Link2, Pin, Trash2, Zap } from "lucide-react";
import { motion } from "motion/react";

import type { NodeModel } from "../../api/types";
import { cn, FAST_TRANSITION, SPRING_SNAPPY } from "../../components/ui";
import type { Locale } from "../../i18n/translations";
import { createThread } from "../agents/dispatch";

export interface CanvasNodeToolbarProps {
  node: NodeModel;
  locale: Locale;
  isVisible: boolean;
  isPinnedToContext: boolean;
  onStartLinkFromNode?: (nodeId: string) => void;
  onAskAgentAboutNode?: (title: string, nodeId: string) => void;
  onTraceImpactNode?: (nodeId: string) => void;
  onTogglePinNode?: (nodeId: string) => void;
  onArchiveNode?: (nodeId: string) => void;
}

export function CanvasNodeToolbar({
  node,
  locale,
  isVisible,
  isPinnedToContext,
  onStartLinkFromNode,
  onAskAgentAboutNode,
  onTraceImpactNode,
  onTogglePinNode,
  onArchiveNode,
}: CanvasNodeToolbarProps) {
  return (
    <NodeToolbar nodeId={node.id} isVisible={isVisible} position={Position.Top} offset={10}>
      <motion.div
        initial={{ opacity: 0, y: 4, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ ...SPRING_SNAPPY, opacity: FAST_TRANSITION }}
        role="toolbar"
        aria-label={locale === "zh" ? "节点快捷操作" : "Node quick actions"}
        className="nodrag nopan flex items-center gap-0.5 rounded-full border border-border-default bg-surface p-1 shadow-sm"
      >
        {onStartLinkFromNode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStartLinkFromNode(node.id);
            }}
            title={locale === "zh" ? "从此节点连线 (L)" : "Link from node (L)"}
            className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
          >
            <Link2 size={13} aria-hidden="true" />
            <span>{locale === "zh" ? "连线" : "Link"}</span>
          </button>
        )}
        <button
          type="button"
          className="h-7 rounded-full px-2 text-xs font-medium text-accent-link hover:bg-surface-active"
          onClick={(e) => { e.stopPropagation(); void createThread(node); }}
        >
          {locale === "zh" ? "派发" : "Dispatch"}
        </button>
        {onAskAgentAboutNode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAskAgentAboutNode(node.title, node.id);
            }}
            title={locale === "zh" ? "围绕此节点提问 Agent" : "Ask Agent about node"}
            className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
          >
            <Bot size={13} aria-hidden="true" />
            <span>{locale === "zh" ? "问 Agent" : "Ask"}</span>
          </button>
        )}
        {onTraceImpactNode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTraceImpactNode(node.id);
            }}
            title={locale === "zh" ? "波及影响分析" : "Trace impact"}
            aria-label={locale === "zh" ? "波及影响分析" : "Trace impact"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-impact-source-bg hover:text-impact-source-ink cursor-pointer"
          >
            <Zap size={13} aria-hidden="true" />
          </button>
        )}
        {onTogglePinNode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePinNode(node.id);
            }}
            title={locale === "zh" ? (isPinnedToContext ? "取消常驻上下文" : "常驻到上下文") : isPinnedToContext ? "Unpin from context" : "Pin to context"}
            aria-label={locale === "zh" ? (isPinnedToContext ? "取消常驻上下文" : "常驻到上下文") : isPinnedToContext ? "Unpin from context" : "Pin to context"}
            aria-pressed={isPinnedToContext}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors cursor-pointer",
              isPinnedToContext
                ? "bg-evidence-bg text-accent-link"
                : "text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
            )}
          >
            <Pin size={13} aria-hidden="true" />
          </button>
        )}
        {onArchiveNode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onArchiveNode(node.id);
            }}
            title={locale === "zh" ? "归档节点 (Delete)" : "Archive node (Delete)"}
            aria-label={locale === "zh" ? "归档节点" : "Archive node"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-danger-bg hover:text-danger-ink cursor-pointer"
          >
            <Trash2 size={13} aria-hidden="true" />
          </button>
        )}
      </motion.div>
    </NodeToolbar>
  );
}
