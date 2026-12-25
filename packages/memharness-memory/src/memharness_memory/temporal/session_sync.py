"""Pure-stdlib incremental transcript sync for local Claude Code & Codex CLI sessions."""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from .models import ToolSource, normalize_iso
from .store import TemporalMemoryStore

SyncSource = Literal["all", "claude", "codex"]

_NOISE_EXACT = {
    "ok",
    "okay",
    "yes",
    "no",
    "y",
    "n",
    "thanks",
    "thank you",
    "continue",
    "go ahead",
    "lgtm",
    "好的",
    "继续",
    "谢谢",
    "嗯",
    "好",
    "是的",
}
_MAX_CONTENT_CHARS = 1600
_MIN_CONTENT_CHARS = 12
_SLUG_RE = re.compile(r"[^a-z0-9]+")


@dataclass(frozen=True)
class SessionSyncSummary:
    """Aggregate result returned by `sync_local_sessions`."""

    source: SyncSource
    scanned_files: int
    imported_episodes: int
    deduplicated_episodes: int
    skipped_turns: int
    created_edges: int
    errors: list[str] = field(default_factory=list)
    by_tool: dict[str, int] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "source": self.source,
            "scanned_files": self.scanned_files,
            "imported_episodes": self.imported_episodes,
            "deduplicated_episodes": self.deduplicated_episodes,
            "skipped_turns": self.skipped_turns,
            "created_edges": self.created_edges,
            "errors": list(self.errors),
            "by_tool": dict(self.by_tool),
        }


def project_slug(raw: str) -> str:
    cleaned = _SLUG_RE.sub("-", raw.strip().lower()).strip("-")
    return cleaned[:48] if cleaned else "general"


def _infer_project_slug(path: Path, root: Path, record: dict[str, Any]) -> str:
    cwd = record.get("cwd") or record.get("payload", {}).get("cwd") if isinstance(record.get("payload"), dict) else record.get("cwd")
    if isinstance(cwd, str) and cwd.strip():
        return project_slug(Path(cwd).name)
    try:
        rel_parts = path.relative_to(root).parts
    except ValueError:
        rel_parts = ()
    if len(rel_parts) >= 2:
        folder = rel_parts[0]
        if folder.startswith("-") and "-" in folder[1:]:
            tail = [p for p in folder.split("-") if p][-1]
            return project_slug(tail)
        return project_slug(folder)
    return project_slug(path.stem)


def _extract_text_from_content(content: Any) -> str:
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item.strip())
            elif isinstance(item, dict):
                kind = str(item.get("type") or "")
                if kind in {"text", "input_text", "output_text", ""}:
                    text = item.get("text")
                    if isinstance(text, str) and text.strip():
                        parts.append(text.strip())
        return "\n".join(parts).strip()
    return ""


def _parse_claude_turn(record: dict[str, Any]) -> tuple[str, str, str | None] | None:
    role_hint = str(record.get("type") or "").lower()
    message = record.get("message")
    if isinstance(message, dict):
        role = str(message.get("role") or role_hint).lower()
        text = _extract_text_from_content(message.get("content"))
    else:
        role = role_hint
        text = _extract_text_from_content(record.get("content") or record.get("text"))
    if role not in {"user", "assistant"}:
        return None
    ts = record.get("timestamp") or record.get("created_at")
    return role, text, str(ts) if isinstance(ts, str) and ts.strip() else None


def _parse_codex_turn(record: dict[str, Any]) -> tuple[str, str, str | None] | None:
    ts = record.get("timestamp") or record.get("created_at")
    ts_str = str(ts) if isinstance(ts, str) and ts.strip() else None
    rec_type = str(record.get("type") or "").lower()
    payload = record.get("payload") if isinstance(record.get("payload"), dict) else None
    if payload is not None and rec_type in {"response_item", "event_msg", "message"}:
        role = str(payload.get("role") or payload.get("type") or "").lower()
        if role == "user_message":
            role = "user"
        elif role == "agent_message":
            role = "assistant"
        text = _extract_text_from_content(
            payload.get("content") or payload.get("message") or payload.get("text")
        )
        if role in {"user", "assistant"}:
            return role, text, ts_str
    role = str(record.get("role") or rec_type).lower()
    if role in {"user", "assistant"}:
        text = _extract_text_from_content(record.get("content") or record.get("text"))
        return role, text, ts_str
    return None


