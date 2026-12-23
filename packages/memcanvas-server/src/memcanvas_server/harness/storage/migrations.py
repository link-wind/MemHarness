"""Upgrade legacy workspaces inside the shared project migration transaction."""

from memcanvas.domain.models import utc_now
from memcanvas.storage.project_repo import register_project_tables

from .schema import (
    AGENT_COLUMN_MIGRATIONS,
    APPROVAL_VIEW,
    BOT_SUGGESTIONS_SQL,
    PROJECT_TABLES,
    RIDE_ALONG_SQL,
    SCHEMA_SQL,
)


def migrate_harness(db):
    db.execute(
        "CREATE INDEX IF NOT EXISTS idx_checkout_canvas_status "
        "ON execution_checkouts(canvas_id, status)"
    )
    db.execute(
        "CREATE INDEX IF NOT EXISTS idx_plan ON orchestration_plans(canvas_id,created_at)"
    )
    # SQLite cannot alter a CHECK. Rebuild inside the migration transaction,
    # retaining even the high-water mark of previously deleted task numbers.
    db.execute(
        "INSERT INTO workbench_timeline(canvas_id,run_id) SELECT canvas_id,id FROM agent_runs "
        "WHERE NOT EXISTS (SELECT 1 FROM workbench_timeline WHERE run_id=agent_runs.id) "
        "ORDER BY rowid"
    )
    ddl = db.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='workbench_tasks'"
    ).fetchone()[0]
    if "'task'" not in ddl:
        seq = db.execute(
            "SELECT seq FROM sqlite_sequence WHERE name='workbench_tasks'"
        ).fetchone()
        db.execute("ALTER TABLE workbench_tasks RENAME TO workbench_tasks_m1")
        start = SCHEMA_SQL.index("CREATE TABLE IF NOT EXISTS workbench_tasks")
        db.execute(SCHEMA_SQL[start : SCHEMA_SQL.index(";", start)])
        db.execute(
            "INSERT INTO workbench_tasks(number,bot_id,kind,source_id) "
            "SELECT number,bot_id,kind,source_id FROM workbench_tasks_m1"
        )
        db.execute("DROP TABLE workbench_tasks_m1")
        db.execute("CREATE INDEX idx_bot_tasks ON workbench_tasks(bot_id)")
        if seq:
            db.execute(
                "UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name='workbench_tasks'",
                (seq[0],),
            )
    # Decouple execution_checkouts from agent_runs ON DELETE CASCADE (M3A 4.6)
    ec_row = db.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='execution_checkouts'"
    ).fetchone()
    if ec_row and ("ON DELETE CASCADE" in ec_row[0].upper() or "'conflict'" not in ec_row[0]):
        ec_cols = {r["name"] for r in db.execute("PRAGMA table_info(execution_checkouts)")}
        db.execute("ALTER TABLE execution_checkouts RENAME TO execution_checkouts_legacy")
        start = SCHEMA_SQL.index("CREATE TABLE IF NOT EXISTS execution_checkouts")
        db.execute(SCHEMA_SQL[start : SCHEMA_SQL.index(";", start)])
        initial_expr = "initial_run_id" if "initial_run_id" in ec_cols else "run_id"
        parent_expr = "parent_checkout_id" if "parent_checkout_id" in ec_cols else "NULL"
        origin_expr = "origin_sha" if "origin_sha" in ec_cols else "NULL"
        tested_expr = "candidate_tested_sha" if "candidate_tested_sha" in ec_cols else "NULL"
        ver_expr = "candidate_verified" if "candidate_verified" in ec_cols else "0"
        merged_expr = "merged_sha" if "merged_sha" in ec_cols else "NULL"
        db.execute(
            f"""INSERT INTO execution_checkouts
                (id,canvas_id,session_id,run_id,initial_run_id,parent_checkout_id,
                 origin_sha,candidate_tested_sha,candidate_verified,repo_root,
                 worktree_path,branch_name,base_sha,merged_sha,target_branch,
                 status,created_at,updated_at)
                SELECT id,canvas_id,session_id,run_id,{initial_expr},{parent_expr},
                       {origin_expr},{tested_expr},{ver_expr},repo_root,
                       worktree_path,branch_name,base_sha,{merged_expr},target_branch,
                       status,created_at,updated_at
                FROM execution_checkouts_legacy"""
        )
        db.execute("DROP TABLE execution_checkouts_legacy")
        db.execute(
            "CREATE INDEX IF NOT EXISTS idx_checkout_canvas_status "
            "ON execution_checkouts(canvas_id, status)"
        )
    cl_row = db.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='checkout_leases'"
    ).fetchone()
    if cl_row and "execution_checkouts_legacy" in cl_row[0]:
        db.execute("DROP TABLE checkout_leases")
        start = SCHEMA_SQL.index("CREATE TABLE IF NOT EXISTS checkout_leases")
        db.execute(SCHEMA_SQL[start : SCHEMA_SQL.index(";", start)])
        db.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_checkout_exclusive_writer "
            "ON checkout_leases(checkout_id) WHERE status = 'active' AND role = 'writer'"
        )
        db.execute(
            "CREATE INDEX IF NOT EXISTS idx_checkout_leases_lookup "
            "ON checkout_leases(checkout_id, status)"
        )
    db.execute(
        "INSERT OR IGNORE INTO workbench_migrations(name, applied_at) "
        "VALUES ('checkout_lease_v1', ?)",
        (utc_now().isoformat(),),
    )
    for table, columns in AGENT_COLUMN_MIGRATIONS.items():
        existing = {r["name"] for r in db.execute(f"PRAGMA table_info({table})")}
        for name, definition in columns.items():
            if name not in existing:
                db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
    db.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_run_session_key "
        "ON agent_runs(session_id, idempotency_key) WHERE idempotency_key IS NOT NULL"
    )
    db.execute(
        "CREATE INDEX IF NOT EXISTS idx_run_session_status ON agent_runs(session_id, status)"
    )

    for statement in BOT_SUGGESTIONS_SQL + RIDE_ALONG_SQL:
        db.execute(statement)
    register_project_tables(db, PROJECT_TABLES)
    db.execute(APPROVAL_VIEW.replace("CREATE VIEW", "CREATE VIEW IF NOT EXISTS"))
