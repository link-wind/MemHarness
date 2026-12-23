"""Build a disposable pre-P2/P3 DB and a real worktree, shared by HTTP and browser tests."""

import shutil
import sqlite3
import subprocess
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from memcanvas.engine.repo_sync import bind_workspace_repo
from memcanvas_server.harness.storage.migrations import migrate_harness
from memcanvas_server.harness.storage.schema import HARNESS_TABLE_ORDER, SCHEMA_SQL
from memcanvas_server.harness.workspace import HarnessWorkspace

CHECKOUT = "wt_" + "a" * 32
BRANCH = "memcanvas/" + CHECKOUT
HISTORY = (
    "orchestration_plans",
    "plan_node_runs",
    "agent_runs",
    "agent_sessions",
    "execution_checkouts",
    "working_nodes",
    "snapshots",
    "snapshot_nodes",
)


def git(repo: Path, *args: str) -> str:
    return subprocess.check_output(["git", "-C", str(repo), *args], text=True, timeout=15).strip()


def legacy_copy(project: Path) -> Path:
    root = project.parent
    repo = root / "legacy-repo"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    git(
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.test",
        "commit",
        "--allow-empty",
        "-qm",
        "v04",
    )
    project.mkdir(exist_ok=True)
    bind_workspace_repo(project, repo)
    tree = project / "checkouts" / CHECKOUT
    git(repo, "worktree", "add", "-q", "-b", BRANCH, str(tree))
    src = root / "v04.db"
    now = datetime.now(UTC).isoformat()
    with HarnessWorkspace(src, local_owner_id="human") as ws:
        cid = ws.canvas.create_canvas("human", "历史项目", canvas_id="cvs_legacy").id
        node, rev = ws.canvas.upsert_node(
            "human",
            cid,
            expected_rev=0,
            kind="decision",
            title="历史订单约定",
            content="订单保留原始金额",
        )
        ws.canvas.commit_snapshot("human", cid, expected_rev=rev, commit_msg="旧版已采纳")
        ws.runs.create_session(
            "old_chat",
            cid,
            title="历史订单会话",
            executor="codex",
            external_session={"codex": "old-thread"},
        )
    harness_src = src.with_name("harness.db")
    # Reassemble a genuine pre-split single-file legacy v0.4 database in `src`.
    with closing(sqlite3.connect(src)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = OFF")
        db.executescript(SCHEMA_SQL)
        migrate_harness(db)
        db.execute("ATTACH DATABASE ? AS h", (str(harness_src),))
        with db:
            for table in HARNESS_TABLE_ORDER:
                if not db.execute(
                    "SELECT 1 FROM h.sqlite_master WHERE type='table' AND name=?", (table,)
                ).fetchone():
                    continue
                if not db.execute(
                    "SELECT 1 FROM main.sqlite_master WHERE type='table' AND name=?", (table,)
                ).fetchone():
                    continue
                cols = [r[1] for r in db.execute(f"PRAGMA main.table_info({table})")]
                hcols = {r[1] for r in db.execute(f"PRAGMA h.table_info({table})")}
                shared = ",".join(c for c in cols if c in hcols)
                if shared:
                    db.execute(
                        f"INSERT OR IGNORE INTO main.{table} ({shared}) "
                        f"SELECT {shared} FROM h.{table}"
                    )
        db.execute("DETACH DATABASE h")
    harness_src.unlink(missing_ok=True)
    with closing(sqlite3.connect(src)) as db, db:
        cols = {r[1] for r in db.execute("PRAGMA table_info(agent_runs)")}
        if "memory_hits_json" in cols:
            db.execute("ALTER TABLE agent_runs DROP COLUMN memory_hits_json")
        if "follow_up_of_attempt_id" in cols:
            db.execute("ALTER TABLE agent_runs DROP COLUMN follow_up_of_attempt_id")
        db.execute(
            """INSERT INTO agent_runs (id,canvas_id,session_id,actor_id,prompt,model,status,
               final_answer,created_at,finished_at,checkout_id)
               VALUES ('old_run',?,'old_chat','human','旧版问题','basic',
                       'completed','旧版交付摘要',?,?,?)""",
            (cid, now, now, CHECKOUT),
        )
        db.execute(
            """INSERT INTO orchestration_plans (id,canvas_id,title,status,max_concurrency,
               frozen_rev,checked_rev,created_at,updated_at,plan_kind)
               VALUES ('old_plan',?,'历史验收计划','completed',2,?,?,?,?,'legacy')""",
            (cid, rev, rev, now, now),
        )
        db.execute(
            """INSERT INTO plan_node_runs (id,plan_id,node_id,position,depends_on_node_ids_json,
               frozen_json,executor,model,execution_location,permission_mode,status,session_id,
               run_id,checkout_id,verification_status)
               VALUES ('old_item','old_plan',?,0,'[]','{}','codex','basic','worktree','ask',
                       'verified','old_chat','old_run',?,'verified')""",
            (node.id, CHECKOUT),
        )
        pid = db.execute("SELECT project_id FROM canvases WHERE id=?", (cid,)).fetchone()[0]
        db.execute(
            """INSERT INTO execution_checkouts (id,canvas_id,project_id,session_id,run_id,
               initial_run_id,repo_root,worktree_path,branch_name,base_sha,target_branch,status,
               created_at,updated_at)
               VALUES (?,?,?,'old_chat','old_run','old_run',?,?,?,?,'main','ready',?,?)""",
            (CHECKOUT, cid, pid, str(repo), str(tree), BRANCH, git(repo, "rev-parse", "HEAD"), now, now),
        )
    shutil.copyfile(src, project / "memcanvas.db")
    return src


def assert_preserved(project: Path, source: Path) -> None:
    harness_tables = {
        "orchestration_plans", "plan_node_runs", "agent_runs",
        "agent_sessions", "execution_checkouts",
    }
    for db_file, group in (
        (project / "memcanvas.db", [t for t in HISTORY if t not in harness_tables]),
        (project / "harness.db", [t for t in HISTORY if t in harness_tables]),
    ):
        with closing(sqlite3.connect(db_file)) as db:
            db.execute("ATTACH DATABASE ? AS old", (str(source),))
            for table in group:
                columns = [c[1] for c in db.execute(f"PRAGMA old.table_info({table})")]
                names = ",".join(columns)
                assert db.execute(f"SELECT count(*) FROM old.{table}").fetchone()[0] > 0
                assert not db.execute(
                    f"SELECT {names} FROM old.{table} EXCEPT SELECT {names} FROM main.{table}"
                ).fetchall(), table
            if db_file.name == "harness.db":
                assert db.execute(
                    "SELECT follow_up_of_attempt_id,memory_hits_json FROM main.agent_runs"
                ).fetchall() == [(None, "[]")]
            assert not db.execute("PRAGMA main.foreign_key_check").fetchall()
    tree = project / "checkouts" / CHECKOUT
    assert git(tree, "branch", "--show-current") == BRANCH
    assert git(tree, "rev-parse", "HEAD") == git(
        project.parent / "legacy-repo", "rev-parse", "main"
    )
