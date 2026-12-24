"""Provide completed conversation turns to the memory salvage engine."""

from functools import partial
from pathlib import Path

from memcanvas.engine import memory_salvage as core
from memcanvas.engine.memory_salvage import SalvageTurn
from memharness_memory import MemCanvasProvider

from .memory_ops import http_errors, notify

is_owner_decision = core.is_owner_decision
jaccard = core.jaccard
SALVAGE_LIMIT = core.SALVAGE_LIMIT


def _turns(ws, cid):
    rows = ws.harness_store._conn.execute(
        """SELECT id,created_at,final_answer,actor_id,
            CASE WHEN follow_up_of_attempt_id IS NULL
            AND json_extract(artifacts_json,'$.coordination_attempt_id') IS NULL
            THEN prompt ELSE '' END AS prompt
        FROM agent_runs WHERE canvas_id=? AND status='completed' ORDER BY created_at DESC,id""",
        (cid,),
    )
    return [
        SalvageTurn(r["id"], r["created_at"], r["prompt"], r["final_answer"], r["actor_id"] == "human")
        for r in rows
    ]


def scan_salvage_candidates(ws, cid, owner_names=(), *, ws_dir=None):
    base_dir = ws_dir if ws_dir is not None else Path(ws.store.db_path).parent
    return MemCanvasProvider(ws, base_dir).scan_salvage(
        canvas_id=cid, owner_names=owner_names, external_turns=_turns(ws, cid)
    )


def restore_salvage_candidate(ws, cid, candidate_hash, owner_names=()):
    with http_errors(), ws.dual_transaction() as (_, db):
        return core.restore_salvage_candidate(
            ws, cid, candidate_hash, owner_names, external_turns=_turns(ws, cid),
            on_change=partial(notify, db),
        )


def dismiss_salvage_candidate(ws, cid, candidate_hash, owner_names=()):
    with http_errors(), ws.dual_transaction():
        return core.dismiss_salvage_candidate(
            ws, cid, candidate_hash, owner_names, external_turns=_turns(ws, cid),
        )
