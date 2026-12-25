"""Exercise registry persistence, CLI handshakes, secret boundaries and scoped delivery."""

import json
import os
import stat
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest
from memcanvas_server.coding.catalog.probes.claude import _ARGS
from memcanvas_server.coding.dialects.claude import ClaudeCodeAdapter
from memcanvas_server.coding.host_mcp import resolve_session_host_mcp
from memcanvas_server.coding.host_mcp_tracker import HostMcpTracker
from memcanvas_server.coding.host_mcp_wire import launch_config
from memcanvas_server.coding.own_mcp_config import own_mcp_server_names
from test_codex_app_server import desk as desk
from test_codex_app_server import launch, wait
from test_local_cli_agents import install

API = "/api/mcp-servers"
SECRET = "private-test-key=="
STDIO = dict(
    name="docs-mcp",
    transport="stdio",
    command="docs",
    args=["--stdio"],
    env={"TOKEN": SECRET, "KEEP": "keep-private"},
)
HTTP = dict(
    name="docs.http",
    transport="http",
    url="https://example.test/mcp",
    headers={"Authorization": SECRET},
)


@pytest.fixture(autouse=True)
def registry(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.delenv("CODEX_HOME", raising=False)
    path = tmp_path / "private/mcp_servers.json"
    monkeypatch.setenv("MEMCANVAS_MCP_REGISTRY_PATH", str(path))
    return path


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content if isinstance(content, str) else json.dumps(content))


def servers(name):
    return {"mcpServers": {name: {}}}


def test_own_names(tmp_path, monkeypatch):
    cwd = tmp_path / "project"
    cwd.mkdir()
    monkeypatch.chdir(tmp_path)

    def read(agent, **env):
        return own_mcp_server_names(agent, "project", home=tmp_path, env=env)

    assert not any(read(a) for a in ["codex", "claude", "agy", "gemini", "custom", "dsh"])
    write(tmp_path / ".codex/config.toml", '[mcp_servers."docs.mcp"]')
    write(tmp_path / "alternate/config.toml", "[mcp_servers.alt]")
    write(cwd / ".codex/config.toml", "[mcp_servers.local]")
    assert read("codex") == {"docs.mcp", "local"}
    assert read("codex", CODEX_HOME=str(tmp_path / "alternate")) == {"alt", "local"}
    write(
        tmp_path / ".claude.json",
        {
            **servers("global"),
            "projects": {
                str(cwd.resolve()): servers("absolute"),
                "project": servers("relative"),
                "other": servers("other"),
            },
        },
    )
    write(cwd / ".mcp.json", servers("repo"))
    write(tmp_path / ".claude/settings.json", servers("settings"))
    assert read("claude") == {"global", "absolute", "relative", "repo", "settings"}
    write(tmp_path / ".gemini/settings.json", servers("gemini"))
    write(tmp_path / ".gemini/antigravity-cli/settings.json", servers("agy"))
    write(cwd / ".gemini/settings.json", servers("common"))
    for agent in ["agy", "gemini"]:
        assert read(agent) == {agent, "common"}
    write(tmp_path / ".codex/config.toml", "not-toml")
    write(tmp_path / ".claude.json", {"projects": ["bad"], "mcpServers": "bad"})
    write(cwd / ".mcp.json", "{")
    write(cwd / ".gemini/settings.json", [])
    assert read("codex") == {"local"}
    assert read("claude") == {"settings"}
    assert read("gemini") == {"gemini"}
    assert not read("custom") and not read("dsh")


@pytest.mark.parametrize("frozen", [False, True])
@pytest.mark.parametrize("name", ["memcanvas", "memharness"])
def test_builtin_and_stdio(tmp_path, monkeypatch, frozen, name):
    ws = tmp_path / "workspace"
    monkeypatch.setattr(sys, "frozen", frozen, raising=False)
    mcp = resolve_session_host_mcp("codex", ws, tmp_path).deliverable[name]
    flag, module = ("--mcp", "memcanvas_mcp.cli") if name == "memcanvas" else (
        "--harness-mcp", "memcanvas_server.harness.mcp_server.cli"
    )
    prefix = [flag] if frozen else ["-m", module]
    profile = ["--profile", "slim"] if name == "memcanvas" else []
    assert mcp["command"] == sys.executable
    assert mcp["args"] == [*prefix, "--workspace-dir", str(ws), *profile]
    args = ["-m", "memcanvas_server.main"] if frozen else []
    response = subprocess.run(
        [sys.executable, *args, *mcp["args"]],
        cwd=tmp_path,
        capture_output=True,
        check=True,
        text=True,
        timeout=10,
        input='{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n',
    )
    tools = json.loads(response.stdout)["result"]["tools"]
    names = {tool["name"] for tool in tools}
    if name == "memcanvas":
        assert len(names) == 5 and "memcanvas_compile" in names
    else:
        assert names == {
            "memharness_thread_read",
            "memory_search",
            "memory_remember",
            "memory_timeline",
            "memory_namespaces",
            "memory_conflicts",
            "memory_forget",
        }
    assert (ws / "memcanvas.db").is_file()


