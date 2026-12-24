"""Fast-forward merge integration, operation reconciliation, and checkout leases."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any, Literal

from memcanvas.domain.errors import InvalidReferenceError
from memcanvas.engine.artifacts import load_workspace_repo_root
from memharness_memory import MemCanvasProvider
from pydantic import BaseModel

from memcanvas_server.coding import worktree as _wt
from memcanvas_server.coding.checkout import _head, _is_git_root, lock_repository
from memcanvas_server.coding.worktree import (
    _merge_heads,
    _reject,
    checkout_for,
    describe_checkout,
    validate_checkout,
)
from memcanvas_server.harness.workspace import HarnessWorkspace


class MergeWorktreeRequest(BaseModel, extra="forbid"):
    expected_source_sha: str | None = None
    expected_target_sha: str | None = None


class ReuseCheckoutRequest(BaseModel, extra="forbid"):
    task_id: str | None = None
    item_id: str | None = None
    attempt_id: str | None = None
    run_id: str | None = None
    role: Literal["writer", "reader"] = "writer"


class ReleaseExecutorRequest(BaseModel, extra="forbid"):
    lease_id: str | None = None


def merge_checkout_safe(
    ws: HarnessWorkspace,
    directory: Path,
    checkout_id: str,
    *,
    expected_source_sha: str | None = None,
    expected_target_sha: str | None = None,
) -> dict[str, Any]:
    """Serial target-branch fast-forward integration with intent journal, drift separation & no auto-cleanup/push."""
    root = load_workspace_repo_root(directory)
    if root is None:
        raise InvalidReferenceError("No bound repository.")
    with lock_repository(root, wait_seconds=10):
        record = checkout_for(ws, directory, checkout_id, write=True)
        if record.status == "merged":
            _reject("already_merged", "Checkout already merged. Review and clean it up.")
        path = Path(record.worktree_path)
        target, source = _merge_heads(root, path, record)
        if expected_source_sha and source != expected_source_sha:
            _reject(
                "source_changed",
                "Reviewed source commit changed. Re-review before merging.",
                expected=expected_source_sha,
                actual=source,
            )
        if expected_target_sha and target != expected_target_sha:
            _reject(
                "target_changed",
                "Target branch moved after review. Re-run preflight before merging.",
                expected=expected_target_sha,
                actual=target,
            )
        if record.parent_checkout_id and (
            not record.candidate_verified or record.candidate_tested_sha != source
        ):
            _reject(
                "candidate_retest_required",
                "Reconciled candidate must be re-tested and verified before merging.",
                candidate_id=record.id,
            )
        preview = _wt._git(root, "merge-tree", "--write-tree", target, source)
        if _wt._git(root, "merge-base", "--is-ancestor", target, source) is None:
            _reject(
                "non_fast_forward",
                "Branches diverged. Create a reconciled candidate on the new baseline.",
                preflight_failed=preview is None,
            )
        if preview is None:
            _reject("preflight_failed", "Git merge-tree failed. Check conflicts.")
        validate_checkout(directory, record)
        if _merge_heads(root, path, record) != (target, source):
            _reject("head_changed", "A branch moved during preflight. Refresh and retry.")

        op_id = f"gitop_{uuid.uuid4().hex}"
        ws.runs.create_git_operation(
            {
                "id": op_id,
                "checkout_id": record.id,
                "canvas_id": record.canvas_id,
                "op_type": "merge_ff",
                "status": "pending",
                "target_branch": record.target_branch,
                "expected_source_sha": source,
                "expected_target_sha": target,
                "details": {
                    "parent_checkout_id": record.parent_checkout_id,
                    "origin_sha": record.origin_sha,
                },
            }
        )
        if (
            _wt._git(
                root,
                "merge",
                "--ff-only",
                "--no-squash",
                "--no-autostash",
                "--no-overwrite-ignore",
                source,
                timeout=60,
            )
            is None
            or _head(root) != source
        ):
            ws.runs.update_git_operation(op_id, status="failed", details={"reason": "merge_failed"})
            _reject("merge_failed", "Git refused the fast-forward. Inspect the target checkout.")

        ws.runs.update_checkout_status(record, "merged", merged_sha=source)
        committed_details = {
            "git_merged": True,
            "parent_checkout_id": record.parent_checkout_id,
            "origin_sha": record.origin_sha,
            "receipt_chain": [x for x in (record.origin_sha, source) if x],
            "auto_cleaned": False,
            "auto_pushed": False,
            "memory_adopted": False,
        }
        ws.runs.update_git_operation(
            op_id,
            status="committed",
            resulting_sha=source,
            details=committed_details,
        )
    try:
        report = MemCanvasProvider(ws, directory).analyze_drift(
            canvas_id=record.canvas_id,
            actor_id="human",
            base_ref=target,
            head_ref=source,
        )
        ws.runs.update_git_operation(op_id, status="reconciled", drift_status="ok")
    except Exception as exc:
        report = {"error": str(exc)}
        ws.runs.update_git_operation(
            op_id,
            status="needs_review",
            drift_status="error",
            details={**committed_details, "drift_error": str(exc)},
        )
    return {
        "operation_id": op_id,
        "status": "merged",
        "head_sha": source,
        "target_before_sha": target,
        "provenance_chain": [x for x in (record.origin_sha, source) if x],
        "drift_report": report,
        "worktree_preserved": True,
        "pushed": False,
        "memory_adopted": False,
    }


def reconcile_git_operation(
    ws: HarnessWorkspace, directory: Path, op_id: str
) -> dict[str, Any]:
    """Reconcile an interrupted Git operation against actual Git refs without replaying side effects."""
    root = load_workspace_repo_root(directory)
    if root is None or not _is_git_root(root):
        raise InvalidReferenceError("No bound Git repository.")
    op = ws.runs.get_git_operation(op_id)
    ws.scope.require("human", op["canvas_id"], "write")
    current_target = _head(root, op["target_branch"]) if op.get("target_branch") else _head(root)
    expected_source = op.get("expected_source_sha")
    expected_target = op.get("expected_target_sha")

    if op["op_type"] != "merge_ff":
        return {"operation": op, "replayed": False, "actual_target_sha": current_target}

    if current_target and expected_source and current_target == expected_source:
        git_outcome = "merged_on_disk"
        # Do NOT replay merge; record separate Git vs memory outcomes and mark needs_review until human confirms drift/receipt!
        updated = ws.runs.update_git_operation(
            op_id,
            status="needs_review",
            resulting_sha=current_target,
            drift_status=op.get("drift_status") or "unverified",
            details={
                **op["details"],
                "git_outcome": git_outcome,
                "memory_outcome": op.get("drift_status") or "unverified",
                "replayed": False,
                "can_unlock_downstream": False,
            },
        )
        return {
            "operation": updated,
            "git_outcome": git_outcome,
            "memory_outcome": updated["drift_status"],
            "replayed": False,
            "can_unlock_downstream": False,
        }
    if current_target and expected_target and current_target == expected_target:
        git_outcome = "not_applied"
        updated = ws.runs.update_git_operation(
            op_id,
            status="failed",
            details={**op["details"], "git_outcome": git_outcome, "replayed": False},
        )
        return {
            "operation": updated,
            "git_outcome": git_outcome,
            "memory_outcome": "unchanged",
            "replayed": False,
            "can_unlock_downstream": False,
        }
    updated = ws.runs.update_git_operation(
        op_id,
        status="needs_review",
        details={
            **op["details"],
            "git_outcome": "ambiguous_target_moved",
            "actual_target_sha": current_target,
            "replayed": False,
            "can_unlock_downstream": False,
        },
    )
    return {
        "operation": updated,
        "git_outcome": "ambiguous_target_moved",
        "memory_outcome": "unverified",
        "replayed": False,
        "can_unlock_downstream": False,
    }


def reuse_checkout_for_attempt(
    ws: HarnessWorkspace,
    directory: Path,
    checkout_id: str,
    req: ReuseCheckoutRequest,
    *,
    owner_instance_id: str,
) -> dict[str, Any]:
    """Explicitly acquire an exclusive lease to reuse an existing managed worktree for a new attempt."""
    if not ws.runs.is_migration_applied("checkout_lease_v1"):
        _reject(
            "migration_required",
            "Cross-run worktree reuse is disabled until checkout lease migration completes.",
        )
    record = checkout_for(ws, directory, checkout_id, write=True)
    if record.status != "ready":
        _reject("checkout_not_ready", f"Cannot reuse worktree in status '{record.status}'.")
    lease = ws.runs.acquire_checkout_lease(
        lease_id=f"lease_{uuid.uuid4().hex}",
        checkout_id=record.id,
        role=req.role,
        task_id=req.task_id,
        item_id=req.item_id,
        attempt_id=req.attempt_id,
        run_id=req.run_id,
        owner_instance_id=owner_instance_id,
    )
    return {"checkout": describe_checkout(ws, record), "lease": lease}


def release_checkout_executor(
    ws: HarnessWorkspace, directory: Path, checkout_id: str, req: ReleaseExecutorRequest
) -> dict[str, Any]:
    """Release an idle executor lease while keeping worktree files, history, and other sessions intact."""
    record = checkout_for(ws, directory, checkout_id, write=True)
    released = ws.runs.release_checkout_lease(record.id, lease_id=req.lease_id)
    return {
        "checkout_id": record.id,
        "released_count": released,
        "worktree_preserved": True,
        "checkout": describe_checkout(ws, record),
    }
