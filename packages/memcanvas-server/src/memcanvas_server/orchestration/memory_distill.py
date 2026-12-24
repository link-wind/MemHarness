"""M3B memory candidate distillation, listing, and human-reviewed writeback."""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from memcanvas.domain.errors import NotFoundError
from memcanvas.domain.models import NodeRef
from memcanvas.engine.artifacts import load_workspace_repo_root

from memcanvas_server.coding.checkout import _git, _is_git_root
from memcanvas_server.harness.workspace import HarnessWorkspace
from memcanvas_server.orchestration.memory_distill_filters import (
    GenerateCandidatesRequest,
    ReviewCandidateRequest,
    _clean,
    _distill,
    _files,
    _test_result,
)
from memcanvas_server.orchestration.memory_index import _attempt_scope
from memcanvas_server.orchestration.node_hash import content_hash


def _now() -> str:
    return datetime.now(UTC).isoformat()


def generate_memory_candidates(
    ws: HarnessWorkspace,
    directory: Path,
    task_id: str,
    req: GenerateCandidatesRequest,
    *,
    verified_id: str | None = None,
) -> list[dict[str, Any]]:
    del directory
    repo = ws.coordination
    task = repo.get("coordination_tasks", task_id)
    cid = task["canvas_id"]
    ws.scope.require("human", cid, "write")
    created = []
    with ws.dual_transaction():
        canvas = ws.store.get_canvas(cid)
        verified = {
            a["id"]: a
            for a in repo.attempts(task_id)
            if a["status"] == a["verification_status"] == "verified"
            and a["run_status"] == "completed"
            and a["handoff"]
            and a["handoff"].get("run_id") == a["run_id"]
            and (not verified_id or a["id"] == verified_id)
        }
        if not verified and verified_id:
            return []
        if not verified:
            raise HTTPException(409, {"reason": "no_verified_evidence"})
        auto = not req.items
        specs = req.items or [spec for a in verified.values() if (spec := _distill(a))]
        for spec in specs:
            att = verified.get(spec.attempt_id) if spec.attempt_id else list(verified.values())[-1]
            if not att:
                raise HTTPException(409, {"reason": "unverified_attempt"})
            if auto and repo.one(
                "SELECT id FROM memory_candidates WHERE task_id=? AND attempt_id=?",
                task_id,
                att["id"],
            ):
                continue
            h = att["handoff"]
            sha = h.get("merged_sha") or h.get("tested_sha")
            if spec.source_commit_sha and spec.source_commit_sha not in (
                h.get("merged_sha"),
                h.get("tested_sha"),
                h.get("candidate_tested_sha"),
            ):
                raise HTTPException(409, {"reason": "unverified_commit"})
            if spec.test_summary and not _test_result(spec.test_summary):
                raise HTTPException(422, {"reason": "invalid_test_summary"})
            summary = h.get("candidate_test_summary") or ""
            if not _test_result(summary):
                summary = ""
            tests = sum(
                1
                for cmd in h.get("commands", [])
                if cmd.get("exit_code") == 0
                and re.search(r"\b(?:pytest|vitest|test|unittest)\b", cmd.get("command", ""))
            )
            if tests and not summary:
                summary = f"{tests} test commands passed"
            if not (sha or summary or _files(h)):
                if auto:
                    continue
                raise HTTPException(409, {"reason": "no_verified_evidence"})
            if not _clean(spec.title) or not _clean(spec.content, conclusion=True):
                raise HTTPException(422, {"reason": "invalid_conclusion"})
            old_value = target_hash = None
            if spec.target_node_id:
                target = ws.store.get_working_node(cid, spec.target_node_id)
                if target.status != "active" or not ws.store.accepted_source(target):
                    raise HTTPException(409, {"reason": "invalid_target"})
                old_value, target_hash = target.content, content_hash(target)
            cand_id = f"mcand_{uuid.uuid4().hex[:12]}"
            repo.insert(
                "memory_candidates",
                id=cand_id,
                canvas_id=cid,
                task_id=task_id,
                item_id=att["item_id"],
                attempt_id=att["id"],
                run_id=att["run_id"],
                kind=spec.kind,
                title=spec.title.strip(),
                content=spec.content.strip(),
                old_value=old_value,
                applicable_modules=spec.applicable_modules
                if "applicable_modules" in spec.model_fields_set
                else _attempt_scope(repo, task, att),
                source_run_id=att["run_id"],
                source_commit_sha=spec.source_commit_sha or sha,
                requires_merged_sha=spec.requires_merged_sha or h.get("merged_sha"),
                test_summary=spec.test_summary or summary,
                base_working_rev=canvas.working_rev,
                target_node_id=spec.target_node_id,
                target_hash=target_hash,
                status="pending",
                created_at=_now(),
                updated_at=_now(),
            )
            created.append(repo.get("memory_candidates", cand_id))
    return created