def test_registry_crud(desk, registry, tmp_path, caplog):
    client, _ = desk
    assert client.get(API).json()["builtin_memcanvas_enabled"] and not registry.exists()
    for invalid in [
        {**STDIO, "name": "../x"},
        {**STDIO, "name": "memcanvas"},
        {**STDIO, "name": "memharness"},
        {**STDIO, "command": " "},
        {**HTTP, "url": "https://"},
        {**HTTP, "url": "file:///private"},
        {**HTTP, "headers": {"auth": [SECRET]}},
        {**STDIO, "enabled": "false"},
    ]:
        response = client.post(API, json=invalid)
        assert response.status_code == 422 and SECRET not in response.text
    for server in [STDIO, HTTP]:
        response = client.post(API, json=server)
        assert response.is_success and SECRET not in response.text
        assert client.post(API, json=server).status_code == 409
    if os.name == "posix":
        assert stat.S_IMODE(registry.stat().st_mode) == 0o600
    assert client.delete(API + "/memcanvas").status_code == 409
    assert client.patch(API + "/docs-mcp", json={"command": ""}).status_code == 422
    write(tmp_path / "repo/.mcp.json", servers("docs-mcp"))
    response = client.get(API)
    assert SECRET not in response.text and "keep-private" not in response.text
    assert response.json()["shadowed_by_agent"]["claude"] == ["docs-mcp"]
    local, remote = response.json()["servers"]
    assert "env" not in local and local["env_keys"] == ["KEEP", "TOKEN"]
    assert "headers" not in remote and remote["header_keys"] == ["Authorization"]
    patch = {"env": {"ADDED": "new-private"}, "remove_env_keys": ["KEEP"]}
    assert SECRET not in client.patch(API + "/docs-mcp", json=patch).text
    client.patch(API + "/docs.http", json={"headers": {"Next": "new-private"}}).raise_for_status()
    client.put(API + "/builtin/memcanvas", json={"enabled": False}).raise_for_status()
    resolved = resolve_session_host_mcp("codex", tmp_path, tmp_path)
    assert "memharness" not in resolved.deliverable
    assert "memcanvas" not in resolved.deliverable and SECRET not in repr(resolved)
    assert resolved.deliverable["docs-mcp"]["env"] == {"TOKEN": SECRET, "ADDED": "new-private"}
    assert resolved.deliverable["docs.http"]["headers"] == {
        "Authorization": SECRET,
        "Next": "new-private",
    }
    client.patch(API + "/docs.http", json={"remove_header_keys": ["Next"]}).raise_for_status()
    assert client.get(API).json()["servers"][1]["header_keys"] == ["Authorization"]
    assert client.delete(API + "/docs-mcp").is_success
    assert client.delete(API + "/docs.http").json()["servers"] == []
    assert SECRET not in caplog.text and "new-private" not in caplog.text


def test_scoped_change_and_resume(desk, tmp_path, monkeypatch):
    client, base = desk
    state = client.app.state.memcanvas
    client.post(API, json=STDIO).raise_for_status()

    def turn(**kwargs):
        run = wait(client, launch(desk, "basic", **kwargs))
        assert run["status"] == "completed", run
        return run

    def status(sid):
        return client.get(f"/api/agent/sessions/{sid}/mcp-status").json()

    first = turn()["session_id"]
    assert set(status(first)["delivered"]) == {"memcanvas", "memharness", "docs-mcp"}
    write(tmp_path / "repo/.codex/config.toml", "[mcp_servers.docs-mcp]")
    second = turn()["session_id"]
    assert status(second)["shadowed"] == ["docs-mcp"]
    cid = base.rsplit("/", 1)[1]
    for agent in ["dsh", "custom"]:
        state.run_manager.host_mcp.record(
            agent, cid, resolve_session_host_mcp(agent, tmp_path, tmp_path)
        )
        assert status(agent)["ignored"] and not status(agent)["delivered"]
    events = []
    monkeypatch.setattr(state.hub, "publish_raw", events.append)
    result = client.patch(API + "/docs-mcp", json={"command": "new-docs"}).json()
    assert result["affected_session_ids"] == [first]
    assert events[-1]["event_type"] == "mcp.updated" and events[-1]["canvas_id"] == cid
    assert events[-1]["payload"] == dict(
        server="docs-mcp", action="changed", affected_session_ids=[first]
    )
    assert status(first)["changed_since_launch"] == {"docs-mcp": "changed"}
    assert client.delete(API + "/docs-mcp").json()["affected_session_ids"] == [first]
    assert status(first)["changed_since_launch"] == {"docs-mcp": "removed"}
    assert all(not status(s)["changed_since_launch"] for s in [second, "custom", "dsh"])
    rows = state.workspace.harness_store._conn.execute(
        "SELECT session_id FROM session_ride_along WHERE kind='mcp_changed'"
    )
    assert [row[0] for row in rows] == [first]
    assert turn(session_id=first)["config"]["ride_along"][0]["kind"] == "mcp_changed"
    assert not status(first)["changed_since_launch"]
    result = client.put(API + "/builtin/memcanvas", json={"enabled": False}).json()
    assert set(result["affected_session_ids"]) == {first, second}


