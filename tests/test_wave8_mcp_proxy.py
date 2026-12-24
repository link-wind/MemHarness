"""Security and streaming tests for the ephemeral Codex MCP HTTP secret proxy."""

from __future__ import annotations

import http.client
import json
import socket
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

import pytest
from memcanvas_server.coding.host_mcp_http_proxy import McpHttpSecretProxy

SECRET = "Bearer super-secret-mcp-token-12345"


@contextmanager
def _mock_upstream(handler_cls):
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)


def test_post_jsonrpc_and_sse_streaming_with_secret_injection():
    captured: list[dict] = []
    release_second_event = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):  # noqa: A002
            return

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length) if length else b""
            captured.append(
                {
                    "method": "POST",
                    "path": self.path,
                    "auth": self.headers.get("Authorization"),
                    "custom": self.headers.get("X-Tenant"),
                    "connection": self.headers.get("Connection"),
                    "proxy_hdr": self.headers.get("Proxy-Authorization"),
                    "body": body,
                }
            )
            payload = json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"ok": True}}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            captured.append(
                {
                    "method": "GET",
                    "path": self.path,
                    "auth": self.headers.get("Authorization"),
                }
            )
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(b"data: first\n\n")
            self.wfile.flush()
            release_second_event.wait(timeout=3.0)
            self.wfile.write(b"data: second\n\n")
            self.wfile.flush()

    with _mock_upstream(Handler) as upstream, McpHttpSecretProxy() as proxy:
        proxy_url = proxy.register(
            f"http://127.0.0.1:{upstream.server_port}/mcp",
            {"Authorization": SECRET, "X-Tenant": "acme"},
        )
        parsed = urlsplit(proxy_url)

        conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
        try:
            conn.request(
                "POST",
                parsed.path,
                body=b'{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer spoofed",
                    "Proxy-Authorization": "Basic drop-me",
                    "Connection": "keep-alive",
                },
            )
            resp = conn.getresponse()
            assert resp.status == 200
            assert json.loads(resp.read())["result"] == {"ok": True}
        finally:
            conn.close()

        assert captured[0]["auth"] == SECRET
        assert captured[0]["custom"] == "acme"
        assert captured[0]["proxy_hdr"] is None
        assert captured[0]["path"] == "/mcp"

        # Verify SSE first event arrives BEFORE the second event is released (no full buffering).
        sse_conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
        try:
            sse_conn.request("GET", f"{parsed.path}/events")
            sse_resp = sse_conn.getresponse()
            assert sse_resp.status == 200
            start = time.monotonic()
            first = sse_resp.read1(1024)
            elapsed = time.monotonic() - start
            assert b"data: first\n\n" in first
            assert elapsed < 1.5
            release_second_event.set()
            rest = sse_resp.read()
            assert b"data: second\n\n" in rest
        finally:
            release_second_event.set()
            sse_conn.close()

        assert captured[1] == {"method": "GET", "path": "/mcp/events", "auth": SECRET}


def test_preserves_subpath_query_and_delete_method():
    seen: list[tuple[str, str, str | None]] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # noqa: A002
            return

        def _handle(self):
            seen.append((self.command, self.path, self.headers.get("Authorization")))
            self.send_response(204)
            self.end_headers()

        do_GET = _handle
        do_DELETE = _handle

    with _mock_upstream(Handler) as upstream, McpHttpSecretProxy() as proxy:
        proxy_url = proxy.register(
            f"http://127.0.0.1:{upstream.server_port}/base/mcp?tenant=1",
            {"Authorization": SECRET},
        )
        parsed = urlsplit(proxy_url)

        conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
        try:
            conn.request("DELETE", f"{parsed.path}/sessions/abc?force=true&k=v")
            resp = conn.getresponse()
            assert resp.status == 204
            assert resp.read() == b""
        finally:
            conn.close()

        conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
        try:
            # Protocol-relative-looking subpath must still hit the registered upstream only.
            conn.request("GET", f"{parsed.path}//evil.example/steal")
            resp = conn.getresponse()
            assert resp.status == 204
        finally:
            conn.close()

    assert seen[0] == ("DELETE", "/base/mcp/sessions/abc?tenant=1&force=true&k=v", SECRET)
    assert seen[1] == ("GET", "/base/mcp/evil.example/steal?tenant=1", SECRET)


def test_rejects_dns_rebinding_host_and_unknown_routes():
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # noqa: A002
            return

        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")

    with _mock_upstream(Handler) as upstream, McpHttpSecretProxy() as proxy:
        proxy_url = proxy.register(
            f"http://127.0.0.1:{upstream.server_port}/mcp",
            {"Authorization": SECRET},
        )
        parsed = urlsplit(proxy_url)

        # DNS-rebinding Host header must return 403.
        for bad_host in ("evil.example", f"evil.example:{parsed.port}", "127.0.0.1:1"):
            conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
            try:
                conn.putrequest("GET", parsed.path, skip_host=True)
                conn.putheader("Host", bad_host)
                conn.endheaders()
                resp = conn.getresponse()
                assert resp.status == 403
                assert SECRET.encode() not in resp.read()
            finally:
                conn.close()

        # Unknown route prefix must return 404.
        conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
        try:
            conn.request("GET", "/not-a-valid-route-token/mcp")
            resp = conn.getresponse()
            assert resp.status == 404
            assert SECRET.encode() not in resp.read()
        finally:
            conn.close()


def test_upstream_failure_returns_502_without_leaking_secret(caplog):
    # Reserve and immediately close a local port so upstream refuses connections.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        dead_port = probe.getsockname()[1]

    with McpHttpSecretProxy(upstream_timeout=2.0) as proxy:
        proxy_url = proxy.register(
            f"http://127.0.0.1:{dead_port}/mcp",
            {"Authorization": SECRET},
        )
        parsed = urlsplit(proxy_url)
        conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
        try:
            conn.request("POST", parsed.path, body=b"{}")
            resp = conn.getresponse()
            body = resp.read().decode()
            assert resp.status == 502
            assert body == "Bad Gateway"
            assert SECRET not in body
        finally:
            conn.close()

    assert SECRET not in caplog.text


def test_proxy_closes_socket_on_exit():
    with McpHttpSecretProxy() as proxy:
        port = proxy.port
        with socket.create_connection(("127.0.0.1", port), timeout=1.0):
            pass

    with pytest.raises(OSError):
        with socket.create_connection(("127.0.0.1", port), timeout=1.0):
            pass
