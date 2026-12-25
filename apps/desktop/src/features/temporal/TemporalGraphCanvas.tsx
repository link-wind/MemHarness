import { cn } from "../../components/ui";
import { bi, ENTITY_META, RELATION_LABELS } from "./temporalLabels";
import type { TemporalEntity, TemporalFactEdge } from "./temporalTypes";

interface TemporalGraphCanvasProps {
  zh: boolean;
  entities: TemporalEntity[];
  activeEdges: TemporalFactEdge[];
  invalidatedEdges: TemporalFactEdge[];
  showInvalidated: boolean;
  selectedEdgeId: string | null;
  selectedEntityId: string | null;
  onSelectEdge: (edgeId: string) => void;
  onSelectEntity: (entityId: string) => void;
}

interface PositionedEdge {
  edge: TemporalFactEdge;
  isActive: boolean;
  path: string;
  labelX: number;
  labelY: number;
}

function buildCurvedEdges(
  entities: TemporalEntity[],
  activeEdges: TemporalFactEdge[],
  invalidatedEdges: TemporalFactEdge[],
  showInvalidated: boolean,
): PositionedEdge[] {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const combined: Array<{ edge: TemporalFactEdge; isActive: boolean }> = [
    ...(showInvalidated ? invalidatedEdges.map((edge) => ({ edge, isActive: false })) : []),
    ...activeEdges.map((edge) => ({ edge, isActive: true })),
  ].filter((entry) => byId.has(entry.edge.source_id) && byId.has(entry.edge.target_id));

  const groups = new Map<string, number>();
  for (const { edge } of combined) {
    const key = [edge.source_id, edge.target_id].sort().join("|");
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  const seen = new Map<string, number>();

  return combined.map(({ edge, isActive }) => {
    const src = byId.get(edge.source_id)!;
    const tgt = byId.get(edge.target_id)!;
    const key = [edge.source_id, edge.target_id].sort().join("|");
    const total = groups.get(key) ?? 1;
    const idx = seen.get(key) ?? 0;
    seen.set(key, idx + 1);

    const dx = tgt.x - src.x;
    const dy = tgt.y - src.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const curveOffset = total === 1 ? 0 : (idx - (total - 1) / 2) * 86;

    const midX = (src.x + tgt.x) / 2 + nx * curveOffset;
    const midY = (src.y + tgt.y) / 2 + ny * curveOffset;
    const t = total === 1 ? 0.5 : total === 2 ? (idx === 0 ? 0.38 : 0.62) : 0.32 + (idx / (total - 1)) * 0.36;
    const oneMinus = 1 - t;
    const labelNudge = total === 1 ? 0 : (idx % 2 === 0 ? -10 : 10);
    const labelX = oneMinus * oneMinus * src.x + 2 * oneMinus * t * midX + t * t * tgt.x + nx * labelNudge;
    const labelY = oneMinus * oneMinus * src.y + 2 * oneMinus * t * midY + t * t * tgt.y + ny * labelNudge;
    const path = `M ${src.x} ${src.y} Q ${midX} ${midY} ${tgt.x} ${tgt.y}`;

    return { edge, isActive, path, labelX, labelY };
  });
}

export function TemporalGraphCanvas({
  zh,
  entities,
  activeEdges,
  invalidatedEdges,
  showInvalidated,
  selectedEdgeId,
  selectedEntityId,
  onSelectEdge,
  onSelectEntity,
}: TemporalGraphCanvasProps) {
  const positioned = buildCurvedEdges(entities, activeEdges, invalidatedEdges, showInvalidated);

  return (
    <div className="relative flex-1 overflow-hidden rounded-md border border-border-subtle bg-surface-canvas">
      <svg
        viewBox="0 0 980 540"
        role="img"
        aria-label={zh ? "双时态知识图谱" : "Bi-temporal knowledge graph"}
        className="h-full min-h-[380px] w-full select-none"
      >
        <defs>
          <pattern id="mh-dot-grid" width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="var(--color-canvas-dots)" opacity="0.65" />
          </pattern>
          <marker id="mh-arrow-active" markerWidth="8" markerHeight="8" refX="26" refY="4" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="var(--color-module-accent)" />
          </marker>
          <marker id="mh-arrow-selected" markerWidth="8" markerHeight="8" refX="26" refY="4" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="var(--color-accent-link)" />
          </marker>
          <marker id="mh-arrow-muted" markerWidth="8" markerHeight="8" refX="26" refY="4" orient="auto">
            <path d="M0,1 L7,4 L0,7 z" fill="var(--color-ink-muted)" />
          </marker>
        </defs>

        <rect width="980" height="540" fill="url(#mh-dot-grid)" />

        <g>
          {positioned.map(({ edge, isActive, path, labelX, labelY }) => {
            const selected = edge.id === selectedEdgeId;
            const label = bi(edge.fact, zh);
            const relLabel = bi(RELATION_LABELS[edge.relation] ?? { zh: edge.relation, en: edge.relation }, zh);
            const shortLabel = label.length > 20 ? `${label.slice(0, 19)}…` : label;
            const pillW = Math.max(96, Math.min(184, shortLabel.length * (zh ? 11.5 : 6.7) + 22));
            const strokeColor = selected
              ? "var(--color-accent-link)"
              : isActive
                ? "var(--color-module-accent)"
                : "var(--color-ink-muted)";
            const marker = selected
              ? "url(#mh-arrow-selected)"
              : isActive
                ? "url(#mh-arrow-active)"
                : "url(#mh-arrow-muted)";

            return (
              <g
                key={edge.id}
                role="button"
                tabIndex={0}
                aria-label={`${isActive ? (zh ? "活跃边" : "Active edge") : (zh ? "已失效边" : "Invalidated edge")}: ${label}`}
                aria-pressed={selected}
                onClick={() => onSelectEdge(edge.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectEdge(edge.id);
                  }
                }}
                className="cursor-pointer focus:outline-none"
              >
                <path d={path} fill="none" stroke="transparent" strokeWidth={18} />
                <path
                  d={path}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={selected ? 2.6 : isActive ? 1.9 : 1.35}
                  strokeDasharray={isActive ? undefined : "5 4"}
                  opacity={isActive || selected ? 0.92 : 0.6}
                  markerEnd={marker}
                />
                <g transform={`translate(${labelX}, ${labelY})`}>
                  <rect
                    x={-pillW / 2}
                    y={-18}
                    width={pillW}
                    height={30}
                    rx={6}
                    fill={selected ? "var(--color-info-bg)" : isActive ? "var(--color-surface)" : "var(--color-surface-muted)"}
                    stroke={selected ? "var(--color-accent-link)" : isActive ? "var(--color-border-default)" : "var(--color-border-subtle)"}
                    strokeDasharray={isActive ? undefined : "3 2"}
                    strokeWidth={selected ? 1.5 : 1}
                  />
                  <text
                    y={-5}
                    textAnchor="middle"
                    fontSize={8.5}
                    fontWeight={600}
                    letterSpacing={0.3}
                    fill={selected ? "var(--color-accent-link)" : "var(--color-ink-muted)"}
                  >
                    {relLabel}
                  </text>
                  <text
                    y={7}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={isActive ? 600 : 500}
                    textDecoration={isActive ? undefined : "line-through"}
                    fill={selected ? "var(--color-info-ink)" : isActive ? "var(--color-ink-primary)" : "var(--color-ink-muted)"}
                  >
                    {shortLabel}
                  </text>
                </g>
              </g>
            );
          })}
        </g>

        <g>
          {entities.map((ent) => {
            const meta = ENTITY_META[ent.kind];
            const selected = ent.id === selectedEntityId;
            const nodeW = 148;
            const nodeH = 54;
            return (
              <g
                key={ent.id}
                transform={`translate(${ent.x - nodeW / 2}, ${ent.y - nodeH / 2})`}
                role="button"
                tabIndex={0}
                aria-label={`${bi(meta.label, zh)}: ${bi(ent.name, zh)}`}
                aria-pressed={selected}
                onClick={() => onSelectEntity(ent.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectEntity(ent.id);
                  }
                }}
                className="cursor-pointer focus:outline-none"
              >
                <rect
                  width={nodeW}
                  height={nodeH}
                  rx={10}
                  fill={meta.fillVar}
                  stroke={selected ? "var(--color-accent-link)" : meta.strokeVar}
                  strokeWidth={selected ? 2.4 : 1.3}
                />
                <rect x={10} y={8} width={44} height={16} rx={4} fill={meta.badgeBgVar} />
                <text x={32} y={19} textAnchor="middle" fontSize={9.5} fontWeight={600} fill={meta.inkVar}>
                  {bi(meta.label, zh)}
                </text>
                <text x={10} y={40} fontSize={12} fontWeight={650} fill="var(--color-ink-primary)">
                  {bi(ent.name, zh)}
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-sm border border-border-subtle bg-surface/95 px-2.5 py-1.5 text-[11px] text-ink-secondary shadow-xs">
        <span className={cn("inline-flex items-center gap-1.5")}>
          <svg width="22" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="22" y2="4" stroke="var(--color-module-accent)" strokeWidth="2" />
          </svg>
          {zh ? "当前有效事实" : "Active fact"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="22" y2="4" stroke="var(--color-ink-muted)" strokeWidth="1.5" strokeDasharray="4 3" />
          </svg>
          {zh ? "已失效 / 被取代" : "Invalidated / superseded"}
        </span>
      </div>
    </div>
  );
}
