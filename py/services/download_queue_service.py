from __future__ import annotations

import asyncio
import json
import logging
import os
import sqlite3
import time
from typing import Any, List, Optional

from ..utils.cache_db import closing_connection
from ..utils.cache_paths import get_cache_base_dir

logger = logging.getLogger(__name__)


def _file_id_expr(table_prefix: str = "") -> str:
    """SQL expression extracting the CivitAI file id from ``file_params``.

    ``json_valid`` guards against NULL and legacy/unparseable values,
    yielding NULL for rows without a file identity; NULL keys group
    together so such rows keep the old version-level dedup behavior.
    ``table_prefix`` disambiguates the column in correlated subqueries.
    """
    return (
        f"CASE WHEN json_valid({table_prefix}file_params) "
        f"THEN json_extract({table_prefix}file_params, '$.id') END"
    )


# Shared single-table form used by the history/queue dedup queries (#1058).
_FILE_ID_SQL = _file_id_expr()


def _resolve_database_path() -> str:
    base_dir = get_cache_base_dir(create=True)
    history_dir = os.path.join(base_dir, "download_history")
    os.makedirs(history_dir, exist_ok=True)
    return os.path.join(history_dir, "download_queue.sqlite")


class DownloadQueueService:
    """Persistent download queue and history manager backed by SQLite.

    Provides a singleton interface for managing a download queue and
    corresponding history table, both stored in a single SQLite database
    under the cache directory.
    """

    _instance: Optional[DownloadQueueService] = None
    _class_lock: asyncio.Lock = asyncio.Lock()

    _SCHEMA_TABLES = """
        CREATE TABLE IF NOT EXISTS download_queue (
            download_id TEXT PRIMARY KEY,
            model_id INTEGER,
            model_version_id INTEGER,
            model_name TEXT NOT NULL DEFAULT '',
            version_name TEXT DEFAULT '',
            thumbnail_url TEXT DEFAULT '',
            source TEXT,
            file_params TEXT,
            status TEXT NOT NULL DEFAULT 'queued',
            priority INTEGER DEFAULT 0,
            progress INTEGER DEFAULT 0,
            bytes_downloaded INTEGER DEFAULT 0,
            total_bytes INTEGER,
            bytes_per_second REAL DEFAULT 0.0,
            error TEXT,
            file_path TEXT,
            added_at REAL NOT NULL,
            started_at REAL,
            completed_at REAL
        );
        CREATE INDEX IF NOT EXISTS idx_dq_status ON download_queue(status);
        CREATE INDEX IF NOT EXISTS idx_dq_added ON download_queue(added_at);

        CREATE TABLE IF NOT EXISTS download_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            download_id TEXT,
            model_id INTEGER,
            model_version_id INTEGER,
            model_name TEXT NOT NULL DEFAULT '',
            version_name TEXT DEFAULT '',
            thumbnail_url TEXT DEFAULT '',
            file_params TEXT,
            status TEXT NOT NULL,
            error TEXT,
            file_path TEXT,
            bytes_downloaded INTEGER DEFAULT 0,
            total_bytes INTEGER,
            completed_at REAL NOT NULL,
            is_already_exists INTEGER DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_dh_completed ON download_history(completed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_dh_status ON download_history(status);
    """

    _CREATE_UNIQUE_INDEX = """
        CREATE UNIQUE INDEX IF NOT EXISTS idx_dh_download_id
            ON download_history(download_id) WHERE download_id IS NOT NULL;
    """

    @classmethod
    async def get_instance(cls) -> DownloadQueueService:
        """Return the singleton instance, creating it if necessary."""
        async with cls._class_lock:
            if cls._instance is None:
                cls._instance = cls()
                await cls._instance.deduplicate()
            return cls._instance

    def __init__(self, db_path: Optional[str] = None) -> None:
        self._db_path = db_path or _resolve_database_path()
        self._lock = asyncio.Lock()
        self._conn: Optional[sqlite3.Connection] = None
        self._schema_initialized = False
        self._ensure_directory()
        self._initialize_schema()

    def _ensure_directory(self) -> None:
        directory = os.path.dirname(self._db_path)
        if directory:
            os.makedirs(directory, exist_ok=True)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _get_conn(self) -> sqlite3.Connection:
        if self._conn is None:
            self._conn = sqlite3.connect(self._db_path, check_same_thread=False)
            self._conn.row_factory = sqlite3.Row
        return self._conn

    def _initialize_schema(self) -> None:
        if self._schema_initialized:
            return
        with closing_connection(self._connect()) as conn:
            conn.executescript(self._SCHEMA_TABLES)

            # Databases created by older versions lack
            # download_history.file_params; add it so retry-from-history can
            # restore the originally selected file (#1058).
            history_columns = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(download_history)")
            }
            if "file_params" not in history_columns:
                conn.execute(
                    "ALTER TABLE download_history ADD COLUMN file_params TEXT"
                )

            # Creating the unique index on download_history.download_id can
            # fail if pre-existing rows have duplicate values (e.g. from a
            # previous version that lacked the index).  Deduplicate first so
            # that the migration does not crash on startup.
            if not self._index_exists(conn, "idx_dh_download_id"):
                self._remove_duplicate_download_ids(conn)
                conn.executescript(self._CREATE_UNIQUE_INDEX)

            conn.commit()
        self._schema_initialized = True

    @staticmethod
    def _index_exists(conn: sqlite3.Connection, name: str) -> bool:
        return conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='index' AND name=?",
            (name,),
        ).fetchone() is not None

    @staticmethod
    def _remove_duplicate_download_ids(conn: sqlite3.Connection) -> None:
        conn.execute("""
            DELETE FROM download_history
            WHERE id NOT IN (
                SELECT MIN(id)
                FROM download_history
                WHERE download_id IS NOT NULL
                GROUP BY download_id
            )
            AND download_id IS NOT NULL
        """)

    def get_database_path(self) -> str:
        """Return the resolved database file path."""
        return self._db_path

    def close(self) -> None:
        """Close the persistent SQLite connection, if open.

        This is called before plugin update operations to release the
        database file lock on Windows, allowing ``shutil.rmtree()`` to
        succeed when the cache resides inside the plugin directory.
        """
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:
                pass
            finally:
                self._conn = None

    # ------------------------------------------------------------------
    # Queue methods
    # ------------------------------------------------------------------

    async def add_to_queue(
        self,
        download_id: str,
        model_id: Optional[int] = None,
        model_version_id: Optional[int] = None,
        model_name: str = "",
        version_name: str = "",
        thumbnail_url: str = "",
        source: Optional[str] = None,
        file_params: Optional[dict[str, Any]] = None,
        deduplicate: bool = True,
    ) -> dict[str, Any]:
        """Insert a new download into the queue.

        Returns the inserted row, an existing row marked with ``duplicate``,
        or an empty dict when the download_id has a terminal history record.
        Missing version/file ids overlap conservatively so legacy rows cannot
        bypass dedup; two concrete, different file ids remain independent.
        """
        now = time.time()
        file_params_json = json.dumps(file_params) if file_params is not None else None

        async with self._lock:
            conn = self._get_conn()

            # Reject download_ids that already have a terminal record in history.
            history_row = conn.execute(
                "SELECT 1 FROM download_history WHERE download_id = ? LIMIT 1",
                (download_id,),
            ).fetchone()
            if history_row is not None:
                return {}

            existing_id = conn.execute(
                "SELECT * FROM download_queue WHERE download_id = ?",
                (download_id,),
            ).fetchone()
            if existing_id is not None:
                return {**dict(existing_id), "duplicate": True}

            if deduplicate and model_id is not None:
                rows = conn.execute(
                    "SELECT * FROM download_queue WHERE model_id = ?",
                    (model_id,),
                ).fetchall()
                new_file_id = (file_params or {}).get("id") or (file_params or {}).get("fileId")
                for existing in rows:
                    existing_version_id = existing["model_version_id"]
                    existing_params = existing["file_params"]
                    try:
                        parsed_params = json.loads(existing_params) if existing_params else {}
                    except (TypeError, json.JSONDecodeError):
                        parsed_params = {}
                    existing_file_id = parsed_params.get("id") or parsed_params.get("fileId")
                    version_overlap = (
                        model_version_id is None
                        or existing_version_id is None
                        or str(model_version_id) == str(existing_version_id)
                    )
                    file_overlap = (
                        new_file_id is None
                        or existing_file_id is None
                        or str(new_file_id) == str(existing_file_id)
                    )
                    if version_overlap and file_overlap:
                        return {**dict(existing), "duplicate": True}

            conn.execute(
                """
                INSERT OR IGNORE INTO download_queue (
                    download_id, model_id, model_version_id, model_name,
                    version_name, thumbnail_url, source, file_params,
                    status, priority, added_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?)
                """,
                (
                    download_id,
                    model_id,
                    model_version_id,
                    model_name,
                    version_name,
                    thumbnail_url,
                    source,
                    file_params_json,
                    now,
                ),
            )
            conn.commit()
            row = conn.execute(
                "SELECT * FROM download_queue WHERE download_id = ?",
                (download_id,),
            ).fetchone()

        return dict(row) if row else {}

    async def get_queue(self) -> list[dict[str, Any]]:
        """Return all items in the queue ordered by priority then added time."""
        async with self._lock:
            conn = self._get_conn()
            rows = conn.execute(
                "SELECT * FROM download_queue ORDER BY priority DESC, added_at ASC"
            ).fetchall()
        return [dict(row) for row in rows]

    async def update_status(
        self,
        download_id: str,
        status: str,
        **extra: Any,
    ) -> bool:
        """Update the status and/or extra fields of a queue item.

        Accepted extra keyword arguments:
        ``progress``, ``error``, ``file_path``, ``bytes_downloaded``,
        ``total_bytes``, ``bytes_per_second``.

        Returns ``True`` if a row was updated.
        """
        allowed_extra = {
            "progress",
            "error",
            "file_path",
            "bytes_downloaded",
            "total_bytes",
            "bytes_per_second",
        }

        set_clauses: list[str] = ["status = ?"]
        params: list[Any] = [status]
        now = time.time()

        if status in ("downloading",):
            set_clauses.append("started_at = COALESCE(started_at, ?)")
            params.append(now)
        if status in ("completed", "failed", "canceled"):
            set_clauses.append("completed_at = ?")
            params.append(now)

        for key, value in extra.items():
            if key in allowed_extra:
                set_clauses.append(f"{key} = ?")
                params.append(value)

        params.append(download_id)

        async with self._lock:
            conn = self._get_conn()
            cursor = conn.execute(
                f"UPDATE download_queue SET {', '.join(set_clauses)} "
                "WHERE download_id = ?",
                params,
            )
            conn.commit()
        return cursor.rowcount > 0

    async def remove_from_queue(self, download_id: str) -> bool:
        """Remove a single item from the queue by download_id.

        Returns ``True`` if a row was deleted.
        """
        async with self._lock:
            conn = self._get_conn()
            cursor = conn.execute(
                "DELETE FROM download_queue WHERE download_id = ?",
                (download_id,),
            )
            conn.commit()
        return cursor.rowcount > 0

    async def move_to_top(self, download_id: str) -> bool:
        """Move an item to the front of the queue (highest priority).

        Returns ``True`` if the item was found and updated.
        """
        async with self._lock:
            conn = self._get_conn()
            row = conn.execute(
                "SELECT priority FROM download_queue WHERE download_id = ?",
                (download_id,),
            ).fetchone()
            if row is None:
                return False

            max_row = conn.execute(
                "SELECT MAX(priority) AS mx FROM download_queue"
            ).fetchone()
            max_priority: int = max_row["mx"] if max_row["mx"] is not None else 0

            conn.execute(
                "UPDATE download_queue SET priority = ? WHERE download_id = ?",
                (max_priority + 1, download_id),
            )
            conn.commit()
        return True

    async def move_to_end(self, download_id: str) -> bool:
        """Move an item to the end of the queue (lowest priority).

        Returns ``True`` if the item was found and updated.
        """
        async with self._lock:
            conn = self._get_conn()
            row = conn.execute(
                "SELECT priority FROM download_queue WHERE download_id = ?",
                (download_id,),
            ).fetchone()
            if row is None:
                return False

            min_row = conn.execute(
                "SELECT MIN(priority) AS mn FROM download_queue"
            ).fetchone()
            min_priority: int = min_row["mn"] if min_row["mn"] is not None else 0

            conn.execute(
                "UPDATE download_queue SET priority = ? WHERE download_id = ?",
                (min_priority - 1, download_id),
            )
            conn.commit()
        return True

    async def clear_queue(self, status_filter: Optional[str] = None) -> List[str]:
        """Remove items from the queue.

        When *status_filter* is provided only items with that status are
        deleted.  Returns the ``download_id`` values of the deleted rows so
        callers can also tear down any in-memory tracking for them.
        """
        async with self._lock:
            conn = self._get_conn()
            if status_filter is not None:
                rows = conn.execute(
                    "SELECT download_id FROM download_queue WHERE status = ?",
                    (status_filter,),
                ).fetchall()
                conn.execute(
                    "DELETE FROM download_queue WHERE status = ?",
                    (status_filter,),
                )
            else:
                rows = conn.execute(
                    "SELECT download_id FROM download_queue"
                ).fetchall()
                conn.execute("DELETE FROM download_queue")
            conn.commit()
        return [row["download_id"] for row in rows]

    async def complete_download(
        self,
        download_id: str,
        status: str = "completed",
        error: Optional[str] = None,
        file_path: Optional[str] = None,
        bytes_downloaded: int = 0,
        total_bytes: Optional[int] = None,
        completed_at: Optional[float] = None,
    ) -> Optional[dict[str, Any]]:
        """Atomically move a download from the queue into the history table.

        Looks up the queue record by ``download_id``, deletes it from the
        queue, and inserts a corresponding history entry with the given
        terminal status (``completed``, ``failed``, or ``canceled``).

        When *completed_at* is provided it is used as the completion
        timestamp; otherwise ``time.time()`` is used.

        Returns the original queue record (before deletion) on success,
        or ``None`` if the download was not found in the queue.
        """
        async with self._lock:
            conn = self._get_conn()
            row = conn.execute(
                "SELECT * FROM download_queue WHERE download_id = ?",
                (download_id,),
            ).fetchone()
            if row is None:
                return None

            now = completed_at if completed_at is not None else time.time()
            # Guard against legacy databases whose download_queue table
            # predates the file_params column.
            queue_columns = set(row.keys())
            file_params_json = (
                row["file_params"] if "file_params" in queue_columns else None
            )
            conn.execute(
                "DELETE FROM download_queue WHERE download_id = ?",
                (download_id,),
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO download_history (
                    download_id, model_id, model_version_id, model_name,
                    version_name, thumbnail_url, file_params, status, error,
                    file_path, bytes_downloaded, total_bytes, completed_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    row["download_id"],
                    row["model_id"],
                    row["model_version_id"],
                    row["model_name"],
                    row["version_name"],
                    row["thumbnail_url"],
                    file_params_json,
                    status,
                    error,
                    file_path,
                    bytes_downloaded,
                    total_bytes,
                    now,
                ),
            )
            conn.commit()
        return dict(row)

    # ------------------------------------------------------------------
    # History methods
    # ------------------------------------------------------------------

    async def get_history_window_rows(
        self, since_timestamp: float, limit: int = 20000
    ) -> list[dict[str, Any]]:
        """Read retained ``download_history`` rows with ``completed_at >= since``.

        Read-only window query for statistics: date bucketing is done in Python
        with local time so buckets never mix UTC ``DATE()`` strings with local
        calendar days. Retries, clears and deduplication can remove rows, so
        callers must treat this as the retained task log rather than an exact
        lifetime ledger.
        """
        capped_limit = max(1, min(int(limit), 100000))
        async with self._lock:
            conn = self._get_conn()
            rows = conn.execute(
                """
                SELECT * FROM download_history
                WHERE completed_at >= ?
                ORDER BY completed_at DESC, id DESC
                LIMIT ?
                """,
                (float(since_timestamp), capped_limit),
            ).fetchall()
        return [dict(row) for row in rows]

    async def add_to_history(
        self,
        download_id: Optional[str] = None,
        model_id: Optional[int] = None,
        model_version_id: Optional[int] = None,
        model_name: str = "",
        version_name: str = "",
        thumbnail_url: str = "",
        status: str = "completed",
        error: Optional[str] = None,
        file_path: Optional[str] = None,
        bytes_downloaded: int = 0,
        total_bytes: Optional[int] = None,
        is_already_exists: int = 0,
        file_params: Optional[dict[str, Any]] = None,
    ) -> int:
        """Insert a record into the download history.

        Returns the ``id`` (AUTOINCREMENT primary key) of the newly
        inserted row.
        """
        now = time.time()
        file_params_json = json.dumps(file_params) if file_params is not None else None

        async with self._lock:
            conn = self._get_conn()
            cursor = conn.execute(
                """
                INSERT INTO download_history (
                    download_id, model_id, model_version_id, model_name,
                    version_name, thumbnail_url, file_params, status, error,
                    file_path, bytes_downloaded, total_bytes, completed_at,
                    is_already_exists
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    download_id,
                    model_id,
                    model_version_id,
                    model_name,
                    version_name,
                    thumbnail_url,
                    file_params_json,
                    status,
                    error,
                    file_path,
                    bytes_downloaded,
                    total_bytes,
                    now,
                    is_already_exists,
                ),
            )
            conn.commit()
        return cursor.lastrowid or 0

    async def get_history(
        self,
        limit: int = 50,
        offset: int = 0,
        status_filter: Optional[str] = None,
    ) -> dict[str, Any]:
        """Return a page of download history entries.

        Returns a dict with keys ``items``, ``total``, ``limit``, and
        ``offset``.
        """
        async with self._lock:
            conn = self._get_conn()

            if status_filter is not None:
                count_row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM download_history WHERE status = ?",
                    (status_filter,),
                ).fetchone()
                rows = conn.execute(
                    "SELECT * FROM download_history WHERE status = ? "
                    "ORDER BY completed_at DESC LIMIT ? OFFSET ?",
                    (status_filter, limit, offset),
                ).fetchall()
            else:
                count_row = conn.execute(
                    "SELECT COUNT(*) AS cnt FROM download_history"
                ).fetchone()
                rows = conn.execute(
                    "SELECT * FROM download_history "
                    "ORDER BY completed_at DESC LIMIT ? OFFSET ?",
                    (limit, offset),
                ).fetchall()

        return {
            "items": [dict(row) for row in rows],
            "total": count_row["cnt"] if count_row else 0,
            "limit": limit,
            "offset": offset,
        }

    async def delete_history_item(
        self, id: Optional[int] = None, download_id: Optional[str] = None
    ) -> bool:
        """Delete a single history entry by *download_id* (preferred) or *id*.

        Returns ``True`` if a row was deleted.
        """
        async with self._lock:
            conn = self._get_conn()
            if download_id:
                cursor = conn.execute(
                    "DELETE FROM download_history WHERE download_id = ?",
                    (download_id,),
                )
            elif id is not None:
                cursor = conn.execute(
                    "DELETE FROM download_history WHERE id = ?",
                    (id,),
                )
            else:
                return False
            conn.commit()
        return cursor.rowcount > 0

    async def clear_history(
        self,
        status_filter: Optional[str] = None,
        before_timestamp: Optional[float] = None,
    ) -> int:
        """Remove history entries matching the optional filters.

        Both ``status_filter`` and ``before_timestamp`` can be combined
        (AND logic).  Returns the number of deleted rows.
        """
        async with self._lock:
            conn = self._get_conn()

            clauses: list[str] = []
            params: list[Any] = []

            if status_filter is not None:
                clauses.append("status = ?")
                params.append(status_filter)
            if before_timestamp is not None:
                clauses.append("completed_at < ?")
                params.append(before_timestamp)

            where = ""
            if clauses:
                where = " WHERE " + " AND ".join(clauses)

            cursor = conn.execute(
                f"DELETE FROM download_history{where}",
                params,
            )
            conn.commit()
        return cursor.rowcount

    # ------------------------------------------------------------------
    # Retry
    # ------------------------------------------------------------------

    async def retry_from_history(
        self,
        item_id: Optional[int] = None,
        download_id: Optional[str] = None,
    ) -> Optional[dict[str, Any]]:
        """Re-queue a failed or canceled download from history.

        Looks up the history record by *download_id* (preferred) or
        *item_id*.  If the status is ``failed`` or ``canceled`` a new
        queue entry is created with the same model metadata and a fresh
        download id, and the original history entry is **deleted** to
        prevent exponential growth when the retried item is later
        canceled or fails again and re-retried.
        """
        async with self._lock:
            conn = self._get_conn()
            if download_id:
                row = conn.execute(
                    "SELECT * FROM download_history WHERE download_id = ?",
                    (download_id,),
                ).fetchone()
            elif item_id is not None:
                row = conn.execute(
                    "SELECT * FROM download_history WHERE id = ?",
                    (item_id,),
                ).fetchone()
            else:
                return None
            if row is None:
                return None
            status = str(row["status"])
            if status not in ("failed", "canceled"):
                return None

            import uuid

            new_id = str(uuid.uuid4())
            now = time.time()
            conn.execute(
                """
                INSERT INTO download_queue (
                    download_id, model_id, model_version_id, model_name,
                    version_name, thumbnail_url, source, file_params,
                    status, priority, added_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?)
                """,
                (
                    new_id,
                    row["model_id"],
                    row["model_version_id"],
                    row["model_name"],
                    row["version_name"],
                    row["thumbnail_url"],
                    "retry",
                    row["file_params"],
                    now,
                ),
            )
            conn.execute(
                "DELETE FROM download_history WHERE id = ?",
                (row["id"],),
            )
            conn.commit()
            queued = conn.execute(
                "SELECT * FROM download_queue WHERE download_id = ?",
                (new_id,),
            ).fetchone()

        return dict(queued) if queued else None

    async def retry_all_failed(self) -> int:
        """Re-queue all failed and canceled downloads from history.

        Each history entry is **deleted** after being re-queued so that
        repeated retry-all calls do not cause exponential growth.

        Returns the number of items that were re-queued.
        """
        async with self._lock:
            conn = self._get_conn()
            rows = conn.execute(
                "SELECT * FROM download_history WHERE status IN ('failed', 'canceled')"
            ).fetchall()
            if not rows:
                return 0

            import uuid

            now = time.time()
            count = 0
            for row in rows:
                new_id = str(uuid.uuid4())
                conn.execute(
                    """
                    INSERT INTO download_queue (
                        download_id, model_id, model_version_id, model_name,
                        version_name, thumbnail_url, source, file_params,
                        status, priority, added_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?)
                    """,
                    (
                        new_id,
                        row["model_id"],
                        row["model_version_id"],
                        row["model_name"],
                        row["version_name"],
                        row["thumbnail_url"],
                        "retry",
                        row["file_params"],
                        now,
                    ),
                )
                conn.execute(
                    "DELETE FROM download_history WHERE id = ?",
                    (row["id"],),
                )
                count += 1
            conn.commit()

        return count

    # ------------------------------------------------------------------
    # Stats
    # ------------------------------------------------------------------

    async def get_stats(self) -> dict[str, int]:
        """Return aggregate counts across both tables.

        Returns a dict with keys ``queued``, ``downloading``, ``paused``
        (all from the queue table) and ``completed``, ``failed``,
        ``canceled`` (all from the history table).
        """
        async with self._lock:
            conn = self._get_conn()

            queue_rows = conn.execute(
                "SELECT status, COUNT(*) AS cnt FROM download_queue GROUP BY status"
            ).fetchall()
            queue_stats: dict[str, int] = {}
            for row in queue_rows:
                queue_stats[str(row["status"])] = row["cnt"]

            history_rows = conn.execute(
                "SELECT status, COUNT(*) AS cnt FROM download_history GROUP BY status"
            ).fetchall()
            history_stats: dict[str, int] = {}
            for row in history_rows:
                history_stats[str(row["status"])] = row["cnt"]

        return {
            "queued": queue_stats.get("queued", 0),
            "downloading": queue_stats.get("downloading", 0),
            "paused": queue_stats.get("paused", 0),
            "completed": history_stats.get("completed", 0),
            "failed": history_stats.get("failed", 0),
            "canceled": history_stats.get("canceled", 0),
        }

    # ------------------------------------------------------------------
    # Deduplication (one-time cleanup for bug #980)
    # ------------------------------------------------------------------

    async def deduplicate(self) -> dict[str, int]:
        """Remove duplicate entries caused by the retry-amplification bug.

        The bug (issue #980) caused the same download to appear N times in
        both the queue and history tables when ``retry_all_failed`` was
        called repeatedly without deleting the original history rows.

        This method is called **once** when the singleton is first created.
        It is idempotent — after the first run there will be no duplicates
        to remove, so subsequent calls are a no-op.

        Returns a dict with the count of removed rows per table.
        """
        result: dict[str, int] = {
            "removed_history": 0,
            "removed_queue": 0,
            "removed_orphan_queue": 0,
        }

        async with self._lock:
            conn = self._get_conn()

            # 1. History: for each (model_id, model_version_id, file_id,
            #    status) group keep only the row with the highest id (most
            #    recently inserted). file_id comes from file_params (#1058)
            #    so distinct files of the same version never collapse.
            conn.execute(f"""
                DELETE FROM download_history
                WHERE id NOT IN (
                    SELECT MAX(id)
                    FROM download_history
                    GROUP BY model_id, model_version_id, status,
                             {_FILE_ID_SQL}
                )
            """)
            result["removed_history"] = conn.execute(
                "SELECT changes()"
            ).fetchone()[0]

            # 2. Cross-status dedup: for each (model_id, model_version_id,
            #    file_id), keep only the entry with the highest-priority
            #    terminal status.
            #    Priority: completed (3) > failed (2) > canceled (1).
            #    This prevents the same file of a model version from having
            #    both a 'failed' and a 'canceled' entry (or a 'completed'
            #    alongside either) after the bug-created duplicates are
            #    removed. ``IS`` matches NULL file ids against each other so
            #    rows without file identity keep the old behavior.
            conn.execute(f"""
                DELETE FROM download_history
                WHERE id NOT IN (
                    SELECT dh.id
                    FROM (
                        SELECT id, model_id, model_version_id, status,
                               {_FILE_ID_SQL} AS file_id
                        FROM download_history
                    ) dh
                    INNER JOIN (
                        SELECT model_id, model_version_id,
                               {_FILE_ID_SQL} AS file_id,
                               MAX(CASE status
                                   WHEN 'completed' THEN 3
                                   WHEN 'failed' THEN 2
                                   WHEN 'canceled' THEN 1
                                   ELSE 0
                               END) AS best_prio
                        FROM download_history
                        GROUP BY model_id, model_version_id, {_FILE_ID_SQL}
                    ) best
                    ON dh.model_id = best.model_id
                   AND dh.model_version_id = best.model_version_id
                   AND dh.file_id IS best.file_id
                   AND CASE dh.status
                           WHEN 'completed' THEN 3
                           WHEN 'failed' THEN 2
                           WHEN 'canceled' THEN 1
                           ELSE 0
                       END = best.best_prio
                    GROUP BY dh.model_id, dh.model_version_id, dh.file_id
                    HAVING dh.id = MAX(dh.id)
                )
            """)
            result["removed_history"] += conn.execute(
                "SELECT changes()"
            ).fetchone()[0]

            # 3. Queue: for each (model_id, model_version_id, file_id) keep
            #    only the row with the latest added_at (most recently
            #    enqueued). file_id comes from file_params (#1058) so
            #    distinct files of the same version never collapse.
            conn.execute(f"""
                DELETE FROM download_queue
                WHERE rowid NOT IN (
                    SELECT MAX(rowid)
                    FROM download_queue
                    WHERE status IN ('queued', 'downloading', 'paused', 'waiting')
                    GROUP BY model_id, model_version_id, {_FILE_ID_SQL}
                )
                AND status IN ('queued', 'downloading', 'paused', 'waiting')
            """)
            result["removed_queue"] = conn.execute(
                "SELECT changes()"
            ).fetchone()[0]

            # 4. Remove orphaned queue entries — items that were re-queued
            #    (source='retry') but whose model version already has a
            #    terminal history entry. These are artifacts of the buggy
            #    retry cycle that were never cleaned up.
            #    The comparison is file-scoped (#1058): a retry for file A of
            #    a version must survive when a *different* file B of the same
            #    version has a failed/canceled history row. ``IS`` gives the
            #    null-safe comparison legacy rows without a file identity
            #    need to keep the old version-level behavior.
            conn.execute(f"""
                DELETE FROM download_queue
                WHERE source = 'retry'
                AND status IN ('queued', 'waiting')
                AND EXISTS (
                    SELECT 1
                    FROM download_history dh
                    WHERE dh.status IN ('failed', 'canceled')
                    AND dh.model_id IS download_queue.model_id
                    AND dh.model_version_id IS download_queue.model_version_id
                    AND {_file_id_expr("dh.")}
                        IS {_file_id_expr("download_queue.")}
                )
            """)
            result["removed_orphan_queue"] = conn.execute(
                "SELECT changes()"
            ).fetchone()[0]

            conn.commit()

        logger.info(
            "Deduplicate: removed %s history rows, %s queue rows, "
            "%s orphaned queue rows",
            result["removed_history"],
            result["removed_queue"],
            result["removed_orphan_queue"],
        )
        return result
