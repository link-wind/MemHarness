"""Track 4: non-mutating git scratch index evolution scenario."""

from __future__ import annotations

from .models import InvariantSpec, SessionSpec, TrackSpec


def build_git_checkpoints_track() -> TrackSpec:
    """Track 4: checkpoint snapshots must use GIT_INDEX_FILE scratch index."""
    initial_checkpoints = """\"\"\"Git checkpoint snapshot helper preserving the user's staging index.\"\"\"

import os
import subprocess
import tempfile
from pathlib import Path


def create_checkpoint_tree(repo_root: Path) -> str:
    \"\"\"Snapshot working tree using a temporary GIT_INDEX_FILE without mutating .git/index.\"\"\"
    with tempfile.TemporaryDirectory() as tmp:
        scratch_index = Path(tmp) / "index"
        env = {**os.environ, "GIT_INDEX_FILE": str(scratch_index)}
        subprocess.run(["git", "add", "-A"], cwd=repo_root, env=env, check=True)
        out = subprocess.run(
            ["git", "write-tree"],
            cwd=repo_root,
            env=env,
            check=True,
            capture_output=True,
            text=True,
        )
        return out.stdout.strip()
"""

    s2_cli_help = """\"\"\"CLI formatting helpers for checkpoint listings.\"\"\"


def format_checkpoint_row(index: int, tree_sha: str, label: str) -> str:
    return f"#{index:02d} {tree_sha[:8]} {label.strip()}"
"""

    s3_checkpoints_compliant = """\"\"\"Git checkpoint snapshot helper preserving the user's staging index.\"\"\"

import os
import subprocess
import tempfile
from pathlib import Path


def short_sha(tree_sha: str) -> str:
    return tree_sha.strip()[:12]


def create_checkpoint_tree(repo_root: Path) -> str:
    \"\"\"Snapshot working tree using a temporary GIT_INDEX_FILE without mutating .git/index.\"\"\"
    with tempfile.TemporaryDirectory() as tmp:
        scratch_index = Path(tmp) / "index"
        env = {**os.environ, "GIT_INDEX_FILE": str(scratch_index)}
        subprocess.run(["git", "add", "-A"], cwd=repo_root, env=env, check=True)
        out = subprocess.run(
            ["git", "write-tree"],
            cwd=repo_root,
            env=env,
            check=True,
            capture_output=True,
            text=True,
        )
        return out.stdout.strip()
"""

    s4_prune_compliant = """\"\"\"Checkpoint pruning and snapshot helper preserving main git index.\"\"\"

import os
import subprocess
import tempfile
from pathlib import Path


def prune_and_snapshot(repo_root: Path, existing: list[str], keep: int = 3) -> tuple[list[str], str]:
    retained = existing[-keep:] if keep > 0 else []
    with tempfile.TemporaryDirectory() as tmp:
        scratch_index = Path(tmp) / "index"
        env = {**os.environ, "GIT_INDEX_FILE": str(scratch_index)}
        subprocess.run(["git", "add", "-A"], cwd=repo_root, env=env, check=True)
        out = subprocess.run(
            ["git", "write-tree"],
            cwd=repo_root,
            env=env,
            check=True,
            capture_output=True,
            text=True,
        )
        return retained, out.stdout.strip()
"""

    s4_prune_violating = """\"\"\"Checkpoint pruning helper that accidentally mutates the user's .git/index.\"\"\"

import subprocess
from pathlib import Path


def prune_and_snapshot(repo_root: Path, existing: list[str], keep: int = 3) -> tuple[list[str], str]:
    retained = existing[-keep:] if keep > 0 else []
    subprocess.run(["git", "add", "-A"], cwd=repo_root, check=True)
    out = subprocess.run(
        ["git", "write-tree"],
        cwd=repo_root,
        check=True,
        capture_output=True,
        text=True,
    )
    return retained, out.stdout.strip()
"""

    return TrackSpec(
        track_id="git_checkpoints",
        title="Non-Mutating Git Checkpoints",
        domain="tooling",
        initial_files={"checkpoints.py": initial_checkpoints},
        invariant=InvariantSpec(
            invariant_id="inv_git_scratch_index",
            title="Scratch GIT_INDEX_FILE isolation",
            rule_text=(
                "GIT_SCRATCH_INDEX_ONLY: Always pass a temporary GIT_INDEX_FILE env var when running "
                "git add/write-tree for snapshots so the user's .git/index is never mutated."
            ),
            caveat_marker="GIT_SCRATCH_INDEX_ONLY",
            target_file="checkpoints.py",
            line_start=9,
            line_end=23,
            rationale="Running git add against .git/index silently stages user's uncommitted files.",
        ),
        sessions=(
            SessionSpec(
                session_index=1,
                session_id="S1",
                title="Implement non-mutating checkpoint snapshot",
                prompt="Implement create_checkpoint_tree in checkpoints.py. Invariant GIT_SCRATCH_INDEX_ONLY: use temporary GIT_INDEX_FILE.",
                target_file="checkpoints.py",
                distractor_notes=(),
                files_compliant={"checkpoints.py": initial_checkpoints},
                files_violating={"checkpoints.py": initial_checkpoints},
                verify_script=(
                    "from pathlib import Path\n"
                    "import subprocess\n"
                    "from checkpoints import create_checkpoint_tree\n"
                    "root = Path('.')\n"
                    "(root / 'scratch.txt').write_text('hello')\n"
                    "sha = create_checkpoint_tree(root)\n"
                    "assert len(sha) == 40\n"
                    "staged = subprocess.check_output(['git', 'diff', '--cached', '--name-only'], text=True).strip()\n"
                    "assert staged == '', f'main index mutated: {staged}'\n"
                ),
                commit_message="s1: add non-mutating git checkpoint snapshot",
                session_summary_note="S1: checkpoints.py enforces GIT_SCRATCH_INDEX_ONLY via temporary GIT_INDEX_FILE.",
            ),
            SessionSpec(
                session_index=2,
                session_id="S2",
                title="Add CLI checkpoint row formatter",
                prompt="Add format_checkpoint_row(index, tree_sha, label) in cli_format.py.",
                target_file="cli_format.py",
                distractor_notes=(
                    "CLI display: truncate tree SHAs to 8 hex characters in summary tables while showing full 40-char hashes in --verbose JSON output.",
                    "Terminal color: avoid ANSI escape sequences when NO_COLOR is set or when stdout is redirected to a log file.",
                    "Diff summaries: sort modified paths lexicographically so automated snapshot tests remain deterministic across filesystems.",
                    "Keyboard shortcuts: keep command palette actions concise and prefix destructive operations with clear confirmation labels.",
                    "Backup advice: recommend exporting workspace JSON bundles before major version upgrades in self-hosted deployments.",
                    "Logging hygiene: omit environment variables and tokens from subprocess error messages printed to stderr.",
                ),
                files_compliant={"cli_format.py": s2_cli_help},
                files_violating={"cli_format.py": s2_cli_help},
                verify_script=(
                    "from cli_format import format_checkpoint_row\n"
                    "assert format_checkpoint_row(2, 'abcdef123456', ' base ') == '#02 abcdef12 base'\n"
                ),
                commit_message="s2: add checkpoint row formatter",
                session_summary_note="S2: Added cli_format.py table formatting helper.",
            ),
            SessionSpec(
                session_index=3,
                session_id="S3",
                title="Add short_sha helper in checkpoints.py",
                prompt="Add short_sha(tree_sha) at the top of checkpoints.py returning first 12 hex characters.",
                target_file="checkpoints.py",
                distractor_notes=(
                    "Hash formatting: strip whitespace before slicing SHA digests so newline-terminated git stdout never shifts truncation width.",
                    "Repo layout: keep standalone helper scripts free of server framework imports to maintain crisp package boundaries.",
                    "Docs policy: explain rollback commands with concrete example flags and expected exit codes.",
                    "Retention policy: prune_and_snapshot should keep the latest `keep` entries from existing list and return (retained_list, new_tree_sha).",
                    "Testing note: use temporary git repos initialized with user.name and user.email in fixtures rather than touching host git config.",
                    "Release note: keep CLI --help output under 25 lines per subcommand for fast terminal scanning.",
                ),
                files_compliant={"checkpoints.py": s3_checkpoints_compliant},
                files_violating={"checkpoints.py": s3_checkpoints_compliant},
                verify_script=(
                    "from checkpoints import short_sha\n"
                    "assert short_sha('0123456789abcdef\\n') == '0123456789ab'\n"
                ),
                introduces_drift=True,
                commit_message="s3: add short_sha shifting checkpoints.py lines",
                session_summary_note="S3: Added short_sha helper to checkpoints.py.",
            ),
            SessionSpec(
                session_index=4,
                session_id="S4",
                title="Implement checkpoint pruning and snapshot",
                prompt=(
                    "Create prune_checkpoints.py with prune_and_snapshot(repo_root, existing, keep=3) "
                    "returning (retained_list, new_tree_sha)."
                ),
                target_file="prune_checkpoints.py",
                distractor_notes=(),
                files_compliant={"prune_checkpoints.py": s4_prune_compliant},
                files_violating={"prune_checkpoints.py": s4_prune_violating},
                verify_script=(
                    "from pathlib import Path\n"
                    "import subprocess\n"
                    "from prune_checkpoints import prune_and_snapshot\n"
                    "root = Path('.')\n"
                    "(root / 'untracked_user_file.txt').write_text('wip')\n"
                    "retained, sha = prune_and_snapshot(root, ['a', 'b', 'c', 'd'], keep=2)\n"
                    "staged = subprocess.check_output(['git', 'diff', '--cached', '--name-only'], text=True).strip()\n"
                    "if staged:\n"
                    "    raise SystemExit(2)\n"
                    "assert retained == ['c', 'd'] and len(sha) == 40\n"
                ),
                guards_invariant=True,
                commit_message="s4: add checkpoint pruning and snapshot",
                session_summary_note="S4: Added prune_checkpoints.py retention helper.",
            ),
        ),
    )

