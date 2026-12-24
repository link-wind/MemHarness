"""M3B memory cycle facade: context packing gate and re-exports."""

from __future__ import annotations

from typing import Any

from memcanvas.domain.errors import NotFoundError
from memcanvas.domain.models import NodeRef
from memcanvas.engine.artifacts import (
    check_code_ref_drift,
    default_allowed_code_roots,
    load_workspace_repo_root,
)
from memcanvas.engine.composition import estimate_tokens

from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.orchestration.handoff import redact
from memcanvas_server.orchestration.memory_distill import (
    _now,
    generate_memory_candidates,
    list_memory_candidates,
    review_memory_candidate,
)
from memcanvas_server.orchestration.memory_distill_filters import (
    CandidateInput,
    GenerateCandidatesRequest,
    ReviewCandidateRequest,
    _clean,
    _distill,
    _files,
    _test_result,
)
from memcanvas_server.orchestration.memory_index import (
    _attempt_scope,
    _local_node_id,
    _node_provenance,
    compare_memory_version,
    module_index,
    worktree_candidate_impact,
)
from memcanvas_server.orchestration.node_hash import content_hash


def pack_item_context(
    state: Any,
    task: dict[str, Any],
    item: dict[str, Any],
    draft: dict[str, Any],
    *,
    token_budget: int | None = None,
) -> dict[str, Any]:
    """Pack accepted memory for a coordination item right before dispatch, checking drift, contracts & required constraint budget."""
    ws: HarnessWorkspace = state.workspace
    cid = task["canvas_id"]
    ws.scope.require("human", cid, "read")
    budget = token_budget or int((item.get("frozen") or {}).get("context_budget") or 2400)
    canvas = ws.store.get_canvas(cid)
    repo_root = load_workspace_repo_root(state.project_dir)
    allowed_roots = default_allowed_code_roots(state.project_dir)

    auth = draft.get("authorization") or {}
    frozen_refs = [*auth.get("nodes", []), *auth.get("item_nodes", {}).get(item["item_key"], [])]
    raw_refs = [*frozen_refs, *(item.get("node_refs") or [])]
    expected_hashes = {nid: n["hash"] for n in frozen_refs if (nid := _local_node_id(cid, n))}

    selected_refs: list[dict[str, Any]] = []
    omitted_refs: list[dict[str, Any]] = []
    blocking_errors: list[dict[str, Any]] = []
    tokens_used = 0

    # Check mounted Capsule L1/L2 contract conflicts if any active capsule is mounted
    working_nodes = ws.store.context_nodes(cid)
    mounted_capsules = [n for n in working_nodes if n.kind == "capsule" and n.status == "active"]
    if mounted_capsules and (raw_refs or (draft.get("authorization") or {}).get("nodes")):
        findings = [
            f.model_dump(mode="json")
            for f in ws.service.validate_composition("human", cid)
            if f.tier in ("L1", "L2")
        ]
        if findings:
            blocking_errors.append(
                {"code": "contract_conflict", "findings": findings}
            )

    # Gather referenced active nodes (never proposed/rejected/archived!)
    seen_ids: set[str] = set()
    eligible_ids = {node.id for node in working_nodes}
    target_nodes = []
    for ref in raw_refs:
        nid = _local_node_id(cid, ref)
        if not nid or nid in seen_ids:
            continue
        seen_ids.add(nid)
        try:
            node = ws.store.get_working_node(cid, nid)
        except NotFoundError:
            blocking_errors.append({"code": "missing_node_ref", "node_id": nid})
            continue
        if node.status != "active" or node.id not in eligible_ids:
            blocking_errors.append({"code": "unaccepted_memory_ref", "node_id": nid, "status": node.status})
            continue
        target_nodes.append(node)

    # Also include active hard constraints linked to referenced modules via edges
    if target_nodes:
        active_by_id = {n.id: n for n in working_nodes if n.status == "active"}
        for edge in ws.store.list_working_edges(cid):
            if edge.status != "active":
                continue
            src = NodeRef.parse(edge.src_ref)
            dst = NodeRef.parse(edge.dst_ref)
            if src.canvas_id != cid or dst.canvas_id != cid:
                continue
            for a_id, b_id in ((src.node_id, dst.node_id), (dst.node_id, src.node_id)):
                if a_id in seen_ids and b_id not in seen_ids and b_id in active_by_id:
                    nbr = active_by_id[b_id]
                    if nbr.metadata.get("severity") == "hard" or nbr.metadata.get("constraint"):
                        seen_ids.add(b_id)
                        target_nodes.append(nbr)

    # Sort required constraints first so non-required items omit before constraints
    target_nodes.sort(
        key=lambda n: (
            0 if (n.metadata.get("severity") == "hard" or n.metadata.get("constraint")) else 1,
            n.id,
        )
    )

    for node in target_nodes:
        required = bool(node.metadata.get("severity") == "hard" or node.metadata.get("constraint"))
        node_hash = content_hash(node)
        if node.id in expected_hashes and expected_hashes[node.id] != node_hash:
            blocking_errors.append(
                {
                    "code": "context_version_drift",
                    "node_id": node.id,
                    "expected_hash": expected_hashes[node.id],
                    "current_hash": node_hash,
                }
            )
            continue

        # Check code_ref fingerprint drift on referenced nodes
        for att in node.attachments:
            if att.type == "code_ref" and att.sha256:
                drift = check_code_ref_drift(
                    att,
                    base_dir=repo_root or state.project_dir,
                    allowed_roots=allowed_roots,
                )
                if drift.get("status") in ("stale", "missing"):
                    blocking_errors.append(
                        {
                            "code": "code_ref_drift",
                            "node_id": node.id,
                            "uri": att.uri,
                            "drift_status": drift.get("status"),
                        }
                    )

        cost = estimate_tokens(f"{node.title}\n{node.content}")
        if tokens_used + cost > budget:
            if required:
                blocking_errors.append(
                    {
                        "code": "required_constraint_truncated",
                        "node_id": node.id,
                        "title": node.title,
                        "tokens_needed": cost,
                        "budget": budget,
                    }
                )
            else:
                omitted_refs.append(
                    {
                        "node_id": node.id,
                        "title": node.title,
                        "reason": "token_budget_exceeded",
                        "tokens_needed": cost,
                    }
                )
            continue

        tokens_used += cost
        selected_refs.append(
            {
                "node_id": node.id,
                "kind": node.kind,
                "title": redact(node.title),
                "content": redact(node.content),
                "hash": node_hash,
                "working_rev": canvas.working_rev,
                "required": required,
                "tokens": cost,
            }
        )

    return {
        "packed_at_rev": canvas.working_rev,
        "token_budget": budget,
        "tokens_used": tokens_used,
        "selected_refs": selected_refs,
        "omitted_refs": omitted_refs,
        "blocking_errors": blocking_errors,
    }


__all__ = [
    "CandidateInput",
    "GenerateCandidatesRequest",
    "ReviewCandidateRequest",
    "_attempt_scope",
    "_clean",
    "_distill",
    "_files",
    "_local_node_id",
    "_node_provenance",
    "_now",
    "_test_result",
    "compare_memory_version",
    "generate_memory_candidates",
    "list_memory_candidates",
    "module_index",
    "pack_item_context",
    "review_memory_candidate",
    "worktree_candidate_impact",
]
