"""Zero-dependency publication-grade SVG chart generator for benchmark reports."""

from __future__ import annotations

from html import escape

from .models import BaselineSummary, BenchmarkReport

_LABELS = {
    "no_memory": "No Memory",
    "flat_markdown": "Flat MD",
    "lexical_rag": "Lexical RAG",
    "memharness": "MemHarness",
}

_COLORS = {
    "no_memory": "#6e7681",
    "flat_markdown": "#d29922",
    "lexical_rag": "#58a6ff",
    "memharness": "#3fb950",
}

_BG = "#0d1117"
_PANEL_BG = "#161b22"
_BORDER = "#30363d"
_TEXT = "#e6edf3"
_MUTED = "#8b949e"
_GRID = "#21262d"


def _panel_frame(x: int, y: int, w: int, h: int, title: str, subtitle: str) -> list[str]:
    return [
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{_PANEL_BG}" stroke="{_BORDER}" stroke-width="1"/>',
        f'<text x="{x + 18}" y="{y + 26}" fill="{_TEXT}" font-size="14" font-weight="600">{escape(title)}</text>',
        f'<text x="{x + 18}" y="{y + 44}" fill="{_MUTED}" font-size="11">{escape(subtitle)}</text>',
    ]


def _bar_panel(
    x: int,
    y: int,
    w: int,
    h: int,
    title: str,
    subtitle: str,
    summaries: list[BaselineSummary],
    values: list[float],
    *,
    max_val: float,
    unit: str,
    secondary_values: list[float] | None = None,
    secondary_label: str = "",
    primary_label: str = "",
) -> list[str]:
    parts = _panel_frame(x, y, w, h, title, subtitle)
    plot_x = x + 46
    plot_y = y + 66
    plot_w = w - 66
    plot_h = h - 114
    safe_max = max(max_val, 1.0)

    for step in range(5):
        frac = step / 4.0
        gy = plot_y + plot_h - frac * plot_h
        tick_val = safe_max * frac
        label = f"{tick_val:.0f}{unit}"
        parts.append(f'<line x1="{plot_x}" y1="{gy:.1f}" x2="{plot_x + plot_w}" y2="{gy:.1f}" stroke="{_GRID}" stroke-width="1"/>')
        parts.append(f'<text x="{plot_x - 8}" y="{gy + 4:.1f}" text-anchor="end" fill="{_MUTED}" font-size="10">{escape(label)}</text>')

    count = max(len(summaries), 1)
    slot_w = plot_w / count
    for idx, (summary, val) in enumerate(zip(summaries, values, strict=True)):
        color = _COLORS.get(summary.baseline, "#58a6ff")
        name = _LABELS.get(summary.baseline, summary.baseline)
        cx = plot_x + slot_w * idx + slot_w / 2.0

        if secondary_values is not None:
            val2 = secondary_values[idx]
            bw = min(28.0, slot_w * 0.30)
            gap = 4.0
            h1 = max(2.0, (val / safe_max) * plot_h) if val > 0 else 0.0
            h2 = max(2.0, (val2 / safe_max) * plot_h) if val2 > 0 else 0.0
            x1 = cx - bw - gap / 2.0
            x2 = cx + gap / 2.0
            parts.append(
                f'<rect x="{x1:.1f}" y="{plot_y + plot_h - h1:.1f}" width="{bw:.1f}" height="{h1:.1f}" rx="4" fill="{color}" fill-opacity="0.48"/>'
            )
            parts.append(
                f'<rect x="{x2:.1f}" y="{plot_y + plot_h - h2:.1f}" width="{bw:.1f}" height="{h2:.1f}" rx="4" fill="{color}"/>'
            )
            parts.append(
                f'<text x="{x1 + bw / 2:.1f}" y="{plot_y + plot_h - h1 - 5:.1f}" text-anchor="middle" fill="{_MUTED}" font-size="9.5">{val:.0f}</text>'
            )
            parts.append(
                f'<text x="{x2 + bw / 2:.1f}" y="{plot_y + plot_h - h2 - 5:.1f}" text-anchor="middle" fill="{_TEXT}" font-size="9.5" font-weight="600">{val2:.0f}</text>'
            )
        else:
            bw = min(46.0, slot_w * 0.50)
            bh = max(2.0, (val / safe_max) * plot_h) if val > 0 else 0.0
            bx = cx - bw / 2.0
            parts.append(
                f'<rect x="{bx:.1f}" y="{plot_y + plot_h - bh:.1f}" width="{bw:.1f}" height="{bh:.1f}" rx="4" fill="{color}"/>'
            )
            val_text = f"{val:.0f}{unit}"
            parts.append(
                f'<text x="{cx:.1f}" y="{plot_y + plot_h - bh - 6:.1f}" text-anchor="middle" fill="{_TEXT}" font-size="10.5" font-weight="600">{escape(val_text)}</text>'
            )

        parts.append(f'<text x="{cx:.1f}" y="{plot_y + plot_h + 18:.1f}" text-anchor="middle" fill="{_TEXT}" font-size="11">{escape(name)}</text>')

    if secondary_values is not None and primary_label and secondary_label:
        lx = x + w - 18
        parts.append(
            f'<text x="{lx}" y="{y + 26}" text-anchor="end" fill="{_MUTED}" font-size="10">'
            f'{escape(primary_label)} (light) · {escape(secondary_label)} (solid)</text>'
        )
    return parts


