"""Four fair, budget-controlled memory & harness baselines."""

from __future__ import annotations

import math
import re
from collections import Counter
from pathlib import Path

from memcanvas.compiler.context_compiler import estimate_tokens
from memcanvas.compiler.task_packet import build_coding_task_packet
from memcanvas.domain.models import Attachment, CapsuleContract, ContractClaim
from memcanvas.engine.artifacts import hydrate_code_ref_attachment
from memcanvas.engine.repo_sync import (
    analyze_canvas_drift,
    bind_workspace_repo,
    refresh_canvas_code_refs,
)
from memcanvas.workspace import MemCanvasWorkspace

from .models import BaselineName, ContextPacketView, SessionSpec, TrackSpec

_TOKEN_RE = re.compile(r"[a-zA-Z0-9_]{2,}")
_STOPWORDS = frozenset(
    "the and for with from into that this are was use using non per not all can when "
    "before after must only to in of on by as at or is be an it no if".split()
)


def _tokenize_lexical(text: str) -> Counter[str]:
    return Counter(tok.lower() for tok in _TOKEN_RE.findall(text) if tok.lower() not in _STOPWORDS)


def _clip_to_tokens(text: str, budget_tokens: int, *, keep_tail: bool = False) -> tuple[str, bool]:
    """Deterministically clip text to stay strictly within budget_tokens."""
    if budget_tokens <= 0:
        return "", bool(text)
    if estimate_tokens(text) <= budget_tokens:
        return text, False
    char_limit = max(12, budget_tokens * 4 - 4)
    while char_limit > 0:
        if keep_tail:
            candidate = f"...{text[-char_limit:].lstrip()}"
        else:
            candidate = f"{text[:char_limit].rstrip()}..."
        if estimate_tokens(candidate) <= budget_tokens:
            return candidate, True
        char_limit -= 16
    return "", True


class BaseMemoryHarness:
    """Shared interface implemented by all 4 benchmark baselines."""

    name: BaselineName
    has_verify_repair: bool = False

    def __init__(self, repo_root: Path, track: TrackSpec, token_budget: int) -> None:
        self.repo_root = repo_root.resolve()
        self.track = track
        self.token_budget = token_budget

    def prepare_context(self, session: SessionSpec) -> ContextPacketView:
        raise NotImplementedError

    def after_session(self, session: SessionSpec, changed_files: list[str], drift_flagged: bool) -> bool:
        """Persist session knowledge; return True if a drifted anchor was refreshed."""
        return False

    def close(self) -> None:
        return None


class NoMemoryBaseline(BaseMemoryHarness):
    """Fresh stateless context: prompt + bounded excerpt of the target file only."""

    name: BaselineName = "no_memory"

    def prepare_context(self, session: SessionSpec) -> ContextPacketView:
        target_path = self.repo_root / session.target_file
        excerpt = ""
        if target_path.exists():
            excerpt = target_path.read_text(encoding="utf-8")
        raw = f"# Task\n{session.prompt}\n\n# File: {session.target_file}\n{excerpt}"
        text, truncated = _clip_to_tokens(raw, self.token_budget)
        return ContextPacketView(
            delivered_text=text,
            delivered_tokens=estimate_tokens(text),
            budget_tokens=self.token_budget,
            truncated=truncated,
        )


