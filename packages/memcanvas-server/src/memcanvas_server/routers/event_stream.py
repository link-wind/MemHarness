"""Authenticated WebSocket event replay and live updates."""

import asyncio
import hmac

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from memcanvas_server.routers.common import _is_allowed_ws_origin
from memcanvas_server.state import ServerState


def register_event_stream(api: APIRouter, state: ServerState) -> None:
    @api.websocket("/ws/events")
    async def ws_events(
        websocket: WebSocket,
        token: str | None = None,
        since_seq: int | None = None,
        since_rev: int | None = None,
    ) -> None:
        if not _is_allowed_ws_origin(
            websocket.headers.get("origin"), websocket.headers.get("host")
        ):
            await websocket.close(code=4403)
            return
        if state.auth_token and (token is None or not hmac.compare_digest(token, state.auth_token)):
            await websocket.close(code=4401)
            return
        replay_events = (
            await asyncio.to_thread(
                state.workspace.store.list_events, since_seq=since_seq, limit=500
            )
            if since_seq is not None and since_rev is None
            else None
        )
        await state.hub.connect(
            websocket,
            replay_events=replay_events,
            since_seq=since_seq if since_rev is None else None,
            since_rev=since_rev,
        )
        try:
            while True:
                # Keepalive receive loop (client can send "ping").
                msg = await websocket.receive_text()
                if msg == "ping":
                    await websocket.send_text('{"event_type":"pong"}')
        except (WebSocketDisconnect, KeyError, RuntimeError):
            pass
        finally:
            state.hub.disconnect(websocket)
