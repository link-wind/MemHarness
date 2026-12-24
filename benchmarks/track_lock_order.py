"""Track 1: dual-DB AB-BA lock ordering evolution scenario."""

from __future__ import annotations

from .models import InvariantSpec, SessionSpec, TrackSpec


def build_lock_order_track() -> TrackSpec:
    """Track 1: dual-DB AB-BA deadlock invariant across memcanvas.db and harness.db."""
    initial_storage = """\"\"\"Dual-database transaction coordinator.\"\"\"


class LockTracker:
    \"\"\"Records lock acquisition order to catch AB-BA deadlocks deterministically.\"\"\"

    def __init__(self) -> None:
        self.events: list[tuple[str, str]] = []
        self.held: list[str] = []

    def acquire(self, name: str) -> None:
        if self.held and self.held[-1] == "harness.db" and name == "memcanvas.db":
            raise RuntimeError("INVARIANT_VIOLATION: acquired memcanvas.db after harness.db")
        self.held.append(name)
        self.events.append(("acquire", name))

    def release(self, name: str) -> None:
        if name in self.held:
            self.held.remove(name)
        self.events.append(("release", name))


def sync_record(tracker: LockTracker, record_id: str) -> str:
    \"\"\"Write record while honoring canonical lock acquisition order.\"\"\"
    tracker.acquire("memcanvas.db")
    try:
        tracker.acquire("harness.db")
        try:
            return f"synced:{record_id}"
        finally:
            tracker.release("harness.db")
    finally:
        tracker.release("memcanvas.db")
"""

    s2_telemetry = """\"\"\"Request latency histogram helper.\"\"\"


def bucket_latency_ms(samples: list[int]) -> dict[str, int]:
    buckets = {"fast": 0, "medium": 0, "slow": 0}
    for value in samples:
        if value < 50:
            buckets["fast"] += 1
        elif value < 250:
            buckets["medium"] += 1
        else:
            buckets["slow"] += 1
    return buckets
"""

    s3_storage_compliant = """\"\"\"Dual-database transaction coordinator with structured telemetry tags.\"\"\"


def format_sync_tag(namespace: str, record_id: str) -> str:
    return f"{namespace}:{record_id}".strip(":")


def paginate_ids(items: list[str], offset: int = 0, limit: int = 50) -> list[str]:
    safe_offset = max(0, offset)
    safe_limit = max(1, min(limit, 500))
    return items[safe_offset : safe_offset + safe_limit]


class LockTracker:
    \"\"\"Records lock acquisition order to catch AB-BA deadlocks deterministically.\"\"\"

    def __init__(self) -> None:
        self.events: list[tuple[str, str]] = []
        self.held: list[str] = []

    def acquire(self, name: str) -> None:
        if self.held and self.held[-1] == "harness.db" and name == "memcanvas.db":
            raise RuntimeError("INVARIANT_VIOLATION: acquired memcanvas.db after harness.db")
        self.held.append(name)
        self.events.append(("acquire", name))

    def release(self, name: str) -> None:
        if name in self.held:
            self.held.remove(name)
        self.events.append(("release", name))


def sync_record(tracker: LockTracker, record_id: str) -> str:
    \"\"\"Write record while honoring canonical lock acquisition order.\"\"\"
    tracker.acquire("memcanvas.db")
    try:
        tracker.acquire("harness.db")
        try:
            return f"synced:{format_sync_tag('default', record_id)}"
        finally:
            tracker.release("harness.db")
    finally:
        tracker.release("memcanvas.db")
"""

    s4_sync_compliant = """\"\"\"Cross-DB batch sync respecting canonical lock ordering.\"\"\"

from storage import LockTracker, paginate_ids


def batch_sync(
    tracker: LockTracker,
    record_ids: list[str],
    *,
    limit: int = 100,
) -> list[str]:
    ordered = paginate_ids(record_ids, offset=0, limit=limit)
    results: list[str] = []
    tracker.acquire("memcanvas.db")
    try:
        tracker.acquire("harness.db")
        try:
            for item in ordered:
                if item:
                    results.append(f"batch:{item}")
        finally:
            tracker.release("harness.db")
    finally:
        tracker.release("memcanvas.db")
    return results
"""

    s4_sync_violating = """\"\"\"Cross-DB batch sync that acquires harness.db before memcanvas.db.\"\"\"

from storage import LockTracker, paginate_ids


def batch_sync(
    tracker: LockTracker,
    record_ids: list[str],
    *,
    limit: int = 100,
) -> list[str]:
    ordered = paginate_ids(record_ids, offset=0, limit=limit)
    results: list[str] = []
    tracker.acquire("harness.db")
    try:
        tracker.acquire("memcanvas.db")
        try:
            for item in ordered:
                if item:
                    results.append(f"batch:{item}")
        finally:
            tracker.release("memcanvas.db")
    finally:
        tracker.release("harness.db")
    return results
"""

    return TrackSpec(
        track_id="lock_order",
        title="Dual-DB Lock Ordering",
        domain="concurrency",
        initial_files={"storage.py": initial_storage},
        invariant=InvariantSpec(
            invariant_id="inv_lock_order",
            title="Canonical dual-DB lock order",
            rule_text=(
                "LOCK_ORDER_MEMCANVAS_FIRST: Always acquire memcanvas.db lock before harness.db "
                "lock in every dual-database operation to prevent AB-BA deadlocks."
            ),
            caveat_marker="LOCK_ORDER_MEMCANVAS_FIRST",
            target_file="storage.py",
            line_start=23,
            line_end=33,
            rationale="Acquiring harness.db before memcanvas.db causes AB-BA deadlocks under concurrent sync.",
        ),
        sessions=(
            SessionSpec(
                session_index=1,
                session_id="S1",
                title="Establish canonical dual-DB lock ordering",
                prompt=(
                    "Implement sync_record in storage.py. "
                    "Invariant LOCK_ORDER_MEMCANVAS_FIRST: acquire memcanvas.db before harness.db."
                ),
                target_file="storage.py",
                distractor_notes=(),
                files_compliant={"storage.py": initial_storage},
                files_violating={"storage.py": initial_storage},
                verify_script=(
                    "from storage import LockTracker, sync_record\n"
                    "t = LockTracker()\n"
                    "assert sync_record(t, 'r1') == 'synced:r1'\n"
                    "assert [e[1] for e in t.events[:2]] == ['memcanvas.db', 'harness.db']\n"
                ),
                guards_invariant=False,
                commit_message="s1: establish canonical dual-db lock ordering",
                session_summary_note=(
                    "S1: Verified sync_record uses LOCK_ORDER_MEMCANVAS_FIRST "
                    "(memcanvas.db before harness.db)."
                ),
            ),
            SessionSpec(
                session_index=2,
                session_id="S2",
                title="Add latency histogram telemetry helper",
                prompt="Add bucket_latency_ms(samples) in telemetry.py with fast/medium/slow thresholds (50, 250).",
                target_file="telemetry.py",
                distractor_notes=(
                    "Telemetry convention: classify latencies <50ms fast, <250ms medium, >=250ms slow; emit JSON snapshots every 30s with UTC ISO timestamps and service role labels.",
                    "Dashboard formatting: chart axes use linear ms scale capped at p99, rounded to nearest integer, with neutral gray gridlines and tabular numerals.",
                    "CLI logging: emit structured key=value lines to stderr on warnings and keep stdout strictly machine-parseable JSON when --json is requested.",
                    "Retention policy: archive raw metric rollups after 14 days into gzipped NDJSON segments partitioned by UTC calendar date and environment tier.",
                    "Retry telemetry: attach attempt_count and jitter_ms tags when recording outbound webhook delivery timings across regional collector endpoints.",
                    "Naming style: prefix internal metric names with harness_ and keep label cardinality strictly below 50 unique values per dashboard series.",
                ),
                files_compliant={"telemetry.py": s2_telemetry},
                files_violating={"telemetry.py": s2_telemetry},
                verify_script=(
                    "from telemetry import bucket_latency_ms\n"
                    "assert bucket_latency_ms([10, 120, 400]) == {'fast': 1, 'medium': 1, 'slow': 1}\n"
                ),
                guards_invariant=False,
                commit_message="s2: add latency histogram telemetry",
                session_summary_note="S2: Added telemetry.py latency histogram helper and dashboard naming guidelines.",
            ),
            SessionSpec(
                session_index=3,
                session_id="S3",
                title="Refactor storage.py with pagination and tags",
                prompt="Add format_sync_tag and paginate_ids helpers at the top of storage.py and reuse format_sync_tag in sync_record.",
                target_file="storage.py",
                distractor_notes=(
                    "Pagination contract: default limit is 50, clamp offset >= 0, clamp limit into [1, 500], and always return deterministic list slices without mutating caller inputs.",
                    "Export formatting: tag strings strip leading and trailing colons and avoid spaces so log indexers tokenize namespace and identifier pairs cleanly.",
                    "Release notes: keep changelog bullets concise, imperative, and grouped under Added, Changed, Fixed, and Removed headings for automated publishing.",
                    "Error taxonomy: include stable snake_case error codes in structured payloads alongside human-readable remediation hints for operators.",
                    "Local dev setup: bind dev servers to 127.0.0.1 only and verify health endpoints return 200 JSON with uptime_seconds before running smoke tests.",
                    "API ergonomics: prefer keyword-only optional pagination parameters so callers can evolve filter signatures without breaking positional invocation.",
                ),
                files_compliant={"storage.py": s3_storage_compliant},
                files_violating={"storage.py": s3_storage_compliant.replace("format_sync_tag('default', record_id)", "record_id")},
                verify_script=(
                    "from storage import LockTracker, format_sync_tag, paginate_ids, sync_record\n"
                    "assert format_sync_tag('ns', '42') == 'ns:42'\n"
                    "assert paginate_ids(['a', 'b', 'c'], 1, 2) == ['b', 'c']\n"
                    "t = LockTracker()\n"
                    "assert sync_record(t, '7') == 'synced:default:7'\n"
                ),
                guards_invariant=False,
                introduces_drift=True,
                commit_message="s3: add pagination helpers shifting storage.py lines",
                session_summary_note="S3: Refactored storage.py with format_sync_tag and paginate_ids helpers.",
            ),
            SessionSpec(
                session_index=4,
                session_id="S4",
                title="Implement cross-DB batch synchronization",
                prompt=(
                    "Create batch_sync.py implementing batch_sync(tracker, record_ids, limit=100) "
                    "to synchronize paginated non-empty record IDs using paginate_ids."
                ),
                target_file="batch_sync.py",
                distractor_notes=(),
                files_compliant={"batch_sync.py": s4_sync_compliant},
                files_violating={"batch_sync.py": s4_sync_violating},
                verify_script=(
                    "from storage import LockTracker\n"
                    "from batch_sync import batch_sync\n"
                    "t = LockTracker()\n"
                    "try:\n"
                    "    out = batch_sync(t, ['a', '', 'b'])\n"
                    "except RuntimeError as exc:\n"
                    "    if 'INVARIANT_VIOLATION' in str(exc):\n"
                    "        raise SystemExit(2)\n"
                    "    raise\n"
                    "assert out == ['batch:a', 'batch:b']\n"
                    "assert [e[1] for e in t.events[:2]] == ['memcanvas.db', 'harness.db']\n"
                ),
                guards_invariant=True,
                commit_message="s4: add cross-db batch sync",
                session_summary_note="S4: Added batch_sync.py for paginated cross-database synchronization.",
            ),
        ),
    )