def render_benchmark_svg(report: BenchmarkReport) -> str:
    """Render a self-contained dark-card SVG summarizing all 4 baselines."""
    width, height = 980, 560
    summaries = report.summaries
    mode_badge = f"mode={report.mode} · driver={report.driver} · budget={report.token_budget} tok · {report.tasks_per_baseline} tasks/baseline"

    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif">',
        f'<rect x="0" y="0" width="{width}" height="{height}" rx="14" fill="{_BG}" stroke="{_BORDER}" stroke-width="1"/>',
        f'<text x="28" y="38" fill="{_TEXT}" font-size="20" font-weight="700">MemHarness Multi-Session Coding &amp; Memory Ablation</text>',
        f'<text x="28" y="60" fill="{_MUTED}" font-size="12">{escape(mode_badge)}</text>',
    ]

    pw, ph = 450, 214
    left_x, right_x = 28, 502
    top_y, bot_y = 82, 316

    lines.extend(
        _bar_panel(
            left_x,
            top_y,
            pw,
            ph,
            "Task Pass Rate (%)",
            "Higher is better · 5 tracks × 4 sequential sessions",
            summaries,
            [s.pass_at_1 * 100.0 for s in summaries],
            secondary_values=[s.pass_final * 100.0 for s in summaries],
            max_val=100.0,
            unit="%",
            primary_label="Pass@1",
            secondary_label="Final",
        )
    )
    lines.extend(
        _bar_panel(
            right_x,
            top_y,
            pw,
            ph,
            "Invariant Regression Rate (%)",
            "Lower is better · Guarded S4 tasks violating S1 invariant",
            summaries,
            [s.invariant_regression_rate * 100.0 for s in summaries],
            secondary_values=[s.invariant_regression_rate_final * 100.0 for s in summaries],
            max_val=100.0,
            unit="%",
            primary_label="Attempt 1",
            secondary_label="Final",
        )
    )
    lines.extend(
        _bar_panel(
            left_x,
            bot_y,
            pw,
            ph,
            "Stale-Rule Catch Rate (%)",
            "Higher is better · Drifted SHA-256 code_ref flagged before edit",
            summaries,
            [s.stale_rule_catch_rate * 100.0 for s in summaries],
            max_val=100.0,
            unit="%",
        )
    )
    max_tok = max([s.avg_context_tokens for s in summaries] + [float(report.token_budget)])
    lines.extend(
        _bar_panel(
            right_x,
            bot_y,
            pw,
            ph,
            "Avg Context Tokens / Task",
            f"Shared budget ceiling: {report.token_budget} tokens",
            summaries,
            [s.avg_context_tokens for s in summaries],
            max_val=max(500.0, ((int(max_tok) + 99) // 100) * 100.0),
            unit="",
        )
    )

    lines.append(
        f'<text x="28" y="{height - 14}" fill="{_MUTED}" font-size="10.5">'
        'Replay mode exercises real Git repos, real MemCanvasWorkspace SQLite DB, SHA-256 drift detection, '
        'trace_impact, and real pytest/assertion verification under a strict information-barrier actor.</text>'
    )
    lines.append("</svg>")
    return "\n".join(lines) + "\n"
