"""Zero-dependency single-file HTML report generators for audits and verified runs."""

from __future__ import annotations

import html
from collections.abc import Mapping, Sequence
from typing import Any

_CSS = """
:root {
  color-scheme: dark light;
  --bg: #0f1117;
  --card: #171a23;
  --border: #2a2f3d;
  --text: #e6e9f2;
  --muted: #98a2b3;
  --ok: #22c55e;
  --warn: #f59e0b;
  --fail: #ef4444;
  --info: #38bdf8;
  --code-bg: #0b0d12;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #f6f8fb;
    --card: #ffffff;
    --border: #d8dee9;
    --text: #111827;
    --muted: #4b5563;
    --ok: #15803d;
    --warn: #b45309;
    --fail: #b91c1c;
    --info: #0369a1;
    --code-bg: #f1f5f9;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 24px;
  font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
}
.container { max-width: 1100px; margin: 0 auto; }
header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
}
h1 { font-size: 1.35rem; margin: 0; }
h2 { font-size: 1.05rem; margin: 0 0 12px; }
.meta { color: var(--muted); font-size: 0.85rem; margin-top: 4px; word-break: break-all; }
.badge {
  display: inline-block;
  padding: 4px 12px;
  border-radius: 999px;
  font-weight: 700;
  font-size: 0.8rem;
  letter-spacing: 0.04em;
  border: 1px solid currentColor;
}
.badge-pass, .badge-verified { color: var(--ok); }
.badge-warn, .badge-dry_run { color: var(--warn); }
.badge-fail { color: var(--fail); }
.badge-hard { color: var(--fail); font-size: 0.72rem; padding: 1px 7px; }
.badge-soft { color: var(--info); font-size: 0.72rem; padding: 1px 7px; }
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
  margin-bottom: 18px;
}
.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 16px;
  margin-bottom: 16px;
}
.kpi-label { color: var(--muted); font-size: 0.76rem; text-transform: uppercase; }
.kpi-value { font-size: 1.25rem; font-weight: 700; margin-top: 4px; }
table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
th, td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}
th { color: var(--muted); font-weight: 600; font-size: 0.78rem; }
code, pre {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.82rem;
}
pre {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 8px 0 0;
}
.empty { color: var(--muted); font-size: 0.86rem; margin: 0; }
.pill-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
.pill {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 0.8rem;
}
details { margin-top: 8px; }
summary { cursor: pointer; color: var(--info); font-size: 0.83rem; }
"""


def _esc(value: Any) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def _badge(label: str, extra_cls: str = "") -> str:
    cls = extra_cls or f"badge-{label.lower()}"
    return f'<span class="badge {_esc(cls)}">{_esc(label)}</span>'


def _kpi(label: str, value: Any) -> str:
    return (
        '<div class="card" style="margin-bottom:0">'
        f'<div class="kpi-label">{_esc(label)}</div>'
        f'<div class="kpi-value">{_esc(value)}</div>'
        "</div>"
    )


def _page(title: str, header_meta: str, verdict: str, body: str) -> str:
    return (
        "<!doctype html>"
        '<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"<title>{_esc(title)}</title><style>{_CSS}</style></head>"
        "<body><div class=\"container\">"
        "<header>"
        f"<div><h1>{_esc(title)}</h1><div class=\"meta\">{_esc(header_meta)}</div></div>"
        f"{_badge(verdict)}"
        "</header>"
        f"{body}"
        "</div></body></html>\n"
    )


def _render_invariants_section(invariants: Sequence[Mapping[str, Any]]) -> str:
    if not invariants:
        return '<section class="card"><h2>Governing Invariants</h2><p class="empty">None matched changed files.</p></section>'
    rows = []
    for item in invariants:
        flag = _badge("HARD", "badge-hard") if item.get("hard") else _badge("INFO", "badge-soft")
        files = ", ".join(str(f) for f in item.get("matched_files") or ())
        rows.append(
            "<tr>"
            f"<td><code>{_esc(item.get('node_id'))}</code></td>"
            f"<td>{_esc(item.get('kind'))}</td>"
            f"<td>{flag}</td>"
            f"<td><strong>{_esc(item.get('title'))}</strong><div class=\"meta\">{_esc(item.get('content'))}</div></td>"
            f"<td><code>{_esc(files)}</code></td>"
            "</tr>"
        )
    return (
        '<section class="card"><h2>Governing Invariants</h2>'
        "<table><thead><tr><th>Node</th><th>Kind</th><th>Level</th>"
        "<th>Title &amp; Content</th><th>Matched Files</th></tr></thead>"
        f"<tbody>{''.join(rows)}</tbody></table></section>"
    )


