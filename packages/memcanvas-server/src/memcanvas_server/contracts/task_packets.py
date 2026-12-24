"""Wire projections for task confirmations, messages, decisions, and packet endpoints."""

from typing import Any, Literal, NotRequired, TypedDict

from .runs import ChangedFileStat
from .tasks import (
    CoordinationAttemptRecord,
    CoordinationAttemptRecordHandoff,
    CoordinationAttemptRecordHandoffCommandsItem,
    CoordinationAttemptRecordInputsSnapshot,
    CoordinationAttemptRecordInputsSnapshotOmittedItem,
    CoordinationAttemptRecordInputsSnapshotUpstreamItem,
    CoordinationEventRecord,
)


class TaskMessagesPage(TypedDict):
    events: list[CoordinationEventRecord]
    next_cursor: int
    has_more: bool


class CoordinationDecisionRecord(TypedDict):
    id: str
    interaction_id: str
    canvas_id: str
    task_id: str
    plan_id: str
    plan_revision: int
    item_id: str
    attempt_id: str
    run_id: str
    kind: str
    version: int
    status: Literal["pending", "resolved", "rejected", "expired"]
    prompt: str
    options: list[str | dict[str, Any]]
    blocking_item_ids: list[str]
    source_sender: str
    resolution: dict[str, Any] | None
    resolved_by: str | None
    resolved_at: str | None
    created_at: str
    updated_at: str


class TaskConfirmationPlan(TypedDict):
    id: str
    canvas_id: str
    title: str
    status: str
    max_concurrency: int
    frozen_rev: int
    checked_rev: int
    owner_instance_id: str | None
    created_at: str
    updated_at: str
    plan_kind: NotRequired[str]
    task_id: NotRequired[str | None]
    draft_revision: NotRequired[int | None]
    plan_digest: NotRequired[str | None]
    confirmation_key: NotRequired[str | None]
    confirmed_by: NotRequired[str | None]
    confirmed_at: NotRequired[str | None]
    base_sha: NotRequired[str | None]


class TaskConfirmationResponse(TypedDict):
    confirmation_key: str
    task_id: str
    draft_revision: int
    plan_digest: str
    request_hash: str
    plan_id: str
    status: str
    created_at: str
    plan: TaskConfirmationPlan
    plan_status: str
    items: list[dict[str, Any]]
    attempts: list[CoordinationAttemptRecord]


class TaskPacketAttempt(TypedDict):
    id: str
    plan_id: str
    item_id: str
    item_key: str
    plan_revision: int
    attempt: int
    dispatch_key: str
    status: str
    owner_instance_id: str | None
    session_id: str | None
    run_id: str | None
    run_status: NotRequired[str | None]
    terminated_reason: NotRequired[str | None]
    checkout_id: str | None
    candidate_checkout_id: NotRequired[str]
    verification_status: str
    verified_by: str | None
    verified_at: str | None
    handoff: NotRequired[CoordinationAttemptRecordHandoff]
    inputs_snapshot: NotRequired[CoordinationAttemptRecordInputsSnapshot]
    error: str | None
    created_at: str
    updated_at: str
    upstream: NotRequired[list[CoordinationAttemptRecordInputsSnapshotUpstreamItem]]
    omitted: NotRequired[list[CoordinationAttemptRecordInputsSnapshotOmittedItem]]
    merged_sha: NotRequired[str]
    merged_checkout_id: NotRequired[str]
    target_branch: NotRequired[str]
    origin_sha: NotRequired[str]
    candidate_tested_sha: NotRequired[str]
    candidate_test_summary: NotRequired[str]
    summary: NotRequired[str]
    changed_files: NotRequired[list[str]]
    changed_file_stats: NotRequired[list[ChangedFileStat]]
    unexpected_source_changes: NotRequired[list[str]]
    commands: NotRequired[list[CoordinationAttemptRecordHandoffCommandsItem]]
    tested_sha: NotRequired[str | None]
    version: NotRequired[str]
    omissions: NotRequired[list[Any]]
    open_risks: NotRequired[list[Any]]
    evidence_refs: NotRequired[list[Any]]
    coding_agent: NotRequired[str | None]
    model: NotRequired[str | None]
    reasoning_effort: NotRequired[str | None]


class TaskPacketCollection(TypedDict):
    attempts: list[TaskPacketAttempt]


type TaskPacketResponse = TaskPacketCollection | TaskPacketAttempt
