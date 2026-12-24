"""Wave 8A tests: zero-query-token HTTP/WS auth, first-frame WS auth, and non-blocking routes."""

from __future__ import annotations

import inspect
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from memcanvas_server import create_app
from starlette.websockets import WebSocketDisconnect

_TINY_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
)


def test_http_artifact_rejects_query_token_and_requires_bearer(tmp_path: Path) -> None:
    ws_dir = tmp_path / "ws"
    token = "wave8-secret-bearer-token"
    app = create_app(ws_dir, auth_token=token, auto_seed_demo=False)
    sample = ws_dir / "artifacts" / "sample.png"
    sample.parent.mkdir(parents=True, exist_ok=True)
    sample.write_bytes(_TINY_PNG)

    with TestClient(app) as client:
        assert client.get(f"/api/artifacts/raw/sample.png?token={token}").status_code == 401
        assert client.get("/api/artifacts/raw/sample.png").status_code == 401

        ok = client.get(
            "/api/artifacts/raw/sample.png",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert ok.status_code == 200
        assert ok.content == _TINY_PNG


def test_ws_rejects_query_token_and_disallowed_origin(tmp_path: Path) -> None:
    token = "wave8-ws-secret-token"
    app = create_app(tmp_path / "ws", auth_token=token, auto_seed_demo=False)

    with TestClient(app) as client:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with client.websocket_connect(f"/ws/events?token={token}"):
                pass
        assert exc_info.value.code == 4401

        with pytest.raises(WebSocketDisconnect) as exc_empty:
            with client.websocket_connect("/ws/events?token="):
                pass
        assert exc_empty.value.code == 4401

        with pytest.raises(WebSocketDisconnect) as exc_origin:
            with client.websocket_connect(
                "/ws/events",
                headers={"Origin": "https://evil.example"},
            ):
                pass
        assert exc_origin.value.code == 4403


def test_ws_first_frame_auth_replay_and_ping_pong(tmp_path: Path) -> None:
    token = "wave8-first-frame-token"
    app = create_app(tmp_path / "ws", auth_token=token, auto_seed_demo=False)

    with TestClient(app) as client:
        state = app.state.memcanvas
        cursor = state.hub.current_rev
        state.hub.publish_raw({"event_type": "workspace.pinged", "payload": {"n": 1}})

        with client.websocket_connect(f"/ws/events?since_rev={cursor}") as ws:
            ws.send_json({"type": "auth", "token": token})
            auth_ack = ws.receive_json()
            assert auth_ack == {"event_type": "auth.ok"}

            replayed = ws.receive_json()
            assert replayed["event_type"] == "workspace.pinged"
            assert replayed["payload"] == {"n": 1}

            ws.send_text("ping")
            assert ws.receive_json() == {"event_type": "pong"}


@pytest.mark.parametrize(
    "bad_frame",
    [
        '{"type": "auth", "token": "wrong-token"}',
        '{"type": "ping"}',
        '{"type": "auth", "token": 12345}',
        "not-json",
    ],
)
def test_ws_first_frame_auth_rejects_invalid_frames(tmp_path: Path, bad_frame: str) -> None:
    token = "wave8-strict-token"
    app = create_app(tmp_path / "ws", auth_token=token, auto_seed_demo=False)

    with TestClient(app) as client:
        with client.websocket_connect("/ws/events") as ws:
            ws.send_text(bad_frame)
            with pytest.raises(WebSocketDisconnect) as exc_info:
                ws.receive_text()
            assert exc_info.value.code == 4401


def test_ws_bearer_header_connects_directly(tmp_path: Path) -> None:
    token = "wave8-header-ws-token"
    app = create_app(tmp_path / "ws", auth_token=token, auto_seed_demo=False)

    with TestClient(app) as client:
        with client.websocket_connect(
            "/ws/events",
            headers={"Authorization": f"Bearer {token}"},
        ) as ws:
            ws.send_text("ping")
            assert ws.receive_json() == {"event_type": "pong"}


def test_converted_routes_are_sync_and_preserve_project_scope(tmp_path: Path) -> None:
    app = create_app(tmp_path / "ws", auto_seed_demo=True)

    sync_expected = {
        ("GET", "/api/tasks"),
        ("GET", "/api/projects/{project_id}/tasks"),
        ("GET", "/api/tasks/{task_id}/messages"),
        ("GET", "/api/canvases/{canvas_id}/sessions"),
        ("GET", "/api/projects/{project_id}/sessions"),
        ("GET", "/api/agent/sessions/{session_id}"),
        ("GET", "/api/agent/inbox"),
        ("GET", "/api/canvases/{canvas_id}/agent/runs"),
        ("GET", "/api/agent/runs/{run_id}"),
        ("POST", "/api/agent/runs/{run_id}/cancel"),
        ("GET", "/api/canvases/{canvas_id}/composer-attachments/{attachment_id}"),
    }
    def _iter_api_routes(routes):
        for route in routes:
            if hasattr(route, "effective_route_contexts"):
                yield from route.effective_route_contexts()
            elif isinstance(route, APIRoute):
                yield route

    found: set[tuple[str, str]] = set()
    for route in _iter_api_routes(app.routes):
        for method in route.methods or ():
            key = (method, route.path)
            if key in sync_expected:
                found.add(key)
                assert not inspect.iscoroutinefunction(route.endpoint), (
                    f"{method} {route.path} should be sync def"
                )
    assert found == sync_expected

    with TestClient(app) as client:
        def _fetch(path: str) -> int:
            return client.get(path).status_code

        paths = [
            "/api/tasks",
            "/api/canvases/comp_retrieval_proposal/sessions",
            "/api/agent/inbox",
            "/api/canvases/comp_retrieval_proposal/agent/runs",
        ] * 4
        with ThreadPoolExecutor(max_workers=8) as pool:
            statuses = list(pool.map(_fetch, paths))
        assert all(code == 200 for code in statuses)
