import { FlaskConical, ScanSearch } from "lucide-react";
import { useState } from "react";

import { Badge, SegmentedControl, type SegmentedOption } from "../../components/ui";
import { LongMemEvalView } from "../temporal/LongMemEvalView";
import { RetrievalXRayView } from "../temporal/RetrievalXRayView";
import { useTemporalLiveSnapshot } from "../temporal/useTemporalLiveSnapshot";

type DiagnosticsTab = "xray" | "eval";

export function DiagnosticsPane() {
  const [tab, setTab] = useState<DiagnosticsTab>("xray");
  const { zh, serverConnection, snapshot } = useTemporalLiveSnapshot();

  const tabs: Array<SegmentedOption<DiagnosticsTab>> = [
    {
      value: "xray",
      label: zh ? "Retrieval X-Ray" : "Retrieval X-Ray",
      icon: <ScanSearch size={14} aria-hidden="true" />,
    },
    {
      value: "eval",
      label: "LongMemEval_S",
      icon: <FlaskConical size={14} aria-hidden="true" />,
    },
  ];

  return (
    <div data-setting="diagnostics" className="flex min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl<DiagnosticsTab>
          ariaLabel={zh ? "诊断与评测视图" : "Diagnostics and evaluation views"}
          value={tab}
          onChange={setTab}
          options={tabs}
        />
        <Badge tone={snapshot.isPreviewData ? "warning" : "success"} pill>
          {snapshot.isPreviewData
            ? (zh ? "Preview Dataset · 离线预览模式" : "Preview Dataset · Backend Offline")
            : (zh ? "Live API Connected" : "Live API Connected")}
        </Badge>
      </div>

      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col gap-3">
        {tab === "xray" && (
          <RetrievalXRayView
            zh={zh}
            isLive={!snapshot.isPreviewData}
            serverConnection={serverConnection}
            entities={snapshot.entities}
            edges={snapshot.edges}
          />
        )}
        {tab === "eval" && (
          <LongMemEvalView zh={zh} report={snapshot.evalReport} />
        )}
      </div>
    </div>
  );
}
