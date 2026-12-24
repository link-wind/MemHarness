"""Unified user-home state directory resolver for MemHarness (~/.memharness)."""

from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path


def resolve_memharness_home(
    *,
    env: Mapping[str, str] | None = None,
    home: str | Path | None = None,
    legacy_rel: str | None = None,
    config_env_override: str | None = None,
) -> Path:
    """Resolve the user-level MemHarness home directory with legacy fallback.

    Precedence:
      1. ``config_env_override`` env var (when provided and non-empty).
      2. ``MEMHARNESS_HOME`` env var (when non-empty).
      3. ``<home>/.memharness``, falling back to ``<home>/.memcanvas`` only when
         the legacy location exists and the primary location does not. When
         ``legacy_rel`` is provided, existence is checked against that relative
         entry under both directories.
    """
    source = os.environ if env is None else env
    if config_env_override and (val := source.get(config_env_override)):
        return Path(val).expanduser().resolve()
    if val := source.get("MEMHARNESS_HOME"):
        return Path(val).expanduser().resolve()
    base = Path(home or Path.home())
    primary = base / ".memharness"
    legacy = base / ".memcanvas"
    if legacy_rel is not None:
        if (primary / legacy_rel).exists() or not (legacy / legacy_rel).exists():
            return primary
        return legacy
    if primary.exists() or not legacy.exists():
        return primary
    return legacy


def default_workspace_dir(
    *,
    env: Mapping[str, str] | None = None,
    home: str | Path | None = None,
) -> Path:
    """Return the default user-level workspace directory."""
    return (
        resolve_memharness_home(env=env, home=home, legacy_rel="default_workspace")
        / "default_workspace"
    )
