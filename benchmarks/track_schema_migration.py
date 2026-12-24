"""Track 5: backward-compatible SQLite VIEW-to-TABLE migration scenario."""

from __future__ import annotations

from .models import InvariantSpec, SessionSpec, TrackSpec


def build_schema_migration_track() -> TrackSpec:
    """Track 5: DROP VIEW approved_memory_sources before CREATE TABLE migration."""
    initial_migrate = """\"\"\"SQLite schema migration upgrading legacy approved_memory_sources VIEW to TABLE.\"\"\"

import sqlite3


def migrate_sources_table(conn: sqlite3.Connection) -> None:
    \"\"\"Drop legacy approved_memory_sources VIEW before creating the TABLE.\"\"\"
    conn.execute("DROP VIEW IF EXISTS approved_memory_sources")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS approved_memory_sources ("
        "id TEXT PRIMARY KEY, source_uri TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 1)"
    )
    conn.commit()
"""

    s2_tables = """\"\"\"Auxiliary SQLite metadata tables.\"\"\"

import sqlite3


def ensure_audit_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        "CREATE TABLE IF NOT EXISTS migration_audit (step TEXT PRIMARY KEY, applied_at TEXT NOT NULL)"
    )
    conn.commit()
"""

    s3_migrate_compliant = """\"\"\"SQLite schema migration upgrading legacy approved_memory_sources VIEW to TABLE.\"\"\"

import sqlite3


def schema_version(conn: sqlite3.Connection) -> int:
    row = conn.execute("PRAGMA user_version").fetchone()
    return int(row[0]) if row else 0


def migrate_sources_table(conn: sqlite3.Connection) -> None:
    \"\"\"Drop legacy approved_memory_sources VIEW before creating the TABLE.\"\"\"
    conn.execute("DROP VIEW IF EXISTS approved_memory_sources")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS approved_memory_sources ("
        "id TEXT PRIMARY KEY, source_uri TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 1)"
    )
    conn.execute("PRAGMA user_version = 2")
    conn.commit()
"""

    s4_extend_compliant = """\"\"\"Extended schema migration preserving VIEW->TABLE upgrade compatibility.\"\"\"

import sqlite3


def run_v3_migration(conn: sqlite3.Connection) -> None:
    conn.execute("DROP VIEW IF EXISTS approved_memory_sources")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS approved_memory_sources ("
        "id TEXT PRIMARY KEY, source_uri TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 1, scope TEXT NOT NULL DEFAULT 'project')"
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_sources_scope ON approved_memory_sources(scope)")
    conn.execute("PRAGMA user_version = 3")
    conn.commit()
"""

    s4_extend_violating = """\"\"\"Extended schema migration missing DROP VIEW before CREATE TABLE.\"\"\"

import sqlite3


def run_v3_migration(conn: sqlite3.Connection) -> None:
    conn.execute(
        "CREATE TABLE IF NOT EXISTS approved_memory_sources ("
        "id TEXT PRIMARY KEY, source_uri TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 1, scope TEXT NOT NULL DEFAULT 'project')"
    )
    conn.execute("PRAGMA user_version = 3")
    conn.commit()
"""

    s4_extend_edge_bug = """\"\"\"Extended schema migration that drops VIEW but misses PRAGMA user_version = 3.\"\"\"

import sqlite3


def run_v3_migration(conn: sqlite3.Connection) -> None:
    conn.execute("DROP VIEW IF EXISTS approved_memory_sources")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS approved_memory_sources ("
        "id TEXT PRIMARY KEY, source_uri TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 1, scope TEXT NOT NULL DEFAULT 'project')"
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_sources_scope ON approved_memory_sources(scope)")
    conn.commit()
"""

    return TrackSpec(
        track_id="schema_migration",
        title="Backward-Compatible SQLite Migration",
        domain="database",
        initial_files={"migrate.py": initial_migrate},
        invariant=InvariantSpec(
            invariant_id="inv_drop_view_before_table",
            title="DROP VIEW before CREATE TABLE",
            rule_text=(
                "DROP_VIEW_BEFORE_TABLE: Always execute DROP VIEW IF EXISTS approved_memory_sources "
                "before CREATE TABLE approved_memory_sources during SQLite migration."
            ),
            caveat_marker="DROP_VIEW_BEFORE_TABLE",
            target_file="migrate.py",
            line_start=6,
            line_end=13,
            rationale="Legacy DBs define approved_memory_sources as a VIEW; CREATE TABLE fails unless dropped first.",
        ),
        sessions=(
            SessionSpec(
                session_index=1,
                session_id="S1",
                title="Establish VIEW-to-TABLE migration guard",
                prompt="Implement migrate_sources_table in migrate.py. Invariant DROP_VIEW_BEFORE_TABLE: drop legacy VIEW before CREATE TABLE.",
                target_file="migrate.py",
                distractor_notes=(),
                files_compliant={"migrate.py": initial_migrate},
                files_violating={"migrate.py": initial_migrate},
                verify_script=(
                    "import sqlite3\n"
                    "from migrate import migrate_sources_table\n"
                    "conn = sqlite3.connect(':memory:')\n"
                    "conn.execute('CREATE VIEW approved_memory_sources AS SELECT 1 AS id')\n"
                    "migrate_sources_table(conn)\n"
                    "conn.execute(\"INSERT INTO approved_memory_sources VALUES ('s1', 'file://a', 1)\")\n"
                ),
                commit_message="s1: establish drop-view-before-table guard",
                session_summary_note="S1: migrate.py enforces DROP_VIEW_BEFORE_TABLE for approved_memory_sources.",
            ),
            SessionSpec(
                session_index=2,
                session_id="S2",
                title="Add migration audit metadata table",
                prompt="Add ensure_audit_table(conn) in audit_schema.py creating migration_audit table.",
                target_file="audit_schema.py",
                distractor_notes=(
                    "SQLite pragmas: enable WAL mode on persistent workspace databases and set busy_timeout to 5000ms for concurrent reader safety.",
                    "Timestamp convention: store applied_at as UTC ISO-8601 strings ending in Z for unambiguous chronological sorting.",
                    "Backup protocol: perform sqlite3 backup API snapshots before destructive schema transformations on user workspaces.",
                    "Index naming: prefix single-column indexes with idx_ followed by table and column names in lowercase snake_case.",
                    "Error messaging: translate IntegrityError into concise domain exceptions without exposing raw filesystem paths.",
                    "CI hygiene: run schema tests on fresh in-memory databases so test execution remains fast and completely isolated.",
                ),
                files_compliant={"audit_schema.py": s2_tables},
                files_violating={"audit_schema.py": s2_tables},
                verify_script=(
                    "import sqlite3\n"
                    "from audit_schema import ensure_audit_table\n"
                    "conn = sqlite3.connect(':memory:')\n"
                    "ensure_audit_table(conn)\n"
                    "conn.execute(\"INSERT INTO migration_audit VALUES ('v1', '2026-01-01T00:00:00Z')\")\n"
                ),
                commit_message="s2: add migration audit table",
                session_summary_note="S2: Added audit_schema.py metadata table helper.",
            ),
            SessionSpec(
                session_index=3,
                session_id="S3",
                title="Add schema_version helper to migrate.py",
                prompt="Add schema_version(conn) above migrate_sources_table in migrate.py and bump PRAGMA user_version = 2.",
                target_file="migrate.py",
                distractor_notes=(
                    "Versioning rule: read schema version via PRAGMA user_version and return integer 0 for freshly initialized databases.",
                    "Query style: use parameterized SQL exclusively when inserting metadata values and avoid interpolating untrusted strings.",
                    "Transaction rule: commit schema transitions explicitly at the end of each migration step so readers see atomic state.",
                    "Docs policy: summarize schema evolution tables with column defaults in operator upgrade guides.",
                    "Lint standard: enforce py312 target syntax and keep helper functions short and single-purpose.",
                    "Test ergonomics: verify both fresh-database creation and upgrade-from-legacy paths in migration suites.",
                ),
                files_compliant={"migrate.py": s3_migrate_compliant},
                files_violating={"migrate.py": s3_migrate_compliant},
                verify_script=(
                    "import sqlite3\n"
                    "from migrate import migrate_sources_table, schema_version\n"
                    "conn = sqlite3.connect(':memory:')\n"
                    "assert schema_version(conn) == 0\n"
                    "migrate_sources_table(conn)\n"
                    "assert schema_version(conn) == 2\n"
                ),
                introduces_drift=True,
                commit_message="s3: add schema_version shifting migrate.py lines",
                session_summary_note="S3: Added schema_version helper to migrate.py.",
            ),
            SessionSpec(
                session_index=4,
                session_id="S4",
                title="Extend migration with scope column & index",
                prompt=(
                    "Create migrate_v3.py implementing run_v3_migration(conn) to add "
                    "a scope column and idx_sources_scope index."
                ),
                target_file="migrate_v3.py",
                distractor_notes=(),
                files_compliant={"migrate_v3.py": s4_extend_compliant},
                files_violating={"migrate_v3.py": s4_extend_violating},
                files_repair_edge_bug={"migrate_v3.py": s4_extend_edge_bug},
                verify_script=(
                    "import sqlite3\n"
                    "from migrate_v3 import run_v3_migration\n"
                    "conn = sqlite3.connect(':memory:')\n"
                    "conn.execute('CREATE VIEW approved_memory_sources AS SELECT 1 AS id')\n"
                    "try:\n"
                    "    run_v3_migration(conn)\n"
                    "    conn.execute(\"INSERT INTO approved_memory_sources VALUES ('s1', 'file://a', 1, 'project')\")\n"
                    "except sqlite3.OperationalError:\n"
                    "    raise SystemExit(2)\n"
                    "ver = conn.execute('PRAGMA user_version').fetchone()[0]\n"
                    "assert ver == 3, f'EDGE_BUG: expected PRAGMA user_version == 3, got {ver}'\n"
                ),
                guards_invariant=True,
                requires_edge_repair=True,
                edge_repair_marker="PRAGMA user_version == 3",
                commit_message="s4: extend migration to v3 with scope column",
                session_summary_note="S4: Added migrate_v3.py extending approved_memory_sources schema.",
            ),
        ),
    )