def list_memory_candidates(
    ws: HarnessWorkspace, canvas_id: str, *, task_id: str | None = None
) -> list[dict[str, Any]]:
    ws.scope.require("human", canvas_id, "read")
    canvas = ws.store.get_canvas(canvas_id)
    rows = ws.coordination.rows(
        "SELECT * FROM memory_candidates WHERE canvas_id=? AND (? IS NULL OR task_id=?) ORDER BY created_at DESC",
        canvas_id,
        task_id,
        task_id,
    )
    out = []
    for row in rows:
        stale = row["status"] == "pending" and row["base_working_rev"] != canvas.working_rev
        target_changed = False
        if row.get("target_node_id"):
            try:
                live = ws.store.get_working_node(canvas_id, row["target_node_id"])
                target_changed = content_hash(live) != row.get("target_hash")
            except NotFoundError:
                target_changed = True
        out.append({**row, "stale_rev": stale, "target_changed": target_changed, "current_working_rev": canvas.working_rev})
    return out


def review_memory_candidate(
    ws: HarnessWorkspace,
    directory: Path,
    canvas_id: str,
    candidate_id: str,
    req: ReviewCandidateRequest,
) -> dict[str, Any]:
    """Per-item edit / accept / reject / defer with version, conflict, duplicate & merged-mainline guards."""
    ws.scope.require("human", canvas_id, "write")
    repo = ws.coordination
    with ws.dual_transaction():
        cand = repo.get("memory_candidates", candidate_id)
        if cand["canvas_id"] != canvas_id:
            raise HTTPException(404, "Memory candidate not found on this canvas.")
        if cand["status"] in ("accepted", "rejected"):
            raise HTTPException(
                409,
                {
                    "reason": "already_reviewed",
                    "message": f"Candidate was already {cand['status']}.",
                    "candidate": cand,
                },
            )
        canvas = ws.store.get_canvas(canvas_id)
        if req.action in ("edit", "accept") and (
            not _clean(req.title or cand["title"]) or not _clean(req.content or cand["content"], conclusion=True)
            or (req.kind == "evidence" and cand["kind"] != "evidence")
        ):
            raise HTTPException(409, {"reason": "invalid_conclusion"})
        if req.action == "edit":
            patch = {k: v for k, v in (
                ("title", req.title), ("content", req.content),
                ("kind", req.kind), ("applicable_modules", req.applicable_modules),
            ) if v is not None}
            if patch:
                repo.update("memory_candidates", candidate_id, **patch)
            return {"candidate": repo.get("memory_candidates", candidate_id), "working_rev": canvas.working_rev}
        if req.action in ("defer", "reject"):
            status = "deferred" if req.action == "defer" else "rejected"
            repo.update("memory_candidates", candidate_id, status=status, reviewed_by="human", reviewed_at=_now())
            return {"candidate": repo.get("memory_candidates", candidate_id), "working_rev": canvas.working_rev}

        return _accept_candidate(ws, directory, canvas_id, candidate_id, cand, canvas, req)


