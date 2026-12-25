"""Project-level Verify Gate API: configure and run verification commands inside repo or worktree."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import signal
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from memcanvas.engine.artifacts import load_workspace_repo_root
from pydantic import BaseModel, Field, field_validator

from memcanvas_server.state import ServerState

_CONFIG_FILE = "verify_gate.json"
_DEFAULT_TIMEOUT = 120
_MIN_TIMEOUT, _MAX_TIMEOUT = 5, 600
_MAX_CMD, _MAX_OUT = 500, 8000


class VerifyConfigOut(BaseModel):
    command: str
    timeout_seconds: int
    repo_bound: bool
    suggested_command: str


class VerifyConfigUpdateRequest(BaseModel):
    command: str = Field(default="", max_length=_MAX_CMD)
    timeout_seconds: int = Field(default=_DEFAULT_TIMEOUT, ge=_MIN_TIMEOUT, le=_MAX_TIMEOUT)

    @field_validator("command", mode="before")
    @classmethod
    def _strip(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class VerifyRunRequest(BaseModel):
    command: str | None = Field(default=None, max_length=_MAX_CMD)
    checkout_id: str | None = None
    timeout_seconds: int | None = Field(default=None, ge=_MIN_TIMEOUT, le=_MAX_TIMEOUT)

    @field_validator("command", mode="before")
    @classmethod
    def _strip(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class VerifyRunOut(BaseModel):
    passed: bool
    exit_code: int
    timed_out: bool
    duration_ms: int
    command: str
    cwd: str
    output_tail: str


def _detect_suggested_command(repo_root: Path | None) -> str:
    if repo_root is None or not repo_root.is_dir():
        return ""
    if (repo_root / "pyproject.toml").is_file():
        return "uv run pytest"
    package_json = repo_root / "package.json"
    if package_json.is_file():
        with contextlib.suppress(OSError, json.JSONDecodeError):
            data = json.loads(package_json.read_text(encoding="utf-8"))
            scripts = data.get("scripts") if isinstance(data, dict) else None
            test_cmd = scripts.get("test") if isinstance(scripts, dict) else None
            if isinstance(test_cmd, str) and test_cmd.strip():
                return "npm test"
    return "cargo test" if (repo_root / "Cargo.toml").is_file() else ""


def _read_config_file(directory: Path) -> tuple[str, int]:
    path = directory / _CONFIG_FILE
    if not path.is_file():
        return "", _DEFAULT_TIMEOUT
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return "", _DEFAULT_TIMEOUT
    if not isinstance(raw, dict):
        return "", _DEFAULT_TIMEOUT
    cmd, timeout = raw.get("command"), raw.get("timeout_seconds")
    safe_cmd = cmd.strip()[:_MAX_CMD] if isinstance(cmd, str) else ""
    valid_to = (
        isinstance(timeout, int)
        and not isinstance(timeout, bool)
        and _MIN_TIMEOUT <= timeout <= _MAX_TIMEOUT
    )
    return safe_cmd, timeout if valid_to else _DEFAULT_TIMEOUT


def _write_config_file(directory: Path, command: str, timeout_seconds: int) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / _CONFIG_FILE
    body = {"command": command, "timeout_seconds": timeout_seconds}
    payload = json.dumps(body, ensure_ascii=False, indent=2) + "\n"
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", dir=directory, prefix=".verify_gate.", suffix=".tmp", delete=False
        ) as handle:
            tmp_path = Path(handle.name)
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, target)
    except BaseException:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise


def _build_config_out(directory: Path) -> VerifyConfigOut:
    command, timeout_seconds = _read_config_file(directory)
    repo_root = load_workspace_repo_root(directory)
    repo_bound = repo_root is not None and repo_root.is_dir()
    suggested = "" if command else _detect_suggested_command(repo_root)
    return VerifyConfigOut(
        command=command,
        timeout_seconds=timeout_seconds,
        repo_bound=repo_bound,
        suggested_command=suggested,
    )


def _kill_process_group(proc: asyncio.subprocess.Process) -> None:
    if proc.returncode is not None:
        return
    if os.name == "nt":
        with contextlib.suppress(ProcessLookupError, OSError):
            proc.kill()
        return
    with contextlib.suppress(ProcessLookupError, PermissionError, OSError):
        os.killpg(proc.pid, signal.SIGKILL)


async def _drain_stream(
    stream: asyncio.StreamReader | None, buffer: bytearray, max_bytes: int
) -> None:
    if stream is None:
        return
    while True:
        chunk = await stream.read(4096)
        if not chunk:
            break
        buffer.extend(chunk)
        if len(buffer) > max_bytes:
            del buffer[:-max_bytes]


async def _run_command(command: str, cwd: Path, timeout_seconds: int) -> VerifyRunOut:
    started = time.monotonic()
    kwargs: dict[str, Any] = {
        "cwd": str(cwd),
        "stdout": asyncio.subprocess.PIPE,
        "stderr": asyncio.subprocess.STDOUT,
    }
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    else:
        kwargs["start_new_session"] = True

    proc = await asyncio.create_subprocess_shell(command, **kwargs)
    buffer = bytearray()
    reader = asyncio.create_task(_drain_stream(proc.stdout, buffer, _MAX_OUT * 4))
    timed_out = False
    try:
        await asyncio.wait_for(asyncio.gather(reader, proc.wait()), timeout=timeout_seconds)
    except TimeoutError:
        timed_out = True
        _kill_process_group(proc)
        with contextlib.suppress(TimeoutError, OSError):
            await asyncio.wait_for(proc.wait(), timeout=2.0)
        reader.cancel()
        with contextlib.suppress(asyncio.CancelledError, TimeoutError, OSError):
            await asyncio.wait_for(reader, timeout=0.5)
    except BaseException:
        _kill_process_group(proc)
        reader.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await asyncio.wait_for(proc.wait(), timeout=2.0)
        raise

    duration_ms = max(0, int((time.monotonic() - started) * 1000))
    exit_code = proc.returncode if proc.returncode is not None else -1
    output_tail = bytes(buffer).decode("utf-8", errors="replace")[-_MAX_OUT:]
    return VerifyRunOut(
        passed=(not timed_out) and exit_code == 0,
        exit_code=exit_code,
        timed_out=timed_out,
        duration_ms=duration_ms,
        command=command,
        cwd=str(cwd),
        output_tail=output_tail,
    )


def _resolve_run_target(state: ServerState, req: VerifyRunRequest) -> tuple[str, Path, int]:
    with state.repo_workspace() as (ws, directory):
        saved_command, saved_timeout = _read_config_file(directory)
        command = req.command if req.command is not None else saved_command
        if not command:
            raise HTTPException(status_code=400, detail="Verify command is blank.")
        timeout_seconds = req.timeout_seconds if req.timeout_seconds is not None else saved_timeout
        repo_root = load_workspace_repo_root(directory)
        if req.checkout_id:
            record = ws.runs.get_checkout(
                req.checkout_id, repo_root=str(repo_root) if repo_root is not None else ""
            )
            ws.scope.require("human", record.canvas_id, "read")
            worktree_path = Path(record.worktree_path)
            if not worktree_path.is_dir():
                detail = "Managed checkout worktree directory is missing."
                raise HTTPException(status_code=404, detail=detail)
            return command, worktree_path.resolve(), timeout_seconds
        if repo_root is None or not repo_root.is_dir():
            raise HTTPException(status_code=400, detail="No repository bound.")
        return command, repo_root.resolve(), timeout_seconds


def router(state: ServerState, workspace_change_lock: asyncio.Lock) -> APIRouter:
    api = APIRouter(prefix="/api/verify", tags=["verify-gate"])

    def _get_config() -> VerifyConfigOut:
        with state.repo_workspace() as (_ws, directory):
            return _build_config_out(directory)

    def _put_config(req: VerifyConfigUpdateRequest) -> VerifyConfigOut:
        with state.repo_workspace() as (_ws, directory):
            _write_config_file(directory, req.command, req.timeout_seconds)
            return _build_config_out(directory)

    @api.get("/config", response_model=VerifyConfigOut)
    async def get_verify_config() -> VerifyConfigOut:
        return await asyncio.to_thread(_get_config)

    @api.put("/config", response_model=VerifyConfigOut)
    async def put_verify_config(req: VerifyConfigUpdateRequest) -> VerifyConfigOut:
        async with workspace_change_lock:
            return await asyncio.to_thread(_put_config, req)

    @api.post("/run", response_model=VerifyRunOut)
    async def post_verify_run(req: VerifyRunRequest | None = None) -> VerifyRunOut:
        command, cwd, timeout_seconds = await asyncio.to_thread(
            _resolve_run_target, state, req or VerifyRunRequest()
        )
        return await _run_command(command, cwd, timeout_seconds)

    return api
