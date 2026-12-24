"""M3A Git integration facade: diff line feedback and re-exports."""

from __future__ import annotations

import uuid
from typing import Any, Literal

from fastapi import HTTPException
from memcanvas.domain.errors import InvalidReferenceError
from pydantic import BaseModel, Field

from memcanvas_server.coding.checkout import _git_result
from memcanvas_server.coding.integration_git import (
    MarkRetestedRequest,
    SelectedCommitRequest,
    commit_selected_files,
    create_reconciled_candidate,
    mark_candidate_retested,
    preflight_checkout,
)
from memcanvas_server.coding.integration_merge import (
    MergeWorktreeRequest,
    ReleaseExecutorRequest,
    ReuseCheckoutRequest,
    merge_checkout_safe,
    reconcile_git_operation,
    release_checkout_executor,
    reuse_checkout_for_attempt,
)
from memcanvas_server.coding.worktree import checkout_diff, checkout_for
from memcanvas_server.orchestration import inbox


class LineFeedbackRequest(BaseModel, extra="forbid"):
    task_id: str
    item_id: str
    attempt_id: str
    plan_revision: int
    path: str = Field(min_length=1)
    compare: Literal["working", "staged", "unstaged", "untracked", "branch"] = "working"
    side: Literal["old", "new"] = "new"
    line_start: int = Field(ge=1)
    line_end: int = Field(ge=1)
    expected_fingerprint: str = Field(min_length=16)
    content: str = Field(min_length=1, max_length=16000)
    idempotency_key: str | None = None


def send_line_feedback(state: Any, checkout_id: str, req: LineFeedbackRequest) -> dict[str, Any]:
    """Attach precise diff-line feedback to an active attempt; refuse if file changed or target was retried."""
    ws = state.workspace
    directory = state.project_dir
    record = checkout_for(ws, directory, checkout_id, write=False)
    if req.line_end < req.line_start:
        raise InvalidReferenceError("line_end must be >= line_start")
    live_diff = checkout_diff(record, req.path, compare=req.compare)
    if live_diff["content_fingerprint"] != req.expected_fingerprint:
        raise HTTPException(
            409,
            {
                "reason": "diff_changed",
                "message": "File or diff changed since review. Re-anchor selection before sending feedback.",
                "current_fingerprint": live_diff["content_fingerprint"],
            },
        )
    repo = ws.coordination
    task = repo.get("coordination_tasks", req.task_id)
    ws.scope.require("human", task["canvas_id"], "write")
    attempt = repo.get("plan_item_attempts", req.attempt_id)
    latest = repo.latest(req.item_id)
    if not latest or latest["id"] != attempt["id"]:
        raise HTTPException(
            409,
            {
                "reason": "recipient_changed",
                "message": "Target attempt was retried or replaced. Re-select recipient; never auto-forwarded.",
                "latest_attempt_id": latest["id"] if latest else None,
            },
        )
    msg = inbox.Message(
        message_type="directed_message",
        sender_kind="user",
        sender_id="human",
        recipient_kind="attempt",
        recipient_id=req.attempt_id,
        plan_revision=req.plan_revision,
        item_id=req.item_id,
        attempt_id=req.attempt_id,
        idempotency_key=req.idempotency_key or f"linefb_{uuid.uuid4().hex[:12]}",
        content=req.content,
        payload={
            "feedback_kind": "diff_line",
            "checkout_id": record.id,
            "path": req.path,
            "compare": req.compare,
            "compare_from": live_diff["compare_from"],
            "compare_to": live_diff["compare_to"],
            "side": req.side,
            "line_start": req.line_start,
            "line_end": req.line_end,
            "content_fingerprint": live_diff["content_fingerprint"],
        },
        evidence_refs=[
            {
                "checkout_id": record.id,
                "path": req.path,
                "line_start": req.line_start,
                "line_end": req.line_end,
                "fingerprint": live_diff["content_fingerprint"],
            }
        ],
    )
    event = inbox.post_message(state, req.task_id, msg)
    if event["delivery_status"] == "undeliverable_stale_attempt":
        raise HTTPException(
            409,
            {
                "reason": "recipient_unavailable",
                "message": "Target attempt is no longer active; feedback was not forwarded.",
                "event": event,
            },
        )
    return {"event": event, "anchor": msg.payload}


__all__ = [
    "LineFeedbackRequest",
    "MarkRetestedRequest",
    "MergeWorktreeRequest",
    "ReleaseExecutorRequest",
    "ReuseCheckoutRequest",
    "SelectedCommitRequest",
    "_git_result",
    "commit_selected_files",
    "create_reconciled_candidate",
    "mark_candidate_retested",
    "merge_checkout_safe",
    "preflight_checkout",
    "reconcile_git_operation",
    "release_checkout_executor",
    "reuse_checkout_for_attempt",
    "send_line_feedback",
]
