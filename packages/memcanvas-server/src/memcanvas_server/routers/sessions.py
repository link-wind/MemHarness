from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from memcanvas.domain.errors import NotFoundError
from memcanvas.engine.artifacts import load_workspace_repo_root

from memcanvas_server.bot_home import (
    HomeRequest,
    bot_home,
    create_bot_session,
)
from memcanvas_server.coding.attachments import format_attachments_section, resolve_attachments
from memcanvas_server.coding.bot_templates import TEMPLATES, BotTemplate
from memcanvas_server.coding.skills import discover_skills
from memcanvas_server.contracts import bots, runs, sessions
from memcanvas_server.contracts.skills import ComposerSkill
from memcanvas_server.orchestration.inbox import unified
from memcanvas_server.routers import look_around
from memcanvas_server.routers.attachments import router as attachments_router
from memcanvas_server.routers.common import _ensure_canvas_role
from memcanvas_server.routers.event_stream import register_event_stream
from memcanvas_server.routers.queue import router as queue_router
from memcanvas_server.routers.session_history import router as history_router
from memcanvas_server.runtime.session_options import patch_session_options
from memcanvas_server.schemas import (
    AnswerQuestionRequest,
    ApproveToolRequest,
    CodexSteerRequest,
    CodingRunRequest,
    SessionCreate,
    SessionPatch,
)
from memcanvas_server.state import ServerState


