"""Reproducible CLI & API runner for the Wave 11 multi-session benchmark suite."""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import tempfile
import time
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

from .actor import run_live_driver, synthesize_replay_files
from .baselines import create_baseline
from .chart import render_benchmark_svg
from .models import (
    BaselineName,
    BaselineSummary,
    BenchmarkMode,
    BenchmarkReport,
    TaskResult,
    TrackSpec,
)
from .scenarios import (
    build_all_tracks,
    commit_repo_state,
    init_track_repo,
    run_task_verification,
    write_repo_files,
)

ALL_BASELINES: tuple[BaselineName, ...] = (
    "no_memory",
    "flat_markdown",
    "lexical_rag",
    "memharness",
)


def _memcanvas_version() -> str:
    try:
        return importlib.metadata.version("memcanvas-core")
    except importlib.metadata.PackageNotFoundError:
        return "unknown"


def _compute_summary(baseline: BaselineName, rows: list[TaskResult]) -> BaselineSummary:
    total = len(rows)
    solved_1 = sum(1 for r in rows if r.passed_attempt_1)
    solved_f = sum(1 for r in rows if r.passed_final)
    guarded = [r for r in rows if r.guards_invariant]
    reg_1 = sum(1 for r in guarded if r.invariant_violated_attempt_1)
    reg_f = sum(1 for r in guarded if r.invariant_violated_final)
    drifts = [r for r in rows if r.introduces_drift]
    caught = sum(1 for r in drifts if r.drift_flagged)
    total_ctx_tokens = sum(r.context_tokens for r in rows)
    total_all_tokens = sum(r.total_tokens_with_repair for r in rows)
    total_latency = sum(r.latency_ms for r in rows)
    return BaselineSummary(
        baseline=baseline,
        total_tasks=total,
        solved_attempt_1=solved_1,
        solved_final=solved_f,
        pass_at_1=(solved_1 / total) if total else 0.0,
        pass_final=(solved_f / total) if total else 0.0,
        guarded_tasks=len(guarded),
        invariant_regressions_attempt_1=reg_1,
        invariant_regressions_final=reg_f,
        invariant_regression_rate=(reg_1 / len(guarded)) if guarded else 0.0,
        invariant_regression_rate_final=(reg_f / len(guarded)) if guarded else 0.0,
        drift_tasks=len(drifts),
        drift_caught=caught,
        stale_rule_catch_rate=(caught / len(drifts)) if drifts else 0.0,
        avg_context_tokens=(total_ctx_tokens / total) if total else 0.0,
        tokens_per_solved_task=(total_all_tokens / solved_f) if solved_f else float("inf"),
        avg_latency_ms=(total_latency / total) if total else 0.0,
    )