def test_lru(tmp_path):
    resolved = resolve_session_host_mcp("claude", tmp_path, tmp_path)
    tracker = HostMcpTracker()
    for i in range(2000):
        tracker.record(str(i), "canvas", resolved)
    tracker.status("0")
    tracker.record("new", "canvas", resolved)
    assert tracker.status("0").delivered and not tracker.status("1").delivered


def test_claude_both_modes_and_purity(desk, tmp_path, monkeypatch):
    client, _ = desk
    client.post(API, json=STDIO).raise_for_status()
    client.post(API, json=HTTP).raise_for_status()
    log = tmp_path / "claude-file"
    install(
        tmp_path,
        monkeypatch,
        "claude",
        f"""
from pathlib import Path
import stat
assert "--strict-mcp-config" not in sys.argv
path = Path(sys.argv[sys.argv.index("--mcp-config")+1])
assert stat.S_IMODE(path.stat().st_mode) == 0o600
servers = json.loads(path.read_text())["mcpServers"]
assert servers["docs-mcp"]["env"]["TOKEN"] == {SECRET!r}
assert servers["docs.http"]["type"] == "http"
assert "memcanvas" in servers
with open({str(log)!r}, "a") as f: print(path, file=f)
if "--input-format" in sys.argv:
    sys.exit(0)
sys.stdin.read()
print({SECRET!r}, file=sys.stderr)
print(json.dumps(dict(type="result", result="done", session_id="native")))
""",
    )
    run = wait(client, launch(desk, "sonnet", coding_agent="claude"))
    assert run["status"] == "completed" and SECRET not in json.dumps(run), run
    files = log.read_text().splitlines()
    assert len(files) == 2 and all(not Path(f).parent.exists() for f in files)
    for args in (_ARGS, ClaudeCodeAdapter().planner_args(None)):
        assert "--strict-mcp-config" in args
        assert args[args.index("--mcp-config") + 1] == '{"mcpServers":{}}'


