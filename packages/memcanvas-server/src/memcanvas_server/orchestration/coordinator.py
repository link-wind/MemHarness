"""Claim under SQLite, launch after commit, reconcile only authoritative run records."""
import logging

from memcanvas.storage.project_repo import project_scope

from memcanvas_server.harness.storage.coordination_repo import now

from .automation import evaluate_automation_event
from .coordinator_dispatch import (
    BUSY,
    CLOSED,
    _expected_plan_shas,
    _upstream_merge_requirements,
    blocked,
    claim_next_item,
    launch_attempt,
    set_status,
)
from .handoff import baseline, changes, evidence, integration_receipt, redact
from .memory_cycle import GenerateCandidatesRequest, generate_memory_candidates
from .tasks import conflict, editable, task_for


class Coordinator:
    def __init__(self, state):
        self.state = state

    @property
    def repo(self):
        return self.state.workspace.coordination

    def notify(self, task):
        self.state.hub.publish_raw({
            "event_type": "task.updated",
            "canvas_id": task["canvas_id"],
            "payload": {"task_id": task["id"], "status": task["status"]},
        })

    def poll(self):
        for t in self.repo.rows("""SELECT t.* FROM coordination_tasks t JOIN orchestration_plans p
            ON p.id=t.active_plan_id WHERE t.status IN ('running','paused','ready')
            AND (p.owner_instance_id=? OR p.owner_instance_id IS NULL)""", self.state.instance_id):
            try:
                with project_scope(t["project_id"]):
                    self.refresh(t["id"])
                    self.dispatch_task_plan(t["active_plan_id"])
            except Exception:
                logging.getLogger(__name__).exception("Task reconciliation failed: %s", t["id"])

    def refresh(self, tid):
        ws = self.state.workspace
        repo = self.repo
        task = task_for(self.state, tid)
        if not task["active_plan_id"] or task["status"] in CLOSED:
            return
        failed_events = []
        for a in repo.attempts(tid):
            if a["status"] != "running" and not (
                a["status"] == "awaiting_verification" and not a["handoff"]):
                continue
            rs = a["run_status"]
            if not rs or rs == "running":
                continue
            status = {"completed": "awaiting_verification", "cancelled": "cancelled",
                      "interrupted": "interrupted"}.get(rs, "failed")
            run = ws.runs.get_run(a["run_id"])
            packet = {}
            if rs == "completed":
                d = repo.draft(task, a["plan_revision"])
                packet = evidence(run, a, d, self.state.project_dir, ws=ws)
            notify_task = None
            with ws.dual_transaction():
                task = task_for(self.state, tid)
                current = repo.latest(a["item_id"])
                if current["id"] != a["id"] or current["status"] != a["status"] or current["handoff"]:
                    continue
                ids = {i["id"] for i in repo.items(task["active_plan_id"])}
                if task["cancel_requested"] or a["item_id"] not in ids:
                    status = "cancelled"
                repo.update("plan_item_attempts", a["id"], status=status, handoff=packet,
                            checkout_id=run.checkout_id, error=run.terminated_reason if rs != "completed" else None)
                if status != "awaiting_verification":
                    repo.expire(a["id"])
                ev = repo.event(task, "completion_report" if status == "awaiting_verification" else status, a,
                                recipient_kind="coordinator", recipient_id=task["bot_id"],
                                content=packet.get("summary", "")[:1000], payload={"run_status": rs},
                                evidence_refs=packet.get("evidence_refs", []))
                if status == "failed":
                    failed_events.append((task, a, ev, run.terminated_reason))
                notify_task = task
            if notify_task:
                self.notify(notify_task)
        for ftask, fa, fev, ferr in failed_events:
            evaluate_automation_event(self.state, ftask["canvas_id"], "attempt.failed", fev["event_id"], {
                "task_id": ftask["id"], "bot_id": ftask["bot_id"], "item_id": fa["item_id"],
                "item_key": fa["item_key"], "attempt_id": fa["id"], "error": ferr or "failed",
            })
        if task["cancel_requested"]:
            cancelled_task = None
            with ws.dual_transaction():
                task = task_for(self.state, tid)
                if task["status"] != "cancelled" and not any(a["status"] in BUSY for a in repo.attempts(tid)):
                    set_status(repo, task, "cancelled")
                    repo.event(task, "task.cancelled")
                    cancelled_task = task_for(self.state, tid)
            if cancelled_task:
                self.notify(cancelled_task)

    def claim(self, pid, base):
        return claim_next_item(self.state, self.repo, pid, base)

    def dispatch_task_plan(self, pid):
        if not pid or not self.repo.one("""SELECT a.id FROM plan_item_attempts a
            JOIN plan_items i ON coalesce(i.carried_item_id,i.id)=a.item_id
            JOIN orchestration_plans p ON p.id=i.plan_id
            WHERE i.plan_id=? AND a.status='pending' AND i.stale=0 AND p.status='running'
            AND p.owner_instance_id=? LIMIT 1""", pid, self.state.instance_id):
            return
        while claim := self.claim(pid, baseline(self.state.project_dir)):
            task, item, a, draft = claim
            try:
                self.launch(task, item, a, draft)
                error = None
            except Exception as exc:
                error = redact(str(exc)) or type(exc).__name__
            repo = self.repo
            ev = None
            status = ""
            notify_task = None
            with self.state.workspace.dual_transaction():
                current = repo.latest(item["id"])
                if current["id"] != a["id"] or current["status"] != "claiming":
                    continue
                exists = repo.one("SELECT id FROM agent_runs WHERE id=?", a["run_id"])
                status = "running" if exists else ("failed" if error else "uncertain")
                repo.update("plan_item_attempts", a["id"], status=status, error=error)
                ev = repo.event(task, "dispatch.started" if exists else "dispatch." + status, a,
                                payload={"run_id": a["run_id"], "error": error})
                notify_task = task_for(self.state, task["id"])
            if notify_task:
                self.notify(notify_task)
            if status == "failed" and ev:
                evaluate_automation_event(
                    self.state,
                    task["canvas_id"],
                    "attempt.failed",
                    ev["event_id"],
                    {
                        "task_id": task["id"],
                        "bot_id": task["bot_id"],
                        "item_id": item["id"],
                        "item_key": item["item_key"],
                        "attempt_id": a["id"],
                        "error": error or "dispatch failed",
                    },
                )

    def launch(self, task, item, a, draft):
        launch_attempt(self.state, task, item, a, draft)

    def control(self, tid, action):
        repo = self.repo
        self.refresh(tid)
        stopping = []
        with self.state.workspace.dual_transaction():
            task = task_for(self.state, tid, True)
            editable(task)
            pid = task["active_plan_id"]
            if not pid:
                conflict("No confirmed plan")
            plan = repo.get("orchestration_plans", pid)
            if plan["owner_instance_id"] not in (None, self.state.instance_id):
                conflict("Owned by another sidecar")
            if action == "resume":
                if any(a["status"] == "uncertain" for a in repo.attempts(tid)):
                    conflict("Unknown launch outcome requires review")
                repo.update("orchestration_plans", pid, owner_instance_id=self.state.instance_id)
                set_status(repo, task, "running")
            elif action == "pause":
                set_status(repo, task, "paused")
            elif action == "cancel":
                set_status(repo, task, "paused")
                repo.update("coordination_tasks", tid, cancel_requested=True)
                for a in repo.attempts(tid):
                    repo.expire(a["id"])
                    if a["status"] in ("running", "claiming"):
                        repo.event(task, "stopping", a)
                        stopping.append(a["run_id"])
                    elif a["status"] in ("pending", "awaiting_verification", "uncertain"):
                        repo.update("plan_item_attempts", a["id"], status="cancelled")
                        repo.event(task, "cancelled", a)
            repo.event(task, "task." + action)
        for rid in stopping:
            self.state.run_manager.cancel_run(rid)
        if action == "resume":
            self.dispatch_task_plan(pid)
        if action == "cancel":
            self.refresh(tid)

    def item_action(self, tid, item_id, action, expected, attempt_id):
        self.refresh(tid)
        repo = self.repo
        ws = self.state.workspace
        task = task_for(self.state, tid, True)
        a = repo.latest(item_id)
        live_changes = []
        item_row = None
        if action == "verify" and a and a["status"] == "awaiting_verification":
            plan = repo.get("orchestration_plans", a["plan_id"])
            if plan["task_id"] != tid:
                conflict("Wrong task")
            d = repo.draft(task, plan["draft_revision"])
            items_now = {i["id"]: i for i in repo.items(plan["id"])}
            item_row = items_now.get(item_id)
            if item_row and item_row["permission_mode"] == "read-only":
                if item_row["execution_location"] != "worktree":
                    launch_base = (a.get("inputs_snapshot") or {}).get("launch_baseline") or d["authorization"]["baseline"]
                    live_changes = changes(self.state.project_dir, launch_base)
        verified_ev = None
        verified_task = None
        with self.state.workspace.dual_transaction():
            task = task_for(self.state, tid, True)
            editable(task)
            pid = task["active_plan_id"]
            items = {i["id"]: i for i in repo.items(pid)}
            if item_id not in items or not a or repo.latest(item_id)["id"] != a["id"]:
                conflict("Item or attempt changed")
            if expected != a["attempt"] or attempt_id and attempt_id != a["id"]:
                conflict("Review latest attempt")
            item_row = items[item_id]
            if action == "retry":
                if a["status"] not in ("failed", "interrupted", "cancelled", "awaiting_verification", "uncertain"):
                    conflict("Cannot retry active or verified execution")
                if a["status"] in ("awaiting_verification", "uncertain"):
                    repo.update("plan_item_attempts", a["id"], status="cancelled")
                repo.expire(a["id"])
                repo.pending(pid, item_id, a["attempt"] + 1)
                repo.event(task, "retry", repo.latest(item_id))
            else:
                if a["status"] != "awaiting_verification" or not a["handoff"]:
                    conflict("Completed evidence required")
                packet = dict(a["handoff"])
                if item_row["permission_mode"] == "read-only":
                    unexpected = set(live_changes) | set(packet.get("runner_changes", []))
                    if unexpected:
                        conflict("Unexpected source changes", unexpected_source_changes=sorted(unexpected))
                else:
                    packet.update(integration_receipt(ws, a))
                if any(item_id in dec["blocking_item_ids"] or dec["attempt_id"] == a["id"]
                       for dec in repo.decisions(tid)):
                    conflict("Pending decision")
                if items[item_id]["stale"]:
                    conflict("Stale item")
                repo.update("plan_item_attempts", a["id"], status="verified", handoff=packet,
                            verification_status="verified", verified_by="human", verified_at=now())
                verified_ev = repo.event(task, "verification", a, sender_kind="user", sender_id="human")
                verified_task = task
                if all(repo.latest(k)["status"] == "verified" for k in items):
                    set_status(repo, task, "completed")
                    repo.event(task, "task.completed")
        if verified_ev and verified_task:
            evaluate_automation_event(self.state, verified_task["canvas_id"], "item.verified", verified_ev["event_id"], {
                "task_id": verified_task["id"], "bot_id": verified_task["bot_id"], "item_id": item_id,
                "item_key": item_row["item_key"], "attempt_id": a["id"],
            })
            generate_memory_candidates(ws, self.state.project_dir, verified_task["id"],
                                       GenerateCandidatesRequest(), verified_id=a["id"])
        self.dispatch_task_plan(pid)


__all__ = [
    "BUSY",
    "CLOSED",
    "Coordinator",
    "_expected_plan_shas",
    "_upstream_merge_requirements",
    "blocked",
    "set_status",
]