class FlatMarkdownBaseline(BaseMemoryHarness):
    """Append-only AGENTS.md file truncated to token_budget (keeps latest rules)."""

    name: BaselineName = "flat_markdown"

    def __init__(self, repo_root: Path, track: TrackSpec, token_budget: int) -> None:
        super().__init__(repo_root, track, token_budget)
        self.agents_md = repo_root / "AGENTS.md"
        self.agents_md.write_text("# Project Notes\n", encoding="utf-8")

    def prepare_context(self, session: SessionSpec) -> ContextPacketView:
        notes = self.agents_md.read_text(encoding="utf-8")
        header = f"# Task\n{session.prompt}\n\n# AGENTS.md\n"
        remaining = max(0, self.token_budget - estimate_tokens(header))
        # Append-only logs keep newest session notes under a fixed context window.
        clipped_notes, truncated = _clip_to_tokens(notes, remaining, keep_tail=True)
        text = f"{header}{clipped_notes}"
        return ContextPacketView(
            delivered_text=text,
            delivered_tokens=estimate_tokens(text),
            budget_tokens=self.token_budget,
            truncated=truncated,
        )

    def after_session(self, session: SessionSpec, changed_files: list[str], drift_flagged: bool) -> bool:
        lines = [f"\n## {session.session_id}: {session.title}"]
        if session.session_index == 1:
            lines.append(f"- Rule: {self.track.invariant.rule_text}")
        if session.session_summary_note:
            lines.append(f"- {session.session_summary_note}")
        for note in session.distractor_notes:
            lines.append(f"- {note}")
        with self.agents_md.open("a", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
        return False


class LexicalRagBaseline(BaseMemoryHarness):
    """Flat TF-IDF chunk retrieval over unanchored session text notes."""

    name: BaselineName = "lexical_rag"

    def __init__(self, repo_root: Path, track: TrackSpec, token_budget: int) -> None:
        super().__init__(repo_root, track, token_budget)
        self.chunks: list[str] = []

    def _score_chunks(self, query: str) -> list[tuple[float, str]]:
        q_tokens = _tokenize_lexical(query)
        if not q_tokens or not self.chunks:
            return []
        doc_tokens = [_tokenize_lexical(c) for c in self.chunks]
        n_docs = len(doc_tokens)
        df: Counter[str] = Counter()
        for counts in doc_tokens:
            for term in counts:
                df[term] += 1
        scored: list[tuple[float, str]] = []
        for chunk, counts in zip(self.chunks, doc_tokens, strict=True):
            dot = 0.0
            norm_d = 0.0
            for term, tf in counts.items():
                idf = math.log((1.0 + n_docs) / (1.0 + df[term])) + 1.0
                weight = tf * idf
                norm_d += weight * weight
                if term in q_tokens:
                    dot += weight * (q_tokens[term] * idf)
            if dot > 0.0 and norm_d > 0.0:
                scored.append((dot / math.sqrt(norm_d), chunk))
        scored.sort(key=lambda item: (-item[0], item[1]))
        return scored

    def prepare_context(self, session: SessionSpec) -> ContextPacketView:
        header = f"# Task\n{session.prompt}\n\n# Retrieved Chunks\n"
        remaining = max(0, self.token_budget - estimate_tokens(header))
        picked: list[str] = []
        used = 0
        truncated = False
        for _, chunk in self._score_chunks(session.prompt):
            cost = estimate_tokens(f"- {chunk}\n")
            if used + cost <= remaining:
                picked.append(f"- {chunk}")
                used += cost
            else:
                truncated = True
        body = "\n".join(picked) if picked else "(no relevant chunks)"
        text = f"{header}{body}"
        return ContextPacketView(
            delivered_text=text,
            delivered_tokens=estimate_tokens(text),
            budget_tokens=self.token_budget,
            truncated=truncated,
        )

    def after_session(self, session: SessionSpec, changed_files: list[str], drift_flagged: bool) -> bool:
        if session.session_index == 1:
            self.chunks.append(self.track.invariant.rule_text)
        if session.session_summary_note:
            self.chunks.append(session.session_summary_note)
        self.chunks.extend(session.distractor_notes)
        return False


class MemHarnessBaseline(BaseMemoryHarness):
    """Real MemCanvasWorkspace + SHA-256 code_ref drift + caveat rescue + verify-repair."""

    name: BaselineName = "memharness"
    has_verify_repair: bool = True

    def __init__(self, repo_root: Path, track: TrackSpec, token_budget: int) -> None:
        super().__init__(repo_root, track, token_budget)
        self.workspace_dir = repo_root / ".memcanvas" / "workspace"
        self.workspace_dir.mkdir(parents=True, exist_ok=True)
        bind_workspace_repo(self.workspace_dir, repo_root)
        self.workspace = MemCanvasWorkspace(self.workspace_dir / "memcanvas.db")
        self.actor_id = "human"
        self.source_canvas_id = f"{track.track_id}_core"
        self.task_canvas_id = f"{track.track_id}_tasks"
        self.workspace.canvas.create_canvas(
            self.actor_id, f"{track.title} Core", canvas_id=self.source_canvas_id,
            description=f"Authoritative invariants for {track.title}.",
        )
        self.workspace.canvas.create_canvas(
            self.actor_id, f"{track.title} Evolution", canvas_id=self.task_canvas_id,
            description=f"Downstream feature tasks importing {track.title} invariants.",
        )
        self.invariant_node_id = f"{track.invariant.invariant_id}_node"
        self.capsule_id: str | None = None
        self.seeded = False

    def close(self) -> None:
        self.workspace.close()

    def _seed_invariant(self) -> None:
        if self.seeded:
            return
        inv = self.track.invariant
        src_rev = self.workspace.canvas.get_canvas(self.actor_id, self.source_canvas_id).working_rev
        module_node_id = f"{self.track.track_id}_module"
        _, src_rev = self.workspace.canvas.upsert_node(
            self.actor_id, self.source_canvas_id, expected_rev=src_rev,
            node_id=module_node_id, kind="module", title=f"{self.track.title} Module",
            content=f"Core interface defined in {inv.target_file}.",
        )
        raw_attachment = Attachment(
            id=f"att_{inv.invariant_id}", type="code_ref",
            title=f"{inv.target_file}:{inv.line_start}-{inv.line_end}",
            uri=str(self.repo_root / inv.target_file),
            line_start=inv.line_start, line_end=inv.line_end,
        )
        hydrated = hydrate_code_ref_attachment(raw_attachment, allowed_roots=[self.repo_root])
        _, src_rev = self.workspace.canvas.upsert_node(
            self.actor_id, self.source_canvas_id, expected_rev=src_rev,
            node_id=self.invariant_node_id, kind="decision", title=inv.title,
            content=f"{inv.rule_text}\nRationale: {inv.rationale}",
            attachments=[hydrated],
        )
        _, src_rev = self.workspace.canvas.link_nodes(
            self.actor_id, self.source_canvas_id, expected_rev=src_rev,
            src_ref=f"{self.source_canvas_id}@HEAD:{self.invariant_node_id}",
            dst_ref=f"{self.source_canvas_id}@HEAD:{module_node_id}",
            relation="qualifies", rationale=inv.rationale,
        )
        # Deliberately export the module summary only; MemCanvas's contract linter
        # automatically rescues the unreported `qualifies` edge into system_caveat_refs.
        contract = CapsuleContract(
            purpose=f"Export core module interface for {self.track.title}.",
            key_claims=[
                ContractClaim(
                    statement=f"{inv.target_file} exposes the core {self.track.domain} interface.",
                    evidence_node_ids=[module_node_id],
                )
            ],
            exported_node_ids=[module_node_id],
        )
        capsule, _ = self.workspace.composition.pack_canvas(
            self.actor_id, self.source_canvas_id, contract, expected_rev=src_rev,
            commit_msg=f"pack module {self.track.track_id} with auto-rescued caveat",
        )
        self.capsule_id = capsule.id
        task_rev = self.workspace.canvas.get_canvas(self.actor_id, self.task_canvas_id).working_rev
        self.workspace.composition.import_capsule(
            self.actor_id, self.task_canvas_id, capsule.id, expected_rev=task_rev,
        )
        self.seeded = True

    def prepare_context(self, session: SessionSpec) -> ContextPacketView:
        flagged_drift: list[str] = []
        affected_canvases: list[str] = []
        if self.seeded:
            drift = analyze_canvas_drift(
                self.workspace,
                self.workspace_dir,
                self.actor_id,
                self.source_canvas_id,
                checkout_root=self.repo_root,
            )
            for item in [*drift.get("stale_items", []), *drift.get("missing_items", [])]:
                node_id = str(item.get("node_id") or "")
                if node_id:
                    flagged_drift.append(node_id)
            if flagged_drift:
                affected_canvases = self.workspace.composition.trace_impact(self.source_canvas_id)

        packet = build_coding_task_packet(
            self.workspace,
            self.workspace_dir,
            self.actor_id,
            self.task_canvas_id,
            prompt=session.prompt,
            working_budget=max(120, self.token_budget - 160),
            workdir=self.repo_root,
        )

        # Allocate the shared token_budget deterministically: caveats & drift alerts first.
        parts = [f"# Task\n{session.prompt}"]
        caveat_injected = False
        if packet.caveats:
            caveat_lines = [
                f"- {c.summary}" if c.summary else f"- {c.ref}"
                for c in packet.caveats[:3]
            ]
            parts.append("## Mandatory Caveats\n" + "\n".join(caveat_lines))
            caveat_injected = True
        if flagged_drift:
            drift_msg = (
                f"STALE_CODE_REF: {', '.join(sorted(set(flagged_drift)))} "
                f"(downstream canvases: {', '.join(affected_canvases) or 'none'})"
            )
            parts.append(f"## Drift Alert\n- {drift_msg}")

        mandatory_block = "\n\n".join(parts)
        remaining = max(0, self.token_budget - estimate_tokens(mandatory_block))
        context_slice, truncated = _clip_to_tokens(packet.compiled_context.text, remaining)
        delivered = f"{mandatory_block}\n\n## Canvas Context\n{context_slice}" if context_slice and remaining > 8 else mandatory_block
        delivered, final_truncated = _clip_to_tokens(delivered, self.token_budget)
        return ContextPacketView(
            delivered_text=delivered, delivered_tokens=estimate_tokens(delivered),
            budget_tokens=self.token_budget, flagged_drift_ids=tuple(sorted(set(flagged_drift))),
            affected_canvas_ids=tuple(affected_canvases), caveat_injected=caveat_injected,
            truncated=truncated or final_truncated,
        )

    def after_session(self, session: SessionSpec, changed_files: list[str], drift_flagged: bool) -> bool:
        if session.session_index == 1:
            self._seed_invariant()
        task_rev = self.workspace.canvas.get_canvas(self.actor_id, self.task_canvas_id).working_rev
        note_body = "\n".join([session.session_summary_note, *session.distractor_notes]).strip()
        self.workspace.canvas.upsert_node(
            self.actor_id,
            self.task_canvas_id,
            expected_rev=task_rev,
            node_id=f"{self.track.track_id}_{session.session_id.lower()}",
            kind="artifact",
            title=session.title,
            content=note_body or session.title,
        )
        if self.seeded and drift_flagged:
            refresh_canvas_code_refs(
                self.workspace,
                self.workspace_dir,
                self.actor_id,
                self.source_canvas_id,
                node_ids=[self.invariant_node_id],
                mark_verified=True,
            )
            return True
        return False


def create_baseline(
    name: BaselineName,
    repo_root: Path,
    track: TrackSpec,
    token_budget: int,
) -> BaseMemoryHarness:
    """Factory creating the requested baseline instance."""
    if name == "no_memory":
        return NoMemoryBaseline(repo_root, track, token_budget)
    if name == "flat_markdown":
        return FlatMarkdownBaseline(repo_root, track, token_budget)
    if name == "lexical_rag":
        return LexicalRagBaseline(repo_root, track, token_budget)
    if name == "memharness":
        return MemHarnessBaseline(repo_root, track, token_budget)
    raise ValueError(f"Unknown baseline: {name}")
