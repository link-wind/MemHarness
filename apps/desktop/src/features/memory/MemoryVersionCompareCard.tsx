import { X } from "lucide-react";

import type { MemoryVersionCompareResponse } from "../../api/types";

export function MemoryVersionCompareCard({
  compare,
  zh,
  onClose,
}: {
  compare: MemoryVersionCompareResponse;
  zh: boolean;
  onClose: () => void;
}) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  return (
    <div
      className="space-y-1.5 rounded border border-border-default bg-surface p-2 text-xs"
      data-testid="memory-version-compare"
    >
      <div className="flex items-center justify-between">
        <strong>{t("只读版本对照", "Read-only Version Compare")}</strong>
        <button type="button" onClick={onClose} aria-label={t("关闭对照", "Close compare")}>
          <X size={12} />
        </button>
      </div>
      <p className="text-[11px] text-ink-muted">
        {t("历史版本：", "Historical: ")} {compare.historical?.content ?? t("无历史记录", "None")}
      </p>
      <p className="text-[11px] text-ink-primary">
        {t("当前版本：", "Current: ")} {compare.current?.content ?? t("已删除", "Deleted")}
      </p>
    </div>
  );
}
