import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopDir, spawnSidecarEngine } from "./engine";
import { offlineCli } from "./offlineCli";

export async function startComposerServer() {
  const root = await mkdtemp(join(await realpath(tmpdir()), "mc-t3-"));
  const dir = join(root, "project");
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  await writeFile(join(repo, "app.py"), "def greet():\n    return 'hello'\n");
  execFileSync("git", ["-C", repo, "add", "app.py"]);
  execFileSync("git", [
    "-C", repo,
    "-c", "user.name=Test",
    "-c", "user.email=test@example.com",
    "commit", "-qm", "Initial",
  ]);
  const engine = await spawnSidecarEngine({
    args: [
      join(desktopDir, "e2e/fixtures/bot_server.py"),
      "--dev",
      "--port", "0",
      "--workspace", dir,
      "--workspaces-root", root,
      "--web-dist", process.env.MC_TEST_DIST || join(desktopDir, "dist"),
      "--parent-pid", String(process.pid),
    ],
    env: {
      ...offlineCli(root, true),
      PATH: process.env.PATH,
      MC_FIXTURE_ROOT: root,
      MEMCANVAS_USER_SKILLS_DIRS: join(root, "user-skills"),
    },
    label: "bot_server",
    maxLogChars: 8_000,
  });
  return { root, repo, url: engine.url, child: engine.child, stop: engine.stop };
}

