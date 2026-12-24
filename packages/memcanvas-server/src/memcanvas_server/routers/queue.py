"""Session-owned queue operations, scoped by the same middleware as run requests."""

import asyncio

from fastapi import APIRouter, HTTPException

from memcanvas_server.contracts.queue import QueueReorder
from memcanvas_server.runtime.turn_queue import (
    QueueCreate,
    QueueDelivery,
    QueuedTurnItem,
    QueuePatch,
    SendNow,
)

from .common import _ensure_canvas_role


def router(state, lock):
    api = APIRouter(prefix="/api/agent/sessions/{session_id}/queue")
    queue = state.run_manager.turn_queue

    def checked(sid, role="write"):
        session = state.workspace.runs.get_session(sid)
        _ensure_canvas_role(state.workspace, "human", session.canvas_id, role)
        return session

    async def _locked(fn):
        async with lock:
            return await asyncio.to_thread(fn)

    @api.get("")
    async def queued_turns(session_id: str) -> list[QueuedTurnItem]:
        return await _locked(lambda: (checked(session_id, "read"), queue.items(session_id))[1])

    @api.post("")
    async def enqueue_turn(session_id: str, req: QueueCreate) -> QueuedTurnItem:
        return await _locked(lambda: queue.enqueue(checked(session_id), req))

    @api.post("/reorder")
    async def reorder_queued_turns(session_id: str, req: QueueReorder) -> list[QueuedTurnItem]:
        return await _locked(lambda: (checked(session_id), queue.reorder(session_id, req.item_ids))[1])

    @api.patch("/{item_id}")
    async def edit_turn(session_id: str, item_id: str, req: QueuePatch) -> QueuedTurnItem:
        return await _locked(lambda: (checked(session_id), queue.edit(session_id, item_id, req))[1])

    @api.delete("/{item_id}")
    async def remove_turn(session_id: str, item_id: str) -> QueuedTurnItem:
        return await _locked(lambda: (checked(session_id), queue.delete(session_id, item_id))[1])

    @api.post("/{item_id}/send-now")
    async def send_turn_now(
        session_id: str, item_id: str, req: SendNow | None = None
    ) -> QueueDelivery:
        await _locked(lambda: checked(session_id))
        # Only hold the workspace lock for non-steer admission, never while awaiting CLI steer ack.
        try:
            return await queue.send_now(session_id, item_id, bool(req and req.steer), lock=lock)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    return api
