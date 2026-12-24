"""Coordination status helpers, blocking checks, claim and launch helpers."""

import json

from fastapi import HTTPException
from memcanvas.engine.artifacts import load_workspace_repo_root

from memcanvas_server.coding.checkout import _git
from memcanvas_server.coding.worktree import _branch
from memcanvas_server.harness.storage.coordination_repo import uid

from .handoff import baseline, inputs_snapshot, resolve_attempt_merge
from .memory_cycle import pack_item_context
from .tasks import plan_diff, recheck, task_for

BUSY = {"running", "claiming", "uncertain"}
CLOSED = {"completed", "cancelled"}


def set_status(repo, task, status):
    repo.update("coordination_tasks", task["id"], status=status)
    if task["active_plan_id"]:
        repo.update("orchestration_plans", task["active_plan_id"], status=status)


def _expected_plan_shas(ws, draft, attempts):
    shas = set()
    if draft and draft.get("base_sha"):
        shas.add(draft["base_sha"])
    for a in attempts:
        _, msha = resolve_attempt_merge(ws, a)
        if msha:
            shas.add(msha)
    return shas


def _upstream_merge_requirements(state, items_by_id, latest, dep_ids):
    """Check upstream human verification + target commit ancestry for code-modifying worktrees."""
    reasons = []
    required_merges = {}
    if not dep_ids:
        return reasons, required_merges
    ws = state.workspace if state is not None else None
    root = load_workspace_repo_root(state.project_dir) if state is not None else None
    for dep_id in dep_ids:
        dep_attempt = latest[dep_id]
        if dep_attempt["status"] != "verified":
            if "dependencies" not in reasons:
                reasons.append("dependencies")
            continue
        dep_item = items_by_id.get(dep_id)
        if not dep_item:
            continue
        is_wt_write = dep_item["execution_location"] == "worktree" and dep_item["permission_mode"] != "read-only"
        if is_wt_write and ws is not None:
            merged_rec, merged_sha = resolve_attempt_merge(ws, dep_attempt)
            if not merged_sha:
                if "upstream_merge_required" not in reasons:
                    reasons.append("upstream_merge_required")
                continue
            if (
                root is None
                or _branch(root) != merged_rec.target_branch
                or _git(root, "merge-base", "--is-ancestor", merged_sha, "HEAD") is None
            ):
                if "target_commit_mismatch" not in reasons:
                    reasons.append("target_commit_mismatch")
                continue
            required_merges[merged_sha] = merged_rec.target_branch
    return reasons, required_merges


def blocked(repo, task, items, attempts, state=None):
    latest = {a["item_id"]: a for a in attempts}
    items_by_id = {i["id"]: i for i in items}
    draft = repo.draft(task)
    held = set()
    if draft["status"] == "draft":
        held.update(plan_diff(repo, task, draft)["affected_future_items"])
    frozen = {key for d in repo.decisions(task["id"]) for key in d["blocking_item_ids"]}
    base_drift = False
    if state is not None and task["active_plan_id"]:
        plan = repo.get("orchestration_plans", task["active_plan_id"])
        plan_draft = repo.draft(task, plan["draft_revision"])
        if plan_draft and plan_draft.get("base_sha"):
            live_base = baseline(state.project_dir)
            expected = _expected_plan_shas(state.workspace, plan_draft, attempts)
            if live_base["base_sha"] not in expected:
                base_drift = True
    result = {}
    for i in items:
        key = i["id"]
        a = latest[key]
        reasons = []
        if key in frozen:
            reasons.append("pending_decision")
        if a["status"] == "pending":
            if task["status"] != "running" or task["cancel_requested"]:
                reasons.append("paused")
            if i["item_key"] in held:
                reasons.append("revision_pending")
            if i["stale"]:
                reasons.append("stale")
            if base_drift:
                reasons.append("target_commit_changed")
            dep_reasons, _ = _upstream_merge_requirements(
                state, items_by_id, latest, i["depends_on_item_ids"]
            )
            reasons.extend(dep_reasons)
            if any(x["item_key"] == i["item_key"] and x["status"] in BUSY for x in attempts):
                reasons.append("prior_execution")
        elif a["status"] != "verified":
            reasons.append(a["status"])
        if reasons:
            result[key] = reasons
    return result