def _render_drift_section(drifted: Sequence[Mapping[str, Any]]) -> str:
    if not drifted:
        return '<section class="card"><h2>Drifted code_ref SHA-256 Anchors</h2><p class="empty">No drifted anchors detected.</p></section>'
    rows = []
    for item in drifted:
        flag = _badge("HARD", "badge-hard") if item.get("hard") else _badge("SOFT", "badge-soft")
        exp_sha = str(item.get("expected_sha256") or "")[:12]
        cur_sha = str(item.get("current_sha256") or "")[:12]
        impact = f"{item.get('impacted_node_count', 0)} nodes / {item.get('impacted_canvas_count', 0)} canvases"
        rows.append(
            "<tr>"
            f"<td><code>{_esc(item.get('node_id'))}</code><div class=\"meta\">{_esc(item.get('node_title'))}</div></td>"
            f"<td>{flag}</td>"
            f"<td><code>{_esc(item.get('path'))}</code></td>"
            f"<td>{_esc(item.get('reason'))}<div class=\"meta\"><code>{_esc(exp_sha)} -&gt; {_esc(cur_sha)}</code></div></td>"
            f"<td>{_esc(impact)}</td>"
            "</tr>"
        )
    return (
        '<section class="card"><h2>Drifted code_ref SHA-256 Anchors</h2>'
        "<table><thead><tr><th>Node</th><th>Level</th><th>File</th>"
        "<th>Reason / SHA-256</th><th>Downstream Impact</th></tr></thead>"
        f"<tbody>{''.join(rows)}</tbody></table></section>"
    )


def _render_guards_section(guards: Mapping[str, Any]) -> str:
    if not guards or not guards.get("enabled", True):
        return '<section class="card"><h2>Architecture Guards</h2><p class="empty">Skipped (--no-guards).</p></section>'
    passed = bool(guards.get("passed"))
    badge = _badge("PASS" if passed else "FAIL")
    diag_lines = [str(line) for line in guards.get("diagnostics") or ()]
    details = ""
    if diag_lines:
        details = f"<pre>{_esc(chr(10).join(diag_lines))}</pre>"
    elif guards.get("stdout"):
        details = f"<pre>{_esc(guards.get('stdout'))}</pre>"
    return (
        '<section class="card"><h2>Architecture Guards '
        f"{badge}</h2>"
        f'<div class="meta">Exit code: {_esc(guards.get("exit_code"))}</div>'
        f"{details}</section>"
    )


def _render_changed_files(files: Sequence[str]) -> str:
    if not files:
        return '<section class="card"><h2>Changed Files</h2><p class="empty">Working tree clean.</p></section>'
    items = "".join(f'<li class="pill"><code>{_esc(path)}</code></li>' for path in files)
    return f'<section class="card"><h2>Changed Files ({len(files)})</h2><ul class="pill-list">{items}</ul></section>'


def render_audit_html(audit: Mapping[str, Any]) -> str:
    """Render a standalone single-file HTML audit report with full XSS escaping."""
    verdict = str(audit.get("verdict") or "PASS").upper()
    invariants = audit.get("governing_invariants") or ()
    drifted = audit.get("drifted_anchors") or ()
    changed = audit.get("changed_files") or ()
    guards = audit.get("guards") or {}
    meta = f"Canvas: {audit.get('canvas_id')} | Workdir: {audit.get('workdir')} | Strict: {audit.get('strict')}"
    if audit.get("base_ref"):
        meta += f" | Base: {audit.get('base_ref')}"
    kpis = (
        '<div class="grid">'
        f"{_kpi('Changed Files', len(changed))}"
        f"{_kpi('Governing Invariants', len(invariants))}"
        f"{_kpi('Drifted Anchors', len(drifted))}"
        f"{_kpi('Guards', 'SKIP' if not guards.get('enabled', True) else ('PASS' if guards.get('passed') else 'FAIL'))}"
        "</div>"
    )
    body = "".join(
        [
            kpis,
            _render_invariants_section(invariants),
            _render_drift_section(drifted),
            _render_guards_section(guards),
            _render_changed_files(changed),
        ]
    )
    return _page("MemHarness Audit Report", meta, verdict, body)


