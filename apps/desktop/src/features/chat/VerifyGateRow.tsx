import { Check, ChevronRight, Loader2, Pencil, Play, ShieldCheck, Wrench, X } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { reportError } from "../agents/dispatch";
import { NoteSender, type DiffNote } from "./diffNotes";
import {
  buildVerifyRepairPrompt,
  formatVerifyDuration,
  getVerifyConfig,
  hasLiveVerifyClient,
  runVerifyCheck,
  updateVerifyConfig,
  type VerifyConfigOut,
  type VerifyRunOut,
} from "./verifyApi";

const EMPTY_CONFIG: VerifyConfigOut = {
  command: "",
  timeout_seconds: 120,
  repo_bound: false,
  suggested_command: "",
};

export function VerifyGateRow({
  runId,
  checkoutId,
  zh,
}: {
  runId: string;
  sessionId?: string;
  checkoutId?: string;
  zh: boolean;
}) {
  const client = useWorkspaceStore((s) => s.client);
  const workspaceDir = useWorkspaceStore((s) => s.workspace?.workspace_dir);
  const sender = useContext(NoteSender);
  const live = hasLiveVerifyClient(client);

  const [config, setConfig] = useState<VerifyConfigOut | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<VerifyRunOut | null>(null);
  const [showOutput, setShowOutput] = useState(false);
  const [sendingFix, setSendingFix] = useState(false);

  useEffect(() => {
    if (!live || !client) {
      setConfig(null);
      return;
    }
    let active = true;
    void getVerifyConfig(client)
      .then((next) => {
        if (!active) return;
        setConfig(next ?? EMPTY_CONFIG);
      })
      .catch(() => {
        if (!active) return;
        // Gracefully degrade to unconfigured on 404 or network errors.
        setConfig(EMPTY_CONFIG);
      });
    return () => {
      active = false;
    };
  }, [live, client, workspaceDir]);

  if (!live || !config) return null;

  const configured = Boolean(config.command.trim());

  async function execute(commandOverride?: string) {
    if (!client || running) return;
    setRunning(true);
    try {
      const outcome = await runVerifyCheck(client, {
        command: commandOverride ?? null,
        checkout_id: checkoutId ?? null,
      });
      setResult(outcome);
      setShowOutput(!outcome.passed);
    } catch (err) {
      reportError(err);
    } finally {
      setRunning(false);
    }
  }

  async function saveAndRun() {
    const trimmed = draft.trim();
    if (!client || !trimmed || saving || running) return;
    setSaving(true);
    try {
      const saved = await updateVerifyConfig(client, {
        command: trimmed,
        timeout_seconds: config?.timeout_seconds ?? 120,
      });
      setConfig(saved);
      setEditing(false);
      await execute(saved.command);
    } catch (err) {
      reportError(err);
    } finally {
      setSaving(false);
    }
  }

  async function askAgentToFix() {
    if (!result || sendingFix) return;
    if (!sender?.current) return reportError(new Error(zh ? "输入框不可用" : "Composer unavailable"));
    setSendingFix(true);
    try {
      const note: DiffNote = {
        id: crypto.randomUUID(),
        runId,
        path: ".verify-gate",
        line: 1,
        side: "context",
        lineTextFingerprint: `verify-${result.timed_out ? "timeout" : result.exit_code}`,
        linePreview: result.command.slice(0, 180),
        comment: buildVerifyRepairPrompt(result, zh),
        attached: false,
      };
      await sender.current([note]);
    } catch (err) {
      reportError(err);
    } finally {
      setSendingFix(false);
    }
  }

  function openEditor() {
    setDraft(config?.command || config?.suggested_command || "");
    setEditing(true);
  }

  const busy = saving || running;
  const statusLabel = result
    ? result.passed
      ? `${zh ? "验证通过" : "Passed"} (${formatVerifyDuration(result.duration_ms)})`
      : result.timed_out
        ? `${zh ? "验证超时" : "Timed out"} (${formatVerifyDuration(result.duration_ms)})`
        : `${zh ? "验证失败" : "Failed"} (exit ${result.exit_code})`
    : "";

  return (
    <div className="border-t border-border-subtle pt-1 pb-0.5 text-xs">
      {editing ? (
        <form
          className="chat-note-form"
          onSubmit={(e) => {
            e.preventDefault();
            void saveAndRun();
          }}
        >
          <input
            autoFocus
            aria-label={zh ? "验证命令" : "Verify command"}
            placeholder={zh ? "例如 uv run pytest" : "e.g. uv run pytest"}
            maxLength={500}
            value={draft}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="button" className="chat-secondary" disabled={busy} onClick={() => setEditing(false)}>
            {zh ? "取消" : "Cancel"}
          </button>
          <button type="submit" className="chat-primary" disabled={busy || !draft.trim()}>
            {busy ? (zh ? "执行中…" : "Running…") : zh ? "保存并运行" : "Save & Run"}
          </button>
        </form>
      ) : !configured ? (
        <button type="button" className="chat-line text-ink-muted" onClick={openEditor}>
          <ShieldCheck size={13} />
          <span>{zh ? "配置验证" : "Set verify check"}</span>
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5 py-0.5">
          <button
            type="button"
            className="chat-secondary border border-border-subtle bg-surface-subtle text-ink-primary"
            disabled={busy}
            onClick={() => void execute()}
          >
            {running ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
            <span>{running ? (zh ? "验证中…" : "Running…") : zh ? "运行验证" : "Run verify"}</span>
          </button>
          <code className="max-w-60 truncate text-ink-muted" title={config.command}>
            {config.command}
          </code>
          <button
            type="button"
            className="chat-secondary px-1 py-0.5 text-ink-muted"
            aria-label={zh ? "编辑验证命令" : "Edit verify command"}
            disabled={busy}
            onClick={openEditor}
          >
            <Pencil size={11} />
          </button>
          {result && (
            <button
              type="button"
              aria-expanded={showOutput}
              onClick={() => setShowOutput((v) => !v)}
              className={
                result.passed
                  ? "inline-flex items-center gap-1 rounded-full border border-success-border bg-success-bg px-2 py-0.5 text-success-ink"
                  : "inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-bg px-2 py-0.5 text-danger-ink"
              }
            >
              {result.passed ? <Check size={11} /> : <X size={11} />}
              <span>{statusLabel}</span>
              <ChevronRight size={11} className={showOutput ? "rotate-90" : ""} />
            </button>
          )}
          {result && !result.passed && (
            <button
              type="button"
              disabled={sendingFix}
              onClick={() => void askAgentToFix()}
              className="chat-secondary border border-danger-border bg-danger-bg text-danger-ink"
            >
              <Wrench size={12} />
              <span>{zh ? "发回修复" : "Ask Agent to Fix"}</span>
            </button>
          )}
        </div>
      )}
      {result && showOutput && (
        <pre className="mt-1 max-h-48 overflow-auto rounded-md border border-border-subtle bg-surface-subtle p-2 text-xs whitespace-pre-wrap text-ink-secondary">
          {result.output_tail || (zh ? "（无输出）" : "(no output)")}
        </pre>
      )}
    </div>
  );
}
