import { useAuthenticatedArtifactUrl } from "./useAuthenticatedArtifactUrl";

export function ArtifactImage({
  uri,
  alt,
  className,
  loading,
  width,
  height,
}: {
  uri: string;
  alt: string;
  className?: string;
  loading?: "lazy" | "eager";
  width?: number;
  height?: number;
}) {
  const src = useAuthenticatedArtifactUrl(uri);
  if (!src) return <span className={className} aria-hidden="true" />;
  return <img src={src} alt={alt} loading={loading} width={width} height={height} className={className} />;
}
