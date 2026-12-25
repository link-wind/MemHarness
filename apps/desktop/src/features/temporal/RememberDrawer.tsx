import { Plus, X } from "lucide-react";
import { useState } from "react";

import { Button, Input } from "../../components/ui";
import type { ToolSource } from "./temporalTypes";

interface RememberDrawerProps {
  zh: boolean;
  busy: boolean;
  isLive: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    content: string;
    namespace: string;
    source_tool: ToolSource;
    event_time?: string;
  }) => Promise<boolean>;
}

const NAMESPACE_PRESETS = [
  "mem://general",
  "mem://user",
  "mem://projects/memharness",
  "mem://projects/memharness/auth",
  "mem://projects/memharness/storage",
  "mem://skills",
];

export function RememberDrawer({ zh, busy, isLive, onClose, onSubmit }: RememberDrawerProps) {
  const [content, setContent] = useState("");
  const [namespace, setNamespace] = useState("mem://projects/memharness");
  const [sourceTool, setSourceTool] = useState<ToolSource>("manual");
  const [eventDate, setEventDate] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    const trimmed = content.trim();
    if (!trimmed) {
      setError(zh ? "请输入要写入的事实或记忆内容。" : "Enter a fact or episode to remember.");
      return;
    }
    setError(null);
    const ok = await onSubmit({
      content: trimmed,
      namespace: namespace.trim() || "mem://general",
      source_tool: sourceTool,
      event_time: eventDate ? `${eventDate}T12:00:00Z` : undefined,
    });
    if (ok) {
      setContent("");
      onClose();
    } else {
      setError(
        isLive
          ? (zh ? "写入后端失败，请检查服务连接。" : "Failed to persist memory to live engine.")
          : (zh ? "当前为预览模式，请连接后端服务以写入 SQLite。" : "Preview mode is read-only; connect the live server to persist."),
      );
    }
  };

  return (
    <div
      role="region"
      aria-label={zh ? "写入记忆" : "Add Memory"}
      className="flex flex-col gap-2 rounded-md border border-module-border bg-surface-subtle p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
          <Plus size={13} className="text-accent-link" aria-hidden="true" />
          {zh ? "写入新记忆 (POST /api/temporal/episodes)" : "Add Memory (POST /api/temporal/episodes)"}
        </div>
        <button
          type="button"
          aria-label={zh ? "关闭" : "Close"}
          onClick={onClose}
          className="rounded-sm p-1 text-ink-muted hover:bg-surface-muted hover:text-ink-primary cursor-pointer"
        >
          <X size={13} />
        </button>
      </div>

      <div className="flex flex-col gap-2 lg:flex-row">
        <Input
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={zh ? "例如：WebSocket gateway now uses first-frame JSON auth." : "e.g. WebSocket gateway now uses first-frame JSON auth."}
          aria-label={zh ? "记忆内容" : "Memory content"}
          className="flex-1"
        />
        <select
          aria-label={zh ? "命名空间" : "Namespace"}
          value={namespace}
          onChange={(e) => setNamespace(e.target.value)}
          className="h-8 rounded-sm border border-border-default bg-surface px-2 font-mono text-xs text-ink-primary"
        >
          {NAMESPACE_PRESETS.map((ns) => (
            <option key={ns} value={ns}>{ns}</option>
          ))}
        </select>
        <select
          aria-label={zh ? "来源工具" : "Source tool"}
          value={sourceTool}
          onChange={(e) => setSourceTool(e.target.value as ToolSource)}
          className="h-8 rounded-sm border border-border-default bg-surface px-2 font-mono text-xs text-ink-primary"
        >
          <option value="manual">manual</option>
          <option value="claude_code">claude_code</option>
          <option value="codex">codex</option>
          <option value="cursor">cursor</option>
          <option value="t3_code">t3_code</option>
        </select>
        <input
          type="date"
          aria-label={zh ? "事件日期" : "Event date"}
          value={eventDate}
          onChange={(e) => setEventDate(e.target.value)}
          className="h-8 rounded-sm border border-border-default bg-surface px-2 font-mono text-xs text-ink-primary"
        />
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleSave()}>
          {busy ? (zh ? "写入中…" : "Saving…") : (zh ? "写入并抽取" : "Save")}
        </Button>
      </div>

      {error && <p className="text-[11.5px] text-danger-ink">{error}</p>}
    </div>
  );
}
