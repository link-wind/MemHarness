import { Clock, Pause, Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Badge, Button, cn, Switch } from "../../components/ui";
import { TemporalEdgeInspector } from "./TemporalEdgeInspector";
import { TemporalGraphCanvas } from "./TemporalGraphCanvas";
import { TEMPORAL_MILESTONES } from "./temporalMockData";
import { filterGraphAsOf } from "./temporalService";
import type { TemporalEntity, TemporalEpisode, TemporalFactEdge } from "./temporalTypes";

interface TemporalGraphViewProps {
  zh: boolean;
  entities: TemporalEntity[];
  edges: TemporalFactEdge[];
  episodes: TemporalEpisode[];
  onToggleEdgeValidity: (edgeId: string) => void;
}

const NAMESPACE_FILTERS = [
  { value: "all", zh: "全部", en: "All" },
  { value: "mem://user", zh: "mem://user", en: "mem://user" },
  { value: "mem://projects/memharness", zh: "mem://projects/memharness", en: "mem://projects/memharness" },
  { value: "mem://skills", zh: "mem://skills", en: "mem://skills" },
];

export function TemporalGraphView({
  zh,
  entities,
  edges,
  episodes,
  onToggleEdgeValidity,
}: TemporalGraphViewProps) {
  const [milestoneIdx, setMilestoneIdx] = useState(TEMPORAL_MILESTONES.length - 1);
  const [playing, setPlaying] = useState(false);
  const [namespace, setNamespace] = useState("all");
  const [showInvalidated, setShowInvalidated] = useState(true);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>("e-auth-frame");
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);

  const currentMilestone = TEMPORAL_MILESTONES[milestoneIdx] ?? TEMPORAL_MILESTONES[TEMPORAL_MILESTONES.length - 1];

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setMilestoneIdx((prev) => {
        if (prev >= TEMPORAL_MILESTONES.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1100);
    return () => window.clearInterval(id);
  }, [playing]);

  const filtered = useMemo(
    () => filterGraphAsOf(entities, edges, currentMilestone.iso, namespace),
    [entities, edges, currentMilestone.iso, namespace],
  );

  const handleTogglePlay = () => {
    if (!playing && milestoneIdx >= TEMPORAL_MILESTONES.length - 1) {
      setMilestoneIdx(0);
    }
    setPlaying((p) => !p);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <section className="flex flex-col gap-2.5 rounded-md border border-border-subtle bg-surface p-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant={playing ? "secondary" : "primary"} onClick={handleTogglePlay}>
              {playing ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
              {playing ? (zh ? "暂停演进" : "Pause") : (zh ? "播放演进" : "Play evolution")}
            </Button>
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-primary">
              <Clock size={13} className="text-accent-link" aria-hidden="true" />
              <span className="font-mono tabular-nums">{currentMilestone.label}</span>
              <span className="text-ink-muted">· {zh ? currentMilestone.zhNote : currentMilestone.enNote}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success" pill data-testid="active-edge-count">
              {zh ? `活跃边 ${filtered.activeEdges.length}` : `${filtered.activeEdges.length} active`}
            </Badge>
            <Badge tone="danger" pill data-testid="invalidated-edge-count">
              {zh ? `已失效 ${filtered.invalidatedEdges.length}` : `${filtered.invalidatedEdges.length} invalidated`}
            </Badge>
            <label className="ml-1 inline-flex items-center gap-2 text-xs text-ink-secondary">
              <Switch
                checked={showInvalidated}
                onCheckedChange={setShowInvalidated}
                aria-label={zh ? "显示已失效边" : "Show invalidated edges"}
              />
              <span>{zh ? "显示已失效边" : "Show invalidated edges"}</span>
            </label>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <input
            type="range"
            min={0}
            max={TEMPORAL_MILESTONES.length - 1}
            step={1}
            value={milestoneIdx}
            aria-label={zh ? "时间旅行滑块" : "Time-travel slider"}
            onChange={(e) => {
              setPlaying(false);
              setMilestoneIdx(Number(e.target.value));
            }}
            className="h-1.5 w-full cursor-pointer rounded-full bg-surface-muted"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {TEMPORAL_MILESTONES.map((ms, idx) => (
                <button
                  key={ms.id}
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setMilestoneIdx(idx);
                  }}
                  className={cn(
                    "rounded-sm px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer",
                    idx === milestoneIdx
                      ? "bg-module-bg font-semibold text-module-ink"
                      : "text-ink-muted hover:bg-surface-muted hover:text-ink-primary",
                  )}
                >
                  {ms.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label={zh ? "命名空间筛选" : "Namespace filter"}>
              {NAMESPACE_FILTERS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={namespace === item.value}
                  onClick={() => setNamespace(item.value)}
                  className={cn(
                    "rounded-sm border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer",
                    namespace === item.value
                      ? "border-module-border bg-module-bg text-module-ink"
                      : "border-border-subtle bg-surface-subtle text-ink-muted hover:text-ink-primary",
                  )}
                >
                  {zh ? item.zh : item.en}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <TemporalGraphCanvas
          zh={zh}
          entities={filtered.visibleEntities}
          activeEdges={filtered.activeEdges}
          invalidatedEdges={filtered.invalidatedEdges}
          showInvalidated={showInvalidated}
          selectedEdgeId={selectedEdgeId}
          selectedEntityId={selectedEntityId}
          onSelectEdge={(id) => {
            setSelectedEdgeId(id);
            setSelectedEntityId(null);
          }}
          onSelectEntity={(id) => {
            setSelectedEntityId(id);
            setSelectedEdgeId(null);
          }}
        />
        <TemporalEdgeInspector
          zh={zh}
          asOfIso={currentMilestone.iso}
          entities={entities}
          edges={edges}
          episodes={episodes}
          selectedEdgeId={selectedEdgeId}
          selectedEntityId={selectedEntityId}
          onSelectEdge={(id) => {
            setSelectedEdgeId(id);
            setSelectedEntityId(null);
          }}
          onToggleEdgeValidity={onToggleEdgeValidity}
        />
      </div>
    </div>
  );
}
