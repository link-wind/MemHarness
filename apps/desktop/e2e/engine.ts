import { offlineCli } from "./offlineCli";
import { expect, type Page, test as base } from "@playwright/test";
import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const desktopDir = fileURLToPath(new URL("../", import.meta.url));

/** Resolve an executable inside the repository `.venv` across Unix and Windows. */
export function resolveVenvBin(name: string): string {
  if (process.platform === "win32") {
    const exe = name.endsWith(".exe") ? name : `${name}.exe`;
    return join(desktopDir, "../../.venv/Scripts", exe);
  }
  return join(desktopDir, "../../.venv/bin", name);
}

/** Gracefully stop a sidecar process with SIGTERM (3s default), falling back to SIGKILL. */
export async function stopSidecarProcess(child: ChildProcess, timeoutMs = 3_000): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      child.off("exit", finish);
      resolve();
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        finish();
        return;
      }
      killTimer = setTimeout(finish, 1_000);
    }, timeoutMs);
    child.once("exit", finish);
    try {
      child.kill("SIGTERM");
    } catch {
      finish();
    }
  });
}

export interface SidecarEngineOptions {
  command?: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdio?: StdioOptions;
  timeoutMs?: number;
  label?: string;
  maxLogChars?: number;
  strictHandshake?: boolean;
  onErrorMessage?: string;
}

export interface SidecarEngine {
  url: string;
  child: ChildProcess;
  getLog: () => string;
  stop: () => Promise<void>;
}

interface ReadyFrame {
  event?: unknown;
  host?: unknown;
  port?: unknown;
}

export async function spawnSidecarEngine(options: SidecarEngineOptions): Promise<SidecarEngine> {
  const command = options.command ?? resolveVenvBin("python");
  const label = options.label ?? "sidecar engine";
  const timeoutMs = options.timeoutMs ?? 12_000;
  const maxLogChars = options.maxLogChars ?? 16_000;
  const child = spawn(command, options.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: options.stdio ?? ["ignore", "pipe", "pipe"],
  });

  let log = "";
  child.stderr?.on("data", (chunk) => {
    log = (log + chunk).slice(-maxLogChars);
  });

  try {
    const url = await new Promise<string>((resolve, reject) => {
      if (!child.stdout) {
        reject(new Error(`Could not read stdout for ${label}.`));
        return;
      }
      const lines = createInterface({ input: child.stdout });
      let settled = false;
      const finish = (result: Error | string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        lines.close();
        child.off("error", onError);
        child.off("exit", onExit);
        if (result instanceof Error) reject(result);
        else resolve(result);
      };
      const timer = setTimeout(() => {
        finish(new Error(`Timed out waiting for ${label} readiness.\n${log}`));
      }, timeoutMs);
      const onError = (error: Error) => {
        finish(new Error(options.onErrorMessage ?? `Could not launch ${label}.`, { cause: error }));
      };
      const onExit = (code: number | null) => {
        finish(new Error(`${label} exited before readiness (code ${code}).\n${log}`));
      };

      child.once("error", onError);
      child.once("exit", onExit);
      lines.on("line", (line) => {
        if (!line.startsWith("{")) return;
        let frame: ReadyFrame;
        try {
          frame = JSON.parse(line) as ReadyFrame;
        } catch (error) {
          if (options.strictHandshake) {
            finish(new Error(`Invalid ${label} handshake: ${line}`, { cause: error }));
          }
          return;
        }
        if (
          frame &&
          frame.event === "ready" &&
          typeof frame.port === "number" &&
          Number.isInteger(frame.port) &&
          frame.port > 0 &&
          (frame.host === undefined || frame.host === "127.0.0.1")
        ) {
          finish(`http://127.0.0.1:${frame.port}`);
        }
      });
    });

    return {
      url,
      child,
      getLog: () => log,
      stop: () => stopSidecarProcess(child),
    };
  } catch (error) {
    await stopSidecarProcess(child);
    throw error;
  }
}

export const test = base.extend<{ legacy: boolean; empty: boolean; v05: boolean; engine: { url: string; root: string } }>({
  empty: [false, { option: true }],
  v05: [false, { option: true }],
  legacy: [false, { option: true }],
  engine: async ({ page, legacy, v05, empty }, use) => {
    page.setDefaultTimeout(10000);

    const root = await mkdtemp(join(await realpath(tmpdir()), "mc-m2-"));
    const dir = join(root, "project");
    const obsoleteCalls: string[] = [];
    page.on("request", (req) => {
      if (/\/api\/(providers|models)\b/.test(req.url())) obsoleteCalls.push(req.url());
    });
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(String(err)));

    let sidecar: SidecarEngine | undefined;
    try {
      sidecar = await spawnSidecarEngine({
        args: [
          join(desktopDir, "e2e/fixtures/m2_server.py"),
          "--dev",
          "--port",
          "0",
          "--workspace",
          dir,
          "--workspaces-root",
          root,
          "--web-dist",
          process.env.MC_TEST_DIST || join(desktopDir, "dist"),
          "--parent-pid",
          String(process.pid),
        ],
        env: {
          ...offlineCli(root),
          MC_EMPTY_PROJECT: empty ? "1" : "0",
          MC_V05_COPY: v05 ? "1" : "0",
          MC_LEGACY_COPY: legacy ? "1" : "0",
          PATH: process.env.PATH,
          MC_FIXTURE_ROOT: root,
        },
        label: "m2_server",
        maxLogChars: 8_000,
      });

      await use({ url: sidecar.url, root });
      expect(errors).toEqual([]);
      expect(obsoleteCalls).toEqual([]);
    } finally {
      if (sidecar) await sidecar.stop();
      await rm(root, { recursive: true, force: true });
    }
  },
});

export async function simulateLegacyEmptyWorkspace(page: Page) {
  // Older sidecars can report an empty canvas list without a project registry.
  await page.route("**/api/workspace", async route => route.fulfill({
    json: { ...await (await route.fetch()).json(), project_id: undefined, canvas_count: 0 },
  }), { times: 1 });
  await page.route("**/api/canvases", route => route.fulfill({ json: [] }), { times: 1 });
}
