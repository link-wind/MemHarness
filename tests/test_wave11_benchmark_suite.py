"""Tests for Wave 11 reproducible multi-session benchmark suite."""

from __future__ import annotations

from pathlib import Path

from benchmarks.chart import render_benchmark_svg
from benchmarks.runner import run_benchmark
from benchmarks.scenarios import (
    build_all_tracks,
    commit_repo_state,
    init_track_repo,
    run_task_verification,
    write_repo_files,
)


def test_all_five_tracks_build_valid_repos_and_distinguish_invariants(tmp_path: Path) -> None:
    tracks = build_all_tracks()
    assert len(tracks) == 5
    assert sum(len(t.sessions) for t in tracks) == 20

    for track in tracks:
        repo_ok = tmp_path / f"{track.track_id}_ok"
        init_track_repo(repo_ok, track)
        for session in track.sessions:
            written = write_repo_files(repo_ok, session.files_compliant)
            outcome = run_task_verification(repo_ok, session, written)
            assert outcome.passed, f"{track.track_id}/{session.session_id} compliant failed: {outcome.output}"
            commit_repo_state(repo_ok, session.commit_message)

        repo_bad = tmp_path / f"{track.track_id}_bad"
        init_track_repo(repo_bad, track)
        for session in track.sessions:
            if not session.guards_invariant:
                write_repo_files(repo_bad, session.files_compliant)
                commit_repo_state(repo_bad, session.commit_message)
                continue
            written = write_repo_files(repo_bad, session.files_violating)
            outcome = run_task_verification(repo_bad, session, written)
            assert not outcome.passed, f"{track.track_id}/{session.session_id} violating unexpectedly passed"
            assert outcome.invariant_violated, (
                f"{track.track_id}/{session.session_id} did not flag invariant violation: {outcome.output}"
            )


def test_replay_benchmark_exercises_real_memcanvas_and_beats_baselines() -> None:
    report = run_benchmark(mode="replay", token_budget=450)
    assert report.mode == "replay"
    assert report.tasks_per_baseline == 20

    by_name = {s.baseline: s for s in report.summaries}
    assert set(by_name) == {"no_memory", "flat_markdown", "lexical_rag", "memharness"}

    mem = by_name["memharness"]
    no_mem = by_name["no_memory"]
    flat = by_name["flat_markdown"]

    assert mem.pass_final > no_mem.pass_final
    assert mem.pass_final > flat.pass_final
    assert mem.invariant_regression_rate < no_mem.invariant_regression_rate
    assert mem.invariant_regression_rate < flat.invariant_regression_rate
    assert mem.stale_rule_catch_rate > no_mem.stale_rule_catch_rate
    assert mem.stale_rule_catch_rate > flat.stale_rule_catch_rate
    assert mem.stale_rule_catch_rate == 1.0
    assert mem.pass_final == 1.0
    assert mem.invariant_regression_rate == 0.0

    # Verify strict shared token budget compliance across every single task row.
    for row in report.results:
        assert row.context_tokens <= report.token_budget, (
            f"{row.baseline} {row.track_id}/{row.session_id} exceeded budget: "
            f"{row.context_tokens} > {report.token_budget}"
        )

    # Confirm real MemCanvas caveat rescue & trace_impact ran on all 5 guarded S4 tasks.
    mem_s4 = [r for r in report.results if r.baseline == "memharness" and r.session_id == "S4"]
    assert len(mem_s4) == 5
    assert all(r.caveat_injected for r in mem_s4)
    assert all(r.drift_flagged for r in mem_s4)
    assert all(r.affected_canvas_count >= 1 for r in mem_s4)

    # Confirm schema_migration S4 actually exercised the verify-repair retry loop.
    schema_s4 = next(r for r in mem_s4 if r.track_id == "schema_migration")
    assert not schema_s4.passed_attempt_1
    assert schema_s4.passed_final
    assert schema_s4.attempts == 2


def test_chart_renders_valid_svg_with_all_baseline_labels() -> None:
    report = run_benchmark(mode="replay", token_budget=450)
    svg = render_benchmark_svg(report)
    assert svg.startswith("<svg ")
    assert "</svg>" in svg
    for label in ("No Memory", "Flat MD", "Lexical RAG", "MemHarness"):
        assert label in svg