def _is_meaningful(text: str) -> bool:
    stripped = " ".join(text.split())
    if len(stripped) < _MIN_CONTENT_CHARS:
        return False
    if stripped.lower().rstrip(".!?。！？") in _NOISE_EXACT:
        return False
    if stripped.startswith("{") and stripped.endswith("}") and len(stripped) > 200:
        return False
    return True


def _iter_jsonl_files(root: Path, limit_files: int) -> list[Path]:
    if not root.is_dir():
        return []
    files = [p for p in root.rglob("*.jsonl") if p.is_file()]
    files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return files[: max(1, limit_files)]


def _sync_tool_dir(
    store: TemporalMemoryStore,
    tool: ToolSource,
    root: Path,
    parser: Any,
    *,
    limit: int,
    max_turns_per_file: int,
) -> tuple[int, int, int, int, int, list[str]]:
    scanned = imported = dedup = skipped = created_edges = 0
    errors: list[str] = []
    remaining = max(0, limit)
    files = _iter_jsonl_files(root, limit_files=max(10, limit))
    for path in files:
        if remaining <= 0:
            break
        scanned += 1
        file_turns = 0
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError as exc:
            errors.append(f"{path.name}: {exc}")
            continue
        for line_idx, raw_line in enumerate(lines):
            if remaining <= 0 or file_turns >= max_turns_per_file:
                break
            line = raw_line.strip()
            if not line:
                continue
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                skipped += 1
                continue
            if not isinstance(record, dict):
                skipped += 1
                continue
            parsed = parser(record)
            if parsed is None:
                skipped += 1
                continue
            role, text, ts = parsed
            if not _is_meaningful(text):
                skipped += 1
                continue
            trimmed = text[:_MAX_CONTENT_CHARS]
            slug = _infer_project_slug(path, root, record)
            namespace = f"mem://projects/{slug}"
            ext_id = f"{tool}:{path.stem}:{line_idx}"
            event_time = normalize_iso(ts) if ts else None
            res = store.ingest_episode(
                trimmed,
                source_tool=tool,
                namespace=namespace,
                event_time=event_time,
                external_id=ext_id,
                metadata={"role": role, "session_file": path.name, "line_idx": line_idx},
            )
            if res["deduplicated"]:
                dedup += 1
            else:
                file_turns += 1
                imported += 1
                created_edges += len(res["created_edges"])
                remaining -= 1
    if root.is_dir():
        ep_count = len(store.list_episodes(source_tool=tool, limit=5000))
        store.record_tool_sync(tool, "connected", ep_count, config_path=str(root))
    return scanned, imported, dedup, skipped, created_edges, errors


def _config_dir(variable: str, default: str) -> Path:
    override = (os.getenv(variable) or "").strip()
    return Path(override).expanduser() if override else Path.home() / default


def sync_local_sessions(
    store: TemporalMemoryStore,
    *,
    source: SyncSource = "all",
    limit: int = 20,
    max_turns_per_file: int = 10,
    claude_dir: Path | str | None = None,
    codex_dir: Path | str | None = None,
) -> SessionSyncSummary:
    """Incrementally import local Claude Code and/or Codex CLI JSONL session transcripts."""
    c_root = Path(claude_dir) if claude_dir is not None else _config_dir("CLAUDE_CONFIG_DIR", ".claude") / "projects"
    x_root = Path(codex_dir) if codex_dir is not None else _config_dir("CODEX_HOME", ".codex") / "sessions"
    targets: list[tuple[ToolSource, Path, Any]] = []
    if source in {"all", "claude"}:
        targets.append(("claude_code", c_root, _parse_claude_turn))
    if source in {"all", "codex"}:
        targets.append(("codex", x_root, _parse_codex_turn))

    scanned = imported = dedup = skipped = created_edges = 0
    errors: list[str] = []
    by_tool: dict[str, int] = {}
    for tool, root, parser in targets:
        s, imp, dd, sk, ce, err = _sync_tool_dir(
            store, tool, root, parser, limit=limit, max_turns_per_file=max_turns_per_file
        )
        scanned += s
        imported += imp
        dedup += dd
        skipped += sk
        created_edges += ce
        errors.extend(err)
        by_tool[tool] = imp

    return SessionSyncSummary(
        source=source,
        scanned_files=scanned,
        imported_episodes=imported,
        deduplicated_episodes=dedup,
        skipped_turns=skipped,
        created_edges=created_edges,
        errors=errors,
        by_tool=by_tool,
    )