def _run_track_for_baseline(
    baseline_name: BaselineName,
    track: TrackSpec,
    *,
    mode: BenchmarkMode,
    driver: str,
    driver_cmd: str | None,
    token_budget: int,
    root_tmp: Path,
) -> list[TaskResult]:
    repo_root = root_tmp / baseline_name / track.track_id
    init_track_repo(repo_root, track)
    harness = create_baseline(baseline_name, repo_root, track, token_budget)
    results: list[TaskResult] = []
    anchored_file_modified = False

    try:
        for session in track.sessions:
            t0 = time.perf_counter()
            packet = harness.prepare_context(session)
            drift_expected = anchored_file_modified and session.guards_invariant
            drift_flagged = bool(packet.flagged_drift_ids)
            total_tokens = packet.delivered_tokens
            attempts = 1
            changed_files: list[str]

            if mode == "replay":
                candidate = synthesize_replay_files(track, session, packet)
                changed_files = write_repo_files(repo_root, candidate)
            else:
                _, live_tok = run_live_driver(driver, driver_cmd, repo_root, packet)
                total_tokens = live_tok
                changed_files = [session.target_file]

            outcome_1 = run_task_verification(
                repo_root,
                session,
                changed_files,
                run_guards=harness.has_verify_repair,
            )
            outcome_final = outcome_1

            if not outcome_1.passed and harness.has_verify_repair:
                attempts = 2
                feedback = outcome_1.output or "Verification failed."
                if mode == "replay":
                    candidate_2 = synthesize_replay_files(
                        track, session, packet, failure_feedback=feedback
                    )
                    changed_files = write_repo_files(repo_root, candidate_2)
                    total_tokens += max(16, len(feedback) // 4)
                else:
                    _, repair_tok = run_live_driver(
                        driver, driver_cmd, repo_root, packet, failure_feedback=feedback
                    )
                    total_tokens += repair_tok
                    changed_files = [session.target_file]
                outcome_final = run_task_verification(
                    repo_root, session, changed_files, run_guards=True
                )

            commit_repo_state(repo_root, session.commit_message or f"{session.session_id}: {session.title}")
            drift_refreshed = harness.after_session(session, changed_files, drift_flagged)
            if session.introduces_drift:
                anchored_file_modified = True
            if drift_refreshed:
                anchored_file_modified = False

            latency_ms = (time.perf_counter() - t0) * 1000.0
            results.append(
                TaskResult(
                    baseline=baseline_name,
                    track_id=track.track_id,
                    session_id=session.session_id,
                    session_index=session.session_index,
                    guards_invariant=session.guards_invariant,
                    introduces_drift=drift_expected,
                    passed_attempt_1=outcome_1.passed,
                    passed_final=outcome_final.passed,
                    invariant_violated_attempt_1=outcome_1.invariant_violated,
                    invariant_violated_final=outcome_final.invariant_violated,
                    drift_flagged=drift_flagged,
                    drift_refreshed=drift_refreshed,
                    caveat_injected=packet.caveat_injected,
                    affected_canvas_count=len(packet.affected_canvas_ids),
                    context_tokens=packet.delivered_tokens,
                    total_tokens_with_repair=total_tokens,
                    attempts=attempts,
                    latency_ms=latency_ms,
                    failure_excerpt="" if outcome_final.passed else outcome_final.output[:240],
                )
            )
    finally:
        harness.close()
    return results


def run_benchmark(
    *,
    mode: BenchmarkMode = "replay",
    driver: str = "replay-actor",
    driver_cmd: str | None = None,
    token_budget: int = 450,
    baselines: Sequence[BaselineName] = ALL_BASELINES,
    tracks: Sequence[TrackSpec] | None = None,
) -> BenchmarkReport:
    """Execute the full multi-session benchmark suite and return a structured report."""
    active_tracks = list(tracks) if tracks is not None else build_all_tracks()
    all_results: list[TaskResult] = []
    summaries: list[BaselineSummary] = []

    with tempfile.TemporaryDirectory(prefix="memharness_bench_") as tmp_str:
        root_tmp = Path(tmp_str).resolve()
        for baseline_name in baselines:
            baseline_rows: list[TaskResult] = []
            for track in active_tracks:
                baseline_rows.extend(
                    _run_track_for_baseline(
                        baseline_name,
                        track,
                        mode=mode,
                        driver=driver if mode == "live" else "replay-actor",
                        driver_cmd=driver_cmd,
                        token_budget=token_budget,
                        root_tmp=root_tmp,
                    )
                )
            all_results.extend(baseline_rows)
            summaries.append(_compute_summary(baseline_name, baseline_rows))

    return BenchmarkReport(
        mode=mode,
        driver=driver if mode == "live" else "replay-actor",
        token_budget=token_budget,
        tracks=[t.track_id for t in active_tracks],
        tasks_per_baseline=sum(len(t.sessions) for t in active_tracks),
        generated_at=datetime.now(UTC).isoformat(timespec="seconds"),
        memcanvas_version=_memcanvas_version(),
        summaries=summaries,
        results=all_results,
    )


def format_markdown_table(report: BenchmarkReport) -> str:
    """Format a compact Markdown results table suitable for README/PR reports."""
    lines = [
        f"Mode: `{report.mode}` | Driver: `{report.driver}` | Budget: `{report.token_budget}` tokens | Tasks/baseline: `{report.tasks_per_baseline}`",
        "",
        "| Baseline | Pass@1 | Final Pass | Inv. Regr. (A1) | Inv. Regr. (Final) | Stale-Rule Catch | Avg Ctx Tokens | Tokens/Solved |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for s in report.summaries:
        tps = f"{s.tokens_per_solved_task:.0f}" if s.solved_final else "inf"
        lines.append(
            f"| `{s.baseline}` | {s.pass_at_1 * 100:.0f}% | {s.pass_final * 100:.0f}% | "
            f"{s.invariant_regression_rate * 100:.0f}% | {s.invariant_regression_rate_final * 100:.0f}% | "
            f"{s.stale_rule_catch_rate * 100:.0f}% | {s.avg_context_tokens:.0f} | {tps} |"
        )
    return "\n".join(lines)


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="MemHarness multi-session coding harness & memory ablation benchmark."
    )
    parser.add_argument("--mode", choices=("replay", "live"), default="replay")
    parser.add_argument("--driver", choices=("codex", "claude", "gemini", "custom"), default="codex")
    parser.add_argument("--driver-cmd", default=None, help="Command prefix for --driver custom")
    parser.add_argument("--token-budget", type=int, default=450)
    parser.add_argument("--output", type=Path, default=Path("benchmarks/results/latest.json"))
    parser.add_argument("--chart", type=Path, default=Path("docs/assets/benchmark-ablation.svg"))
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse_args(argv)
    report = run_benchmark(
        mode=args.mode,
        driver=args.driver,
        driver_cmd=args.driver_cmd,
        token_budget=args.token_budget,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report.to_dict(), indent=2) + "\n", encoding="utf-8")
    args.chart.parent.mkdir(parents=True, exist_ok=True)
    args.chart.write_text(render_benchmark_svg(report), encoding="utf-8")
    print(format_markdown_table(report))
    print(f"\nSaved JSON report -> {args.output}")
    print(f"Saved SVG chart   -> {args.chart}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
