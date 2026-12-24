"""Thread-safe scheduling of coding run coroutines onto the server event loop."""

from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Coroutine
from typing import Any

_LOGGER = logging.getLogger(__name__)


def _abort_launch(runtime: Any, ws: Any, run_id: str, reason: str) -> None:
    with runtime._active_lock:
        runtime._active.pop(run_id, None)
    try:
        with ws.harness_store.transaction():
            ws.runs.update_run(run_id, status="failed", terminated_reason=reason)
    except Exception:
        _LOGGER.warning("Could not mark failed launch %s", run_id, exc_info=True)


def schedule_run_task(
    runtime: Any,
    state: Any,
    ws: Any,
    active: Any,
    run_id: str,
    task: Coroutine[Any, Any, None],
    *,
    timeout: float = 5.0,
) -> None:
    """Schedule ``task`` on the running loop or safely marshal it to ``state.hub._loop``."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        loop = state.hub._loop
        if loop is None or loop.is_closed():
            task.close()
            _abort_launch(runtime, ws, run_id, "server_loop_unavailable")
            raise RuntimeError("Server event loop is unavailable") from None
        scheduled = threading.Event()
        lock = threading.Lock()
        box: dict[str, Any] = {"cancelled": False, "error": None}

        def _spawn() -> None:
            with lock:
                if box["cancelled"] or loop.is_closed():
                    box["error"] = "cancelled" if box["cancelled"] else "loop_closed"
                    task.close()
                else:
                    active.task = loop.create_task(task, name=f"memcanvas-coding-{run_id}")
            scheduled.set()

        try:
            loop.call_soon_threadsafe(_spawn)
        except RuntimeError:
            task.close()
            _abort_launch(runtime, ws, run_id, "server_loop_unavailable")
            raise RuntimeError("Server event loop is unavailable") from None
        if not scheduled.wait(timeout=timeout):
            with lock:
                if active.task is None:
                    box["cancelled"] = True
                    aborted = True
                else:
                    aborted = False
            if aborted:
                _abort_launch(runtime, ws, run_id, "schedule_timeout")
                raise RuntimeError("Timed out scheduling coding run on server event loop") from None
            return
        if box["error"]:
            _abort_launch(runtime, ws, run_id, f"schedule_{box['error']}")
            raise RuntimeError("Server event loop is unavailable") from None
    else:
        active.task = asyncio.create_task(task, name=f"memcanvas-coding-{run_id}")
