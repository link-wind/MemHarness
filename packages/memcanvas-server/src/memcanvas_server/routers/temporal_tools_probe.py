"""Converters and local tool-connection prober for `/api/temporal/*`."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from memharness_memory.temporal import (
    ConflictAuditItem,
    NamespaceNode,
    RetrievalBreakdownItem,
    TemporalEntity,
    TemporalEpisode,
    TemporalFactEdge,
    TemporalMemoryStore,
)

from .temporal_schemas import (
    ConflictAuditItemOut,
    ConnectedToolId,
    ConnectedToolStatusOut,
    NamespaceNodeOut,
    RetrievalBreakdownItemOut,
    TemporalEntityOut,
    TemporalEpisodeOut,
    TemporalFactEdgeOut,
)


def _scalar_meta(raw: dict[str, Any]) -> dict[str, str | int | float | bool | None]:
    out: dict[str, str | int | float | bool | None] = {}
    for key, val in raw.items():
        if isinstance(val, (str, int, float, bool)) or val is None:
            out[str(key)] = val
        else:
            out[str(key)] = json.dumps(val, ensure_ascii=False)
    return out


def to_episode_out(ep: TemporalEpisode) -> TemporalEpisodeOut:
    return TemporalEpisodeOut(
        id=ep.id,
        source_tool=ep.source_tool,
        namespace=ep.namespace,
        content=ep.content,
        event_time=ep.event_time,
        ingested_at=ep.ingested_at,
        external_id=ep.external_id,
        metadata=_scalar_meta(ep.metadata),
    )


def to_entity_out(ent: TemporalEntity) -> TemporalEntityOut:
    return TemporalEntityOut(
        id=ent.id,
        name=ent.name,
        canonical_key=ent.canonical_key,
        kind=ent.kind,
        aliases=list(ent.aliases),
        summary=ent.summary,
        created_at=ent.created_at,
        updated_at=ent.updated_at,
    )


def to_edge_out(edge: TemporalFactEdge) -> TemporalFactEdgeOut:
    return TemporalFactEdgeOut(
        id=edge.id,
        source_id=edge.source_id,
        target_id=edge.target_id,
        source_name=edge.source_name,
        target_name=edge.target_name,
        predicate=edge.predicate,
        fact_text=edge.fact_text,
        namespace=edge.namespace,
        source_tool=edge.source_tool,
        source_episode_id=edge.source_episode_id,
        confidence=round(edge.confidence, 4),
        valid_at=edge.valid_at,
        invalid_at=edge.invalid_at,
        created_at=edge.created_at,
        expired_at=edge.expired_at,
        superseded_by=edge.superseded_by,
    )


def to_namespace_out(node: NamespaceNode) -> NamespaceNodeOut:
    return NamespaceNodeOut(
        uri=node.uri,
        label=node.label,
        count=node.count,
        children=[to_namespace_out(c) for c in node.children],
    )


def to_conflict_out(item: ConflictAuditItem) -> ConflictAuditItemOut:
    return ConflictAuditItemOut(
        new_edge=to_edge_out(item.new_edge),
        old_edge=to_edge_out(item.old_edge),
        episode_id=item.episode_id,
        source_tool=item.source_tool,
        detected_at=item.detected_at,
    )


def to_breakdown_out(item: RetrievalBreakdownItem) -> RetrievalBreakdownItemOut:
    return RetrievalBreakdownItemOut(
        edge=to_edge_out(item.edge),
        bm25_score=round(item.bm25_score, 4),
        vector_score=round(item.vector_score, 4),
        graph_score=round(item.graph_score, 4),
        rrf_score=round(item.rrf_score, 6),
        hop_distance=item.hop_distance,
        estimated_tokens=item.estimated_tokens,
        filtered_reason=item.filtered_reason,
    )


def _file_contains_memharness(path: Path) -> bool:
    if not path.is_file():
        return False
    try:
        text = path.read_text(encoding="utf-8", errors="ignore").lower()
    except OSError:
        return False
    return "memharness" in text


def _tool_specs(home: Path | None, workspace_dir: Path) -> list[dict[str, Any]]:
    base = home or Path.home()
    claude_paths = [base / ".claude.json", base / ".claude" / "settings.json"]
    codex_home = base / ".codex"
    if home is None:
        if config := (os.getenv("CLAUDE_CONFIG_DIR") or "").strip():
            claude_home = Path(config).expanduser()
            claude_paths = [claude_home / "settings.json", claude_home / ".claude.json"]
        if config := (os.getenv("CODEX_HOME") or "").strip():
            codex_home = Path(config).expanduser()

    ws_str = str(workspace_dir)
    stdio_json = json.dumps(
        {"mcpServers": {"memharness": {"command": "memharness", "args": ["mcp", "--workspace", ws_str]}}},
        indent=2,
    )
    path = json.dumps(ws_str, ensure_ascii=False).replace("\x7f", "\\u007f")
    codex_toml = (
        f'[mcp_servers.memharness]\ncommand = "memharness"\nargs = ["mcp", "--workspace", {path}]'
    )
    return [
        {
            "tool": "claude_code",
            "display_name": "Claude Code",
            "transport": "stdio",
            "paths": claude_paths,
            "cli_command": "memharness mcp-install --target claude",
            "mcp_snippet": stdio_json,
        },
        {
            "tool": "codex",
            "display_name": "Codex CLI",
            "transport": "stdio",
            "paths": [codex_home / "config.toml"],
            "cli_command": "memharness mcp-install --target codex",
            "mcp_snippet": codex_toml,
        },
        {
            "tool": "cursor",
            "display_name": "Cursor",
            "transport": "stdio",
            "paths": [base / ".cursor" / "mcp.json"],
            "cli_command": "memharness mcp-install --target cursor",
            "mcp_snippet": stdio_json,
        },
        {
            "tool": "t3_code",
            "display_name": "T3 Code",
            "transport": "stdio",
            "paths": [base / ".t3" / "mcp.json", base / ".t3" / "userdata" / "mcp.json"],
            "cli_command": "memharness mcp-install --target t3",
            "mcp_snippet": stdio_json,
        },
    ]


def probe_connected_tools(
    store: TemporalMemoryStore,
    workspace_dir: Path,
    *,
    home: Path | None = None,
) -> list[ConnectedToolStatusOut]:
    """Probe local MCP config files and merge with persisted `tool_sync_state`."""
    sync_map = {s.tool_id: s for s in store.list_tool_sync_states()}
    episodes = store.list_episodes(limit=5000)
    ep_counts: dict[str, int] = {}
    for ep in episodes:
        ep_counts[ep.source_tool] = ep_counts.get(ep.source_tool, 0) + 1

    results: list[ConnectedToolStatusOut] = []
    for spec in _tool_specs(home, workspace_dir):
        tool_id: ConnectedToolId = spec["tool"]
        paths: list[Path] = spec["paths"]
        configured_path = next((p for p in paths if _file_contains_memharness(p)), None)
        existing_path = configured_path or next((p for p in paths if p.is_file()), paths[0])
        sync_state = sync_map.get(tool_id)
        count = max(ep_counts.get(tool_id, 0), sync_state.episode_count if sync_state else 0)
        if configured_path is not None or (sync_state is not None and sync_state.status == "connected"):
            status = "connected"
        elif existing_path.is_file():
            status = "available"
        else:
            status = "idle"
        results.append(
            ConnectedToolStatusOut(
                tool=tool_id,
                display_name=spec["display_name"],
                status=status,
                episode_count=count,
                last_synced_at=sync_state.last_synced_at if sync_state else "",
                transport=spec["transport"],
                config_path=str(existing_path),
                config_detected=configured_path is not None,
                cli_command=spec["cli_command"],
                mcp_snippet=spec["mcp_snippet"],
            )
        )
    return results
