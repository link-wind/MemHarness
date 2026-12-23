"""Bridge committed memory.db events from external processes into harness.db ride-along queues."""

from __future__ import annotations

from collections.abc import Sequence

from memcanvas.domain.models import EventRecord

from memcanvas_server.coding.ride_along import enqueue_ride_along

_BRIDGED_MEMORY_EVENTS = frozenset(
    {
        "canvas.node_upserted",
        "canvas.snapshot_committed",
        "capsule.packed",
        "capsule.imported",
        "memory.proposal_accepted",
    }
)


def bridge_external_memory_events(ws, events: Sequence[EventRecord]) -> int:
    """Enqueue bounded ride-along notices in harness.db for external memory.db mutations."""
    relevant = [
        ev for ev in events if ev.canvas_id and ev.event_type in _BRIDGED_MEMORY_EVENTS
    ]
    if not relevant:
        return 0
    enqueued = 0
    with ws.harness_store.transaction() as db:
        for ev in relevant:
            payload = ev.payload or {}
            title = str(payload.get("title") or payload.get("node_id") or "").strip()
            summary = (
                f"外部工具更新了项目记忆：{title}"
                if title
                else f"外部工具更新了项目记忆（{ev.event_type}）"
            )
            meta = {"event_type": ev.event_type, "source_seq": ev.seq}
            if payload.get("node_id"):
                meta["node_id"] = payload["node_id"]
            enqueued += enqueue_ride_along(
                db, ev.canvas_id, "memory_updated", summary, payload=meta
            )
    return enqueued
