"""HTTP and session notification adapters for memory governance."""

from contextlib import contextmanager
from functools import partial

from fastapi import HTTPException
from memcanvas.domain.errors import ConflictError, InvalidReferenceError, NotFoundError
from memcanvas.engine import memory_ops as core
from memcanvas.engine.hooks import MemoryChangeEvent

from .ride_along import enqueue_ride_along, remove_pending_memory, undo_tidy_notifications

memory_snapshot = core.memory_snapshot
validate_tidy_ops = core.validate_tidy_ops
is_protected = core.is_protected
propose_deterministic_tidy_ops = core.propose_deterministic_tidy_ops


@contextmanager
def http_errors():
    try:
        yield
    except ConflictError as exc:
        raise HTTPException(409, exc.message) from exc
    except NotFoundError as exc:
        raise HTTPException(404, exc.message) from exc
    except InvalidReferenceError as exc:
        raise HTTPException(422, exc.message) from exc


def notify(db, event: MemoryChangeEvent):
    enqueue_ride_along(db, event.canvas_id, "memory_updated", event.summary, payload=event.payload)


def apply_tidy_ops(ws, ws_dir, cid, ops=None, *, expected_rev=None, owner_names=()):
    with http_errors(), ws.dual_transaction() as (_, db):
        return core.apply_tidy_ops(
            ws, ws_dir, cid, ops, expected_rev=expected_rev, owner_names=owner_names,
            on_change=partial(notify, db), on_archive=partial(remove_pending_memory, db),
        )


def undo_tidy_run(ws, cid, run_id):
    with http_errors(), ws.dual_transaction() as (_, db):
        return core.undo_tidy_run(
            ws, cid, run_id, on_undo=partial(undo_tidy_notifications, db)
        )
