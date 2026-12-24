"""Ephemeral loopback HTTP proxy that injects secret MCP headers outside CLI env/argv."""

from __future__ import annotations

import http.client
import secrets
import threading
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

_HOP_BY_HOP_HEADERS = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
    }
)
_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "[::1]"})
_STREAM_CHUNK_SIZE = 8192


@dataclass(frozen=True)
class _UpstreamRoute:
    scheme: str
    hostname: str
    port: int
    path: str
    query: str
    headers: tuple[tuple[str, str], ...]


def _is_loopback_host(host_header: str, expected_port: int) -> bool:
    value = host_header.strip().lower()
    if not value:
        return False
    if value.startswith("["):
        host, sep, rest = value.partition("]")
        if not sep:
            return False
        hostname = host + "]"
        if rest:
            if not rest.startswith(":"):
                return False
            port_str = rest[1:]
        else:
            port_str = ""
    else:
        if value.count(":") > 1:
            return False
        hostname, sep, port_str = value.partition(":")
        if sep and not port_str:
            return False
    if hostname not in _LOOPBACK_HOSTS:
        return False
    return not port_str or port_str == str(expected_port)


def _connection_tokens(headers) -> set[str]:
    tokens: set[str] = set()
    for raw in headers.get_all("Connection") or ():
        for part in raw.split(","):
            token = part.strip().lower()
            if token:
                tokens.add(token)
    return tokens


def _is_stripped_header(name: str, dynamic_hop: set[str]) -> bool:
    lower = name.lower()
    return (
        lower == "host"
        or lower in _HOP_BY_HOP_HEADERS
        or lower in dynamic_hop
        or lower.startswith("proxy-")
    )


def _build_upstream_target(route: _UpstreamRoute, raw_path: str) -> str:
    parsed = urlsplit(raw_path)
    _, sep, subpath = parsed.path[1:].partition("/")
    subpath = subpath.lstrip("/")
    base = route.path.rstrip("/")
    if subpath:
        joined = f"{base}/{subpath}"
    elif sep:
        joined = f"{base}/"
    else:
        joined = route.path or "/"
    if not joined.startswith("/"):
        joined = "/" + joined
    elif joined.startswith("//"):
        joined = "/" + joined.lstrip("/")
    if route.query and parsed.query:
        query = f"{route.query}&{parsed.query}"
    else:
        query = route.query or parsed.query
    return f"{joined}?{query}" if query else joined


def _read_chunked_body(rfile) -> bytes:
    chunks: list[bytes] = []
    while True:
        size_line = rfile.readline()
        if not size_line:
            raise ValueError("Truncated chunked request body")
        size_token = size_line.split(b";", 1)[0].strip()
        size = int(size_token, 16)
        if size < 0:
            raise ValueError("Negative chunk size")
        if size == 0:
            while True:
                trailer = rfile.readline()
                if trailer in (b"", b"\r\n", b"\n"):
                    break
            break
        data = rfile.read(size)
        if len(data) != size:
            raise ValueError("Incomplete chunk data")
        chunks.append(data)
        if rfile.readline() not in (b"\r\n", b"\n"):
            raise ValueError("Missing chunk terminator")
    return b"".join(chunks)


def _read_request_body(handler: BaseHTTPRequestHandler) -> bytes | None:
    te_values = handler.headers.get_all("Transfer-Encoding") or ()
    if any("chunked" in v.lower() for v in te_values):
        return _read_chunked_body(handler.rfile)
    content_length = handler.headers.get("Content-Length")
    if content_length is None:
        return None
    length = int(content_length.strip())
    if length < 0:
        raise ValueError("Negative Content-Length")
    if length == 0:
        return b""
    return handler.rfile.read(length)


class _ProxyServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, server_address, handler_cls, upstream_timeout: float):
        self._lock = threading.Lock()
        self._routes: dict[str, _UpstreamRoute] = {}
        self.upstream_timeout = upstream_timeout
        super().__init__(server_address, handler_cls)

    def add_route(self, token: str, route: _UpstreamRoute) -> None:
        with self._lock:
            self._routes[token] = route

    def lookup_route(self, token: str) -> _UpstreamRoute | None:
        with self._lock:
            items = list(self._routes.items())
        matched: _UpstreamRoute | None = None
        for key, route in items:
            if secrets.compare_digest(key, token):
                matched = route
        return matched