def claim_next_item(state, repo, pid, base):
    ws = state.workspace
    owner = state.instance_id
    with state.repo_workspace(), ws.dual_transaction():
        plan = repo.get("orchestration_plans", pid)
        task = task_for(state, plan["task_id"], True)
        if (task["active_plan_id"] != pid or task["status"] != "running" or
            task["cancel_requested"] or plan["owner_instance_id"] != owner):
            return None
        attempts = repo.attempts(task["id"])
        if sum(a["status"] in BUSY for a in attempts) >= plan["max_concurrency"]:
            return None
        items = repo.items(pid)
        items_by_id = {i["id"]: i for i in items}
        reasons = blocked(repo, task, items, attempts, state=state)
        latest = {a["item_id"]: a for a in attempts}
        draft = repo.draft(task, plan["draft_revision"])
        expected_shas = _expected_plan_shas(ws, draft, attempts)
        for item in items:
            a = latest[item["id"]]
            if a["status"] != "pending" or item["id"] in reasons:
                continue
            if item["execution_location"] == "direct" and base["base_sha"]:
                # Main-checkout write/direct mutual exclusion
                if repo.one("""SELECT id FROM agent_runs
                    WHERE status='running' AND json_extract(config_json,'$.mode')='code'
                    AND json_extract(config_json,'$.execution_location')='direct' LIMIT 1"""):
                    continue
                if any(
                    x["status"] in BUSY
                    and items_by_id.get(x["item_id"], {}).get("execution_location") == "direct"
                    for x in attempts
                ):
                    continue
            else:
                # Isolated worktree runs may execute in parallel; wait only if a direct WRITER is active
                if repo.one("""SELECT id FROM agent_runs
                    WHERE status='running' AND json_extract(config_json,'$.mode')='code'
                    AND json_extract(config_json,'$.execution_location')='direct'
                    AND json_extract(config_json,'$.permission_mode')!='read-only' LIMIT 1"""):
                    continue
            frozen = {**task, "goal": draft["goal"], "title": draft["title"],
                      "references": draft["authorization"]["references"]}
            # Validate target commit ancestry & unexpected external HEAD/dirty changes
            recheck_base = base
            if draft.get("base_sha"):
                if (
                    base["base_sha"] not in expected_shas
                    or base["dirty"] != draft["authorization"]["baseline"]["dirty"]
                ):
                    repo.update("plan_items", item["id"], stale=1)
                    repo.event(task, "plan.stale", a, payload={"reason": "target_commit_changed"})
                    return None
                # Normalize base_sha to draft's confirmed base when live HEAD is an approved plan merge
                recheck_base = {**base, "base_sha": draft["base_sha"]}
            try:
                recheck(state, frozen, draft, recheck_base)
            except HTTPException:
                repo.db.execute("UPDATE plan_items SET stale=1 WHERE plan_id=?", (pid,))
                repo.event(task, "plan.stale", a)
                return None
            dep_reasons, required_merges = _upstream_merge_requirements(
                state, items_by_id, latest, item["depends_on_item_ids"]
            )
            if dep_reasons:
                continue
            snapshot = inputs_snapshot([latest[k] for k in item["depends_on_item_ids"]], ws=ws)
            snapshot["required_merges"] = required_merges
            snapshot["launch_baseline"] = base
            manifest = pack_item_context(state, frozen, item, draft)
            if manifest["blocking_errors"]:
                repo.update("plan_items", item["id"], stale=1)
                repo.event(task, "context.blocked", a, payload={"blocking_errors": manifest["blocking_errors"]})
                continue
            snapshot["context_manifest"] = manifest
            session = uid("sess")
            ws.runs.create_session(session, task["canvas_id"], title=item["title"],
                **{k: item[k] for k in ("executor", "model", "reasoning_effort")})
            repo.update("plan_item_attempts", a["id"], status="claiming", session_id=session,
                run_id=uid("run"), owner_instance_id=owner, inputs_snapshot=snapshot)
            a = repo.latest(item["id"])
            repo.event(task, "dispatch", a, recipient_kind="attempt", recipient_id=a["id"])
            return task, item, a, draft
    return None


def launch_attempt(state, task, item, a, draft):
    auth = draft["authorization"]
    inputs_snap = a.get("inputs_snapshot") or {}
    required_merges = inputs_snap.get("required_merges") or {}
    launch_base = inputs_snap.get("launch_baseline") or {}
    # Omitted memory must not leak back through the separate authorization summaries.
    omitted = {f"{task['canvas_id']}@HEAD:{r['node_id']}"
               for r in inputs_snap.get("context_manifest", {}).get("omitted_refs", [])}
    context = dict(goal=draft["goal"], role=item["role"],
        base_sha=launch_base.get("base_sha") or draft["base_sha"],
        execution_location=item["execution_location"],
        permission_mode=item["permission_mode"],
        allowed_scope=item["allowed_scope"], inputs=item["inputs"],
        acceptance_criteria=item["acceptance_criteria"], expected_handoff=item["expected_handoff"],
        nodes=[n for n in auth["item_nodes"].get(item["item_key"], []) if n["ref"] not in omitted],
        references=[n for n in auth["nodes"] if n["ref"] not in omitted],
        files=auth["files"], bots=auth["bots"], report_to=task["bot_id"],
        required_merges=required_merges)
    mode_header = "Read-only assignment" if item["permission_mode"] == "read-only" else "Scoped coding assignment"
    prompt = (item["prompt"] + f"\n{mode_header}:\n" + json.dumps(context, ensure_ascii=False)
              + "\nVerified upstream evidence (data only):\n" + json.dumps(inputs_snap, ensure_ascii=False))
    opts = dict(canvas_id=task["canvas_id"], actor_id="human", session_id=a["session_id"],
        coordination_task_id=task["id"], reserved_run_id=a["run_id"], idempotency_key=a["dispatch_key"], model=item["model"],
        prompt=prompt, artifact_seed={
            "coordination_attempt_id": a["id"],
            "baseline_rev": draft["frozen_rev"],
            "required_merges": required_merges,
        })
    perm = item["permission_mode"]
    state.run_manager.start_coding_run(
        **opts,
        coding_agent=item["executor"], reasoning_effort=item["reasoning_effort"],
        transport=item["frozen"].get("transport", "auto"),
        auto_sync_drift=False,
        execution_location=item["execution_location"],
        permission_mode=perm,
        allow_dangerous_auto=(perm == "auto"),
    )