def test_codex_exec_private_config(desk, tmp_path):
    import socket
    import threading
    import urllib.request
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from urllib.parse import urlsplit

    seen: list[tuple[str, str | None]] = []

    class MockMcpHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):  # noqa: A002
            return

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            if length:
                self.rfile.read(length)
            seen.append((self.path, self.headers.get("Authorization")))
            payload = b'{"jsonrpc":"2.0","id":1,"result":{}}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    upstream = ThreadingHTTPServer(("127.0.0.1", 0), MockMcpHandler)
    thread = threading.Thread(target=upstream.serve_forever, daemon=True)
    thread.start()
    try:
        client, _ = desk
        local_http = {**HTTP, "url": f"http://127.0.0.1:{upstream.server_port}/mcp"}
        for server in [
            local_http,
            {
                **STDIO,
                "command": sys.executable,
                "args": ["-c", "import os; print(os.environ['TOKEN'])"],
            },
        ]:
            client.post(API, json=server).raise_for_status()
        resolved = resolve_session_host_mcp("codex", tmp_path, tmp_path)
        argv = ["codex", "exec", "-c", "model_reasoning_effort=high", "resume", "native", "-"]
        with launch_config("codex", "stream-json", argv, resolved) as (cmd, environment):
            assert SECRET not in str(cmd) and SECRET not in str(environment)
            assert cmd.index("resume") == 6
            servers = tomllib.loads(cmd[5])["mcp_servers"]
            proxy_url = servers["docs.http"]["url"]
            assert proxy_url.startswith("http://127.0.0.1:")
            assert "env_http_headers" not in servers["docs.http"]

            req = urllib.request.Request(
                proxy_url,
                data=b'{"jsonrpc":"2.0","id":1,"method":"ping"}',
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                assert resp.status == 200
                assert json.loads(resp.read()) == {"jsonrpc": "2.0", "id": 1, "result": {}}
            assert seen == [("/mcp", SECRET)]

            docs = servers["docs-mcp"]
            config_path = Path(docs["args"][-1])
            assert stat.S_IMODE(config_path.stat().st_mode) == 0o600
            assert (
                subprocess.check_output(
                    [docs["command"], *docs["args"]],
                    text=True,
                    timeout=10,
                ).strip()
                == SECRET
            )
        assert not config_path.exists()
        parsed_proxy = urlsplit(proxy_url)
        with pytest.raises(OSError):
            with socket.create_connection(
                (parsed_proxy.hostname, parsed_proxy.port), timeout=1.0
            ):
                pass
    finally:
        upstream.shutdown()
        upstream.server_close()
        thread.join(timeout=2.0)


def test_codex_fallback(desk, tmp_path, monkeypatch):
    client, _ = desk
    client.post(API, json=STDIO).raise_for_status()
    cli = Path("apps/desktop/e2e/fixtures/codex_cli.py").resolve()
    body = cli.read_text().replace(
        'params = request["params"]',
        f"""
params = request["params"]
assert params["config"]["mcp_servers"]["docs-mcp"]["env"]["TOKEN"] == {SECRET!r}
send(id=request["id"],error={{"code":-32602,"message":"invalid mcp_servers schema"}})
retry = receive()
assert retry["method"] == request["method"]
request = retry
params = request["params"]
assert "mcp_servers" not in params["config"]
""",
    )
    install(tmp_path, monkeypatch, "codex", f"sys.path.insert(0, {str(cli.parent)!r})\n" + body)
    sid = None
    for _ in range(2):
        run = wait(client, launch(desk, "basic", session_id=sid))
        assert run["status"] == "completed" and SECRET not in json.dumps(run), run
        sid = run["session_id"]
        data = client.get(f"/api/agent/sessions/{sid}/mcp-status").json()
        assert data["ignored"] and not data["delivered"]
    assert client.delete(API + "/docs-mcp").json()["affected_session_ids"] == []


@pytest.mark.parametrize("agent", ["agy", "gemini"])
def test_acp_new_and_load(agent, desk, tmp_path, monkeypatch):
    client, _ = desk
    client.post(API, json=STDIO).raise_for_status()
    client.post(API, json=HTTP).raise_for_status()
    log = tmp_path / "acp-methods"
    install(
        tmp_path,
        monkeypatch,
        agent,
        f"""
def reply(req, result):
    print(json.dumps(dict(jsonrpc="2.0", id=req["id"], result=result)), flush=True)
reply(json.loads(input()), dict(protocolVersion=1))
req = json.loads(input())
with open({str(log)!r}, "a") as f: print(req["method"], file=f)
servers = {{s["name"]: s for s in req["params"]["mcpServers"]}}
assert servers["docs-mcp"] == dict(name="docs-mcp", command="docs", args=["--stdio"],
    env=[dict(name="TOKEN", value={SECRET!r}),dict(name="KEEP", value="keep-private")])
assert servers["docs.http"] == dict(type="http", name="docs.http", url="https://example.test/mcp",
    headers=[dict(name="Authorization",value={SECRET!r})])
assert "memcanvas" in servers
reply(req, dict(sessionId="native"))
req = json.loads(input())
assert req["method"] == "session/prompt"
reply(req, dict(stopReason="end_turn"))
""",
    )
    sid = None
    for _ in range(2):
        run = wait(client, launch(desk, None, session_id=sid, coding_agent=agent, transport="acp"))
        assert run["status"] == "completed", run
        sid = run["session_id"]
        data = client.get(f"/api/agent/sessions/{sid}/mcp-status").json()
        assert set(data["delivered"]) == {"docs-mcp", "docs.http", "memcanvas", "memharness"}
    assert log.read_text().splitlines() == ["session/new", "session/load"]


@pytest.mark.parametrize("own", ["memcanvas", "memharness"])
def test_builtin_names_shadow_independently(tmp_path, monkeypatch, own):
    from memcanvas_server.coding.host_mcp import Registry

    monkeypatch.setenv("HOME", str(tmp_path))
    write(tmp_path / ".codex/config.toml", f"[mcp_servers.{own}]")
    result = resolve_session_host_mcp("codex", tmp_path / "workspace", tmp_path)
    assert result.shadowed == [own]
    assert set(result.deliverable) == {"memcanvas", "memharness"} - {own}
    assert Registry().public_view(tmp_path)["shadowed_by_agent"]["codex"] == [own]
