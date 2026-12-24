"""Memory candidate schemas and hygiene filters."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, BaseModel, Field

from memcanvas_server.orchestration.handoff import redact


class CandidateInput(BaseModel, extra="forbid"):
    kind: Literal["decision", "constraint", "open_question"] = "decision"
    title: str = Field(min_length=1, max_length=240)
    content: str = Field(min_length=1, max_length=240)
    applicable_modules: list[str] = Field(default_factory=list, max_length=64)
    target_node_id: str | None = None
    requires_merged_sha: str | None = Field(None, pattern=r"^[a-fA-F0-9]{7,64}$")
    source_commit_sha: str | None = Field(None, pattern=r"^[a-fA-F0-9]{7,64}$")
    test_summary: str = Field("", max_length=240)
    attempt_id: str | None = None


class GenerateCandidatesRequest(BaseModel, extra="forbid"):
    items: list[CandidateInput] | None = Field(None, max_length=32)


class ReviewCandidateRequest(BaseModel, extra="forbid"):
    action: Literal["accept", "reject", "defer", "edit"] = Field(validation_alias=AliasChoices("action", "decision"))
    expected_rev: int
    expected_target_hash: str | None = None
    update_decision_id: str | None = None
    title: str | None = Field(default=None, min_length=1, max_length=240)
    content: str | None = Field(default=None, min_length=1, max_length=240)
    kind: Literal["decision", "constraint", "evidence", "open_question"] | None = None
    applicable_modules: list[str] | None = None


_LOG = re.compile(
    r"[\x00-\x1f\x7f\u2028\u2029]|\x60\x60\x60|[{}]|(?:^|\s)(?:[$>]\s|"
    r"(?:user|assistant|system|tool(?:_calls?)?|stdout|stderr|用户|助手|工具|日志|命令|输出)\s*[:：])"
    r"|\b(?:traceback|exit[_ ]code|tool_call_id|DEBUG|INFO|ERROR|WARN)\b|\[redacted\]|"
    r"^\s*(?:pytest\s|npm (?:run|test)|git\s+[a-z-]+\b|python[3 ]|bash |curl |\d{4}-\d\d-\d\d[T ])",
    re.I,
)
_RULE = re.compile(
    r"^(decision|constraint|architecture|open_question|决策|约束|架构|规则|未决问题)\s*[:：]\s*(.+)$",
    re.I,
)


def _clean(text: str, *, conclusion=False) -> bool:
    if not text.strip() or len(text) > 240 or _LOG.search(text) or redact(text) != text:
        return False
    if conclusion and text.strip(" .!。！").lower() in {
        "done",
        "completed",
        "success",
        "verified",
        "tests passed",
        "all tests passed",
        "测试通过",
        "验证通过",
        "已完成",
        "全部通过",
    }:
        return False
    if conclusion and (len(text.strip()) < 4 or re.search(r"[。！？!?].+|\.\s+\S", text.strip())):
        return False
    return True


def _test_result(text: str) -> bool:
    # Allow a compact test result, never persist the command or its output stream.
    return bool(
        re.search(r"\b(?:passed|passes|tests? ok|cold starts?)\b|通过|核对", text, re.I)
        and _clean(text.removeprefix("pytest "))
        and not re.search(r"(?<!0 )\bfailed\b|失败|[|;&]", text, re.I)
    )


def _distill(attempt):
    handoff = attempt["handoff"]
    text = str(handoff.get("summary") or "").strip()
    # Some direct CLI adapters prepend Git's two-line commit receipt.
    text = re.sub(r"^\[[^\n]+ [0-9a-f]{7,40}\] [^\n]+\n +\d+ files? changed[^\n]*\n", "", text)
    if not _clean(text, conclusion=True):
        return None
    kind = "decision"
    if match := _RULE.fullmatch(text):
        label, text = match.groups()
        kind = {
            "constraint": "constraint",
            "约束": "constraint",
            "open_question": "open_question",
            "未决问题": "open_question",
        }.get(label.lower(), "decision")
    elif not re.search(
        r"必须|禁止|不得|应当|仅在|抛出?|保持|采用|"
        r"\b(?:must|never|always|requires?|switched to|made lazy|keep)\b",
        text,
        re.I,
    ):
        return None
    if not _clean(text, conclusion=True):
        return None
    return CandidateInput(kind=kind, title=text[:100], content=text, attempt_id=attempt["id"])


def _files(handoff):
    return [
        path
        for path in handoff.get("changed_files", [])
        if isinstance(path, str)
        and _clean(path)
        and not path.startswith(("[", "/"))
        and ".." not in Path(path).parts
    ][:8]