def router(state: ServerState, workspace_change_lock: asyncio.Lock) -> APIRouter:
    api = APIRouter()
    api.include_router(history_router(state, workspace_change_lock))
    api.include_router(queue_router(state, workspace_change_lock))
    api.include_router(attachments_router(state, workspace_change_lock))
    api.include_router(look_around.router(state))
    api.include_router(look_around.router(state, project=True))

    @api.get("/api/bot-templates")
    def list_bot_templates() -> list[BotTemplate]:
        return TEMPLATES

    @api.get("/api/canvases/{canvas_id}/skills")
    def list_skills(canvas_id: str) -> list[ComposerSkill]:
        with state.repo_workspace() as (ws, directory):
            _ensure_canvas_role(ws, "human", canvas_id, "read")
            repo = load_workspace_repo_root(directory)
        return discover_skills(repo)

    @api.get("/api/projects/{project_id}/skills")
    def project_skills(project_id: str) -> list[ComposerSkill]:
        return list_skills(state.default_canvas(project_id))

    async def _locked(fn):
        async with workspace_change_lock:
            return await asyncio.to_thread(fn)

    @api.post(
        "/api/canvases/{canvas_id}/bot-home",
        response_model=None,
        responses={200: {"model": bots.BotView}},
    )
    async def open_bot_home(canvas_id: str, req: HomeRequest) -> dict[str, Any]:
        def _run():
            ws = state.workspace
            if req.workspace_dir != str(state.workspace_dir):
                raise HTTPException(409, "Workspace changed")
            _ensure_canvas_role(ws, "human", canvas_id, "read")
            rev = state.hub.current_rev
            result = bot_home(
                ws, canvas_id, req, state.run_manager.inbox(),
                prefs=state.coding_preferences(), on_archive=state.run_manager.turn_queue.clear_session,
            )
            if req.action != "open":
                rev = state.hub.publish_raw(
                    {"event_type": "bot.updated", "canvas_id": canvas_id, "entity_id": result["bot_id"]}
                ).rev
            return {**result, "state_rev": rev}
        return await _locked(_run)

    @api.get(
        "/api/canvases/{canvas_id}/sessions",
        response_model=None,
        responses={200: {"model": list[sessions.AgentSession]}},
    )
    def list_sessions(canvas_id: str, include_archived: bool = False) -> list[dict[str, Any]]:
        ws = state.workspace
        _ensure_canvas_role(ws, "human", canvas_id, "read")
        sessions = ws.runs.list_sessions(canvas_id, limit=-1, include_archived=include_archived)
        return [session.model_dump() for session in sessions]

    @api.post(
        "/api/canvases/{canvas_id}/sessions",
        response_model=None,
        responses={200: {"model": sessions.AgentSession}},
    )
    async def create_session(canvas_id: str, req: SessionCreate) -> dict[str, Any]:
        def _run():
            ws = state.workspace
            # Preserve _switch_lock -> store lock order when reading preferences.
            prefs = state.coding_preferences()
            with ws.dual_transaction():
                ws.store.get_canvas(canvas_id)
                session = create_bot_session(ws, canvas_id, req, prefs, state)
            return changed(session)
        return await _locked(_run)

    @api.get(
        "/api/agent/sessions/{session_id}",
        response_model=None,
        responses={200: {"model": sessions.AgentSession}},
    )
    def get_session(session_id: str) -> dict[str, Any]:
        ws = state.workspace
        session = ws.runs.get_session(session_id)
        _ensure_canvas_role(ws, "human", session.canvas_id, "read")
        return session.model_dump()

    @api.patch(
        "/api/agent/sessions/{session_id}",
        response_model=None,
        responses={200: {"model": sessions.AgentSession}},
    )
    async def patch_session(session_id: str, req: SessionPatch) -> dict[str, Any]:
        def _run():
            if req.archived is not None:
                with state.workspace.harness_store.transaction() as conn:
                    if conn.execute(
                        "SELECT 1 FROM workbench_bots WHERE home_session_id=?", (session_id,)
                    ).fetchone():
                        raise HTTPException(409, "Archive the bot from its home instead")
            session = patch_session_options(state, session_id, req)
            if req.archived:
                state.run_manager.turn_queue.clear_session(session_id)
            return changed(session)
        return await _locked(_run)

    def changed(session):
        state.hub.publish_raw(
            {
                "event_type": "session.updated",
                "canvas_id": session["canvas_id"],
                "payload": {"session_id": session["id"]},
            }
        )
        return session

    @api.post("/api/projects/{project_id}/bot-home", response_model=None,
              responses={200: {"model": bots.BotView}})
    async def project_home(project_id: str, req: HomeRequest | None = None):
        cid = await asyncio.to_thread(state.default_canvas, project_id)
        return await open_bot_home(cid, req or HomeRequest(workspace_dir=str(state.workspace_dir)))

    @api.get("/api/projects/{project_id}/sessions", response_model=None,
             responses={200: {"model": list[sessions.AgentSession]}})
    def project_sessions(project_id: str, include_archived: bool = False):
        return list_sessions(state.default_canvas(project_id), include_archived)

    def _launch_response(run_id: str) -> dict[str, Any]:
        run = state.workspace.runs.get_run(run_id)
        return {
            "run_id": run_id,
            "status": run.status,
            "session_id": run.session_id,
            "memory_hits": run.memory_hits,
            **{k: run.config[k] for k in ("handoff", "model_switch") if k in run.config},
        }

    def checked_run(run_id, role):
        ws = state.workspace
        run = ws.runs.get_run(run_id)
        _ensure_canvas_role(ws, "human", run.canvas_id, role)
        return run

    @api.get("/api/agent/runs/{run_id}/events")
    async def run_events(run_id: str, after_seq: int = Query(0, ge=0)) -> StreamingResponse:
        await asyncio.to_thread(checked_run, run_id, "read")
        return _sse_run(run_id, after_seq, resumable=True)

    @api.get(
        "/api/agent/inbox",
        response_model=None,
        responses={200: {"model": list[sessions.AgentInboxItem]}},
    )
    def agent_inbox() -> list[dict[str, Any]]:
        return unified(state.workspace, state.run_manager.inbox())

    def _sse_run(run_id: str, after_seq: int = 0, *, resumable: bool = False) -> StreamingResponse:
        async def _event_generator() -> AsyncIterator[str]:
            async for entry in state.run_manager.subscribe_sse(run_id, after_seq=after_seq):
                if entry is None:
                    yield ": keepalive\n\n"
                    continue
                seq, event = entry
                payload = event.model_dump(mode="json")
                if resumable:
                    payload["seq"] = seq
                    yield f"id: {seq}\n"
                data = json.dumps(payload, ensure_ascii=False)
                yield f"event: {event.event_type}\ndata: {data}\n\n"

        return StreamingResponse(
            _event_generator(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @api.post(
        "/api/canvases/{canvas_id}/coding/runs",
        response_model=None,
        responses={200: {"model": runs.RunLaunch}},
    )
    async def launch_coding_run(canvas_id: str, req: CodingRunRequest) -> dict[str, Any]:
        return await _locked(
            lambda: _launch_response(
                state.run_manager.start_coding_run(canvas_id=canvas_id, **req.launch_options())
            )
        )

    @api.post("/api/canvases/{canvas_id}/coding/stream")
    async def stream_coding_agent(canvas_id: str, req: CodingRunRequest) -> StreamingResponse:
        run_id = await _locked(
            lambda: state.run_manager.start_coding_run(canvas_id=canvas_id, **req.launch_options())
        )
        return _sse_run(run_id)

    @api.get(
        "/api/canvases/{canvas_id}/agent/runs",
        response_model=None,
        responses={200: {"model": list[runs.PersistedAgentRun]}},
    )
    def list_canvas_agent_runs(
        canvas_id: str, limit: int = 20, session_id: str | None = None
    ) -> list[dict[str, Any]]:
        if session_id is not None:
            session = state.workspace.runs.get_session(session_id)
            if session.canvas_id != canvas_id:
                raise NotFoundError("Session not found on this canvas")
        _ensure_canvas_role(state.workspace, "human", canvas_id, "read")
        runs = state.workspace.runs.list_runs(canvas_id, limit, session_id=session_id)
        payload: list[dict[str, Any]] = []
        for r in runs:
            item = r.model_dump(mode="json")
            if (
                r.status == "running"
                and not state.run_manager.is_run_active(r.id)
                and not (r.owner_instance_id and state.owner_alive(r.owner_instance_id))
            ):
                item["status"] = "interrupted"
                item["terminated_reason"] = item.get("terminated_reason") or "interrupted"
            payload.append(item)
        return payload

    @api.get(
        "/api/agent/runs/{run_id}",
        response_model=None,
        responses={200: {"model": runs.AgentRunDetail}},
    )
    def get_agent_run_detail(run_id: str) -> dict[str, Any]:
        run = checked_run(run_id, "read")
        spans = state.workspace.runs.list_spans(run_id)
        record = run.model_dump(mode="json")
        if (
            run.status == "running"
            and not state.run_manager.is_run_active(run_id)
            and not (run.owner_instance_id and state.owner_alive(run.owner_instance_id))
        ):
            record.update(status="interrupted", terminated_reason="interrupted")
        return {
            "run": record,
            **state.run_manager.output_snapshot(run_id),
            "spans": [s.model_dump(mode="json") for s in spans],
            "codex_turn": state.run_manager.codex_turn(run_id),
            "pending_approvals": state.run_manager.pending_approvals(run_id),
            "pending_questions": state.run_manager.pending_questions(run_id),
            "event_seq": state.run_manager.event_seq(run_id),
        }

    @api.get("/api/agent/runs/{run_id}/otlp")
    def export_agent_run_otlp(run_id: str) -> dict[str, Any]:
        """Export durable run & span tree as standard OpenTelemetry OTLP/JSON."""
        checked_run(run_id, "read")
        return state.workspace.runs.export_otlp_json(run_id)

    @api.post("/api/agent/runs/{run_id}/cancel")
    def cancel_agent_run(run_id: str) -> dict[str, Any]:
        checked_run(run_id, "write")
        cancelled = state.run_manager.cancel_run(run_id)
        return {"run_id": run_id, "cancelled": cancelled}

    @api.post("/api/agent/runs/{run_id}/steer", response_model=sessions.SteerReceipt)
    async def steer_turn(run_id: str, req: CodexSteerRequest) -> dict[str, Any]:
        await asyncio.to_thread(checked_run, run_id, "write")
        try:
            await state.run_manager.steer(run_id, **req.model_dump())
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        return {"run_id": run_id, "turn_id": req.turn_id, "accepted": True}

    @api.post("/api/agent/runs/{run_id}/approve")
    async def approve_agent_tool(run_id: str, req: ApproveToolRequest) -> dict[str, Any]:
        await asyncio.to_thread(checked_run, run_id, "write")
        resolved = state.run_manager.resolve_approval(
            run_id,
            req.approval_id,
            approved=req.approved,
            reason=req.reason,
            approve_all_in_run=req.approve_all_in_run,
        )
        if not resolved:
            raise HTTPException(
                status_code=404,
                detail=f"No pending approval '{req.approval_id}' for run '{run_id}'",
            )
        return {
            "run_id": run_id,
            "approval_id": req.approval_id,
            "approved": req.approved,
            "approve_all_in_run": req.approve_all_in_run,
        }

    @api.post("/api/agent/runs/{run_id}/answer")
    async def answer_agent_question(run_id: str, req: AnswerQuestionRequest) -> dict[str, Any]:
        def _resolve_files():
            with state.repo_workspace() as (_, ws_dir):
                run = checked_run(run_id, "write")
                return resolve_attachments(ws_dir, req.attachments, canvas_id=run.canvas_id)

        files = await asyncio.to_thread(_resolve_files)
        resolved = state.run_manager.resolve_question(
            run_id,
            req.question_id,
            attachment_context=format_attachments_section(files),
            answers=req.answers,
            skipped=req.skipped,
        )
        if not resolved:
            raise HTTPException(
                status_code=404,
                detail=f"No pending question '{req.question_id}' for run '{run_id}'",
            )
        return {
            "run_id": run_id,
            "question_id": req.question_id,
            "skipped": req.skipped,
        }

    register_event_stream(api, state)
    return api
