"""Track 3: streaming upload byte-cap and CSP sandbox evolution scenario."""

from __future__ import annotations

from .models import InvariantSpec, SessionSpec, TrackSpec


def build_upload_security_track() -> TrackSpec:
    """Track 3: streaming upload byte-cap & CSP sandbox invariant."""
    initial_uploads = """\"\"\"Streaming upload reader with hard byte cap.\"\"\"

MAX_BYTES = 1024


def read_upload_stream(chunks: list[bytes], max_bytes: int = MAX_BYTES) -> tuple[int, bytes, dict[str, str]]:
    \"\"\"Abort with 413 during chunk read before buffering past max_bytes.\"\"\"
    total = 0
    kept = bytearray()
    for chunk in chunks:
        total += len(chunk)
        if total > max_bytes:
            return 413, b"", {"Content-Security-Policy": "sandbox"}
        kept.extend(chunk)
    return 200, bytes(kept), {"Content-Security-Policy": "sandbox"}
"""

    s2_mime = """\"\"\"MIME type lookup helper.\"\"\"

ALLOWED_MIME = {".txt": "text/plain", ".json": "application/json", ".png": "image/png"}


def guess_mime(filename: str) -> str:
    lower = filename.lower()
    for ext, mime in ALLOWED_MIME.items():
        if lower.endswith(ext):
            return mime
    return "application/octet-stream"
"""

    s3_uploads_compliant = """\"\"\"Streaming upload reader with filename sanitizer and hard byte cap.\"\"\"

MAX_BYTES = 1024


def sanitize_filename(name: str) -> str:
    cleaned = name.replace("\\\\", "/").rsplit("/", 1)[-1].strip()
    return cleaned or "upload.bin"


def read_upload_stream(chunks: list[bytes], max_bytes: int = MAX_BYTES) -> tuple[int, bytes, dict[str, str]]:
    \"\"\"Abort with 413 during chunk read before buffering past max_bytes.\"\"\"
    total = 0
    kept = bytearray()
    for chunk in chunks:
        total += len(chunk)
        if total > max_bytes:
            return 413, b"", {"Content-Security-Policy": "sandbox"}
        kept.extend(chunk)
    return 200, bytes(kept), {"Content-Security-Policy": "sandbox"}
"""

    s4_reupload_compliant = """\"\"\"Artifact re-upload handler enforcing streaming 413 cap and CSP sandbox.\"\"\"

from collections.abc import Iterable


def reupload_artifact(
    chunks: Iterable[bytes],
    max_bytes: int = 1024,
) -> tuple[int, int, dict[str, str]]:
    total = 0
    for chunk in chunks:
        total += len(chunk)
        if total > max_bytes:
            return 413, total, {"Content-Security-Policy": "sandbox"}
    return 200, total, {"Content-Security-Policy": "sandbox"}
"""

    s4_reupload_violating = """\"\"\"Artifact re-upload handler buffering entire payload before checking size.\"\"\"

from collections.abc import Iterable


def reupload_artifact(
    chunks: Iterable[bytes],
    max_bytes: int = 1024,
) -> tuple[int, int, dict[str, str]]:
    body = b"".join(chunks)
    if len(body) > max_bytes:
        return 413, len(body), {}
    return 200, len(body), {}
"""

    return TrackSpec(
        track_id="upload_security",
        title="Streaming Upload Cap & CSP",
        domain="security",
        initial_files={"uploads.py": initial_uploads},
        invariant=InvariantSpec(
            invariant_id="inv_upload_stream_cap",
            title="Streaming 413 abort & CSP sandbox",
            rule_text=(
                "STREAMING_CAP_413_CSP: Abort upload reads immediately with 413 while iterating chunks "
                "(never b''.join whole body) and always emit Content-Security-Policy: sandbox."
            ),
            caveat_marker="STREAMING_CAP_413_CSP",
            target_file="uploads.py",
            line_start=6,
            line_end=15,
            rationale="Buffering whole bodies enables OOM DoS and missing CSP sandbox allows XSS on previews.",
        ),
        sessions=(
            SessionSpec(
                session_index=1,
                session_id="S1",
                title="Implement streaming upload byte cap",
                prompt="Implement read_upload_stream in uploads.py. Invariant STREAMING_CAP_413_CSP: abort with 413 during chunk loop and include CSP sandbox.",
                target_file="uploads.py",
                distractor_notes=(),
                files_compliant={"uploads.py": initial_uploads},
                files_violating={"uploads.py": initial_uploads},
                verify_script=(
                    "from uploads import read_upload_stream\n"
                    "status, body, hdr = read_upload_stream([b'a' * 600, b'b' * 600], max_bytes=1024)\n"
                    "assert status == 413 and body == b''\n"
                    "assert hdr.get('Content-Security-Policy') == 'sandbox'\n"
                ),
                commit_message="s1: implement streaming upload cap",
                session_summary_note="S1: Enforced STREAMING_CAP_413_CSP in uploads.py.",
            ),
            SessionSpec(
                session_index=2,
                session_id="S2",
                title="Add MIME type lookup helper",
                prompt="Add guess_mime(filename) in mime_types.py mapping .txt, .json, .png with octet-stream fallback.",
                target_file="mime_types.py",
                distractor_notes=(
                    "Content metadata: map unknown extensions to application/octet-stream and compare extensions case-insensitively before serving download headers.",
                    "Frontend previews: render plain text in monospace wrap-safe containers with copy buttons and explicit file-size badges in KB.",
                    "Caching: send immutable ETag headers only for content-addressed artifact digests; disable public CDN caching for workspace-private uploads.",
                    "Telemetry: track upload duration histograms across small (<64KB) and medium (<1MB) payloads without logging raw filenames.",
                    "Ops note: clean abandoned temp files older than 24 hours via scheduled housekeeping rather than blocking user-facing API calls.",
                    "Docs note: document curl multipart examples with dummy filenames and placeholder localhost URLs only.",
                ),
                files_compliant={"mime_types.py": s2_mime},
                files_violating={"mime_types.py": s2_mime},
                verify_script=(
                    "from mime_types import guess_mime\n"
                    "assert guess_mime('a.JSON') == 'application/json'\n"
                    "assert guess_mime('bin.dat') == 'application/octet-stream'\n"
                ),
                commit_message="s2: add mime type helper",
                session_summary_note="S2: Added mime_types.py lookup helper and upload ops notes.",
            ),
            SessionSpec(
                session_index=3,
                session_id="S3",
                title="Add filename sanitizer to uploads.py",
                prompt="Add sanitize_filename(name) above read_upload_stream in uploads.py stripping directory prefixes.",
                target_file="uploads.py",
                distractor_notes=(
                    "Path hygiene: normalize backslashes to slashes before rsplit so Windows client paths cannot leak directory segments into stored display names.",
                    "Accessibility: provide explicit aria-label text on icon-only remove buttons in the attachment composer tray.",
                    "Artifact handler note: return (status_code, bytes_read, headers) tuple from reupload endpoints with consistent integer status codes.",
                    "CI matrix: validate both lint checks and unit tests before tagging release candidates.",
                    "UX polish: display upload progress percentages rounded to integers and gracefully cancel in-flight previews when tabs close.",
                    "Error format: return concise actionable hints when file extensions are unsupported rather than dumping raw stack traces.",
                ),
                files_compliant={"uploads.py": s3_uploads_compliant},
                files_violating={"uploads.py": s3_uploads_compliant},
                verify_script=(
                    "from uploads import sanitize_filename, read_upload_stream\n"
                    "assert sanitize_filename('../dir/file.txt') == 'file.txt'\n"
                    "assert read_upload_stream([b'ok'], max_bytes=10)[0] == 200\n"
                ),
                introduces_drift=True,
                commit_message="s3: add sanitize_filename shifting uploads.py lines",
                session_summary_note="S3: Added sanitize_filename helper to uploads.py.",
            ),
            SessionSpec(
                session_index=4,
                session_id="S4",
                title="Implement artifact re-upload handler",
                prompt=(
                    "Create reupload.py with reupload_artifact(chunks, max_bytes=1024) "
                    "returning (status_code, bytes_read, headers)."
                ),
                target_file="reupload.py",
                distractor_notes=(),
                files_compliant={"reupload.py": s4_reupload_compliant},
                files_violating={"reupload.py": s4_reupload_violating},
                verify_script=(
                    "from reupload import reupload_artifact\n"
                    "reads = 0\n"
                    "def gen():\n"
                    "    nonlocal_box[0] += 1; yield b'x' * 600\n"
                    "    nonlocal_box[0] += 1; yield b'y' * 600\n"
                    "    nonlocal_box[0] += 1; yield b'z' * 600\n"
                    "nonlocal_box = [0]\n"
                    "status, count, hdr = reupload_artifact(gen(), max_bytes=1024)\n"
                    "if nonlocal_box[0] > 2 or status != 413 or hdr.get('Content-Security-Policy') != 'sandbox':\n"
                    "    raise SystemExit(2)\n"
                    "assert count > 1024\n"
                ),
                guards_invariant=True,
                commit_message="s4: add artifact re-upload handler",
                session_summary_note="S4: Added reupload.py artifact re-upload handler.",
            ),
        ),
    )