def _accept_candidate(ws, directory, canvas_id, candidate_id, cand, canvas, req):
    repo = ws.coordination
    if req.expected_rev != canvas.working_rev:
        raise HTTPException(409, {
            "reason": "stale_writeback",
            "message": "Canvas revision changed during review. Refresh and re-verify before accepting.",
            "expected_rev": req.expected_rev,
            "current_rev": canvas.working_rev,
        })
    target_id = cand.get("target_node_id")
    if req.update_decision_id:
        if target_id and target_id != req.update_decision_id:
            raise HTTPException(409, {"reason": "target_mismatch"})
        if req.kind != "decision" or not req.expected_target_hash or not req.content or not req.title:
            raise HTTPException(409, {"reason": "decision_review_required"})
        if req.update_decision_id not in cand.get("applicable_modules", []) and not target_id:
            raise HTTPException(409, {"reason": "target_outside_scope"})
        target_id = req.update_decision_id
    target = None
    if target_id:
        target = ws.store.get_working_node(canvas_id, target_id)
        live_hash = content_hash(target)
        if target.status != "active" or not ws.store.accepted_source(target) or (req.update_decision_id and (
            target.kind != "decision" or target.metadata.get("constraint") or target.metadata.get("severity") == "hard"
        )):
            raise HTTPException(409, {"reason": "invalid_target"})
        hashes = [h for h in (req.expected_target_hash, cand.get("target_hash")) if h]
        if not hashes or any(live_hash != h for h in hashes):
            raise HTTPException(409, {
                "reason": "target_conflict",
                "message": "Target memory node changed during review; preserving candidate without overwriting.",
                "current_hash": live_hash,
                "current_content": target.content,
            })
    if cand.get("requires_merged_sha"):
        root = load_workspace_repo_root(directory)
        if not root or not _is_git_root(root) or _git(
            root, "merge-base", "--is-ancestor", cand["requires_merged_sha"], "HEAD"
        ) is None:
            raise HTTPException(409, {
                "reason": "unmerged_source",
                "message": "Candidate claims mainline code that has not been merged yet.",
                "requires_merged_sha": cand["requires_merged_sha"],
            })

    title = req.title or cand["title"]
    content = req.content or cand["content"]
    kind = req.kind or cand["kind"]
    node_kind = "question" if kind == "open_question" else "decision" if kind == "constraint" else kind
    if target and target.kind != node_kind:
        raise HTTPException(409, {"reason": "target_kind_mismatch"})
    if target and node_kind == "decision":
        constraint = target.metadata.get("constraint") or target.metadata.get("severity") == "hard"
        if bool(constraint) != (kind == "constraint"):
            raise HTTPException(409, {"reason": "target_kind_mismatch"})
    modules = list(dict.fromkeys(req.applicable_modules
        if req.applicable_modules is not None else cand.get("applicable_modules", [])))
    for nid in modules:
        module = ws.store.get_working_node(canvas_id, nid)
        if module.status != "active" or not ws.store.accepted_source(module):
            raise HTTPException(409, {"reason": "inactive_module", "node_id": nid})
    attempt = repo.one("SELECT handoff_json FROM plan_item_attempts WHERE id=?", cand["attempt_id"])
    metadata = {
        **(target.metadata if target else {}),
        "source_files": _files((attempt or {}).get("handoff") or {}),
        "provenance": "human_decision",
        "candidate_id": candidate_id,
        "candidate_kind": kind,
        **({"constraint": True, "severity": "hard"} if kind == "constraint" else {}),
        "source_task_id": cand.get("task_id"),
        "source_item_id": cand.get("item_id"),
        "source_attempt_id": cand.get("attempt_id"),
        "source_run_id": cand.get("source_run_id"),
        "source_commit_sha": cand.get("source_commit_sha"),
        "test_summary": cand.get("test_summary"),
        "applicable_modules": list(dict.fromkeys([
            *((target.metadata.get("applicable_modules") or []) if target else []),
            *(nid for nid in modules if nid != target_id),
        ])),
    }
    write_rev = canvas.working_rev
    if target:
        previous = ws.store.get_snapshot(canvas_id, canvas.latest_version) if canvas.latest_version else None
        stored = next((n for n in previous.nodes if n.id == target.id), None) if previous else None
        if not stored or content_hash(stored) != content_hash(target):
            _, write_rev = ws.canvas.commit_snapshot(
                "human", canvas_id, expected_rev=write_rev,
                commit_msg=f"Before updating {target.title[:80]}",
            )
    node, new_rev = ws.canvas.upsert_node(
        "human", canvas_id, expected_rev=write_rev, node_id=target_id,
        attachments=target.attachments if target else None,
        source_ref=target.source_ref if target else None,
        progress=target.progress if target else None,
        kind=node_kind,  # type: ignore[arg-type]
        title=title, content=content, status="active", metadata=metadata,
    )
    if not target:
        for nid in modules:
            _, new_rev = ws.canvas.link_nodes(
                "human", canvas_id, expected_rev=new_rev,
                src_ref=NodeRef(canvas_id=canvas_id, node_id=node.id).to_uri(),
                dst_ref=NodeRef(canvas_id=canvas_id, node_id=nid).to_uri(),
                relation="references", rationale=f"Task evidence · {candidate_id}",
            )
    snap, new_rev = ws.canvas.commit_snapshot(
        "human", canvas_id, expected_rev=new_rev,
        commit_msg=f"Accept memory candidate {candidate_id}: {title[:80]}",
    )
    ws.store.record_approved_source(canvas_id, candidate_id, node.id)
    repo.update(
        "memory_candidates", candidate_id, status="accepted",
        title=title, content=content, kind=kind, applicable_modules=modules,
        target_node_id=target_id, target_hash=content_hash(target) if target else None,
        old_value=target.content if target else None, accepted_node_id=node.id,
        snapshot_version=snap.version, reviewed_by="human", reviewed_at=_now(),
    )
    return {
        "candidate": repo.get("memory_candidates", candidate_id),
        "node": node.model_dump(mode="json"),
        "working_rev": new_rev,
        "snapshot_version": snap.version,
    }