def render_run_trace_html(trace: Mapping[str, Any]) -> str:
    """Render a standalone single-file HTML verify-repair run trace report."""
    verdict = str(trace.get("verdict") or trace.get("status") or "FAIL").upper()
    attempts = trace.get("attempts") or ()
    promoted = trace.get("promoted_memory") or ()
    final_audit = trace.get("final_audit") or {}
    meta = (
        f"Driver: {trace.get('driver')} | Canvas: {trace.get('canvas_id')} | "
        f"Workdir: {trace.get('exec_dir') or trace.get('workdir')} | "
        f"Verify: {trace.get('verify_cmd') or 'none'}"
    )
    telemetry = (
        '<div class="grid">'
        f"{_kpi('Attempts', len(attempts))}"
        f"{_kpi('Ambient Hits', trace.get('ambient_hits', 0))}"
        f"{_kpi('Hard Caveats', trace.get('caveat_count', 0))}"
        f"{_kpi('Prompt Chars', trace.get('rendered_prompt_chars', 0))}"
        f"{_kpi('Budget', trace.get('working_budget', 0))}"
        f"{_kpi('Promoted Memory', len(promoted))}"
        "</div>"
    )
    attempt_rows = []
    for att in attempts:
        v_rc = att.get("verify_rc")
        v_label = "n/a" if v_rc is None else str(v_rc)
        inj = "Yes" if att.get("repair_injected") else "No"
        detail_parts = []
        if att.get("verify_output_tail"):
            detail_parts.append(
                f"<details><summary>Verification output tail</summary><pre>{_esc(att.get('verify_output_tail'))}</pre></details>"
            )
        if att.get("repair_feedback"):
            detail_parts.append(
                f"<details><summary>Repair packet generated for next attempt</summary><pre>{_esc(att.get('repair_feedback'))}</pre></details>"
            )
        attempt_rows.append(
            "<tr>"
            f"<td>#{_esc(att.get('attempt'))}</td>"
            f"<td><code>{_esc(att.get('driver_rc'))}</code></td>"
            f"<td><code>{_esc(v_label)}</code></td>"
            f"<td>{_badge(str(att.get('audit_verdict') or 'PASS').upper())}</td>"
            f"<td>{_esc(att.get('duration_ms'))} ms</td>"
            f"<td>{_esc(inj)}</td>"
            f"<td>{''.join(detail_parts) or '<span class=\"empty\">—</span>'}</td>"
            "</tr>"
        )
    timeline = (
        '<section class="card"><h2>Verify-Repair Timeline</h2>'
        "<table><thead><tr><th>Attempt</th><th>Driver RC</th><th>Verify RC</th>"
        "<th>Audit</th><th>Duration</th><th>Repair Injected</th><th>Details</th></tr></thead>"
        f"<tbody>{''.join(attempt_rows)}</tbody></table></section>"
    )
    if promoted:
        mem_rows = "".join(
            f"<tr><td><code>{_esc(item.get('node_id'))}</code></td>"
            f"<td>{_esc(item.get('action'))}</td>"
            f"<td>{_esc(item.get('content') or item.get('title') or item)}</td></tr>"
            for item in promoted
        )
        mem_sec = (
            '<section class="card"><h2>Promoted Verified Memory</h2>'
            "<table><thead><tr><th>Node</th><th>Action</th><th>Summary</th></tr></thead>"
            f"<tbody>{mem_rows}</tbody></table></section>"
        )
    else:
        mem_sec = (
            '<section class="card"><h2>Promoted Verified Memory</h2>'
            '<p class="empty">No memory promoted (verification did not pass or --capture-verified omitted).</p></section>'
        )
    audit_parts = []
    if final_audit:
        audit_parts.append(_render_invariants_section(final_audit.get("governing_invariants") or ()))
        audit_parts.append(_render_drift_section(final_audit.get("drifted_anchors") or ()))
        audit_parts.append(_render_guards_section(final_audit.get("guards") or {}))
    body = "".join([telemetry, timeline, mem_sec, *audit_parts])
    return _page("MemHarness Verified Run Trace", meta, verdict, body)
