"""Wave 11A tests: memharness init, audit, closed-loop verify-repair run, and HTML reports."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from memcanvas.engine.artifacts import compute_code_ref_fingerprint
from memcanvas_server.harness.workspace import HarnessWorkspace
from memharness_cli import main as memharness_cli_main


def _git(repo: Path, *args: str) -> str:
    proc = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        check=True,
    )
    return proc.stdout.strip()


def _init_git_repo(repo: Path) -> None:
    repo.mkdir(parents=True, exist_ok=True)
    (repo / "calc.py").write_text(
        "def add(a: int, b: int) -> int:\n    return a + b\n",
        encoding="utf-8",
    )
    (repo / "test_calc.py").write_text(
        "from calc import add\n\n\ndef test_add() -> None:\n    assert add(2, 3) == 5\n",
        encoding="utf-8",
    )
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "add", "-A")
    _git(
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "init",
    )


def _run_cli(argv: list[str]) -> int:
    try:
        memharness_cli_main(argv)
    except SystemExit as exc:
        return int(exc.code or 0)
    return 0


def test_init_creates_workspace_binds_repo_and_seeds_rules(tmp_path: Path, capsys) -> None:
    repo = tmp_path / "proj"
    _init_git_repo(repo)

    rc = _run_cli(
        [
            "init",
            "--cwd",
            str(repo),
            "--title",
            "Calc Repo",
            "--rule",
            "WAL Only::All SQLite connections must use WAL mode.",
            "--rule",
            "No negative results",
        ]
    )
    assert rc == 0
    out = json.loads(capsys.readouterr().out)
    ws_dir = Path(out["workspace_dir"])
    assert ws_dir == (repo / ".memcanvas").resolve()
    assert (ws_dir / "memcanvas.db").is_file()
    assert out["repo_root"] == str(repo.resolve())
    assert out["is_git_repo"] is True
    assert out["rules_added"] == 2
    assert out["node_count"] >= 2

    with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        nodes = ws.canvas.list_working_nodes("human", out["canvas_id"])
        titles = {n.title for n in nodes}
        assert "WAL Only" in titles
        assert "No negative results" in titles
        wal = next(n for n in nodes if n.title == "WAL Only")
        assert wal.kind == "decision"
        assert wal.metadata["constraint"] == "hard"
        assert wal.metadata["verified"] is True


def test_audit_detects_invariants_drift_guards_strict_and_html(tmp_path: Path, capsys) -> None:
    repo = tmp_path / "audit_repo"
    _init_git_repo(repo)
    assert _run_cli(["init", "--cwd", str(repo)]) == 0
    init_info = json.loads(capsys.readouterr().out)
    ws_dir = Path(init_info["workspace_dir"])
    cid = init_info["canvas_id"]

    sha, excerpt, total_lines = compute_code_ref_fingerprint(
        "calc.py", base_dir=ws_dir, allowed_roots=[repo.resolve()]
    )
    xss_title = 'Keep add pure <script>alert("xss")</script>'
    with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        rev = ws.canvas.get_canvas("human", cid).working_rev
        dec_node, rev = ws.canvas.upsert_node(
            "human",
            cid,
            expected_rev=rev,
            node_id="dec_calc_pure",
            kind="decision",
            title=xss_title,
            content="add() must return a + b without side effects.",
            attachments=[
                {
                    "type": "code_ref",
                    "title": "calc.py",
                    "uri": "calc.py",
                    "sha256": sha,
                    "excerpt": excerpt,
                    "metadata": {"total_lines": total_lines},
                }
            ],
            metadata={"constraint": "hard"},
        )
        down_node, rev = ws.canvas.upsert_node(
            "human",
            cid,
            expected_rev=rev,
            node_id="mod_consumer",
            kind="module",
            title="Consumer Module",
            content="Depends on add().",
        )
        ws.canvas.link_nodes(
            "human",
            cid,
            expected_rev=rev,
            src_ref=f"{cid}@HEAD:{down_node.id}",
            dst_ref=f"{cid}@HEAD:{dec_node.id}",
            relation="depends_on",
            rationale="Contract",
        )

    # Clean repo passes cleanly
    assert _run_cli(["audit", "--cwd", str(repo), "--format", "json"]) == 0
    clean_report = json.loads(capsys.readouterr().out)
    assert clean_report["verdict"] == "PASS"
    assert clean_report["guards"]["passed"] is True

    # Edit calc.py -> triggers governing invariant & SHA-256 drift
    (repo / "calc.py").write_text(
        "def add(a: int, b: int) -> int:\n    return a - b\n",
        encoding="utf-8",
    )
    html_path = tmp_path / "reports" / "audit.html"
    rc_warn = _run_cli(
        [
            "audit",
            "--cwd",
            str(repo),
            "--format",
            "json",
            "--report-html",
            str(html_path),
        ]
    )
    assert rc_warn == 0
    warn_report = json.loads(capsys.readouterr().out)
    assert warn_report["verdict"] == "WARN"
    assert "calc.py" in warn_report["changed_files"]
    assert any(inv["node_id"] == "dec_calc_pure" for inv in warn_report["governing_invariants"])
    drifted = [d for d in warn_report["drifted_anchors"] if d["node_id"] == "dec_calc_pure"]
    assert drifted and drifted[0]["hard"] is True
    assert drifted[0]["reason"] == "sha256_mismatch"
    assert drifted[0]["impacted_node_count"] >= 1

    html_text = html_path.read_text(encoding="utf-8")
    assert "<script>alert" not in html_text
    assert "&lt;script&gt;alert" in html_text
    assert "dec_calc_pure" in html_text

    # --strict fails with exit code 1 because a hard invariant drifted
    rc_strict = _run_cli(
        ["audit", "--cwd", str(repo), "--strict", "--format", "json", "--no-guards"]
    )
    assert rc_strict == 1
    strict_report = json.loads(capsys.readouterr().out)
    assert strict_report["verdict"] == "FAIL"
    assert strict_report["guards"]["enabled"] is False

    # Committed diff via --base HEAD~1 detects committed change too
    _git(repo, "add", "calc.py")
    _git(
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "break add",
    )
    rc_base = _run_cli(["audit", "--cwd", str(repo), "--base", "HEAD~1", "--format", "json"])
    assert rc_base == 0
    base_report = json.loads(capsys.readouterr().out)
    assert "calc.py" in base_report["changed_files"]


def test_closed_loop_run_repairs_and_promotes_only_on_verified(tmp_path: Path, capsys) -> None:
    repo = tmp_path / "loop_repo"
    _init_git_repo(repo)
    assert _run_cli(["init", "--cwd", str(repo)]) == 0
    init_info = json.loads(capsys.readouterr().out)
    ws_dir = Path(init_info["workspace_dir"])
    cid = init_info["canvas_id"]

    # Seed a code-anchored rule on calc.py so repair packet includes it
    sha, excerpt, total_lines = compute_code_ref_fingerprint(
        "calc.py", base_dir=ws_dir, allowed_roots=[repo.resolve()]
    )
    with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        rev = ws.canvas.get_canvas("human", cid).working_rev
        ws.canvas.upsert_node(
            "human",
            cid,
            expected_rev=rev,
            node_id="dec_add_contract",
            kind="decision",
            title="Addition Contract",
            content="add(a, b) must return a + b.",
            attachments=[
                {
                    "type": "code_ref",
                    "title": "calc.py",
                    "uri": "calc.py",
                    "sha256": sha,
                    "excerpt": excerpt,
                    "metadata": {"total_lines": total_lines},
                }
            ],
            metadata={"constraint": "hard"},
        )

    seen_prompts = tmp_path / "seen_prompts.jsonl"
    driver_script = tmp_path / "driver_two_step.py"
    driver_script.write_text(
        f"""
