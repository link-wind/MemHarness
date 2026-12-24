"""Resolve coordination context before selecting redacted project memory."""

from memharness_memory import MemCanvasProvider

from .handoff import redact


def project_memory(ws, directory, cid, prompt, bound=(), *, omitted=()):
    return MemCanvasProvider(ws, directory).recall_ambient(
        canvas_id=cid, prompt=prompt, bound=bound, omitted=omitted, redact=redact
    )


def turn_memory(ws, directory, cid, prompt, session, focus, seed):
    bound = [*(session.bound_node_ids if session else []), focus]
    omitted = []
    if attempt_id := (seed or {}).get("coordination_attempt_id"):
        attempt = ws.coordination.get("plan_item_attempts", attempt_id)
        manifest = (attempt.get("inputs_snapshot") or {}).get("context_manifest") or {}
        bound.extend(r["node_id"] for r in manifest.get("selected_refs", []))
        omitted = [r["node_id"] for r in manifest.get("omitted_refs", [])]
        # Match the frozen assignment, never a later revision or serialized tool output.
        assignment = ws.coordination.one(
            "SELECT d.goal, i.prompt FROM plan_items i "
            "JOIN orchestration_plans p ON p.id=i.plan_id "
            "JOIN task_drafts d ON d.task_id=p.task_id AND d.revision=p.draft_revision "
            "WHERE i.id=?",
            attempt["item_id"],
        )
        if assignment:
            prompt = f"{assignment['goal']} {assignment['prompt']}"
    return project_memory(ws, directory, cid, prompt, bound, omitted=omitted)
