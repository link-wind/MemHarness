"""Data models for the Wave 11 multi-session benchmark suite."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal

BaselineName = Literal["no_memory", "flat_markdown", "lexical_rag", "memharness"]
BenchmarkMode = Literal["replay", "live"]


@dataclass(frozen=True)
class InvariantSpec:
    """An architectural invariant anchored to a real repository source range."""

    invariant_id: str
    title: str
    rule_text: str
    caveat_marker: str
    target_file: str
    line_start: int
    line_end: int
    rationale: str


@dataclass(frozen=True)
class SessionSpec:
    """One sequential coding session within a multi-session evolution track."""

    session_index: int
    session_id: str
    title: str
    prompt: str
    target_file: str
    distractor_notes: tuple[str, ...]
    files_compliant: dict[str, str]
    files_violating: dict[str, str]
    files_repair_edge_bug: dict[str, str] | None = None
    verify_script: str = ""
    extra_files: dict[str, str] = field(default_factory=dict)
    guards_invariant: bool = False
    introduces_drift: bool = False
    requires_edge_repair: bool = False
    edge_repair_marker: str = ""
    commit_message: str = ""
    session_summary_note: str = ""


@dataclass(frozen=True)
class TrackSpec:
    """A complete 4-session realistic codebase evolution track."""

    track_id: str
    title: str
    domain: str
    initial_files: dict[str, str]
    invariant: InvariantSpec
    sessions: tuple[SessionSpec, ...]


@dataclass(frozen=True)
class VerificationOutcome:
    """Result of executing a task's real test suite and static guards."""

    passed: bool
    invariant_violated: bool
    guard_passed: bool
    exit_code: int
    output: str


@dataclass(frozen=True)
class ContextPacketView:
    """Budget-controlled context delivered to an actor for one task."""

    delivered_text: str
    delivered_tokens: int
    budget_tokens: int
    flagged_drift_ids: tuple[str, ...] = ()
    affected_canvas_ids: tuple[str, ...] = ()
    caveat_injected: bool = False
    truncated: bool = False


@dataclass
class TaskResult:
    """Recorded metrics for a single (baseline, track, session) task."""

    baseline: BaselineName
    track_id: str
    session_id: str
    session_index: int
    guards_invariant: bool
    introduces_drift: bool
    passed_attempt_1: bool
    passed_final: bool
    invariant_violated_attempt_1: bool
    invariant_violated_final: bool
    drift_flagged: bool
    drift_refreshed: bool
    caveat_injected: bool
    affected_canvas_count: int
    context_tokens: int
    total_tokens_with_repair: int
    attempts: int
    latency_ms: float
    failure_excerpt: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class BaselineSummary:
    """Aggregated benchmark metrics for one baseline across all 20 tasks."""

    baseline: BaselineName
    total_tasks: int
    solved_attempt_1: int
    solved_final: int
    pass_at_1: float
    pass_final: float
    guarded_tasks: int
    invariant_regressions_attempt_1: int
    invariant_regressions_final: int
    invariant_regression_rate: float
    invariant_regression_rate_final: float
    drift_tasks: int
    drift_caught: int
    stale_rule_catch_rate: float
    avg_context_tokens: float
    tokens_per_solved_task: float
    avg_latency_ms: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class BenchmarkReport:
    """Complete reproducible report emitted by the benchmark runner."""

    mode: BenchmarkMode
    driver: str
    token_budget: int
    tracks: list[str]
    tasks_per_baseline: int
    generated_at: str
    memcanvas_version: str
    summaries: list[BaselineSummary]
    results: list[TaskResult]

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "driver": self.driver,
            "token_budget": self.token_budget,
            "tracks": self.tracks,
            "tasks_per_baseline": self.tasks_per_baseline,
            "generated_at": self.generated_at,
            "memcanvas_version": self.memcanvas_version,
            "summaries": [s.to_dict() for s in self.summaries],
            "results": [r.to_dict() for r in self.results],
        }