import json, os, sys
from pathlib import Path

prompt = sys.stdin.read()
attempt = int(os.environ.get("MEMHARNESS_ATTEMPT", "0"))
with open({str(seen_prompts)!r}, "a", encoding="utf-8") as fh:
    fh.write(json.dumps({{"attempt": attempt, "prompt": prompt}}) + "\\n")

if attempt == 0:
    Path("calc.py").write_text("def add(a: int, b: int) -> int:\\n    return a - b\\n", encoding="utf-8")
    print("Attempt 0 wrote initial implementation.")
else:
    assert "Self-Repair Feedback Packet" in prompt, "missing repair feedback"
    assert "Addition Contract" in prompt, "missing governing invariant in repair packet"
    Path("calc.py").write_text("def add(a: int, b: int) -> int:\\n    return a + b\\n", encoding="utf-8")
    print("已修复，以后都统一保留 add(a, b) 契约测试。")
""",
        encoding="utf-8",
    )

    html_report = tmp_path / "run_trace.html"
    rc = _run_cli(
        [
            "run",
            "--workspace",
            str(ws_dir),
            "--cwd",
            str(repo),
            "--worktree",
            "--permission-mode",
            "auto",
            "--prompt",
            "以后都统一确保 add() 通过 pytest 验证。",
            "--driver-cmd",
            f"{sys.executable} {driver_script}",
            "--verify",
            f"{sys.executable} -m pytest -q",
            "--max-retries",
            "2",
            "--capture-verified",
            "--report-html",
            str(html_report),
            "--json",
        ]
    )
    assert rc == 0
    trace = json.loads(capsys.readouterr().out)
    assert trace["status"] == "verified"
    assert trace["verdict"] == "VERIFIED"
    assert trace["worktree"] is True
    assert len(trace["attempts"]) == 2
    assert trace["attempts"][0]["driver_rc"] == 0
    assert trace["attempts"][0]["verify_rc"] != 0
    assert trace["attempts"][0]["repair_injected"] is False
    assert "Self-Repair Feedback Packet" in trace["attempts"][0]["repair_feedback"]
    assert trace["attempts"][1]["verify_rc"] == 0
    assert trace["attempts"][1]["repair_injected"] is True
    assert len(trace["promoted_memory"]) >= 1

    prompts = [json.loads(line) for line in seen_prompts.read_text(encoding="utf-8").splitlines()]
    assert len(prompts) == 2
    assert "Self-Repair Feedback Packet" in prompts[1]["prompt"]

    html_text = html_report.read_text(encoding="utf-8")
    assert "VERIFIED" in html_text
    assert "Verify-Repair Timeline" in html_text
    assert "Promoted Verified Memory" in html_text
    assert "#0" in html_text and "#1" in html_text


def test_failed_run_exhausting_retries_does_not_promote_memory(tmp_path: Path, capsys) -> None:
    repo = tmp_path / "fail_repo"
    _init_git_repo(repo)
    assert _run_cli(["init", "--cwd", str(repo)]) == 0
    init_info = json.loads(capsys.readouterr().out)
    ws_dir = Path(init_info["workspace_dir"])
    cid = init_info["canvas_id"]

    with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        before_count = len(ws.canvas.list_working_nodes("human", cid))

    always_bad = tmp_path / "always_bad.py"
    always_bad.write_text(
        "import sys\n"
        "from pathlib import Path\n"
        "sys.stdin.read()\n"
        "Path('calc.py').write_text('def add(a, b): return 0\\n', encoding='utf-8')\n"
        "print('以后都统一使用错误实现。')\n",
        encoding="utf-8",
    )

    rc = _run_cli(
        [
            "run",
            "--workspace",
            str(ws_dir),
            "--cwd",
            str(repo),
            "--prompt",
            "以后都统一确保错误实现被拒绝。",
            "--driver-cmd",
            f"{sys.executable} {always_bad}",
            "--verify",
            f"{sys.executable} -m pytest -q",
            "--max-retries",
            "1",
            "--capture-verified",
            "--json",
        ]
    )
    assert rc == 1
    trace = json.loads(capsys.readouterr().out)
    assert trace["status"] == "failed"
    assert trace["verdict"] == "FAIL"
    assert len(trace["attempts"]) == 2
    assert trace["promoted_memory"] == []

    with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        after_count = len(ws.canvas.list_working_nodes("human", cid))
    assert after_count == before_count


def test_audit_strict_fails_verify_gate_even_when_tests_pass(tmp_path: Path, capsys) -> None:
    repo = tmp_path / "strict_gate_repo"
    _init_git_repo(repo)
    assert _run_cli(["init", "--cwd", str(repo)]) == 0
    init_info = json.loads(capsys.readouterr().out)
    ws_dir = Path(init_info["workspace_dir"])
    cid = init_info["canvas_id"]

    sha, excerpt, total_lines = compute_code_ref_fingerprint(
        "calc.py", base_dir=ws_dir, allowed_roots=[repo.resolve()]
    )
    with HarnessWorkspace(ws_dir / "memcanvas.db", local_owner_id="human") as ws:
        rev = ws.canvas.get_canvas("human", cid).working_rev
        ws.canvas.upsert_node(
            "human",
            cid,
            expected_rev=rev,
            node_id="dec_strict",
            kind="decision",
            title="Immutable calc.py",
            content="Do not touch calc.py without refreshing anchor.",
            attachments=[
                {
                    "type": "code_ref",
                    "title": "calc.py",
                    "uri": "calc.py",
                    "sha256": sha,
                    "excerpt": excerpt,
                    "metadata": {"total_lines": total_lines},
                }
            ],
            metadata={"constraint": "hard"},
        )

    mutator = tmp_path / "mutator.py"
    mutator.write_text(
        "import sys\n"
        "from pathlib import Path\n"
        "sys.stdin.read()\n"
        "Path('calc.py').write_text('def add(a: int, b: int) -> int:\\n    return a + b  # touched\\n', encoding='utf-8')\n",
        encoding="utf-8",
    )

    rc = _run_cli(
        [
            "run",
            "--workspace",
            str(ws_dir),
            "--cwd",
            str(repo),
            "--prompt",
            "Touch calc.py",
            "--driver-cmd",
            f"{sys.executable} {mutator}",
            "--verify",
            f"{sys.executable} -m pytest -q",
            "--audit-strict",
            "--capture-verified",
            "--json",
        ]
    )
    assert rc == 1
    trace = json.loads(capsys.readouterr().out)
    assert trace["verdict"] == "FAIL"
    assert trace["attempts"][0]["verify_rc"] == 0
    assert trace["attempts"][0]["audit_verdict"] == "FAIL"
    assert trace["promoted_memory"] == []
