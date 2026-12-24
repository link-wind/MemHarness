import {
  AlertTriangle,
  ArrowUpRight,
  Code2,
  GitBranch,
  Globe,
  Paperclip,
} from "lucide-react";

import type { Attachment, CapsulePreviewData, NodeModel } from "../../api/types";
import { cn } from "../../components/ui";
import { TRANSLATIONS, type Locale } from "../../i18n/translations";
import { ArtifactImage } from "../inspector/ArtifactImage";
import { CHILD_DOT, previewPriority } from "./capsuleTheme";

export interface CanvasNodeBodyProps {
  node: NodeModel;
  locale: Locale;
  isCapsule: boolean;
  isOverview: boolean;
  isCompact: boolean;
  isImpactDimmed: boolean;
  isPlannedDimmed: boolean;
  isStale: boolean;
  replayMode: boolean;
  displayTitle: string;
  displayContent: string;
  preview?: CapsulePreviewData;
  constraints?: string[];
  capsuleSourceTitle?: string;
  sourceId?: string;
  attachments: Attachment[];
  imageAtt?: Attachment;
  htmlAtt?: Attachment;
  codeAtt?: Attachment;
  repoAtt?: Attachment;
  resolveArtifactUrl?: (uri: string) => string;
  onOpenCapsuleChildNode?: (sourceCanvasId: string, childNodeId: string) => void;
  onToggleUnfoldCapsule?: (nodeId: string) => void;
  onOpenCapsule?: (sourceCanvasId: string) => void;
  onInspectNode?: (nodeId: string) => void;
}