class _ProxyHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server: _ProxyServer

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        # Never emit route tokens, paths, or header metadata to stderr.
        return

    def _send_error_body(self, status: int, reason: str, message: bytes) -> None:
        self.close_connection = True
        self.send_response_only(status, reason)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(message)))
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(message)
        self.wfile.flush()

    def _forward(self) -> None:
        self.close_connection = True
        host_headers = self.headers.get_all("Host") or []
        if len(host_headers) != 1 or not _is_loopback_host(
            host_headers[0], self.server.server_port
        ):
            self._send_error_body(403, "Forbidden", b"Forbidden")
            return

        parsed_path = urlsplit(self.path).path
        if not parsed_path.startswith("/"):
            self._send_error_body(404, "Not Found", b"Not Found")
            return
        token, _, _ = parsed_path[1:].partition("/")
        route = self.server.lookup_route(token) if token else None
        if route is None:
            self._send_error_body(404, "Not Found", b"Not Found")
            return

        try:
            body = _read_request_body(self)
        except (ValueError, OSError):
            self._send_error_body(400, "Bad Request", b"Bad Request")
            return

        dynamic_hop = _connection_tokens(self.headers)
        secret_names = {k.lower() for k, _ in route.headers}
        outgoing: dict[str, str] = {}
        for name, value in self.headers.items():
            lower = name.lower()
            if _is_stripped_header(name, dynamic_hop) or lower in secret_names:
                continue
            if lower == "content-length":
                continue
            outgoing[name] = value
        if body is not None:
            outgoing["Content-Length"] = str(len(body))
        for name, value in route.headers:
            outgoing[name] = value

        target = _build_upstream_target(route, self.path)
        conn_cls = (
            http.client.HTTPSConnection if route.scheme == "https" else http.client.HTTPConnection
        )
        conn: http.client.HTTPConnection | None = None
        headers_sent = False
        try:
            conn = conn_cls(route.hostname, route.port, timeout=self.server.upstream_timeout)
            conn.request(self.command, target, body=body, headers=outgoing)
            resp = conn.getresponse()
            headers_sent = self._relay_response(resp)
        except (OSError, http.client.HTTPException, ValueError):
            if not headers_sent:
                self._send_error_body(502, "Bad Gateway", b"Bad Gateway")
        finally:
            if conn is not None:
                conn.close()

    def _relay_response(self, resp: http.client.HTTPResponse) -> bool:
        upstream_hop = _connection_tokens(resp.headers)
        content_type = (resp.headers.get("Content-Type") or "").lower()
        is_sse = content_type.startswith("text/event-stream")
        no_body = self.command == "HEAD" or resp.status in (204, 304) or 100 <= resp.status < 200
        use_chunked = not no_body and (
            is_sse or resp.chunked or resp.headers.get("Content-Length") is None
        )

        self.send_response_only(resp.status, resp.reason)
        for name, value in resp.headers.items():
            lower = name.lower()
            if _is_stripped_header(name, upstream_hop):
                continue
            if use_chunked and lower == "content-length":
                continue
            self.send_header(name, value)
        if use_chunked:
            self.send_header("Transfer-Encoding", "chunked")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.flush()

        if no_body:
            return True

        try:
            while True:
                chunk = resp.read1(_STREAM_CHUNK_SIZE)
                if not chunk:
                    break
                if use_chunked:
                    self.wfile.write(f"{len(chunk):x}\r\n".encode("ascii"))
                    self.wfile.write(chunk)
                    self.wfile.write(b"\r\n")
                else:
                    self.wfile.write(chunk)
                self.wfile.flush()
            if use_chunked:
                self.wfile.write(b"0\r\n\r\n")
                self.wfile.flush()
        except OSError:
            pass
        return True

    do_GET = _forward
    do_POST = _forward
    do_PUT = _forward
    do_PATCH = _forward
    do_DELETE = _forward
    do_OPTIONS = _forward
    do_HEAD = _forward


class McpHttpSecretProxy:
    """Context-managed localhost proxy injecting secret headers for HTTP/HTTPS MCP servers."""

    def __init__(self, upstream_timeout: float = 300.0) -> None:
        self._upstream_timeout = upstream_timeout
        self._server: _ProxyServer | None = None
        self._thread: threading.Thread | None = None

    @property
    def port(self) -> int:
        if self._server is None:
            raise RuntimeError("McpHttpSecretProxy is not running")
        return self._server.server_port

    def __enter__(self) -> McpHttpSecretProxy:
        server = _ProxyServer(("127.0.0.1", 0), _ProxyHandler, self._upstream_timeout)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self._server = server
        self._thread = thread
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        server, thread = self._server, self._thread
        self._server = None
        self._thread = None
        if server is not None:
            server.shutdown()
            server.server_close()
        if thread is not None:
            thread.join(timeout=2.0)

    def register(self, upstream_url: str, headers: dict[str, str]) -> str:
        """Register an upstream MCP server URL and return its ephemeral loopback proxy URL."""
        if self._server is None:
            raise RuntimeError("McpHttpSecretProxy is not running")
        parsed = urlsplit(upstream_url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            raise ValueError("Upstream MCP URL must use http or https with a valid hostname")
        port = parsed.port if parsed.port is not None else (443 if parsed.scheme == "https" else 80)
        route = _UpstreamRoute(
            scheme=parsed.scheme,
            hostname=parsed.hostname,
            port=port,
            path=parsed.path,
            query=parsed.query,
            headers=tuple((str(k), str(v)) for k, v in headers.items()),
        )
        token = secrets.token_urlsafe(24)
        self._server.add_route(token, route)
        return f"http://127.0.0.1:{self._server.server_port}/{token}"
