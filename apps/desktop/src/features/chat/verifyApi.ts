import type { MemCanvasApiClient } from "../../api/client";
import type {
  VerifyConfigOut,
  VerifyConfigUpdateRequest,
  VerifyRunOut,
  VerifyRunRequest,
} from "../../api/schema.generated";
import { Transport } from "../../api/transport";

export type { VerifyConfigOut, VerifyConfigUpdateRequest, VerifyRunOut, VerifyRunRequest };

function transportFor(client?: MemCanvasApiClient | null): Transport | null {
  if (!client || !client.serverConnection) return null;
  return new Transport(client.serverConnection, client.projectId);
}

export function hasLiveVerifyClient(client?: MemCanvasApiClient | null): boolean {
  return Boolean(client && client.serverConnection);
}

export async function getVerifyConfig(client?: MemCanvasApiClient | null): Promise<VerifyConfigOut | null> {
  const http = transportFor(client);
  if (!http) return null;
  return http.request<VerifyConfigOut>("/api/verify/config");
}

export async function updateVerifyConfig(
  client: MemCanvasApiClient,
  body: VerifyConfigUpdateRequest,
): Promise<VerifyConfigOut> {
  const http = transportFor(client);
  if (!http) throw new Error("Offline");
  return http.request<VerifyConfigOut>("/api/verify/config", {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export async function runVerifyCheck(
  client: MemCanvasApiClient,
  body: VerifyRunRequest,
): Promise<VerifyRunOut> {
  const http = transportFor(client);
  if (!http) throw new Error("Offline");
  return http.request<VerifyRunOut>("/api/verify/run", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function formatVerifyDuration(durationMs: number): string {
  const seconds = Math.max(0, durationMs) / 1000;
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

export function buildVerifyRepairPrompt(result: VerifyRunOut, zh: boolean): string {
  const excerpt = result.output_tail.trim().slice(-2000);
  const status = result.timed_out
    ? zh
      ? `超时 (${formatVerifyDuration(result.duration_ms)})`
      : `timed out (${formatVerifyDuration(result.duration_ms)})`
    : zh
      ? `退出码 ${result.exit_code}`
      : `exit code ${result.exit_code}`;
  if (zh) {
    return [
      `验证命令失败，请排查并修复：`,
      `命令：${result.command}`,
      `状态：${status}`,
      excerpt ? `输出摘要：\n${excerpt}` : "输出摘要：（无输出）",
    ].join("\n");
  }
  return [
    `Verification failed. Please inspect and fix the failure:`,
    `Command: ${result.command}`,
    `Status: ${status}`,
    excerpt ? `Output excerpt:\n${excerpt}` : "Output excerpt: (empty)",
  ].join("\n");
}
