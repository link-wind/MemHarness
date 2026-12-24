"""Dual-cursor event polling and local-write deduplication helpers."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any

from memcanvas.domain.models import EventRecord


def record_local_event(state: Any, event: EventRecord) -> None:
    """Publish contiguous in-process events and record local seqs so polls never re-bridge them."""
    if event.seq is not None:
        state._local_seqs.add(event.seq)
    if event.seq == state._last_synced_seq + 1:
        state._last_synced_seq += 1
        if state._last_bridged_seq == state._last_synced_seq - 1:
            state._last_bridged_seq = state._last_synced_seq
        state._local_seqs = {seq for seq in state._local_seqs if seq > state._last_bridged_seq}
        state.hub.publish_sync(event)


def poll_workspace_events(
    state: Any,
    limit: int,
    *,
    publish_ws: bool,
    bridge_fn: Callable[[Any, Sequence[EventRecord]], Any],
) -> list[EventRecord]:
    """Forward committed events to WS clients and bridge unbridged external writes."""
    if state._closed:
        return []
    since = (
        min(state._last_synced_seq, state._last_bridged_seq)
        if publish_ws
        else state._last_bridged_seq
    )
    events = state.workspace.store.list_events(since_seq=since, limit=limit)
    if not events:
        return []
    last_seq = events[-1].seq
    assert last_seq is not None
    if publish_ws:
        for event in events:
            if (event.seq or 0) > state._last_synced_seq:
                state.hub.publish_sync(event)
        state._last_synced_seq = max(state._last_synced_seq, last_seq)
    unbridged = [
        ev
        for ev in events
        if (ev.seq or 0) > state._last_bridged_seq and (ev.seq or 0) not in state._local_seqs
    ]
    if unbridged:
        bridge_fn(state.workspace, unbridged)
    state._last_bridged_seq = max(state._last_bridged_seq, last_seq)
    state._local_seqs = {seq for seq in state._local_seqs if seq > state._last_bridged_seq}
    return events
