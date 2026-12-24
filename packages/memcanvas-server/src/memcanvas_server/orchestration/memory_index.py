"""M3B module index, historical version compare, and read-only worktree candidate impact."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

from fastapi import HTTPException
from memcanvas.domain.errors import InvalidReferenceError, NotFoundError
from memcanvas.domain.models import NodeRef
from memcanvas.engine.artifacts import load_workspace_repo_root
from memcanvas.engine.repo_sync import inspect_repo_files

from memcanvas_server.coding.worktree import checkout_diff, checkout_for
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.orchestration.node_hash import content_hash


def _node_provenance(node: Any) -> Literal["human_decision", "code_analysis", "model_inferred"]:
    meta = node.metadata or {}
    prov = str(meta.get("provenance") or "").lower()
    if prov in ("human_decision", "code_analysis", "model_inferred"):
        return prov  # type: ignore[return-value]
    if meta.get("repo_init_root") or meta.get("repo_module_path"):
        return "code_analysis"
    if meta.get("source_run_id") or meta.get("inferred"):
        return "model_inferred"
    return "human_decision"


def _local_node_id(canvas_id: str, ref: Any) -> str | None:
    """Do not resolve a snapshot, a bot, or another canvas to a same-named HEAD node."""
    if isinstance(ref, dict):
        if ref.get("kind", "node") != "node" or ref.get("version") is not None:
            return None
        if (ref.get("canvas_id") or canvas_id) != canvas_id:
            return None
        ref = ref.get("ref") or ref.get("node_id")
    if not isinstance(ref, str) or not ref:
        return None
    if "@" not in ref:
        return ref
    try:
        parsed = NodeRef.parse(ref)
    except InvalidReferenceError:
        return None
    return parsed.node_id if parsed.canvas_id == canvas_id and not parsed.is_immutable else None


def _attempt_scope(repo: Any, task: dict[str, Any], attempt: dict[str, Any]) -> list[str]:
    # A later plan revision may have changed the task-wide refs. Read the executed one.
    draft = repo.draft(task, attempt["plan_revision"])
    auth = (draft or {}).get("authorization") or {}
    manifest = (attempt.get("inputs_snapshot") or {}).get("context_manifest") or {}
    omitted = {row["node_id"] for row in manifest.get("omitted_refs", [])}
    refs = [*auth.get("nodes", []), *auth.get("item_nodes", {}).get(attempt["item_key"], [])]
    return list(dict.fromkeys(nid for ref in refs
                              if (nid := _local_node_id(task["canvas_id"], ref)) and nid not in omitted))


def module_index(
    ws: HarnessWorkspace,
    directory: Path,
    canvas_id: str,
    *,
    refresh_static: bool = False,
) -> dict[str, Any]:
    """Build project module index with entrypoints, dependencies, provenance & reverse task links without overwriting human layout or decisions."""
    ws.scope.require("human", canvas_id, "read")
    canvas = ws.store.get_canvas(canvas_id)
    all_nodes = ws.store.context_nodes(canvas_id)
    active_nodes = [n for n in all_nodes if n.status == "active"]
    active_edges = ws.store.context_edges(canvas_id, {node.id for node in active_nodes})
    view_states = {v.node_id: v for v in ws.store.list_view_states(canvas_id)}

    # A task can cite the same module in multiple items and also create evidence for it.
    task_links: dict[str, dict[str, dict[str, Any]]] = {}
    for row in ws.coordination.rows(
        """SELECT t.id AS task_id, t.task_number, t.title, t.status, t.references_json,
                  i.item_key, i.node_refs_json, NULL AS accepted_node_id
           FROM coordination_tasks t
           LEFT JOIN orchestration_plans p ON p.id=t.active_plan_id
           LEFT JOIN plan_items i ON i.plan_id=p.id
           WHERE t.canvas_id=?
           UNION ALL
           SELECT t.id, t.task_number, t.title, t.status, NULL, NULL, c.applicable_modules_json,
                  c.accepted_node_id
           FROM memory_candidates c JOIN coordination_tasks t ON t.id=c.task_id AND t.canvas_id=c.canvas_id
           WHERE c.canvas_id=? AND c.status='accepted'""",
        canvas_id, canvas_id,
    ):
        refs = [*(row.get("node_refs") or []), *(row.get("references") or []), row["accepted_node_id"]]
        for ref in refs:
            nid = _local_node_id(canvas_id, ref)
            if nid:
                task_links.setdefault(nid, {}).setdefault(row["task_id"], {
                    key: row[key] for key in ("task_id", "task_number", "title", "status", "item_key")
                })

    deps_by_node: dict[str, list[dict[str, str]]] = {}
    for edge in active_edges:
        src = NodeRef.parse(edge.src_ref)
        dst = NodeRef.parse(edge.dst_ref)
        if src.canvas_id == canvas_id and dst.canvas_id == canvas_id:
            deps_by_node.setdefault(src.node_id, []).append(
                {"target_node_id": dst.node_id, "relation": edge.relation, "rationale": edge.rationale}
            )

    repo_root = load_workspace_repo_root(directory)
    missing_info: list[str] = []
    if repo_root is None:
        missing_info.append("no_repo_bound")
    elif not refresh_static and not any(n.attachments for n in active_nodes):
        missing_info.append("static_index_deferred")

    modules: list[dict[str, Any]] = []
    covered_dirs: set[str] = set()
    for node in active_nodes:
        code_refs = [
            {
                "id": att.id,
                "uri": att.uri,
                "title": att.title,
                "line_start": att.line_start,
                "line_end": att.line_end,
                "sha256": att.sha256,
            }
            for att in node.attachments
            if att.type == "code_ref"
        ]
        for ref in code_refs:
            parts = ref["uri"].split("/")
            if len(parts) > 1:
                covered_dirs.add(parts[0])
        vs = view_states.get(node.id)
        modules.append(
            {
                "id": node.id,
                "kind": node.kind,
                "title": node.title,
                "purpose": node.content[:300],
                "provenance": _node_provenance(node),
                "status": node.status,
                "entrypoints": [ref["uri"] for ref in code_refs],
                "code_refs": code_refs,
                "dependencies": deps_by_node.get(node.id, []),
                "linked_tasks": list(task_links.get(node.id, {}).values()),
                "layout_pinned": bool(vs and vs.pinned_by_user),
                "position": {"x": vs.x, "y": vs.y} if vs else None,
                "content_hash": content_hash(node),
                "metadata": node.metadata,
            }
        )

    inferred_candidates: list[dict[str, Any]] = []
    if refresh_static and repo_root is not None and repo_root.is_dir():
        listing = inspect_repo_files(ws, directory, canvas_id)
        by_top: dict[str, list[str]] = {}
        for entry in listing.get("files", []):
            p = entry["path"]
            top = p.split("/")[0] if "/" in p else "."
            by_top.setdefault(top, []).append(p)
        for top, files in sorted(by_top.items()):
            if top in covered_dirs:
                continue
            entries = [
                f
                for f in files
                if Path(f).name in ("main.py", "app.py", "index.ts", "index.tsx", "__init__.py", "lib.rs", "README.md")
            ][:5] or files[:3]
            inferred_candidates.append(
                {
                    "module_key": top,
                    "title": top,
                    "provenance": "code_analysis",
                    "status": "candidate",
                    "file_count": len(files),
                    "entrypoints": entries,
                    "note": "Static scan candidate; never overwrites human decisions or manual layout.",
                }
            )

    return {
        "canvas_id": canvas_id,
        "working_rev": canvas.working_rev,
        "latest_version": canvas.latest_version,
        "repo_bound": repo_root is not None,
        "static_refreshed": refresh_static,
        "missing_info": missing_info,
        "modules": modules,
        "inferred_candidates": inferred_candidates,
    }


def compare_memory_version(
    ws: HarnessWorkspace,
    canvas_id: str,
    *,
    node_id: str,
    snapshot_version: int | None = None,
    attempt_id: str | None = None,
) -> dict[str, Any]:
    """Read-only comparison between a historical/runtime version of a memory node and its current state."""
    ws.scope.require("human", canvas_id, "read")
    canvas = ws.store.get_canvas(canvas_id)
    current = None
    try:
        current = ws.store.get_working_node(canvas_id, node_id)
    except NotFoundError:
        current = None

    historical: dict[str, Any] | None = None
    if attempt_id:
        att = ws.coordination.get("plan_item_attempts", attempt_id)
        plan = ws.coordination.get("orchestration_plans", att["plan_id"])
        task = ws.coordination.get("coordination_tasks", plan["task_id"])
        if task["canvas_id"] != canvas_id:
            raise HTTPException(404, "Attempt unavailable on this canvas.")
        manifest = (att.get("inputs_snapshot") or {}).get("context_manifest") or {}
        for ref in manifest.get("selected_refs", []):
            if ref.get("node_id") == node_id:
                historical = {
                    "source": "attempt_runtime",
                    "attempt_id": attempt_id,
                    "version": ref.get("working_rev"),
                    "hash": ref.get("hash"),
                    "title": ref.get("title"),
                    "content": ref.get("content"),
                }
                break
        if historical is None and not any(
            r.get("node_id") == node_id for r in manifest.get("omitted_refs", [])
        ):
            draft = ws.coordination.draft(task, plan["draft_revision"])
            for n in (draft.get("authorization") or {}).get("nodes", []):
                if _local_node_id(canvas_id, n) == node_id:
                    historical = {
                        "source": "draft_authorization",
                        "attempt_id": attempt_id,
                        "version": draft["frozen_rev"],
                        "hash": n.get("hash"),
                        "title": n.get("title"),
                        "content": n.get("summary"),
                    }
                    break

    if historical is None and snapshot_version is not None:
        snap = ws.store.get_snapshot(canvas_id, snapshot_version)
        snap_node = next((n for n in snap.nodes if n.id == node_id), None)
        if snap_node is None:
            raise NotFoundError(f"Node '{node_id}' not found in snapshot v{snapshot_version}.")
        historical = {
            "source": "canvas_snapshot",
            "version": snapshot_version,
            "hash": content_hash(snap_node),
            "title": snap_node.title,
            "content": snap_node.content,
            "metadata": snap_node.metadata,
        }

    current_hash = content_hash(current) if current else None
    return {
        "canvas_id": canvas_id,
        "node_id": node_id,
        "read_only": True,
        "historical": historical,
        "current": (
            {
                "working_rev": canvas.working_rev,
                "hash": current_hash,
                "title": current.title,
                "content": current.content,
                "status": current.status,
                "metadata": current.metadata,
                "attachments": [a.model_dump(mode="json") for a in current.attachments],
            }
            if current
            else None
        ),
        "changed": bool(historical and historical.get("hash") != current_hash),
    }


def worktree_candidate_impact(
    ws: HarnessWorkspace, directory: Path, canvas_id: str, checkout_id: str
) -> dict[str, Any]:
    """Compute candidate impact strictly inside an unmerged worktree without touching mainline canvas or fingerprints."""
    ws.scope.require("human", canvas_id, "read")
    record = checkout_for(ws, directory, checkout_id, write=False, canvas_id=canvas_id)
    diff_info = checkout_diff(record)
    changed_files = sorted(
        set(diff_info.get("committed_files", [])) | set(diff_info.get("uncommitted_files", []))
    )
    active_nodes = [n for n in ws.store.list_working_nodes(canvas_id) if n.status == "active"]
    direct_ids: list[str] = []
    for node in active_nodes:
        for att in node.attachments:
            if att.type == "code_ref" and any(
                att.uri == f or att.uri.endswith(f"/{f}") or f.endswith(att.uri)
                for f in changed_files
            ):
                direct_ids.append(node.id)
                break
    # Compute intra-canvas downstream dependents (read-only, never touching mainline)
    dependents_map: dict[str, set[str]] = {}
    for edge in ws.store.list_working_edges(canvas_id):
        if edge.status != "active":
            continue
        src = NodeRef.parse(edge.src_ref)
        dst = NodeRef.parse(edge.dst_ref)
        if src.canvas_id == canvas_id and dst.canvas_id == canvas_id:
            dependents_map.setdefault(dst.node_id, set()).add(src.node_id)
    downstream_ids: set[str] = set()
    frontier = list(direct_ids)
    while frontier:
        cur = frontier.pop()
        for dep in dependents_map.get(cur, ()):
            if dep not in direct_ids and dep not in downstream_ids:
                downstream_ids.add(dep)
                frontier.append(dep)
    node_titles = {n.id: n.title for n in active_nodes}
    return {
        "scope": "worktree_candidate",
        "checkout_id": record.id,
        "branch_name": record.branch_name,
        "mainline_untouched": True,
        "changed_files": changed_files,
        "directly_affected_nodes": [{"id": nid, "title": node_titles.get(nid, nid)} for nid in direct_ids],
        "downstream_affected_nodes": [
            {"id": nid, "title": node_titles.get(nid, nid)} for nid in sorted(downstream_ids)
        ],
    }