export function CanvasNodeBody({
  node,
  locale,
  isCapsule,
  isOverview,
  isCompact,
  isImpactDimmed,
  isPlannedDimmed,
  isStale,
  replayMode,
  displayTitle,
  displayContent,
  preview,
  constraints,
  capsuleSourceTitle,
  sourceId,
  attachments,
  imageAtt,
  htmlAtt,
  codeAtt,
  repoAtt,
  resolveArtifactUrl,
  onOpenCapsuleChildNode,
  onToggleUnfoldCapsule,
  onOpenCapsule,
  onInspectNode,
}: CanvasNodeBodyProps) {
  const t = TRANSLATIONS[locale || "zh"];

  return (
    <div className="px-3 py-2.5">
      <div
        className={cn(
          "font-semibold",
          isCapsule && "line-clamp-2 break-words",
          isOverview ? "text-[15px] leading-[21px]" : "text-[14px] leading-[20px]",
          isImpactDimmed ? "text-ink-muted" : "text-ink-primary"
        )}
      >
        {displayTitle}
      </div>

      {!isOverview && displayContent && (
        <p
          className={cn(
            "m-0 mt-1 whitespace-pre-line text-[12.5px] leading-[18px]",
            isCompact || attachments.length > 0 ? "line-clamp-1" : "line-clamp-2",
            isPlannedDimmed || isImpactDimmed ? "text-ink-muted" : "text-ink-secondary"
          )}
        >
          {displayContent}
        </p>
      )}

      {!isOverview && preview && (
        <div className="mt-2 grid grid-cols-2 gap-1 rounded-[6px] border border-border-subtle/80 bg-surface-subtle/60 p-1.5">
          {[...preview.nodes].sort((a, b) => previewPriority(a) - previewPriority(b)).slice(0, 5).map((child) => (
            <button
              key={child.id}
              type="button"
              title={[child.title, child.primary_code_ref].filter(Boolean).join(" · ")}
              className="nodrag nopan flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded border border-border-subtle bg-surface px-1.5 text-[11.5px] font-medium text-ink-secondary hover:border-accent-link hover:text-accent-link"
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenCapsuleChildNode?.(preview.source_canvas_id, child.id);
              }}
            >
              <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", CHILD_DOT[child.kind])} />
              <span className="truncate">{child.title}</span>
            </button>
          ))}
          {preview.nodes.length > 5 && (
            <span className="place-self-center rounded-full bg-surface-muted px-2 text-[11px] font-medium text-ink-secondary">
              +{preview.nodes.length - 5}
            </span>
          )}
        </div>
      )}

      {!isOverview && Boolean(constraints?.length) && (
        <div className="mt-1.5 flex gap-1">
          {constraints?.map((text, index) => (
            <span key={index} title={text} className="inline-flex min-w-0 items-center gap-1 rounded-full border border-warning-border bg-warning-bg px-1.5 py-0.5 text-[11px] leading-4 text-warning-ink">
              <AlertTriangle size={10} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{text}</span>
            </span>
          ))}
        </div>
      )}

      {isCapsule && !replayMode && (!isOverview || preview) && (
        <div className="mt-2 flex items-center gap-1 border-t border-border-subtle pt-1.5 text-[11.5px] font-medium text-ink-muted">
          <span className="mr-auto truncate">{capsuleSourceTitle || (locale === "zh" ? "子画布模块" : "Subsystem")}</span>
          {preview && onToggleUnfoldCapsule && (
            <button
              type="button"
              className="nodrag nopan h-6 shrink-0 cursor-pointer rounded border border-capsule-border bg-surface px-2 text-capsule-ink hover:bg-capsule-bg"
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleUnfoldCapsule(node.id);
              }}
            >
              {t.unfold}
            </button>
          )}
          {sourceId && onOpenCapsule && (
            <button
              type="button"
              className="nodrag nopan inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded px-1 text-ink-secondary hover:bg-surface hover:text-accent-link"
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenCapsule(sourceId);
              }}
            >
              {t.openCanvas}
              <ArrowUpRight size={11} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Clean Multimodal Preview */}
      {!isOverview && imageAtt && resolveArtifactUrl && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onInspectNode?.(node.id);
          }}
          className={cn(
            "nodrag mt-2 block w-full overflow-hidden rounded-[4px] border border-border-subtle bg-surface-subtle transition-colors hover:border-border-strong cursor-pointer",
            isImpactDimmed && "opacity-60"
          )}
          title={imageAtt.title}
        >
          <div className="aspect-[16/10] w-full overflow-hidden">
            <ArtifactImage
              uri={imageAtt.uri}
              alt={imageAtt.title}
              loading="lazy"
              width={268}
              height={168}
              className="h-full w-full object-cover"
            />
          </div>
        </button>
      )}

      {!isOverview && !imageAtt && htmlAtt && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onInspectNode?.(node.id);
          }}
          className="nodrag mt-2 flex w-full items-center justify-between gap-2 rounded-[4px] border border-border-subtle bg-surface/85 px-2 py-1 text-left text-[12px] text-ink-secondary transition-colors hover:border-accent-link hover:text-accent-link cursor-pointer"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Globe size={11} className="shrink-0 text-accent-link" aria-hidden="true" />
            <span className="truncate font-mono">{htmlAtt.title}</span>
          </span>
          <span className="shrink-0 font-mono text-[11px] font-semibold text-ink-muted">
            HTML
          </span>
        </button>
      )}

      {!isOverview && !imageAtt && !htmlAtt && codeAtt && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onInspectNode?.(node.id);
          }}
          className={cn(
            "nodrag mt-2 flex w-full items-center justify-between gap-2 rounded-[4px] border px-2 py-1 text-left font-mono text-[12px] transition-colors cursor-pointer",
            isStale
              ? "border-danger-border bg-danger-bg text-danger-ink"
              : "border-border-subtle bg-surface/85 text-ink-secondary hover:border-border-strong hover:text-ink-primary"
          )}
          title={codeAtt.uri}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Code2 size={11} className="shrink-0" aria-hidden="true" />
            <span className="truncate">
              {codeAtt.title}
              {codeAtt.line_start && codeAtt.line_end
                ? `:${codeAtt.line_start}-${codeAtt.line_end}`
                : ""}
            </span>
          </span>
          {isStale && <AlertTriangle size={11} className="shrink-0" aria-hidden="true" />}
        </button>
      )}

      {!isOverview && !imageAtt && !htmlAtt && !codeAtt && repoAtt && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onInspectNode?.(node.id);
          }}
          className="nodrag mt-2 flex w-full items-center gap-1.5 rounded-[4px] border border-border-subtle bg-surface/85 px-2 py-1 text-left font-mono text-[12px] text-ink-secondary transition-colors hover:border-border-strong hover:text-ink-primary cursor-pointer"
          title={repoAtt.uri}
        >
          <GitBranch size={11} className="shrink-0 text-icon-muted" aria-hidden="true" />
          <span className="truncate">{repoAtt.title}</span>
        </button>
      )}

      {!isOverview && !imageAtt && !htmlAtt && !codeAtt && !repoAtt && attachments.length > 0 && (
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-[4px] bg-surface-subtle px-2 py-0.5 font-mono text-[12px] text-ink-muted">
          <Paperclip size={10} aria-hidden="true" />
          <span className="truncate">{attachments[0].title}</span>
        </div>
      )}
    </div>
  );
}
