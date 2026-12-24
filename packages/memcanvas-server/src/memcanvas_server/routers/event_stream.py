"""Authenticated WebSocket event replay and live updates."""

import asyncio
import hmac
import json
from contextlib import suppress

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from memcanvas_server.routers.common import _is_allowed_ws_origin, _is_valid_bearer_header
from memcanvas_server.state import ServerState

_AUTH_TIMEOUT_SECONDS = 5.0


def register_event_stream(api: APIRouter, state: ServerState) -> None:
    @api.websocket("/ws/events")
    async def ws_events(
        websocket: WebSocket,
        since_seq: int | None = None,
        since_rev: int | None = None,
    ) -> None:
        if not _is_allowed_ws_origin(
            websocket.headers.get("origin"), websocket.headers.get("host")
        ):
            await websocket.close(code=4403)
            return
        already_accepted = False
        if state.auth_token:
            if "token" in websocket.query_params:
                await websocket.close(code=4401)
                return
            if not _is_valid_bearer_header(
                websocket.headers.get("authorization"), state.auth_token
            ):
                await websocket.accept()
                try:
                    raw = await asyncio.wait_for(
                        websocket.receive_text(), timeout=_AUTH_TIMEOUT_SECONDS
                    )
                    frame = json.loads(raw)
                except (TimeoutError, WebSocketDisconnect, ValueError, TypeError, RuntimeError):
                    with suppress(WebSocketDisconnect, RuntimeError):
                        await websocket.close(code=4401)
                    return
                provided = frame.get("token") if isinstance(frame, dict) else None
                if (
                    not isinstance(frame, dict)
                    or frame.get("type") != "auth"
                    or not isinstance(provided, str)
                    or not hmac.compare_digest(provided, state.auth_token)
                ):
                    with suppress(WebSocketDisconnect, RuntimeError):
                        await websocket.close(code=4401)
                    return
                await websocket.send_text('{"event_type":"auth.ok"}')
                already_accepted = True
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
            already_accepted=already_accepted,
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
