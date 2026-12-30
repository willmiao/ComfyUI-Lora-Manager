"""Track recipe modal open timestamps for the "Recently Opened" sort.

The data is deliberately kept OUTSIDE the recipe metadata files: recording an
open must be cheap and must never rewrite recipe JSON or EXIF (which the
generic metadata update path does). A tiny JSON map of
``recipe_id -> unix timestamp`` lives under
``{settings_dir}/stats/recipe_last_opened.json`` and is written atomically on
a short debounce.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time

from ..utils.settings_paths import get_settings_dir

logger = logging.getLogger(__name__)


class RecipeOpenStats:
    """Persist the last time each recipe was opened in the recipe modal."""

    STATS_FILENAME: str = "recipe_last_opened.json"
    SAVE_DELAY: float = 1.0  # seconds of debounce between consecutive writes

    _instance: "RecipeOpenStats | None" = None
    _opened: dict[str, float]
    _pending: dict[str, float]
    _file_mtime: int | None
    _file_size: int | None
    _lock: asyncio.Lock
    _save_task: "asyncio.Task[None] | None"
    _stats_file_path: str
    _initialized: bool

    def __new__(cls) -> "RecipeOpenStats":
        if cls._instance is None:
            cls._instance = super().__new__(cls)
            cls._instance._initialized = False
        return cls._instance

    def __init__(self) -> None:
        if getattr(self, "_initialized", False):
            return
        self._opened = {}
        self._pending = {}
        self._file_mtime = None
        self._file_size = None
        self._lock = asyncio.Lock()
        self._save_task = None
        self._stats_file_path = self._get_stats_file_path()
        self._load_stats()
        self._initialized = True

    def _get_stats_file_path(self) -> str:
        settings_dir = get_settings_dir(create=True)
        return os.path.join(settings_dir, "stats", self.STATS_FILENAME)

    @staticmethod
    def _parse_map(raw: object) -> dict[str, float] | None:
        """Return a recipe -> timestamp map, or None when *raw* is not a dict."""
        if not isinstance(raw, dict):
            return None
        return {
            str(key): float(value)
            for key, value in raw.items()
            if isinstance(value, (int, float))
        }

    def _load_stats(self) -> None:
        """Load the on-disk map into the disk snapshot.

        Pending local opens live in ``_pending`` and are never touched here,
        so a refresh during the debounce keeps them. The mtime is recorded
        even when parsing fails so a corrupt file is not re-read (and
        re-logged) on every lookup.
        """
        if not os.path.exists(self._stats_file_path):
            return
        try:
            stat_result = os.stat(self._stats_file_path)
        except OSError:
            return
        try:
            with open(self._stats_file_path, "r", encoding="utf-8") as file_obj:
                raw = json.load(file_obj)
            parsed = self._parse_map(raw)
            if parsed is not None:
                self._opened = parsed
        except Exception as exc:  # pragma: no cover - defensive logging path
            logger.error("Error loading recipe open stats: %s", exc)
            self._opened = {}
        self._file_mtime = stat_result.st_mtime_ns
        self._file_size = stat_result.st_size

    def get_opened_map(self) -> dict[str, float]:
        """Return a copy of ``recipe_id -> last opened timestamp``.

        Refreshes the on-disk snapshot when the file changed since the last
        load so a second server process (or manual edit) is picked up without
        restart. Pending local opens are merged on top without being written
        into the snapshot, so entries removed on disk stay removed while
        unsaved local opens still show up.
        """
        try:
            if os.path.exists(self._stats_file_path):
                stat_result = os.stat(self._stats_file_path)
                signature = (stat_result.st_mtime_ns, stat_result.st_size)
                if self._file_mtime is None or signature != (
                    self._file_mtime,
                    self._file_size,
                ):
                    self._load_stats()
        except OSError:
            pass
        return self._merge_maps(self._opened, self._pending)

    def record_open(self, recipe_id: str) -> None:
        """Mark a recipe as opened now; persists shortly in the background."""
        if not recipe_id:
            return
        recipe_key = str(recipe_id)
        self._pending[recipe_key] = max(
            self._pending.get(recipe_key, 0.0), time.time()
        )
        if self._save_task is None or self._save_task.done():
            self._save_task = asyncio.create_task(self._delayed_save())

    async def _delayed_save(self) -> None:
        """Debounced writer: batches rapid consecutive opens into one write."""
        await asyncio.sleep(self.SAVE_DELAY)
        _ = await self.save_stats()

    async def save_stats(self, force: bool = False) -> bool:
        """Persist pending opens atomically (or rewrite when forced).

        The on-disk map is merged with pending local opens first so a second
        process sharing the settings dir does not lose its entries; the
        larger timestamp wins per recipe. Pending opens are cleared only
        after the atomic replace succeeds.
        """
        if not force and not self._pending:
            return False
        async with self._lock:
            if not force and not self._pending:
                return False
            try:
                merged = self._merge_with_disk()
                os.makedirs(os.path.dirname(self._stats_file_path), exist_ok=True)
                temp_path = f"{self._stats_file_path}.tmp"
                with open(temp_path, "w", encoding="utf-8") as file_obj:
                    json.dump(merged, file_obj, indent=2)
                os.replace(temp_path, self._stats_file_path)
                stat_result = os.stat(self._stats_file_path)
                self._opened = merged
                self._pending.clear()
                self._file_mtime = stat_result.st_mtime_ns
                self._file_size = stat_result.st_size
                return True
            except Exception as exc:  # pragma: no cover - defensive logging path
                logger.error("Error saving recipe open stats: %s", exc, exc_info=True)
                return False

    def _merge_with_disk(self) -> dict[str, float]:
        """Merge pending local opens into the current on-disk map."""
        disk: dict[str, float] | None = None
        try:
            if os.path.exists(self._stats_file_path):
                with open(self._stats_file_path, "r", encoding="utf-8") as file_obj:
                    raw = json.load(file_obj)
                disk = self._parse_map(raw)
            else:
                disk = {}
        except Exception as exc:  # pragma: no cover - defensive logging path
            logger.error("Error reading recipe open stats for merge: %s", exc)
        if disk is None:
            # Unreadable or unexpected content: keep the last known
            # snapshot so a transient read failure does not drop entries.
            disk = self._opened
        return self._merge_maps(disk, self._pending)

    @staticmethod
    def _merge_maps(
        base: dict[str, float], extra: dict[str, float]
    ) -> dict[str, float]:
        """Return ``base`` plus ``extra``, keeping the newer timestamp per recipe."""
        merged = dict(base)
        for key, value in extra.items():
            merged[key] = max(value, merged.get(key, 0.0))
        return merged
