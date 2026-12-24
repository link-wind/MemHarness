"""Thread-safe SQLite connection wrapper owned by memcanvas-server."""

from __future__ import annotations

import sqlite3
import threading
from collections.abc import Iterator
from typing import Any


class MaterializedCursor:
    """Thread-safe snapshot of a SQLite cursor materialized while holding the connection lock."""

    def __init__(
        self,
        rows: list[sqlite3.Row],
        *,
        rowcount: int,
        lastrowid: int | None,
        description: Any,
    ) -> None:
        self._rows = rows
        self._idx = 0
        self.rowcount = rowcount
        self.lastrowid = lastrowid
        self.description = description

    def fetchone(self) -> sqlite3.Row | None:
        if self._idx >= len(self._rows):
            return None
        row = self._rows[self._idx]
        self._idx += 1
        return row

    def fetchall(self) -> list[sqlite3.Row]:
        rest = self._rows[self._idx :]
        self._idx = len(self._rows)
        return rest

    def __iter__(self) -> Iterator[sqlite3.Row]:
        return iter(self._rows[self._idx :])


class LockedSqliteConnection:
    """Serializes all SQLite operations on a shared connection with a re-entrant lock."""

    def __init__(self, conn: sqlite3.Connection, lock: threading.RLock) -> None:
        self._raw = conn
        self._lock = lock

    def execute(self, sql: str, parameters: Any = ()) -> MaterializedCursor:
        with self._lock:
            cur = self._raw.execute(sql, parameters)
            rows = cur.fetchall() if cur.description is not None else []
            return MaterializedCursor(
                rows,
                rowcount=cur.rowcount,
                lastrowid=cur.lastrowid,
                description=cur.description,
            )

    def executemany(self, sql: str, seq_of_parameters: Any) -> MaterializedCursor:
        with self._lock:
            cur = self._raw.executemany(sql, seq_of_parameters)
            rows = cur.fetchall() if cur.description is not None else []
            return MaterializedCursor(
                rows,
                rowcount=cur.rowcount,
                lastrowid=cur.lastrowid,
                description=cur.description,
            )

    def executescript(self, sql_script: str) -> MaterializedCursor:
        with self._lock:
            cur = self._raw.executescript(sql_script)
            return MaterializedCursor(
                [],
                rowcount=cur.rowcount,
                lastrowid=cur.lastrowid,
                description=None,
            )

    def commit(self) -> None:
        with self._lock:
            self._raw.commit()

    def rollback(self) -> None:
        with self._lock:
            self._raw.rollback()

    def close(self) -> None:
        with self._lock:
            self._raw.close()

    def __enter__(self) -> LockedSqliteConnection:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if exc_type is None:
            self.commit()
        else:
            self.rollback()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._raw, name)
