import { create } from "zustand";
import type { MemCanvasApiClient } from "../api/client";

export class SwitchCancelledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SwitchCancelledError";
  }
}

type SwitchRequest = {
  entries: [string, string][];
  drafts: number;
  client: MemCanvasApiClient;
  finish: (stop: boolean) => void;
};
export const useSwitchGuard = create<{ pending?: SwitchRequest }>(() => ({}));

let subscribed = false;
let subscribePromise: Promise<typeof import("../stores/useWorkspaceStore")> | null = null;
async function ensureWorkspaceSubscription() {
  if (subscribed) return import("../stores/useWorkspaceStore");
  if (!subscribePromise) {
    subscribePromise = import("../stores/useWorkspaceStore").then(
      (mod) => {
        if (!subscribed) {
          mod.useWorkspaceStore.subscribe((next, prev) => {
            const pending = useSwitchGuard.getState().pending;
            if (!pending) return;
            if (
              next.client !== prev.client ||
              next.workspace?.workspace_dir !== prev.workspace?.workspace_dir
            ) {
              pending.finish(false);
            }
          });
          subscribed = true;
        }
        return mod;
      },
      (err) => {
        subscribePromise = null;
        throw err;
      },
    );
  }
  return subscribePromise;
}

export async function requestSwitch(client: MemCanvasApiClient, locale: string) {
  const { useWorkspaceStore } = await ensureWorkspaceSubscription();
  const initialState = useWorkspaceStore.getState();
  const initialClient = initialState.client;
  const initialDir = initialState.workspace?.workspace_dir;
  const stopped = locale === "zh" ? "已留在当前项目" : "Stayed in this project";
  const entries = Object.entries((await client.workspaceActivity?.()) ?? {});
  const afterActivity = useWorkspaceStore.getState();
  if (afterActivity.client !== initialClient || afterActivity.workspace?.workspace_dir !== initialDir) {
    throw new SwitchCancelledError(stopped);
  }
  const [{ useAgentThreadsStore }, { useComposerMediaStore }] = await Promise.all([
    import("../stores/useAgentThreadsStore"),
    import("../features/chat/composer/useComposerMediaStore"),
  ]);
  const afterImports = useWorkspaceStore.getState();
  if (afterImports.client !== initialClient || afterImports.workspace?.workspace_dir !== initialDir) {
    throw new SwitchCancelledError(stopped);
  }
  const textDrafts = useAgentThreadsStore.getState().draftsBySession;
  const media = useComposerMediaStore.getState();
  const sessionIds = new Set([
    ...Object.keys(textDrafts),
    ...Object.keys(media.attachmentsBySession),
    ...Object.keys(media.memoryRefsBySession),
  ]);
  let drafts = 0;
  for (const sid of sessionIds) {
    if (
      textDrafts[sid]?.trim() ||
      media.attachmentsBySession[sid]?.length ||
      media.memoryRefsBySession[sid]?.length
    ) {
      drafts += 1;
    }
  }
  if (!entries.length && !drafts) return [];
  if (useSwitchGuard.getState().pending) throw new SwitchCancelledError(stopped);
  return new Promise<string[]>((resolve, reject) => {
    useSwitchGuard.setState({
      pending: {
        entries,
        drafts,
        client,
        finish(stop) {
          useSwitchGuard.setState({ pending: undefined });
          if (stop) resolve(entries.map(([id]) => id));
          else reject(new SwitchCancelledError(stopped));
        },
      },
    });
  });
}
