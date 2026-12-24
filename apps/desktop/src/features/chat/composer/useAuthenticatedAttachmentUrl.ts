import { useEffect, useRef, useState } from "react";
import { useWorkspaceStore } from "../../../stores/useWorkspaceStore";
import type { ComposerAttachmentItem } from "./useComposerMediaStore";

/**
 * Resolves a safe image preview URL for a composer attachment.
 * Prefers `localPreviewUrl`, otherwise fetches an authenticated blob URL via
 * `client.fetchComposerAttachmentBlobUrl` (sending Authorization & project headers)
 * and revokes it on cleanup. Falls back to `composerAttachmentUrl` only when the
 * blob helper is unavailable (e.g. legacy mocks/tests).
 */
export function useAuthenticatedAttachmentUrl(
  canvasId: string,
  item: ComposerAttachmentItem | null | undefined,
  enabled = true,
  onError?: (error: unknown) => void,
): string | undefined {
  const client = useWorkspaceStore((s) => s.client);
  const fetchBlob = client?.fetchComposerAttachmentBlobUrl;
  const attachmentId = item?.id;
  const localUrl = item?.localPreviewUrl;
  const [blob, setBlob] = useState<{ key: string; url: string }>();
  const key = `${canvasId}:${attachmentId ?? ""}`;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!enabled || !attachmentId || localUrl || !fetchBlob || !client) return;
    let disposed = false;
    let created: string | undefined;
    void fetchBlob.call(client, canvasId, attachmentId).then(
      (src) => {
        if (disposed) {
          URL.revokeObjectURL(src);
        } else {
          created = src;
          setBlob({ key, url: src });
        }
      },
      (err) => {
        if (!disposed) onErrorRef.current?.(err);
      },
    );
    return () => {
      disposed = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [enabled, canvasId, attachmentId, localUrl, fetchBlob, client, key]);

  if (!enabled || !item) return undefined;
  if (localUrl) return localUrl;
  if (fetchBlob) return blob?.key === key ? blob.url : undefined;
  return client?.composerAttachmentUrl?.(canvasId, item.id) ?? item.url;
}
