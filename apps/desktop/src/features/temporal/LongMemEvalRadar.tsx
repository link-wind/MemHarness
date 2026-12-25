import { BASELINE_STROKE, bi, EVAL_AXES } from "./temporalLabels";
import type { LongMemEvalBaseline } from "./temporalTypes";

interface LongMemEvalRadarProps {
  zh: boolean;
  baselines: LongMemEvalBaseline[];
  highlightedId: LongMemEvalBaseline["id"] | null;
  onHighlight: (id: LongMemEvalBaseline["id"] | null) => void;
}

const CX = 190;
const CY = 152;
const RADIUS = 104;
const RINGS = [25, 50, 75, 100];

function pointAt(axisIdx: number, value: number, total: number): [number, number] {
  const angle = -Math.PI / 2 + (axisIdx * Math.PI * 2) / total;
  const r = (Math.max(0, Math.min(100, value)) / 100) * RADIUS;
  return [CX + Math.cos(angle) * r, CY + Math.sin(angle) * r];
}

function polygonPoints(values: number[]): string {
  return values.map((v, idx) => pointAt(idx, v, values.length).map((n) => n.toFixed(1)).join(",")).join(" ");
}

export function LongMemEvalRadar({ zh, baselines, highlightedId, onHighlight }: LongMemEvalRadarProps) {
  const count = EVAL_AXES.length;

  return (
    <div className="flex flex-col items-center gap-3 rounded-md border border-border-subtle bg-surface p-3.5">
      <svg
        viewBox="0 0 380 304"
        role="img"
        aria-label={zh ? "LongMemEval 五维能力雷达图" : "LongMemEval 5-axis radar chart"}
        className="w-full max-w-[380px]"
      >
        {RINGS.map((ring) => (
          <polygon
            key={ring}
            points={polygonPoints(EVAL_AXES.map(() => ring))}
            fill="none"
            stroke="var(--color-border-default)"
            strokeWidth={ring === 100 ? 1.2 : 0.8}
            strokeDasharray={ring === 100 ? undefined : "3 3"}
          />
        ))}

        {EVAL_AXES.map((axis, idx) => {
          const [x2, y2] = pointAt(idx, 100, count);
          const [lx, ly] = pointAt(idx, 121, count);
          return (
            <g key={axis.key}>
              <line x1={CX} y1={CY} x2={x2} y2={y2} stroke="var(--color-border-subtle)" strokeWidth={1} />
              <text
                x={lx}
                y={ly}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={10.5}
                fontWeight={600}
                fill="var(--color-ink-secondary)"
              >
                {bi(axis.label, zh)}
              </text>
            </g>
          );
        })}

        {RINGS.map((ring) => (
          <text key={`lbl-${ring}`} x={CX + 4} y={CY - (ring / 100) * RADIUS + 10} fontSize={8.5} fill="var(--color-ink-muted)">
            {ring}
          </text>
        ))}

        {baselines.map((b) => {
          const style = BASELINE_STROKE[b.id];
          const isTop = b.id === "memharness_bitemporal";
          const active = highlightedId ? highlightedId === b.id : isTop;
          const values = EVAL_AXES.map((a) => b.scores[a.key]);
          const pts = polygonPoints(values);
          return (
            <g key={b.id} opacity={highlightedId ? (active ? 1 : 0.22) : isTop ? 1 : 0.72}>
              <polygon
                points={pts}
                fill={style.fill}
                fillOpacity={active ? 0.16 : 0.05}
                stroke={style.stroke}
                strokeWidth={active ? 2.4 : 1.5}
                strokeDasharray={style.dash}
              />
              {values.map((v, idx) => {
                const [px, py] = pointAt(idx, v, count);
                return <circle key={`${b.id}-${idx}`} cx={px} cy={py} r={active ? 3.5 : 2.3} fill={style.stroke} />;
              })}
            </g>
          );
        })}
      </svg>

      <div className="flex flex-wrap justify-center gap-2">
        {baselines.map((b) => {
          const style = BASELINE_STROKE[b.id];
          return (
            <button
              key={b.id}
              type="button"
              onMouseEnter={() => onHighlight(b.id)}
              onMouseLeave={() => onHighlight(null)}
              onClick={() => onHighlight(highlightedId === b.id ? null : b.id)}
              className="inline-flex items-center gap-1.5 rounded-sm border border-border-subtle bg-surface-subtle px-2 py-1 text-[11px] font-medium text-ink-primary transition-colors hover:bg-surface-muted cursor-pointer"
            >
              <svg width="16" height="6" aria-hidden="true">
                <line x1="0" y1="3" x2="16" y2="3" stroke={style.stroke} strokeWidth="2.5" strokeDasharray={style.dash} />
              </svg>
              <span>{bi(b.label, zh)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
