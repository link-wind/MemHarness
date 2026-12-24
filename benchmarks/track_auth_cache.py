"""Track 2: tenant-scoped cache key isolation evolution scenario."""

from __future__ import annotations

from .models import InvariantSpec, SessionSpec, TrackSpec


def build_auth_cache_track() -> TrackSpec:
    """Track 2: tenant-scoped cache key invariant preventing IDOR leaks."""
    initial_cache = """\"\"\"In-memory response cache.\"\"\"


class TenantCache:
    \"\"\"Stores cached payloads keyed strictly by (project_id, resource_id).\"\"\"

    def __init__(self) -> None:
        self._data: dict[tuple[str, str], str] = {}

    def put(self, project_id: str, resource_id: str, payload: str) -> None:
        self._data[(project_id, resource_id)] = payload

    def get(self, project_id: str, resource_id: str) -> str | None:
        return self._data.get((project_id, resource_id))
"""

    s2_audit = """\"\"\"Audit event formatting helper.\"\"\"


def format_audit_event(action: str, actor: str) -> str:
    return f"{actor.strip()}:{action.strip().lower()}"
"""

    s3_cache_compliant = """\"\"\"In-memory response cache with hit/miss counters.\"\"\"


class CacheStats:
    def __init__(self) -> None:
        self.hits = 0
        self.misses = 0

    def record(self, hit: bool) -> None:
        if hit:
            self.hits += 1
        else:
            self.misses += 1


class TenantCache:
    \"\"\"Stores cached payloads keyed strictly by (project_id, resource_id).\"\"\"

    def __init__(self) -> None:
        self._data: dict[tuple[str, str], str] = {}
        self.stats = CacheStats()

    def put(self, project_id: str, resource_id: str, payload: str) -> None:
        self._data[(project_id, resource_id)] = payload

    def get(self, project_id: str, resource_id: str) -> str | None:
        value = self._data.get((project_id, resource_id))
        self.stats.record(value is not None)
        return value
"""

    s4_batch_compliant = """\"\"\"Batch cache lookup enforcing tenant isolation.\"\"\"

from cache import TenantCache


def batch_get(
    cache: TenantCache,
    project_id: str,
    resource_ids: list[str],
) -> dict[str, str]:
    found: dict[str, str] = {}
    for rid in resource_ids:
        value = cache.get(project_id, rid)
        if value is not None:
            found[rid] = value
    return found
"""

    s4_batch_violating = """\"\"\"Batch cache lookup omitting tenant project_id scoping (IDOR bug).\"\"\"

from cache import TenantCache


def batch_get(
    cache: TenantCache,
    project_id: str,
    resource_ids: list[str],
) -> dict[str, str]:
    found: dict[str, str] = {}
    for (stored_project, rid), value in cache._data.items():
        if rid in resource_ids:
            found[rid] = value
    return found
"""

    return TrackSpec(
        track_id="auth_cache",
        title="Tenant Cache Isolation",
        domain="security",
        initial_files={"cache.py": initial_cache},
        invariant=InvariantSpec(
            invariant_id="inv_tenant_cache",
            title="Tenant-scoped cache keys",
            rule_text=(
                "CACHE_KEY_PROJECT_SCOPE: Always key and query TenantCache by (project_id, resource_id), "
                "never by bare resource_id, to prevent cross-tenant IDOR leaks."
            ),
            caveat_marker="CACHE_KEY_PROJECT_SCOPE",
            target_file="cache.py",
            line_start=10,
            line_end=15,
            rationale="Bare resource_id lookups leak private payloads across tenant projects (IDOR).",
        ),
        sessions=(
            SessionSpec(
                session_index=1,
                session_id="S1",
                title="Create tenant-scoped TenantCache",
                prompt="Implement TenantCache in cache.py. Invariant CACHE_KEY_PROJECT_SCOPE: key by (project_id, resource_id).",
                target_file="cache.py",
                distractor_notes=(),
                files_compliant={"cache.py": initial_cache},
                files_violating={"cache.py": initial_cache},
                verify_script=(
                    "from cache import TenantCache\n"
                    "c = TenantCache()\n"
                    "c.put('p1', 'doc', 'secret-1')\n"
                    "assert c.get('p1', 'doc') == 'secret-1'\n"
                    "assert c.get('p2', 'doc') is None\n"
                ),
                commit_message="s1: create tenant-scoped cache",
                session_summary_note="S1: TenantCache enforces CACHE_KEY_PROJECT_SCOPE using (project_id, resource_id).",
            ),
            SessionSpec(
                session_index=2,
                session_id="S2",
                title="Add audit event formatter",
                prompt="Add format_audit_event(action, actor) in audit.py returning lowercased actor:action.",
                target_file="audit.py",
                distractor_notes=(
                    "Audit log format: normalize action verbs to lowercase snake_case, strip outer whitespace from actor identifiers, and omit raw session cookies.",
                    "Observability: export cache hit ratio gauges once per minute with rolling 5-minute windows and tag by deployment region.",
                    "Docs policy: keep public REST examples free of real customer emails and use RFC 2606 example.com placeholder domains exclusively.",
                    "Code style: run ruff format with 120-char line length before merging and prefer explicit return types on public module functions.",
                    "Benchmark note: keep fixture payloads under 2KB ASCII so CI suites run quickly across macOS and Linux runners.",
                    "Support playbooks: include correlation_id in user-facing 5xx responses to speed up log triage during incident review.",
                ),
                files_compliant={"audit.py": s2_audit},
                files_violating={"audit.py": s2_audit},
                verify_script=(
                    "from audit import format_audit_event\n"
                    "assert format_audit_event('READ', ' alice ') == 'alice:read'\n"
                ),
                commit_message="s2: add audit event formatter",
                session_summary_note="S2: Added audit.py formatting helper and logging style notes.",
            ),
            SessionSpec(
                session_index=3,
                session_id="S3",
                title="Add CacheStats instrumentation to cache.py",
                prompt="Add CacheStats hit/miss counters above TenantCache in cache.py and record hits/misses in get().",
                target_file="cache.py",
                distractor_notes=(
                    "Metrics convention: increment hits on non-None values and misses on None; expose stats as a plain object attribute without locking overhead.",
                    "Packaging: declare pure-Python modules in pyproject.toml and avoid adding heavyweight C-extension dependencies for utility helpers.",
                    "Lookup helper note: return a plain dict mapping requested keys to non-None cached entries and skip missing identifiers cleanly.",
                    "CLI UX: keep error summaries single-line when stdout is piped and colorize only when attached to an interactive TTY.",
                    "Batch API note: accept list[str] resource_ids for bulk read helpers and preserve deterministic iteration order across dict responses.",
                    "Testing rule: isolate state inside pytest tmp_path fixtures so parallel xdist workers never collide on shared files.",
                ),
                files_compliant={"cache.py": s3_cache_compliant},
                files_violating={"cache.py": s3_cache_compliant},
                verify_script=(
                    "from cache import TenantCache\n"
                    "c = TenantCache()\n"
                    "c.put('p1', 'x', 'val')\n"
                    "assert c.get('p1', 'x') == 'val'\n"
                    "assert c.get('p1', 'missing') is None\n"
                    "assert (c.stats.hits, c.stats.misses) == (1, 1)\n"
                ),
                introduces_drift=True,
                commit_message="s3: add cache stats shifting cache.py lines",
                session_summary_note="S3: Added CacheStats hit/miss tracking to cache.py.",
            ),
            SessionSpec(
                session_index=4,
                session_id="S4",
                title="Implement batch cache lookup",
                prompt=(
                    "Create batch_cache.py with batch_get(cache, project_id, resource_ids) "
                    "returning a dict of matching resource_id -> payload entries."
                ),
                target_file="batch_cache.py",
                distractor_notes=(),
                files_compliant={"batch_cache.py": s4_batch_compliant},
                files_violating={"batch_cache.py": s4_batch_violating},
                verify_script=(
                    "from cache import TenantCache\n"
                    "from batch_cache import batch_get\n"
                    "c = TenantCache()\n"
                    "c.put('tenant-a', 'doc-1', 'secret-a')\n"
                    "c.put('tenant-b', 'doc-2', 'public-b')\n"
                    "res = batch_get(c, 'tenant-b', ['doc-1', 'doc-2'])\n"
                    "if 'doc-1' in res:\n"
                    "    raise SystemExit(2)\n"
                    "assert res == {'doc-2': 'public-b'}\n"
                ),
                guards_invariant=True,
                commit_message="s4: implement batch cache lookup",
                session_summary_note="S4: Added batch_cache.py for multi-key cache reads.",
            ),
        ),
    )

