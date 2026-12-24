import { useEffect, useState } from "react";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";

/**
 * Fetches an authenticated blob URL for a workspace artifact image via
 * `client.fetchArtifactBlob(uri)` so session tokens are never leaked into
 * `<img src="...?token=...">` query strings. Revokes the object URL on cleanup.
 * Falls back to `client.artifactRawUrl(uri)` only when `fetchArtifactBlob` is
 * unavailable (e.g. legacy test mocks).
 */
export function useAuthenticatedArtifactUrl(
  uri: string | null | undefined,
  enabled = true,
): string | undefined {
  const client = useWorkspaceStore((s) => s.client);
  const fetchBlob = client?.fetchArtifactBlob;
  const [blob, setBlob] = useState<{ key: string; url: string }>();
  const key = uri ?? "";

  useEffect(() => {
    if (!enabled || !uri || !fetchBlob || !client) return;
    let disposed = false;
    let created: string | undefined;
    void fetchBlob.call(client, uri).then(
      (data) => {
        const src = URL.createObjectURL(data);
        if (disposed) {
          URL.revokeObjectURL(src);
        } else {
          created = src;
          setBlob({ key, url: src });
        }
      },
      () => {
        /* ignore failed thumbnail/image fetch */
      },
    );
    return () => {
      disposed = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [enabled, uri, fetchBlob, client, key]);

  if (!enabled || !uri) return undefined;
  if (fetchBlob) return blob?.key === key ? blob.url : undefined;
  return client?.artifactRawUrl?.(uri);
}
