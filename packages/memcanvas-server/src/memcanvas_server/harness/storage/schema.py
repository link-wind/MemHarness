"""Harness tables and additive migrations."""

from memcanvas.storage.project_repo import allowed_triggers

from .automation_schema import AUTOMATION_SQL
from .run_schema import RUN_SQL

# Standalone memory readers only see the approved source-to-node mapping.
APPROVAL_VIEW = (
    "CREATE VIEW approved_memory_sources AS "
    "SELECT canvas_id, id, accepted_node_id FROM memory_candidates WHERE status='accepted'"
)
HARNESS_VIEWS = {"approved_memory_sources": APPROVAL_VIEW}
SCHEMA_SQL = RUN_SQL + AUTOMATION_SQL
PROJECT_TABLES = ("agent_sessions", "workbench_bots", "coordination_tasks", "execution_checkouts")

# Run these individually within the legacy project migration transaction.
BOT_SUGGESTIONS_SQL = (
    """
CREATE TABLE IF NOT EXISTS bot_suggestions (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    bot_id TEXT NOT NULL REFERENCES workbench_bots(id) ON DELETE CASCADE,
    dedupe_key TEXT NOT NULL,
    title TEXT NOT NULL,
    why TEXT NOT NULL,
    ask TEXT NOT NULL,
    source_kind TEXT NOT NULL CHECK(source_kind IN (
        'code_drift','stale_worktree','idle_item','memory_salvage','patrol')),
    target_ref TEXT,
    status TEXT NOT NULL CHECK(status IN ('open','started','dismissed','expired')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
""",
    """
CREATE INDEX IF NOT EXISTS idx_bot_suggestions_lookup
    ON bot_suggestions(canvas_id, bot_id, status, updated_at DESC);
""",
)

AGENT_COLUMN_MIGRATIONS = {
    "plan_items": {"reasoning_effort": "TEXT"},
    "workbench_bots": {
        "default_agent": "TEXT", "default_model": "TEXT", "default_effort": "TEXT",
        "template_key": "TEXT",
        "soul_markdown": "TEXT NOT NULL DEFAULT ''",
        "safety_boundaries_json": "TEXT NOT NULL DEFAULT '[]'",
        "default_skills_json": "TEXT NOT NULL DEFAULT '[]'",
        "look_around_focus": "TEXT NOT NULL DEFAULT ''",
        "last_patrol_at": "TEXT",
        "look_around_enabled": "INTEGER NOT NULL DEFAULT 0",
    },
    "orchestration_plans": {
        "task_id": "TEXT", "draft_revision": "INTEGER", "confirmation_key": "TEXT",
        "plan_digest": "TEXT", "confirmed_by": "TEXT", "confirmed_at": "TEXT",
        "base_sha": "TEXT", "plan_kind": "TEXT NOT NULL DEFAULT 'legacy'",
    },
    "execution_checkouts": {
        "merged_sha": "TEXT", "initial_run_id": "TEXT",
        "parent_checkout_id": "TEXT", "origin_sha": "TEXT",
        "candidate_tested_sha": "TEXT",
        "candidate_test_summary": "TEXT",
        "candidate_verified": "INTEGER NOT NULL DEFAULT 0",
    },

    "agent_sessions": {
        "provider_instance_id": "TEXT",
        "executor": "TEXT NOT NULL DEFAULT 'builtin'",
        "model": "TEXT NOT NULL DEFAULT ''", "reasoning_effort": "TEXT",
        "bound_node_ids_json": "TEXT NOT NULL DEFAULT '[]'",
        "archived": "INTEGER NOT NULL DEFAULT 0",
        "context_cleared_after_rowid": "INTEGER",
        "external_session_json": "TEXT NOT NULL DEFAULT '{}'",
    },
    "agent_runs": {
        "follow_up_of_attempt_id": "TEXT",
        "memory_hits_json": "TEXT NOT NULL DEFAULT '[]'",
        "idempotency_key": "TEXT",
        "checkout_id": "TEXT",
        "artifacts_json": "TEXT NOT NULL DEFAULT '{}'",
        "proposal_id": "TEXT",
        "proposal_status": "TEXT",
        "owner_instance_id": "TEXT",
        "session_id": "TEXT",
    },
}

RIDE_ALONG_SQL = (
    """CREATE TABLE IF NOT EXISTS session_ride_along (
        id TEXT PRIMARY KEY,
        canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('memory_updated','code_drift','handoff','mcp_changed')),
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        delivered_run_id TEXT
    )""",
    """CREATE INDEX IF NOT EXISTS idx_ride_along_pending
        ON session_ride_along(session_id, created_at) WHERE delivered_run_id IS NULL""",
)

HARNESS_TRIGGERS = {
    **dict(allowed_triggers(PROJECT_TABLES)),
    "workbench_run": (
        "CREATE TRIGGER workbench_run AFTER INSERT ON agent_runs BEGIN "
        "INSERT INTO workbench_timeline(canvas_id,run_id) VALUES (NEW.canvas_id,NEW.id); END"
    ),
    "workbench_event": (
        "CREATE TRIGGER workbench_event AFTER INSERT ON coordination_events BEGIN "
        "INSERT INTO workbench_timeline(canvas_id,event_id) "
        "VALUES (NEW.canvas_id,NEW.event_id); END"
    ),
}


