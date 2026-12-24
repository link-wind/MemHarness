"""Wave 10B tests: self-contained memharness-guards and private-symbol boundary ratchet."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from memharness_guards import package_boundaries
from memharness_guards.cli import run_guards

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts" / "ratchets"


def _write(root: Path, rel: str, text: str) -> Path:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def test_run_guards_works_standalone_without_scripts_dir(tmp_path: Path, capsys) -> None:
    repo = tmp_path / "external_repo"
    repo.mkdir()
    assert not (repo / "scripts" / "ratchets").exists()

    # Clean repo with small Python and TypeScript files (no node_modules, no scripts/ratchets)
    _write(repo, "packages/sample/src/ok.py", "VALUE = 1\n")
    _write(repo, "apps/desktop/src/ok.ts", "// comment\nexport const ok = 1;\n")
    assert run_guards(repo) == 0
    out = capsys.readouterr().out
    assert "Passed 3/3 architecture checks." in out

    # Oversized Python file in standalone repo is caught
    _write(repo, "packages/sample/src/huge.py", "x = 1\n" * 351)
    assert run_guards(repo) == 1
    captured = capsys.readouterr()
    assert "packages/sample/src/huge.py: 351 effective lines > 350" in captured.err
    assert "Failed: check_max_lines.py" in captured.err


def test_package_boundaries_blocks_private_memcanvas_imports(tmp_path: Path, capsys) -> None:
    target = _write(
        tmp_path,
        "packages/memcanvas-server/src/memcanvas_server/sample.py",
        "\n".join(
            [
                "from memcanvas.domain.models import utc_now",
                "from memcanvas.engine.repo_git import _is_git_repo",
                "import memcanvas.storage._internal",
            ]
        )
        + "\n",
    )
    assert package_boundaries.check(tmp_path) == 1
    err = capsys.readouterr().err
    assert (
        "packages/memcanvas-server/src/memcanvas_server/sample.py:2: "
        "memcanvas-server must not import private symbol memcanvas.engine.repo_git._is_git_repo. "
        "Use a public memcanvas API or own the helper locally."
    ) in err
    assert (
        "packages/memcanvas-server/src/memcanvas_server/sample.py:3: "
        "memcanvas-server must not import private symbol memcanvas.storage._internal. "
        "Use a public memcanvas API or own the helper locally."
    ) in err
    assert "utc_now" not in err

    # Removing private imports leaves only the allowed public import
    target.write_text("from memcanvas.domain.models import utc_now\n", encoding="utf-8")
    assert package_boundaries.check(tmp_path) == 0
    assert "0 errors" in capsys.readouterr().out


def test_bare_python3_wrappers_work_without_installed_package(tmp_path: Path) -> None:
    _write(tmp_path, "packages/memcanvas-server/src/ok.py", "from memcanvas.domain.models import utc_now\n")
    _write(tmp_path, "apps/desktop/src/styles/app.css", ":root { --ok: #121213; }\n")
    clean_env = {"PATH": os.environ["PATH"]}

    for script in ("check_ui_design.py", "check_package_boundaries.py"):
        proc = subprocess.run(
            ["python3", str(SCRIPTS / script), "--root", str(tmp_path)],
            cwd=tmp_path,
            env=clean_env,
            capture_output=True,
            text=True,
            check=False,
        )
        assert proc.returncode == 0, proc.stdout + proc.stderr
        assert "Traceback" not in proc.stderr
        assert "0 errors" in proc.stdout

    # Also verify sys.executable works cleanly with minimal env
    proc = subprocess.run(
        [sys.executable, str(SCRIPTS / "check_max_lines.py"), "--root", str(tmp_path)],
        cwd=tmp_path,
        env=clean_env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "0 errors" in proc.stdout
