"""Read-only MCP endpoint for session history."""

import json
import sys
from pathlib import Path

from memcanvas.domain.errors import InvalidReferenceError, MemCanvasError
from memcanvas.storage.project_repo import current_project, project, project_scope
from pydantic import ValidationError

from ..workspace import HarnessWorkspace
from .temporal_tools import TEMPORAL_TOOL_NAMES, call_temporal_tool, temporal_tool_definitions
from .thread_read import ThreadRead, thread_read

TOOL = "memharness_thread_read"


class HarnessMCPServer:
    def __init__(
        self,
        workspace: HarnessWorkspace,
        *,
        actor_id: str = "mcp_agent",
        workspace_dir: Path | None = None,
    ):
        self.workspace = workspace
        self.actor_id = actor_id
        self.workspace_dir = (
            Path(workspace_dir).expanduser().resolve()
            if workspace_dir is not None
            else Path(workspace.store.db_path).resolve().parent
        )

    @classmethod
    def from_workspace_dir(cls, workspace_dir: str | Path, *, actor_id: str = "mcp_agent"):
        directory = Path(workspace_dir).expanduser().resolve()
        return cls(
            HarnessWorkspace(directory / "memcanvas.db"),
            actor_id=actor_id,
            workspace_dir=directory,
        )

    def tool_definitions(self):
        schema = ThreadRead.model_json_schema()
        schema["properties"]["project_id"] = {"type": "string"}
        return [
            {
                "name": TOOL,
                "description": "Read a history item. Continue at next_text_offset until null.",
                "inputSchema": schema,
            },
            *temporal_tool_definitions(),
        ]

    def call_tool(self, name, arguments):
        if name in TEMPORAL_TOOL_NAMES:
            return call_temporal_tool(self.workspace_dir, name, arguments)
        if name != TOOL:
            raise InvalidReferenceError(f"Unknown tool: {name}")
        ws = self.workspace
        pid = arguments.get("project_id", current_project.get())
        with ws.scope.as_local_owner(self.actor_id), ws.store.transaction() as db:
            if pid is not None:
                if not isinstance(pid, str) or not pid:
                    raise InvalidReferenceError("Invalid project_id")
                project(db, pid)
            with project_scope(pid):
                return thread_read(ws, self.actor_id, arguments)

    def _tool_result(self, name, arguments):
        try:
            data = self.call_tool(name, arguments)
        except MemCanvasError as exc:
            data = exc.to_dict()
            failed = True
        except ValidationError as exc:
            data = {"message": str(exc)}
            failed = True
        else:
            failed = False
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        return {"content": [{"type": "text", "text": text}], "isError": failed}

    def handle_message(self, message):
        reply = {"jsonrpc": "2.0", "id": None}
        if not isinstance(message, dict) or not isinstance(message.get("method"), str):
            return {**reply, "error": {"code": -32600, "message": "Invalid request"}}
        if "id" not in message:
            return None
        reply["id"] = message["id"]
        method = message["method"]
        if method == "initialize":
            result = {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "memharness-mcp", "version": "0.8.0"},
            }
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": self.tool_definitions()}
        elif method == "tools/call":
            params = message.get("params")
            if (
                not isinstance(params, dict)
                or not isinstance(params.get("name"), str)
                or not isinstance(params.get("arguments", {}), dict)
            ):
                return {**reply, "error": {"code": -32602, "message": "Invalid params"}}
            try:
                result = self._tool_result(params["name"], params.get("arguments", {}))
            except Exception:
                return {**reply, "error": {"code": -32603, "message": "History read failed"}}
        else:
            return {**reply, "error": {"code": -32601, "message": f"Method not found: {method}"}}
        return {**reply, "result": result}

    def run_stdio(self, stdin=sys.stdin, stdout=sys.stdout):
        for line in stdin:
            if not line.strip():
                continue
            try:
                message = json.loads(line)
            except json.JSONDecodeError:
                err = {"code": -32700, "message": "Parse error"}
                reply = {"jsonrpc": "2.0", "id": None, "error": err}
            else:
                reply = self.handle_message(message)
            if reply is not None:
                print(json.dumps(reply, ensure_ascii=False), file=stdout, flush=True)
