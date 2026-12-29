from __future__ import annotations

import asyncio
import json
import time
import logging
import os
import re
import shutil
import uuid
from typing import Any, Dict, Iterable, List, Set, Tuple

from ..services.service_registry import ServiceRegistry
from ..utils.example_images_paths import (
    COMPLETION_MARKER_FILENAME,
    ExampleImagePathResolver,
    clear_example_completion_marker,
    ensure_library_root_exists,
    has_completion_marker,
    is_hash_folder,
    mark_example_folder_complete,
)
from ..utils.metadata_manager import MetadataManager
from .example_images_processor import (
    ExampleImagesProcessor,
    LocalExampleIndex,
    MediaDownloadLimiter,
)
from .example_local_files import is_safe_local_filename
from .example_images_metadata import (
    MetadataUpdater,
    update_cache_from_metadata,
)
from ..services.downloader import get_downloader
from ..services.settings_manager import get_settings_manager


class ExampleImagesDownloadError(RuntimeError):
    """Base error for example image download operations."""


class DownloadInProgressError(ExampleImagesDownloadError):
    """Raised when a download is already running."""

    def __init__(self, progress_snapshot: Dict[str, Any]) -> None:
        super().__init__("Download already in progress")
        self.progress_snapshot = progress_snapshot


class DownloadNotRunningError(ExampleImagesDownloadError):
    """Raised when pause/resume is requested without an active download."""

    def __init__(self, message: str = "No download in progress") -> None:
        super().__init__(message)


class DownloadConfigurationError(ExampleImagesDownloadError):
    """Raised when configuration prevents starting a download."""


logger = logging.getLogger(__name__)


class _DownloadProgress(dict[str, Any]):
    """Mutable mapping maintaining download progress with set-aware serialisation."""

    def __init__(self) -> None:
        super().__init__()
        self.reset()

    def reset(self) -> None:
        """Reset the progress dictionary to its initial state."""

        self.update(
            total=0,
            completed=0,
            current_model="",
            status="idle",
            errors=[],
            last_error=None,
            start_time=None,
            end_time=None,
            processed_models=set(),
            refreshed_models=set(),
            failed_models=set(),
            reprocessed_models=set(),
            rate_limited_models=set(),
            retryable_models=set(),
            failure_reasons={},
            paused_at=None,
            paused_total=0.0,
        )

    def mark_failed(self, model_hash: str, reason: str) -> None:
        """Add *model_hash* to the failed set with a UI-facing reason.

        Reasons: ``no_media`` (Civitai has no images), ``unavailable``
        (permanently missing asset) and ``unknown`` (legacy entries or an
        unexpected path). Models whose metadata has not been fetched are left
        pending/retryable instead of being added here.
        """

        if not model_hash:
            return
        self["failed_models"].add(model_hash)
        self["failure_reasons"][model_hash] = reason or "unknown"

    def clear_failed(self, model_hash: str) -> None:
        """Remove a model from the failed set and drop its reason."""

        self["failed_models"].discard(model_hash)
        self["failure_reasons"].pop(model_hash, None)

    def failure_summary(self) -> Dict[str, int]:
        """Return failure counts by reason, plus the failed total."""

        summary: Dict[str, int] = {}
        for model_hash in self["failed_models"]:
            reason = self["failure_reasons"].get(model_hash, "unknown")
            summary[reason] = summary.get(reason, 0) + 1
        summary["total"] = len(self["failed_models"])
        return summary

    def active_elapsed(self) -> float:
        """Return seconds spent running, excluding paused intervals.

        ``start_time``/``end_time`` describe the wall-clock span of the run;
        a pause inside that span is not download time, so the UI must not use
        the raw span for its elapsed counter or throughput estimate.
        """

        start = self.get("start_time")
        if not start:
            return 0.0

        end = self.get("end_time")
        if end is None:
            end = time.time()

        paused = float(self.get("paused_total") or 0.0)
        paused_at = self.get("paused_at")
        if paused_at is not None:
            paused += max(0.0, float(end) - float(paused_at))

        return max(0.0, float(end) - float(start) - paused)

    def snapshot(self) -> Dict[str, Any]:
        """Return a JSON-serialisable snapshot of the current progress."""

        snapshot = dict(self)
        snapshot["processed_models"] = list(self["processed_models"])
        snapshot["refreshed_models"] = list(self["refreshed_models"])
        snapshot["failed_models"] = list(self["failed_models"])
        snapshot["reprocessed_models"] = list(self.get("reprocessed_models", set()))
        snapshot["rate_limited_models"] = list(self.get("rate_limited_models", set()))
        snapshot["retryable_models"] = list(self.get("retryable_models", set()))
        snapshot["elapsed_seconds"] = round(self.active_elapsed(), 3)
        snapshot["failure_summary"] = self.failure_summary()
        # Pause bookkeeping stays internal; ``elapsed_seconds`` is the public
        # representation. Failure reasons are exposed as ``failure_summary``.
        snapshot.pop("paused_at", None)
        snapshot.pop("paused_total", None)
        snapshot.pop("failure_reasons", None)
        return snapshot


# When fewer candidates than this remain in check_pending_models, probe each
# model folder directly (preserving legacy-folder migration semantics). Above
# it, build a folder index with a single directory scan so libraries with
# 100k+ models do not pay one syscall per candidate.
_BULK_LOOKUP_THRESHOLD = 1000

# A stale 404 can trigger a provider metadata refresh. Normal refreshes finish
# in a few seconds; a hung provider must not park the serial download pipeline.
METADATA_REFRESH_TIMEOUT_SECONDS = 90.0

# Minimum seconds between periodic progress-file writes. The progress file
# holds every processed/failed hash, so a rewrite costs ~6 MB at 81k models;
# the old "every 10 models" trigger rewrote it thousands of times per run.
# The run always writes once more when it finishes.
PROGRESS_SAVE_INTERVAL_SECONDS = 10.0

# Minimum seconds between "running" progress broadcasts. Every model used to
# send two WebSocket messages (start and finish), so a library-wide pass over a
# mostly-complete library sent ~160k messages the browser had to parse and
# render. Status changes (paused/stopped/completed/error) are never throttled.
PROGRESS_BROADCAST_INTERVAL_SECONDS = 0.25


def _model_directory_has_files(path: str) -> bool:
    """Return True when the directory contains media (not just a marker)."""

    if not path or not os.path.isdir(path):
        return False

    try:
        with os.scandir(path) as entries:
            for entry in entries:
                if entry.name == COMPLETION_MARKER_FILENAME:
                    continue
                return True
    except OSError:
        return False

    return False


def _scan_example_folder(model_dir: str) -> tuple[bool, bool, bool]:
    """Return ``(dir_exists, has_files, has_marker)`` from ONE directory listing.

    This replaces ``isdir`` + ``scandir`` + ``isfile`` (three round trips per
    model) with a single ``scandir``. ``has_files`` ignores the marker itself,
    exactly like :func:`_model_directory_has_files`.
    """

    if not model_dir:
        return (False, False, False)
    has_files = False
    has_marker = False
    try:
        with os.scandir(model_dir) as entries:
            for entry in entries:
                if entry.name == COMPLETION_MARKER_FILENAME:
                    try:
                        has_marker = entry.is_file()
                    except OSError:
                        has_marker = False
                else:
                    has_files = True
    except OSError:
        return (False, False, False)
    return (True, has_files, has_marker)


def _get_example_folder_state(
    model_hash: str, library_name: str
) -> tuple[str, bool, bool]:
    model_dir = ExampleImagePathResolver.get_model_folder(model_hash, library_name)
    _, has_files, has_marker = _scan_example_folder(model_dir)
    return (model_dir, has_files, has_marker)


def _get_example_folder_state_ex(
    model_hash: str, library_name: str
) -> tuple[str, bool, bool, bool]:
    """Like :func:`_get_example_folder_state` plus whether the folder exists."""

    model_dir = ExampleImagePathResolver.get_model_folder(model_hash, library_name)
    dir_exists, has_files, has_marker = _scan_example_folder(model_dir)
    return (model_dir, dir_exists, has_files, has_marker)


def _prepare_example_folder(
    model_dir: str,
    *,
    dir_exists: bool | None = None,
    has_files: bool | None = None,
    has_marker: bool | None = None,
) -> None:
    """Create the folder and drop any stale completion marker.

    When the caller already listed the folder, pass what it learned so the
    redundant ``makedirs`` and marker removals are skipped. A folder that was
    seen empty cannot hold a marker (or a leftover ``.tmp`` marker, which would
    have counted as a file), so there is nothing to clear.
    """

    if not dir_exists:
        os.makedirs(model_dir, exist_ok=True)
    if dir_exists and has_files is False and has_marker is False:
        return
    clear_example_completion_marker(model_dir)


def _build_example_folder_index(output_dir: str) -> dict[str, bool]:
    """Build a ``{hash: verified}`` index for a library's example-image folders.

    A folder is verified when it has media and a completion marker. A populated
    folder without the marker is unverified: it may be a legacy folder or a
    partial download, so it is reported as pending and re-checked. A single
    directory scan over the library root replaces ``O(candidates)`` per-folder
    ``os.scandir`` calls, which is required for libraries with 100k+ models.
    """

    return {
        name: has_files and has_marker
        for name, (has_files, has_marker) in _build_example_folder_states(
            output_dir
        ).items()
    }


def _build_example_folder_states(output_dir: str) -> dict[str, tuple[bool, bool]]:
    """Build ``{hash: (has_files, has_marker)}`` with one listing per hash folder."""

    states: dict[str, tuple[bool, bool]] = {}
    if not output_dir or not os.path.isdir(output_dir):
        return states

    try:
        with os.scandir(output_dir) as entries:
            for entry in entries:
                name = entry.name
                if not entry.is_dir() or not is_hash_folder(name):
                    continue
                _, has_files, has_marker = _scan_example_folder(entry.path)
                states[name.lower()] = (has_files, has_marker)
    except OSError:
        pass

    return states


def _find_pending_example_models(
    all_models_with_hash: list[tuple[str, str]],
    processed_models: Set[str],
    failed_models: Set[str],
    output_dir: str,
    library_name: str,
) -> Set[str]:
    """Inspect example folders without running storage I/O on the event loop."""

    candidate_hashes = [
        model_hash
        for model_hash, _ in all_models_with_hash
        if model_hash not in processed_models and model_hash not in failed_models
    ]

    pending_hashes: Set[str] = set()
    bulk_states: dict[str, tuple[bool, bool]] | None = None
    # For small probe counts the existing per-folder check is fine and
    # handles legacy-folder migration. For large libraries, scan the library
    # root once and do set lookups.
    #
    # The decision counts every folder the passes below would probe, not only
    # the unprocessed candidates: in the steady state almost every model is in
    # ``processed_models``, so the candidate list is empty while the "processed
    # model without a verified folder" pass still probed each of them
    # individually (three filesystem calls per model, ~80k models).
    probe_count = len(candidate_hashes) + sum(
        1
        for model_hash, _ in all_models_with_hash
        if model_hash in failed_models or model_hash in processed_models
    )
    if probe_count <= _BULK_LOOKUP_THRESHOLD or not output_dir:
        for model_hash in candidate_hashes:
            model_dir = ExampleImagePathResolver.get_model_folder(
                model_hash, library_name
            )
            if not _model_directory_has_files(model_dir) or not has_completion_marker(
                model_dir
            ):
                pending_hashes.add(model_hash)
    else:
        bulk_states = _build_example_folder_states(output_dir)
        for model_hash in candidate_hashes:
            has_files, has_marker = bulk_states.get(model_hash, (False, False))
            if not (has_files and has_marker):
                pending_hashes.add(model_hash)

    if output_dir:
        def folder_state(model_hash: str) -> tuple[bool, bool]:
            # Large libraries: answer from the single bulk listing instead of
            # three more filesystem calls per model (the processed pass below
            # covers every model of a finished library).
            if bulk_states is not None:
                return bulk_states.get(model_hash, (False, False))
            model_dir = ExampleImagePathResolver.get_model_folder(
                model_hash, library_name
            )
            return (
                _model_directory_has_files(model_dir),
                has_completion_marker(model_dir),
            )

        # A failed model can still be repairable: an interrupted run may have
        # left files without a marker.
        for model_hash, _ in all_models_with_hash:
            if model_hash not in failed_models or model_hash in pending_hashes:
                continue
            has_files, has_marker = folder_state(model_hash)
            if has_files and not has_marker:
                pending_hashes.add(model_hash)

        # A processed model without a verified folder is pending too: this is
        # the first run after the marker feature, or its marker was invalidated
        # by a metadata refresh.
        for model_hash, _ in all_models_with_hash:
            if model_hash not in processed_models or model_hash in pending_hashes:
                continue
            has_files, has_marker = folder_state(model_hash)
            if not (has_files and has_marker):
                pending_hashes.add(model_hash)

    return pending_hashes


# Written once into the example-images root after a legacy library has been
# backfilled, so later runs do not rescan (and, more importantly, so folders
# left unmarked by an interrupted run are still verified instead of trusted).
BACKFILL_FLAG_FILENAME = ".lm-examples-backfill"


def backfill_legacy_completion_markers(output_dir: str) -> int:
    """Mark pre-existing example folders as complete, once per library.

    A library populated by an older version has example folders but no
    ``.lm-examples-complete`` marker, so the first run after the upgrade would
    read every sidecar and stat every image only to learn that nothing is
    missing. This writes a marker for any hash folder that already contains
    media, using one directory scan per folder and no metadata reads.

    The trade-off: a folder left partially populated by an interrupted run from
    *before* the upgrade is trusted rather than repaired retroactively. The user
    can still repair a single model with a force download, and the showcase
    falls back to the remote image at runtime. Interruptions after the upgrade
    are still repaired, because every model pass clears its marker before it
    starts.

    Returns the number of folders marked; 0 when the library was already
    backfilled or the root is missing.
    """

    if not output_dir or not os.path.isdir(output_dir):
        return 0

    flag_path = os.path.join(output_dir, BACKFILL_FLAG_FILENAME)
    if os.path.exists(flag_path):
        return 0

    marked = 0
    try:
        with os.scandir(output_dir) as entries:
            for entry in entries:
                if not entry.is_dir() or not is_hash_folder(entry.name):
                    continue
                if has_completion_marker(entry.path):
                    continue
                if mark_example_folder_complete(entry.path):
                    marked += 1
    except OSError as exc:
        # Do not write the flag: a partial scan must be retried next run.
        logger.warning("Failed to backfill example completion markers: %s", exc)
        return 0

    try:
        with open(flag_path, "w", encoding="utf-8") as handle:
            json.dump(
                {"version": 1, "marked": marked, "completed_at": time.time()},
                handle,
            )
    except OSError as exc:
        logger.warning("Failed to write example marker backfill flag: %s", exc)
        return marked

    if marked:
        logger.info(
            "Backfilled example completion markers for %d pre-existing model folders",
            marked,
        )
    return marked


class DownloadManager:
    """Manages downloading example images for models."""

    def __init__(self, *, ws_manager, state_lock: asyncio.Lock | None = None) -> None:
        self._download_task: asyncio.Task[Any] | None = None
        self._is_downloading = False
        self._progress = _DownloadProgress()
        self._ws_manager = ws_manager
        self._state_lock = state_lock or asyncio.Lock()
        self._metadata_refresh_lock = asyncio.Lock()
        self._progress_save_lock = asyncio.Lock()
        self._stop_requested = False
        # Whether this run loaded a previous progress file. A force pass only
        # skips verified folders when the failed list can be trusted; without
        # it the historical full re-check is kept.
        self._progress_loaded = False
        self._last_progress_save = 0.0
        self._last_running_broadcast = 0.0

    async def _broadcast_running_progress(self) -> None:
        """Broadcast a per-model "running" update, at most every 0.25 s."""

        now = time.monotonic()
        if now - self._last_running_broadcast < PROGRESS_BROADCAST_INTERVAL_SECONDS:
            return
        self._last_running_broadcast = now
        await self._broadcast_progress(status="running")

    def _resolve_output_dir(self, library_name: str | None = None) -> str:
        base_path = get_settings_manager().get("example_images_path")
        if not base_path:
            return ""
        return ensure_library_root_exists(library_name)

    def _create_media_download_limiter(
        self, optimize: bool = True
    ) -> MediaDownloadLimiter:
        """Build the run-wide limiter from settings.

        The limiter is shared by every model in a run so a 429 seen while
        downloading one model also pauses the next one instead of being
        forgotten at the model boundary.
        """

        settings = get_settings_manager()
        try:
            concurrency = int(
                settings.get("example_images_download_concurrency", 6)
            )
        except (TypeError, ValueError):
            concurrency = 6
        try:
            probe_concurrency = int(
                settings.get("example_images_download_max_concurrency", 8)
            )
        except (TypeError, ValueError):
            probe_concurrency = 8
        try:
            cooldown = float(
                settings.get("example_images_rate_limit_cooldown", 30)
            )
        except (TypeError, ValueError):
            cooldown = 30.0
        if not optimize:
            # Original renditions can be tens of megabytes per video; keep the
            # memory/bandwidth spike bounded when optimization is disabled.
            concurrency = min(concurrency, 2)
            probe_concurrency = concurrency
        else:
            probe_concurrency = max(concurrency, probe_concurrency)
        return MediaDownloadLimiter(
            max_concurrency=max(1, concurrency),
            probe_max_concurrency=max(1, probe_concurrency),
            default_cooldown=max(1.0, cooldown),
        )

    def _create_model_concurrency(self, optimize: bool = True) -> int:
        """Return how many models may prepare/collect media at once.

        The media limiter still caps image requests globally; this only lets a
        second model keep those slots busy while the first one writes metadata,
        handles failures, or waits on its last image.
        """

        settings = get_settings_manager()
        try:
            concurrency = int(settings.get("example_images_model_concurrency", 2))
        except (TypeError, ValueError):
            concurrency = 2
        if not optimize:
            # Original renditions are much larger; avoid multiplying the
            # in-flight byte budget.
            concurrency = min(concurrency, 1)
        return max(1, min(concurrency, 4))

    async def start_download(self, options: Dict[str, Any]):
        """Start downloading example images for models."""

        # Step 1: Parse options (fast, non-blocking)
        data = options or {}
        auto_mode = data.get("auto_mode", False)
        optimize = data.get("optimize", True)
        model_types = data.get("model_types", ["lora", "checkpoint"])
        delay = float(data.get("delay", 0) or 0)
        force = data.get("force", False)
        model_hashes = data.get("model_hashes", [])

        # Step 2: Validate configuration (fast lookup)
        settings_manager = get_settings_manager()
        base_path = settings_manager.get("example_images_path")

        if not base_path:
            error_msg = "Example images path not configured in settings"
            if auto_mode:
                logger.debug(error_msg)
                return {
                    "success": True,
                    "message": "Example images path not configured, skipping auto download",
                }
            raise DownloadConfigurationError(error_msg)

        library_name = "default"
        output_dir = self._resolve_output_dir(library_name)
        if not output_dir:
            raise DownloadConfigurationError(
                "Example images path not configured in settings"
            )

        # Step 3: Load progress file (I/O operation, done outside lock)
        processed_models = set()
        failed_models = set()
        rate_limited_models = set()
        failure_reasons: Dict[str, str] = {}

        try:
            (
                progress_file,
                processed_models,
                failed_models,
                rate_limited_models,
                failure_reasons,
            ) = await self._load_progress_file(output_dir)
            logger.debug(
                "Loaded previous progress, %s models already processed, %s models marked as failed, %s models rate-limited",
                len(processed_models),
                len(failed_models),
                len(rate_limited_models),
            )
        except Exception as e:
            logger.error(f"Failed to load progress file: {e}")
            # Continue with empty sets

        # One-time upgrade aid: a library populated before the marker scheme
        # would otherwise re-verify every folder on its first run. The scan
        # runs outside the state lock and is a no-op after the first pass.
        try:
            loop = asyncio.get_running_loop()
            await loop.run_in_executor(
                None, backfill_legacy_completion_markers, output_dir
            )
        except Exception as exc:  # noqa: BLE001 - never block a download
            logger.warning("Example marker backfill failed: %s", exc)

        # Step 4: Quick state check and update (minimal lock time)
        async with self._state_lock:
            if self._is_downloading:
                raise DownloadInProgressError(self._progress.snapshot())

            try:
                # Reset progress with loaded data
                self._progress.reset()
                self._progress["processed_models"] = processed_models
                self._progress["failed_models"] = failed_models
                self._progress["failure_reasons"] = failure_reasons
                self._progress["rate_limited_models"] = rate_limited_models
                self._stop_requested = False
                self._progress["status"] = "running"
                self._progress["start_time"] = time.time()
                self._progress["end_time"] = None
                self._progress_loaded = bool(
                    processed_models or failed_models or rate_limited_models
                )
                self._last_progress_save = time.monotonic()

                self._is_downloading = True
                snapshot = self._progress.snapshot()

                # Create the download task without awaiting it
                # This ensures the HTTP response is returned immediately
                # while the actual processing happens in the background
                self._download_task = asyncio.create_task(
                    self._download_all_example_images(
                        output_dir,
                        optimize,
                        model_types,
                        delay,
                        library_name,
                        force,
                        model_hashes,
                    )
                )

                # Add a callback to handle task completion/errors
                self._download_task.add_done_callback(
                    lambda t: self._handle_download_task_done(t, output_dir)
                )
            except ExampleImagesDownloadError:
                # Re-raise our own exception types without wrapping
                self._is_downloading = False
                self._download_task = None
                raise
            except Exception as e:
                self._is_downloading = False
                self._download_task = None
                logger.error(
                    f"Failed to start example images download: {e}", exc_info=True
                )
                raise ExampleImagesDownloadError(str(e)) from e

        # Broadcast progress in the background without blocking the response
        # This ensures the HTTP response is returned immediately
        asyncio.create_task(self._broadcast_progress(status="running"))

        return {"success": True, "message": "Download started", "status": snapshot}

    def _handle_download_task_done(self, task: asyncio.Task[Any], output_dir: str) -> None:
        """Handle download task completion, including saving progress on error."""
        try:
            # This will re-raise any exception from the task
            task.result()
        except Exception as e:
            logger.error(f"Download task failed with error: {e}", exc_info=True)
            # Ensure progress is saved even on failure
            try:
                self._save_progress(output_dir)
            except Exception as save_error:
                logger.error(f"Failed to save progress after task failure: {save_error}")

    async def get_status(self, request) -> Dict[str, Any]:
        """Get the current status of example images download.

        ``?compact=1`` replaces the hash lists with their counts. The progress
        panel polls this endpoint every two seconds and only needs the
        counters; the full lists grow to one 64-char hash per model, which is
        megabytes per poll for a 100k-model library.
        """

        status = self._progress.snapshot()
        query = getattr(request, "query", None) or {}
        if str(query.get("compact", "")).lower() in {"1", "true", "yes"}:
            for key in (
                "processed_models",
                "refreshed_models",
                "failed_models",
                "reprocessed_models",
                "rate_limited_models",
                "retryable_models",
            ):
                values = status.pop(key, []) or []
                status[f"{key.removesuffix('_models')}_count"] = len(values)

        return {
            "success": True,
            "is_downloading": self._is_downloading,
            "status": status,
        }

    async def _load_progress_file(
        self, output_dir: str
    ) -> tuple[str, set[str], set[str], set[str], Dict[str, str]]:
        """Load progress from disk.

        Returns ``(progress_file, processed, failed, rate_limited, reasons)``.
        """

        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(
            None, self._load_progress_file_sync, output_dir
        )

    def _load_progress_file_sync(
        self, output_dir: str
    ) -> tuple[str, set[str], set[str], set[str], Dict[str, str]]:
        """Synchronous implementation of progress file loading."""

        progress_file = os.path.join(output_dir, ".download_progress.json")
        progress_source = progress_file

        processed_models = set()
        failed_models = set()
        rate_limited_models = set()
        failure_reasons: Dict[str, str] = {}

        if os.path.exists(progress_source):
            try:
                with open(progress_source, "r", encoding="utf-8") as f:
                    saved_progress = json.load(f)
                    processed_models = set(saved_progress.get("processed_models", []))
                    failed_models = set(saved_progress.get("failed_models", []))
                    rate_limited_models = set(saved_progress.get("rate_limited_models", []))
                    raw_reasons = saved_progress.get("failure_reasons")
                    if isinstance(raw_reasons, dict):
                        failure_reasons = {
                            str(model_hash): str(reason)
                            for model_hash, reason in raw_reasons.items()
                            if model_hash in failed_models and isinstance(reason, str)
                        }
            except Exception:
                pass

        return (
            progress_file,
            processed_models,
            failed_models,
            rate_limited_models,
            failure_reasons,
        )

    def _load_progress_sets_sync(self, progress_file: str) -> tuple[set[str], set[str]]:
        """Load only the processed and failed model sets from progress file.

        This is a lighter version for quick checks without legacy migration.
        Returns (processed_models, failed_models).
        """
        processed_models = set()
        failed_models = set()

        if os.path.exists(progress_file):
            try:
                with open(progress_file, "r", encoding="utf-8") as f:
                    saved_progress = json.load(f)
                    processed_models = set(saved_progress.get("processed_models", []))
                    failed_models = set(saved_progress.get("failed_models", []))
            except Exception:
                # Return empty sets on error
                pass

        return processed_models, failed_models

    async def check_pending_models(self, model_types: list[str]) -> Dict[str, Any]:
        """Quickly check how many models need example images downloaded.
        
        This is a lightweight check that avoids the overhead of starting
        a full download task when no work is needed.
        
        Returns:
            dict with keys:
                - total_models: Total number of models across specified types
                - pending_count: Number of models needing example images
                - processed_count: Number of already processed models
                - failed_count: Number of models marked as failed
                - needs_download: True if there are pending models to process
        """
        from ..services.service_registry import ServiceRegistry

        if self._is_downloading:
            return {
                "success": True,
                "is_downloading": True,
                "total_models": 0,
                "pending_count": 0,
                "processed_count": 0,
                "failed_count": 0,
                "needs_download": False,
                "message": "Download already in progress",
            }

        try:
            # Get scanners
            scanners = []
            if "lora" in model_types:
                lora_scanner = await ServiceRegistry.get_lora_scanner()
                scanners.append(("lora", lora_scanner))

            if "checkpoint" in model_types:
                checkpoint_scanner = await ServiceRegistry.get_checkpoint_scanner()
                scanners.append(("checkpoint", checkpoint_scanner))

            if "embedding" in model_types:
                embedding_scanner = await ServiceRegistry.get_embedding_scanner()
                scanners.append(("embedding", embedding_scanner))

            if "other" in model_types:
                other_scanner = await ServiceRegistry.get_other_scanner()
                scanners.append(("other", other_scanner))

            # Load progress file to check processed models (async to avoid blocking)
            library_name = "default"
            output_dir = self._resolve_output_dir(library_name)

            processed_models: set[str] = set()
            failed_models: set[str] = set()

            if output_dir:
                progress_file = os.path.join(output_dir, ".download_progress.json")
                loop = asyncio.get_event_loop()
                processed_models, failed_models = await loop.run_in_executor(
                    None, self._load_progress_sets_sync, progress_file
                )

            # Collect all models and count in a single pass per scanner
            total_models = 0
            all_models_with_hash: list[tuple[str, str]] = []  # (hash, name) pairs

            for scanner_type, scanner in scanners:
                cache = await scanner.get_cached_data()
                if cache and cache.raw_data:
                    for model in cache.raw_data:
                        total_models += 1
                        raw_hash = model.get("sha256")
                        if raw_hash:
                            model_hash = raw_hash.lower()
                            all_models_with_hash.append((model_hash, model.get("model_name", "Unknown")))

            models_with_hash = len(all_models_with_hash)

            # Keep every folder probe in the worker, including processed/failed
            # models. A periodic check over a large or network-backed library
            # must not block ComfyUI's HTTP and WebSocket event loop.
            pending_hashes = await asyncio.get_event_loop().run_in_executor(
                None,
                _find_pending_example_models,
                all_models_with_hash,
                processed_models,
                failed_models,
                output_dir,
                library_name,
            )
            pending_count = len(pending_hashes)

            return {
                "success": True,
                "is_downloading": False,
                "total_models": total_models,
                "pending_count": pending_count,
                "processed_count": len(processed_models),
                "failed_count": len(failed_models),
                "needs_download": pending_count > 0,
            }

        except Exception as e:
            logger.error(f"Error checking pending models: {e}", exc_info=True)
            return {
                "success": False,
                "error": str(e),
                "total_models": 0,
                "pending_count": 0,
                "processed_count": 0,
                "failed_count": 0,
                "needs_download": False,
            }

    def _finalize_pause(self) -> None:
        """Fold an open pause interval into ``paused_total``."""

        paused_at = self._progress.get("paused_at")
        if paused_at is None:
            return
        self._progress["paused_total"] = float(
            self._progress.get("paused_total") or 0.0
        ) + max(0.0, time.time() - float(paused_at))
        self._progress["paused_at"] = None

    async def pause_download(self, request):
        """Pause the example images download."""

        async with self._state_lock:
            if not self._is_downloading:
                raise DownloadNotRunningError()

            self._progress["status"] = "paused"
            if self._progress.get("paused_at") is None:
                self._progress["paused_at"] = time.time()

        await self._broadcast_progress(status="paused")

        return {"success": True, "message": "Download paused"}

    async def resume_download(self, request):
        """Resume the example images download."""

        async with self._state_lock:
            if not self._is_downloading:
                raise DownloadNotRunningError()

            if self._progress["status"] == "paused":
                self._finalize_pause()
                self._progress["status"] = "running"
            else:
                raise DownloadNotRunningError(
                    f"Download is in '{self._progress['status']}' state, cannot resume"
                )

        await self._broadcast_progress(status="running")

        return {"success": True, "message": "Download resumed"}

    async def stop_download(self, request):
        """Stop the example images download after the current model completes."""

        async with self._state_lock:
            if not self._is_downloading:
                raise DownloadNotRunningError()

            if self._progress["status"] in {"completed", "error", "stopped"}:
                raise DownloadNotRunningError()

            if self._progress["status"] != "stopping":
                self._finalize_pause()
                self._stop_requested = True
                self._progress["status"] = "stopping"

        await self._broadcast_progress(status="stopping")

        return {"success": True, "message": "Download stopping"}

    async def _download_all_example_images(
        self,
        output_dir,
        optimize,
        model_types,
        delay,
        library_name,
        force: bool = False,
        model_hashes: list[str] | None = None,
    ):
        """Download example images for all models (or only the given hashes)."""

        downloader = await get_downloader()
        limiter = self._create_media_download_limiter(optimize)

        try:
            # Get scanners
            scanners = []
            if "lora" in model_types:
                lora_scanner = await ServiceRegistry.get_lora_scanner()
                scanners.append(("lora", lora_scanner))

            if "checkpoint" in model_types:
                checkpoint_scanner = await ServiceRegistry.get_checkpoint_scanner()
                scanners.append(("checkpoint", checkpoint_scanner))

            if "embedding" in model_types:
                embedding_scanner = await ServiceRegistry.get_embedding_scanner()
                scanners.append(("embedding", embedding_scanner))

            if "other" in model_types:
                other_scanner = await ServiceRegistry.get_other_scanner()
                scanners.append(("other", other_scanner))

            # Get all models
            all_models = []
            for scanner_type, scanner in scanners:
                cache = await scanner.get_cached_data()
                if cache and cache.raw_data:
                    for model in cache.raw_data:
                        if model.get("sha256"):
                            all_models.append((scanner_type, model, scanner))

            # Restrict to the requested hashes when provided (empty = all models).
            # Explicit targets are a directed user request, so previously failed
            # models are retried instead of skipped.
            explicit_targets = bool(model_hashes)
            if model_hashes:
                hash_set = {h.lower() for h in model_hashes}
                all_models = [
                    (scanner_type, model, scanner)
                    for scanner_type, model, scanner in all_models
                    if model.get("sha256", "").lower() in hash_set
                ]

            # Update total count
            self._progress["total"] = len(all_models)
            logger.debug(f"Found {self._progress['total']} models to process")
            await self._broadcast_progress(status="running")

            # Process models through a bounded pipeline. Each worker owns one
            # model's metadata/failure bookkeeping, while all media requests
            # share ``limiter``. This overlaps the drain of model N with the
            # start of model N+1 instead of leaving the media slots idle at
            # every model boundary. ``example_images_model_concurrency=1``
            # keeps the historical serial behavior.
            model_concurrency = self._create_model_concurrency(optimize)
            local_index = LocalExampleIndex()

            async def process_one(index: int, item) -> bool:
                scanner_type, model, scanner = item

                async with self._state_lock:
                    current_status = self._progress["status"]
                    stop_requested = self._stop_requested
                if current_status not in {"running", "paused", "stopping"}:
                    return False
                if stop_requested and current_status == "stopping":
                    # Do not start a queued model after a stop request; the
                    # worker already processing one is allowed to finish.
                    return False

                was_remote_download = await self._process_model(
                    scanner_type,
                    model,
                    scanner,
                    output_dir,
                    optimize,
                    downloader,
                    library_name,
                    force,
                    explicit_targets,
                    limiter=limiter,
                    local_index=local_index,
                )

                self._progress["completed"] += 1

                # Persist periodically from the loop. The per-model path can
                # return early (local images, skip, failure), so keeping the
                # save inside _process_model missed the common download path
                # and a crash lost the whole processed/failed state.
                if (
                    self._should_save_progress()
                    or self._progress["completed"] == self._progress["total"] - 1
                ):
                    await self._save_progress_async(output_dir)

                async with self._state_lock:
                    current_status = self._progress["status"]
                    should_stop = self._stop_requested and current_status == "stopping"

                if current_status == "running":
                    await self._broadcast_running_progress()
                else:
                    await self._broadcast_progress(status=current_status)

                if should_stop:
                    return False

                # Pacing is handled by the shared media-download limiter.  The
                # legacy ``delay`` option is kept for API callers that still
                # send it, but defaults to 0.
                if (
                    delay > 0
                    and was_remote_download
                    and index < len(all_models) - 1
                    and current_status == "running"
                ):
                    await asyncio.sleep(delay)
                return True

            if model_concurrency <= 1:
                for index, item in enumerate(all_models):
                    if not await process_one(index, item):
                        break
            else:
                model_queue: asyncio.Queue = asyncio.Queue()
                for index, item in enumerate(all_models):
                    model_queue.put_nowait((index, item))

                async def worker() -> None:
                    while True:
                        try:
                            index, item = model_queue.get_nowait()
                        except asyncio.QueueEmpty:
                            return
                        if not await process_one(index, item):
                            return

                await asyncio.gather(
                    *(worker() for _ in range(model_concurrency))
                )

            async with self._state_lock:
                if self._stop_requested and self._progress["status"] == "stopping":
                    self._progress["status"] = "stopped"
                    self._progress["end_time"] = time.time()
                    self._stop_requested = False
                    final_status = "stopped"
                elif self._progress["status"] not in {"error", "stopped"}:
                    self._progress["status"] = "completed"
                    self._progress["end_time"] = time.time()
                    self._stop_requested = False
                    final_status = "completed"
                else:
                    final_status = self._progress["status"]
                    self._stop_requested = False
                    if self._progress["end_time"] is None:
                        self._progress["end_time"] = time.time()

            if final_status == "completed":
                logger.debug(
                    "Example images download completed: %s/%s models processed",
                    self._progress["completed"],
                    self._progress["total"],
                )
            elif final_status == "stopped":
                logger.debug(
                    "Example images download stopped: %s/%s models processed",
                    self._progress["completed"],
                    self._progress["total"],
                )

            reprocessed = self._progress.get("reprocessed_models", set())
            if reprocessed:
                logger.info(
                    "Detected %s models with missing, empty, or unverified example image folders; reprocessing triggered for those models",
                    len(reprocessed),
                )

            await self._broadcast_progress(status=final_status)

        except Exception as e:
            error_msg = f"Error during example images download: {str(e)}"
            logger.error(error_msg, exc_info=True)
            self._progress["errors"].append(error_msg)
            self._progress["last_error"] = error_msg
            self._progress["status"] = "error"
            self._progress["end_time"] = time.time()
            await self._broadcast_progress(status="error", extra={"error": error_msg})

        finally:
            # Save final progress to file
            try:
                await self._save_progress_async(output_dir)
            except Exception as e:
                logger.error(f"Failed to save progress file: {e}")

            # Set download status to not downloading
            async with self._state_lock:
                self._is_downloading = False
                self._download_task = None
                self._stop_requested = False

    async def _refresh_metadata_with_timeout(
        self,
        model_hash: str,
        model_name: str,
        scanner_type: str,
        scanner,
    ) -> bool:
        """Refresh stale model metadata without letting one provider hang the run.

        The refresh is best-effort: on timeout the caller continues with the
        current metadata and retries on a later run. ``refreshed_models`` is
        marked so the same model is not refreshed twice in one pass.
        """

        try:
            # Serialize provider refreshes: a metadata burst must not turn into
            # several concurrent provider calls while model downloads continue.
            async with self._metadata_refresh_lock:
                await asyncio.wait_for(
                    MetadataUpdater.refresh_model_metadata(
                        model_hash,
                        model_name,
                        scanner_type,
                        scanner,
                        self._progress,
                    ),
                    timeout=METADATA_REFRESH_TIMEOUT_SECONDS,
                )
            return True
        except asyncio.TimeoutError:
            logger.warning(
                "Metadata refresh for %s timed out after %.0fs; continuing with current metadata",
                model_name,
                METADATA_REFRESH_TIMEOUT_SECONDS,
            )
            self._progress["refreshed_models"].add(model_hash)
            return False

    async def _process_model(
        self,
        scanner_type,
        model,
        scanner,
        output_dir,
        optimize,
        downloader,
        library_name,
        force: bool = False,
        explicit_targets: bool = False,
        limiter: MediaDownloadLimiter | None = None,
        local_index: LocalExampleIndex | None = None,
    ):
        """Process a single model download."""

        # Check if download is paused
        while self._progress["status"] == "paused":
            await asyncio.sleep(1)

        # Check if download should continue
        if self._progress["status"] not in {"running", "stopping"}:
            logger.info(f"Download stopped: {self._progress['status']}")
            return False  # Return False to indicate no remote download happened

        model_hash = model.get("sha256", "").lower()
        model_name = model.get("model_name", "Unknown")
        model_file_path = model.get("file_path", "")
        model_file_name = model.get("file_name", "")

        try:
            # Update current model info
            self._progress["current_model"] = f"{model_name} ({model_hash[:8]})"
            await self._broadcast_running_progress()

            (
                model_dir,
                dir_exists,
                existing_files,
                has_marker,
            ) = await asyncio.to_thread(
                _get_example_folder_state_ex, model_hash, library_name
            )

            # Skip a known failed model unless its folder has files but no
            # verification marker: that is exactly the partial-download state
            # this pass must repair. No folder at all means there is nothing
            # to check (e.g. a model with no Civitai media).
            if (
                not force
                and not explicit_targets
                and model_hash in self._progress["failed_models"]
            ):
                if not existing_files or has_marker:
                    logger.debug(f"Skipping known failed model: {model_name}")
                    return False
                logger.debug(
                    "Previously failed model %s has unverified files; re-checking media",
                    model_name,
                )

            # Model-level guard: only a folder with media *and* a completion
            # marker is safe to skip. A populated folder without the marker may
            # be a legacy folder or the remains of an interrupted run, so it is
            # processed and the per-image existence check fills the gaps.
            #
            # A verified folder is done even under force. The only work left in
            # it would be retrying flagged media, and a completed pass puts a
            # model on the failed list as soon as any media stays flagged. That
            # keeps Genur recovery while avoiding a sidecar read, per-image
            # stat and marker rewrite for every model in a large library. If
            # the failed list was not loaded, force keeps the historical full
            # re-check because there is no way to know which models are pending.
            verified = existing_files and has_marker
            if not explicit_targets and verified:
                if not force or (
                    self._progress_loaded
                    and model_hash not in self._progress["failed_models"]
                ):
                    self._progress["processed_models"].add(model_hash)
                    logger.debug(f"Skipping verified model: {model_name}")
                    return False

            if not force and not explicit_targets:
                if existing_files or model_hash in self._progress["processed_models"]:
                    if model_hash in self._progress["processed_models"]:
                        self._progress["processed_models"].discard(model_hash)
                    # Track unverified/empty folders for the run summary.
                    self._progress["reprocessed_models"].add(model_hash)
                    logger.debug(
                        "Model %s (%s) has no verified completion marker; re-checking media",
                        model_name,
                        model_hash,
                    )

            if not model_dir:
                logger.warning(
                    "Unable to resolve example images folder for model %s (%s)",
                    model_name,
                    model_hash,
                )
                return False

            # Create model directory and drop any stale marker: if this pass
            # fails or is interrupted, the next run must verify the folder.
            await asyncio.to_thread(
                lambda: _prepare_example_folder(
                    model_dir,
                    dir_exists=dir_exists,
                    has_files=existing_files,
                    has_marker=has_marker,
                )
            )

            # First check for local example images - local processing doesn't need delay
            local_images_processed = (
                await ExampleImagesProcessor.process_local_examples(
                    model_file_path,
                    model_file_name,
                    model_name,
                    model_dir,
                    optimize,
                    local_index,
                )
            )

            # If we processed local images, update metadata
            if local_images_processed:
                await MetadataUpdater.update_metadata_from_local_examples(
                    model_hash, model, scanner_type, scanner, model_dir
                )
                self._progress["processed_models"].add(model_hash)
                await asyncio.to_thread(mark_example_folder_complete, model_dir)
                return False  # Return False to indicate no remote download happened

            full_model = await MetadataUpdater.get_updated_model(
                model_hash, scanner, model=model
            )
            civitai_payload = (full_model or {}).get("civitai") if full_model else None
            civitai_payload = civitai_payload or {}

            # If no local images, try to download from remote
            if civitai_payload.get("images"):
                images = civitai_payload.get("images", [])

                outcome = await ExampleImagesProcessor.download_model_images_with_tracking(
                    model_hash,
                    model_name,
                    images,
                    model_dir,
                    optimize,
                    downloader,
                    limiter=limiter,
                    retry_failed=bool(force or explicit_targets),
                )
                local_file_map: Dict[str, str] = dict(outcome.local_files)

                failed_urls: Set[str] = set(outcome.failed)
                rate_limited_urls: Set[str] = set(outcome.rate_limited)
                transient_urls: Set[str] = set(outcome.transient)
                recovered_urls: Set[str] = set(outcome.recovered)
                final_success = outcome.success
                skipped_failed = outcome.skipped_failed

                if recovered_urls:
                    await self._clear_failed_images_from_metadata(
                        model_hash, model_name, recovered_urls, scanner
                    )

                # If metadata is stale, try to refresh it
                if outcome.is_stale and model_hash not in self._progress["refreshed_models"]:
                    await self._refresh_metadata_with_timeout(
                        model_hash, model_name, scanner_type, scanner
                    )

                    # Get the updated model data
                    updated_model = await MetadataUpdater.get_updated_model(
                        model_hash, scanner, model=model
                    )
                    updated_civitai = (
                        (updated_model or {}).get("civitai") if updated_model else None
                    )
                    updated_civitai = updated_civitai or {}

                    if updated_civitai.get("images"):
                        # Retry download with updated metadata
                        updated_images = updated_civitai.get("images", [])
                        retry_outcome = (
                            await ExampleImagesProcessor.download_model_images_with_tracking(
                                model_hash,
                                model_name,
                                updated_images,
                                model_dir,
                                optimize,
                                downloader,
                                limiter=limiter,
                                retry_failed=bool(force or explicit_targets),
                            )
                        )

                        # The refreshed metadata is now the source of truth:
                        # failures against the pre-refresh URLs are gone (or
                        # will fail again on this pass).
                        failed_urls = set(retry_outcome.failed)
                        rate_limited_urls = set(retry_outcome.rate_limited)
                        transient_urls = set(retry_outcome.transient)
                        recovered_urls.update(retry_outcome.recovered)
                        local_file_map.update(retry_outcome.local_files)
                        final_success = retry_outcome.success
                        skipped_failed = retry_outcome.skipped_failed
                        if retry_outcome.recovered:
                            await self._clear_failed_images_from_metadata(
                                model_hash, model_name, retry_outcome.recovered, scanner
                            )

                    self._progress["refreshed_models"].add(model_hash)

                if local_file_map:
                    await self._persist_local_file_bindings(
                        model_hash, model_name, local_file_map, scanner
                    )

                # Separate permanent failures from retryable ones
                permanent_failures = failed_urls - rate_limited_urls

                if permanent_failures:
                    await self._remove_failed_images_from_metadata(
                        model_hash,
                        model_name,
                        model_dir,
                        permanent_failures,
                        scanner,
                    )

                if rate_limited_urls:
                    self._progress["rate_limited_models"].add(model_hash)
                    logger.warning(
                        "%d example images for %s are rate-limited (429), will retry next time",
                        len(rate_limited_urls),
                        model_name,
                    )

                if transient_urls:
                    self._progress["retryable_models"].add(model_hash)
                    logger.warning(
                        "%d example images for %s hit a transient network error; will retry next run",
                        len(transient_urls),
                        model_name,
                    )

                if rate_limited_urls or transient_urls:
                    # Leave the model pending: the next run retries the
                    # rate-limited/transient URLs.  Permanent failures are
                    # still flagged above; do not mark the model processed and
                    # do not write a completion marker.
                    self._progress["processed_models"].discard(model_hash)
                    if model_hash in self._progress["failed_models"]:
                        self._progress.clear_failed(model_hash)
                        logger.info(
                            "Removed %s from failed_models for a retryable failure",
                            model_name,
                        )
                elif permanent_failures:
                    self._progress.mark_failed(model_hash, "unavailable")
                    self._progress["processed_models"].add(model_hash)
                    logger.info(
                        "Removed %s failed example images for %s",
                        len(permanent_failures),
                        model_name,
                    )
                elif final_success:
                    self._progress["processed_models"].add(model_hash)
                    if model_hash in self._progress["failed_models"]:
                        self._progress.clear_failed(model_hash)
                        logger.info(
                            f"Removed {model_name} from failed_models after successful force retry"
                        )
                else:
                    self._progress.mark_failed(model_hash, "unavailable")
                    refresh_note = (
                        "; metadata refresh attempted"
                        if model_hash in self._progress["refreshed_models"]
                        else ""
                    )
                    logger.info(
                        "Example images download incomplete for %s (%s): "
                        "%d previously failed image(s) skipped%s",
                        model_name,
                        model_hash[:8],
                        skipped_failed,
                        refresh_note,
                    )

                if not (rate_limited_urls or transient_urls):
                    await asyncio.to_thread(
                        mark_example_folder_complete, model_dir, len(images)
                    )

                return True  # Return True to indicate a remote download happened
            else:
                # No example images available. "Metadata not fetched yet"
                # (no civitai payload at all) is retryable — a later run only
                # re-reads local metadata, so no extra provider API calls.
                # Confirmed absences (provider metadata present but
                # image-less, or the model is known to be gone from CivitAI)
                # stay on the failed list to avoid future attempts.
                metadata_missing = not civitai_payload
                known_absent = bool((full_model or {}).get("civitai_deleted")) or (
                    (full_model or {}).get("from_civitai") is False
                )
                if metadata_missing and not known_absent:
                    self._progress["retryable_models"].add(model_hash)
                    logger.debug(
                        "No civitai metadata yet for model %s, leaving it pending for a later run",
                        model_name,
                    )
                else:
                    self._progress.mark_failed(model_hash, "no_media")
                    logger.debug(
                        f"No civitai images available for model {model_name}, marking as failed"
                    )

            return False  # Default return if no conditions met

        except Exception as e:
            error_msg = f"Error processing model {model.get('model_name')} ({model_hash}): {str(e)}"
            logger.error(error_msg, exc_info=True)
            self._progress["errors"].append(error_msg)
            self._progress["last_error"] = error_msg
            # Transient failures (network, disk, ...) must not blacklist the
            # model: leave it pending so the next run retries it.
            return False

    def _should_save_progress(self) -> bool:
        """Return True when the periodic progress save is due.

        The completed count still gates the check (so a paused or idle run
        does not write), but a time floor bounds the rewrites: the progress
        file holds every processed/failed hash, so rewriting it every ten
        models costs gigabytes of JSON traffic over an 81k-model run. The
        run always saves once more when it finishes.
        """

        if self._progress["completed"] % 10 != 0:
            return False
        now = time.monotonic()
        if now - self._last_progress_save < PROGRESS_SAVE_INTERVAL_SECONDS:
            return False
        self._last_progress_save = now
        return True

    def _save_progress(self, output_dir):
        """Save download progress to file."""
        temp_file = None
        try:
            progress_file = os.path.join(output_dir, ".download_progress.json")

            # Read existing progress file if it exists
            existing_data = {}
            if os.path.exists(progress_file):
                try:
                    with open(progress_file, "r", encoding="utf-8") as f:
                        existing_data = json.load(f)
                except Exception as e:
                    logger.warning(f"Failed to read existing progress file: {e}")

            # Create new progress data
            progress_data = {
                "processed_models": list(self._progress["processed_models"]),
                "refreshed_models": list(self._progress["refreshed_models"]),
                "failed_models": list(self._progress["failed_models"]),
                "failure_reasons": {
                    model_hash: reason
                    for model_hash, reason in self._progress.get(
                        "failure_reasons", {}
                    ).items()
                    if model_hash in self._progress["failed_models"]
                },
                "rate_limited_models": list(self._progress.get("rate_limited_models", set())),
                "completed": self._progress["completed"],
                "total": self._progress["total"],
                "last_update": time.time(),
            }

            # Preserve existing fields (especially naming_version)
            for key, value in existing_data.items():
                if key not in progress_data:
                    progress_data[key] = value

            # Write atomically: a crash mid-write must not truncate the file
            # that the next run loads to skip completed work.
            temp_file = f"{progress_file}.tmp"
            with open(temp_file, "w", encoding="utf-8") as f:
                json.dump(progress_data, f, indent=2)
            os.replace(temp_file, progress_file)
            temp_file = None
        except Exception as e:
            logger.error(f"Failed to save progress file: {e}")
        finally:
            if temp_file:
                try:
                    os.remove(temp_file)
                except OSError:
                    pass

    async def _save_progress_async(self, output_dir: str) -> None:
        async with self._progress_save_lock:
            await asyncio.to_thread(self._save_progress, output_dir)

    async def start_force_download(self, options: Dict[str, Any]):
        """Force download example images for specific models."""

        async with self._state_lock:
            if self._is_downloading:
                raise DownloadInProgressError(self._progress.snapshot())

            data = options or {}
            model_hashes = data.get("model_hashes", [])
            optimize = data.get("optimize", True)
            model_types = data.get("model_types", ["lora", "checkpoint"])
            delay = float(data.get("delay", 0) or 0)

            if not model_hashes:
                raise DownloadConfigurationError("Missing model_hashes parameter")

            settings_manager = get_settings_manager()
            base_path = settings_manager.get("example_images_path")

            if not base_path:
                raise DownloadConfigurationError(
                    "Example images path not configured in settings"
                )
            library_name = "default"
            output_dir = self._resolve_output_dir(library_name)
            if not output_dir:
                raise DownloadConfigurationError(
                    "Example images path not configured in settings"
                )

            self._progress.reset()
            self._stop_requested = False
            self._progress["total"] = len(model_hashes)
            self._progress["status"] = "running"
            self._progress["start_time"] = time.time()
            self._progress["end_time"] = None
            self._progress_loaded = False
            self._last_progress_save = time.monotonic()

            self._is_downloading = True

        await self._broadcast_progress(status="running")

        try:
            result = await self._download_specific_models_example_images_sync(
                model_hashes,
                output_dir,
                optimize,
                model_types,
                delay,
                library_name,
            )

            async with self._state_lock:
                self._is_downloading = False
                final_status = self._progress["status"]

            message = "Force download completed"
            if final_status == "stopped":
                message = "Force download stopped"

            return {"success": True, "message": message, "result": result}

        except Exception as e:
            async with self._state_lock:
                self._is_downloading = False
            logger.error(
                f"Failed during forced example images download: {e}", exc_info=True
            )
            await self._broadcast_progress(status="error", extra={"error": str(e)})
            raise ExampleImagesDownloadError(str(e)) from e

    async def _download_specific_models_example_images_sync(
        self,
        model_hashes,
        output_dir,
        optimize,
        model_types,
        delay,
        library_name,
    ):
        """Download example images for specific models only - synchronous version."""

        downloader = await get_downloader()
        limiter = self._create_media_download_limiter(optimize)

        try:
            # Get scanners
            scanners = []
            if "lora" in model_types:
                lora_scanner = await ServiceRegistry.get_lora_scanner()
                scanners.append(("lora", lora_scanner))

            if "checkpoint" in model_types:
                checkpoint_scanner = await ServiceRegistry.get_checkpoint_scanner()
                scanners.append(("checkpoint", checkpoint_scanner))

            if "embedding" in model_types:
                embedding_scanner = await ServiceRegistry.get_embedding_scanner()
                scanners.append(("embedding", embedding_scanner))

            if "other" in model_types:
                other_scanner = await ServiceRegistry.get_other_scanner()
                scanners.append(("other", other_scanner))

            # Find the specified models
            models_to_process = []
            for scanner_type, scanner in scanners:
                cache = await scanner.get_cached_data()
                if cache and cache.raw_data:
                    for model in cache.raw_data:
                        if model.get("sha256") in model_hashes:
                            models_to_process.append((scanner_type, model, scanner))

            # Update total count based on found models
            self._progress["total"] = len(models_to_process)
            logger.debug(f"Found {self._progress['total']} models to process")

            # Send initial progress via WebSocket
            await self._broadcast_progress(status="running")

            # Process each model
            success_count = 0
            for i, (scanner_type, model, scanner) in enumerate(models_to_process):
                async with self._state_lock:
                    current_status = self._progress["status"]

                if current_status not in {"running", "paused", "stopping"}:
                    break

                # Force process this model regardless of previous status
                was_successful = await self._process_specific_model(
                    scanner_type,
                    model,
                    scanner,
                    output_dir,
                    optimize,
                    downloader,
                    library_name,
                    limiter=limiter,
                )

                if was_successful:
                    success_count += 1

                # Update progress
                self._progress["completed"] += 1

                if (
                    self._should_save_progress()
                    or self._progress["completed"] == self._progress["total"] - 1
                ):
                    await self._save_progress_async(output_dir)

                async with self._state_lock:
                    current_status = self._progress["status"]
                    should_stop = self._stop_requested and current_status == "stopping"

                broadcast_status = (
                    "running" if current_status == "running" else current_status
                )
                # Send progress update via WebSocket
                await self._broadcast_progress(status=broadcast_status)

                if should_stop:
                    break

                # Pacing is handled by the shared media-download limiter.  The
                # legacy ``delay`` option is kept for API callers that still
                # send it, but defaults to 0.
                if (
                    delay > 0
                    and was_successful
                    and i < len(models_to_process) - 1
                    and current_status == "running"
                ):
                    await asyncio.sleep(delay)

            async with self._state_lock:
                if self._stop_requested and self._progress["status"] == "stopping":
                    self._progress["status"] = "stopped"
                    self._progress["end_time"] = time.time()
                    self._stop_requested = False
                    final_status = "stopped"
                elif self._progress["status"] not in {"error", "stopped"}:
                    self._progress["status"] = "completed"
                    self._progress["end_time"] = time.time()
                    self._stop_requested = False
                    final_status = "completed"
                else:
                    final_status = self._progress["status"]
                    self._stop_requested = False
                    if self._progress["end_time"] is None:
                        self._progress["end_time"] = time.time()

            if final_status == "completed":
                logger.debug(
                    "Forced example images download completed: %s/%s models processed",
                    self._progress["completed"],
                    self._progress["total"],
                )
            elif final_status == "stopped":
                logger.debug(
                    "Forced example images download stopped: %s/%s models processed",
                    self._progress["completed"],
                    self._progress["total"],
                )

            # Send final progress via WebSocket
            await self._broadcast_progress(status=final_status)

            return {
                "total": self._progress["total"],
                "processed": self._progress["completed"],
                "successful": success_count,
                "errors": self._progress["errors"],
            }

        except Exception as e:
            error_msg = f"Error during forced example images download: {str(e)}"
            logger.error(error_msg, exc_info=True)
            self._progress["errors"].append(error_msg)
            self._progress["last_error"] = error_msg
            self._progress["status"] = "error"
            self._progress["end_time"] = time.time()

            # Send error status via WebSocket
            await self._broadcast_progress(status="error", extra={"error": error_msg})

            raise

        finally:
            # No need to close any sessions since we use the global downloader
            pass

    async def _process_specific_model(
        self,
        scanner_type,
        model,
        scanner,
        output_dir,
        optimize,
        downloader,
        library_name,
        limiter: MediaDownloadLimiter | None = None,
    ):
        """Process a specific model for forced download, ignoring previous download status."""

        # Check if download is paused
        while self._progress["status"] == "paused":
            await asyncio.sleep(1)

        # Check if download should continue
        if self._progress["status"] not in {"running", "stopping"}:
            logger.info(f"Download stopped: {self._progress['status']}")
            return False

        model_hash = model.get("sha256", "").lower()
        model_name = model.get("model_name", "Unknown")
        model_file_path = model.get("file_path", "")
        model_file_name = model.get("file_name", "")

        try:
            # Update current model info
            self._progress["current_model"] = f"{model_name} ({model_hash[:8]})"
            await self._broadcast_progress(status="running")

            model_dir = await asyncio.to_thread(
                ExampleImagePathResolver.get_model_folder, model_hash, library_name
            )
            if not model_dir:
                logger.warning(
                    "Unable to resolve example images folder for model %s (%s)",
                    model_name,
                    model_hash,
                )
                return False

            await asyncio.to_thread(_prepare_example_folder, model_dir)

            # First check for local example images - local processing doesn't need delay
            local_images_processed = (
                await ExampleImagesProcessor.process_local_examples(
                    model_file_path, model_file_name, model_name, model_dir, optimize
                )
            )

            # If we processed local images, update metadata
            if local_images_processed:
                await MetadataUpdater.update_metadata_from_local_examples(
                    model_hash, model, scanner_type, scanner, model_dir
                )
                self._progress["processed_models"].add(model_hash)
                await asyncio.to_thread(mark_example_folder_complete, model_dir)
                return False  # Return False to indicate no remote download happened

            full_model = await MetadataUpdater.get_updated_model(
                model_hash, scanner, model=model
            )
            civitai_payload = (full_model or {}).get("civitai") if full_model else None
            civitai_payload = civitai_payload or {}

            # If no local images, try to download from remote
            if civitai_payload.get("images"):
                images = civitai_payload.get("images", [])

                outcome = await ExampleImagesProcessor.download_model_images_with_tracking(
                    model_hash,
                    model_name,
                    images,
                    model_dir,
                    optimize,
                    downloader,
                    limiter=limiter,
                    retry_failed=True,
                )
                local_file_map: Dict[str, str] = dict(outcome.local_files)

                failed_urls: Set[str] = set(outcome.failed)
                rate_limited_urls: Set[str] = set(outcome.rate_limited)
                transient_urls: Set[str] = set(outcome.transient)
                recovered_urls: Set[str] = set(outcome.recovered)
                final_success = outcome.success

                if recovered_urls:
                    await self._clear_failed_images_from_metadata(
                        model_hash, model_name, recovered_urls, scanner
                    )

                # If metadata is stale, try to refresh it
                if outcome.is_stale and model_hash not in self._progress["refreshed_models"]:
                    await self._refresh_metadata_with_timeout(
                        model_hash, model_name, scanner_type, scanner
                    )

                    # Get the updated model data
                    updated_model = await MetadataUpdater.get_updated_model(
                        model_hash, scanner, model=model
                    )
                    updated_civitai = (
                        (updated_model or {}).get("civitai") if updated_model else None
                    )
                    updated_civitai = updated_civitai or {}

                    if updated_civitai.get("images"):
                        # Retry download with updated metadata
                        updated_images = updated_civitai.get("images", [])
                        retry_outcome = (
                            await ExampleImagesProcessor.download_model_images_with_tracking(
                                model_hash,
                                model_name,
                                updated_images,
                                model_dir,
                                optimize,
                                downloader,
                                limiter=limiter,
                                retry_failed=True,
                            )
                        )

                        # The refreshed metadata is now the source of truth:
                        # failures against the pre-refresh URLs are gone (or
                        # will fail again on this pass).
                        failed_urls = set(retry_outcome.failed)
                        rate_limited_urls = set(retry_outcome.rate_limited)
                        transient_urls = set(retry_outcome.transient)
                        recovered_urls.update(retry_outcome.recovered)
                        local_file_map.update(retry_outcome.local_files)
                        final_success = retry_outcome.success
                        if retry_outcome.recovered:
                            await self._clear_failed_images_from_metadata(
                                model_hash, model_name, retry_outcome.recovered, scanner
                            )

                    self._progress["refreshed_models"].add(model_hash)

                if local_file_map:
                    await self._persist_local_file_bindings(
                        model_hash, model_name, local_file_map, scanner
                    )

                # Separate permanent failures from retryable ones
                permanent_failures = failed_urls - rate_limited_urls

                # Only remove permanently failed images from metadata
                if permanent_failures:
                    await self._remove_failed_images_from_metadata(
                        model_hash, model_name, model_dir, permanent_failures, scanner
                    )

                if rate_limited_urls:
                    self._progress["rate_limited_models"].add(model_hash)
                    logger.warning(
                        "%d example images for %s are rate-limited (429), will retry next time",
                        len(rate_limited_urls),
                        model_name,
                    )

                if transient_urls:
                    self._progress["retryable_models"].add(model_hash)
                    logger.warning(
                        "%d example images for %s hit a transient network error; will retry next run",
                        len(transient_urls),
                        model_name,
                    )

                # Mark as processed only when nothing is left to retry.
                if rate_limited_urls or transient_urls:
                    self._progress["processed_models"].discard(model_hash)
                    if model_hash in self._progress["failed_models"]:
                        self._progress.clear_failed(model_hash)
                elif permanent_failures:
                    self._progress["processed_models"].add(model_hash)
                    self._progress.mark_failed(model_hash, "unavailable")
                elif final_success:
                    self._progress["processed_models"].add(model_hash)
                    if model_hash in self._progress["failed_models"]:
                        self._progress.clear_failed(model_hash)

                if not (rate_limited_urls or transient_urls):
                    await asyncio.to_thread(
                        mark_example_folder_complete, model_dir, len(images)
                    )

                return True  # Return True to indicate a remote download happened
            else:
                if not civitai_payload:
                    self._progress["retryable_models"].add(model_hash)
                logger.debug(f"No civitai images available for model {model_name}")

                return False

        except Exception as e:
            error_msg = f"Error processing model {model.get('model_name')}: {str(e)}"
            logger.error(error_msg, exc_info=True)
            self._progress["errors"].append(error_msg)
            self._progress["last_error"] = error_msg
            return False  # Return False on exception

    async def _clear_failed_images_from_metadata(
        self,
        model_hash: str,
        model_name: str,
        recovered_images: Iterable[str],
        scanner,
    ) -> None:
        """Clear stale ``downloadFailed`` flags for images that are now on disk.

        Option B keeps the sidecar untouched until a retry actually succeeds;
        this is the write half of that contract.  Only the two failure fields
        are removed; the URL and every other image field stay as they are.
        """

        recovered_set: Set[str] = {url for url in recovered_images if url}
        if not recovered_set:
            return

        try:
            model_data = await MetadataUpdater.get_updated_model(model_hash, scanner)
            if not model_data:
                logger.warning(
                    "Could not find model data for %s to clear recovered images",
                    model_name,
                )
                return

            civitai_payload = model_data.get("civitai") or {}
            current_images = civitai_payload.get("images") or []
            cleared = 0
            for image in current_images:
                if image.get("url") not in recovered_set:
                    continue
                if not image.get("downloadFailed"):
                    continue
                image.pop("downloadFailed", None)
                image.pop("downloadError", None)
                cleared += 1

            if not cleared:
                return

            file_path = model_data.get("file_path")
            if not file_path:
                return

            model_copy = model_data.copy()
            model_copy.pop("folder", None)
            await MetadataManager.save_metadata(file_path, model_copy)
            try:
                await update_cache_from_metadata(scanner, file_path, model_copy)
            except Exception as cache_error:
                logger.warning(
                    "Failed to update cache after clearing recovered flags for %s: %s",
                    model_name,
                    cache_error,
                )
            logger.info(
                "Recovered %s previously failed example images for %s",
                cleared,
                model_name,
            )
        except Exception as e:
            logger.error(
                "Failed to clear recovered example image flags for %s: %s",
                model_name,
                e,
                exc_info=True,
            )

    async def _persist_local_file_bindings(
        self,
        model_hash: str,
        model_name: str,
        local_files: Dict[str, str],
        scanner,
    ) -> None:
        """Persist ``localFile`` bindings for URLs downloaded or found on disk.

        Re-reads the sidecar so concurrent flag updates or refreshes are not
        clobbered, and only matches by entry ``url`` (never by array index).
        """

        clean_map = {
            url: name
            for url, name in (local_files or {}).items()
            if isinstance(url, str) and is_safe_local_filename(name)
        }
        if not clean_map:
            return

        try:
            model_data = await MetadataUpdater.get_updated_model(model_hash, scanner)
            if not model_data:
                return
            civitai_payload = model_data.get("civitai") or {}
            current_images = civitai_payload.get("images") or []
            if not isinstance(current_images, list):
                return

            updated = False
            for image in current_images:
                if not isinstance(image, dict):
                    continue
                filename = clean_map.get(image.get("url"))
                if filename and image.get("localFile") != filename:
                    image["localFile"] = filename
                    updated = True

            if not updated:
                return

            file_path = model_data.get("file_path")
            if file_path:
                model_copy = model_data.copy()
                model_copy.pop("folder", None)
                await MetadataManager.save_metadata(file_path, model_copy)
                await update_cache_from_metadata(scanner, file_path, model_copy)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.warning(
                "Failed to persist local example file bindings for %s: %s",
                model_name,
                exc,
            )

    async def _remove_failed_images_from_metadata(
        self,
        model_hash: str,
        model_name: str,
        model_dir: str,
        failed_images: Iterable[str],
        scanner,
        error_type: str = "not_found",
    ) -> None:
        """Mark failed images in model metadata so they won't be retried.

        Args:
            error_type: Reason string stored in the image's ``downloadError`` field
                        (default ``"not_found"``).
        """

        failed_set: Set[str] = {url for url in failed_images if url}
        if not failed_set:
            return

        try:
            model_data = await MetadataUpdater.get_updated_model(model_hash, scanner)
            if not model_data:
                logger.warning(
                    f"Could not find model data for {model_name} to remove failed images"
                )
                return

            civitai_payload = model_data.get("civitai") or {}
            current_images = civitai_payload.get("images") or []
            if not current_images:
                logger.warning(f"No images in metadata for {model_name}")
                return

            updated = False

            for image in current_images:
                image_url = image.get("url")
                if image_url not in failed_set:
                    continue

                if image.get("downloadFailed"):
                    continue

                image["downloadFailed"] = True
                image.setdefault("downloadError", error_type)
                logger.debug(
                    "Marked example image %s for %s as failed due to missing remote asset",
                    image_url,
                    model_name,
                )
                updated = True

            if not updated:
                return

            file_path = model_data.get("file_path")
            if file_path:
                model_copy = model_data.copy()
                model_copy.pop("folder", None)
                await MetadataManager.save_metadata(file_path, model_copy)

                try:
                    await update_cache_from_metadata(
                        scanner, file_path, model_copy
                    )
                except AttributeError:
                    logger.debug(
                        "Scanner does not expose cache update for %s", model_name
                    )

        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error(
                "Error removing failed images from metadata for %s: %s",
                model_name,
                exc,
                exc_info=True,
            )

    def _renumber_example_image_files(self, model_dir: str) -> None:
        if not model_dir or not os.path.isdir(model_dir):
            return

        pattern = re.compile(r"^image_(\d+)(\.[^.]+)$", re.IGNORECASE)
        matches: List[Tuple[int, str, str]] = []

        for entry in os.listdir(model_dir):
            match = pattern.match(entry)
            if match:
                matches.append((int(match.group(1)), entry, match.group(2)))

        if not matches:
            return

        matches.sort(key=lambda item: item[0])
        staged_paths: List[Tuple[str, str]] = []

        for _, original_name, extension in matches:
            source_path = os.path.join(model_dir, original_name)
            temp_name = f"tmp_{uuid.uuid4().hex}_{original_name}"
            temp_path = os.path.join(model_dir, temp_name)
            try:
                os.rename(source_path, temp_path)
                staged_paths.append((temp_path, extension))
            except OSError as exc:
                logger.warning("Failed to stage rename for %s: %s", source_path, exc)

        for new_index, (temp_path, extension) in enumerate(staged_paths):
            final_name = f"image_{new_index}{extension}"
            final_path = os.path.join(model_dir, final_name)
            try:
                os.rename(temp_path, final_path)
            except OSError as exc:
                logger.warning("Failed to finalise rename for %s: %s", final_path, exc)

    async def _broadcast_progress(
        self,
        *,
        status: str | None = None,
        extra: Dict[str, Any] | None = None,
    ) -> None:
        payload = self._build_progress_payload(status=status, extra=extra)
        try:
            await self._ws_manager.broadcast(payload)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.warning("Failed to broadcast example image progress: %s", exc)

    def _build_progress_payload(
        self,
        *,
        status: str | None = None,
        extra: Dict[str, Any] | None = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "type": "example_images_progress",
            "processed": self._progress["completed"],
            "total": self._progress["total"],
            "status": status or self._progress["status"],
            "current_model": self._progress["current_model"],
        }

        if self._progress["errors"]:
            payload["errors"] = list(self._progress["errors"])
        if self._progress["last_error"]:
            payload["last_error"] = self._progress["last_error"]

        if extra:
            payload.update(extra)

        return payload


_default_download_manager: DownloadManager | None = None


def _progress_file_candidates(library_name: str | None = None) -> List[str]:
    """Return the existing progress file location."""

    settings_manager = get_settings_manager()
    root = settings_manager.get("example_images_path")
    if not root:
        return []
    return [os.path.join(root, ".download_progress.json")]


def _remove_hashes_from_progress_file(progress_file: str, hashes: Set[str]) -> int:
    """Remove *hashes* from the failed_models list of one progress file."""

    if not os.path.exists(progress_file):
        return 0

    try:
        with open(progress_file, "r", encoding="utf-8") as f:
            raw = f.read()
    except OSError:
        return 0

    # Cheap pre-filter: skip the JSON parse and rewrite when none of the
    # hashes are even mentioned.
    if not any(h in raw for h in hashes):
        return 0

    try:
        data = json.loads(raw)
    except ValueError:
        return 0

    failed = data.get("failed_models")
    if not isinstance(failed, list) or not failed:
        return 0

    remaining = [h for h in failed if (h or "").lower() not in hashes]
    removed = len(failed) - len(remaining)
    if not removed:
        return 0

    data["failed_models"] = remaining
    reasons = data.get("failure_reasons")
    if isinstance(reasons, dict):
        for model_hash in hashes:
            reasons.pop(model_hash, None)
    try:
        with open(progress_file, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
    except OSError:
        return 0

    return removed


def unblock_failed_example_image_models(
    model_hashes: Iterable[str], library_name: str | None = None
) -> int:
    """Remove hashes from the failed-models list so the next run retries them.

    Called when fresh provider metadata lands for a model (metadata fetch or
    relink), which invalidates any earlier "no example images" verdict. Only
    rewrites the local progress file — no provider API calls. Also updates the
    live download manager's in-memory state when one exists.
    """

    normalized = {h.lower() for h in model_hashes if h}
    if not normalized:
        return 0

    manager = _default_download_manager
    if manager is not None:
        failed = manager._progress.get("failed_models")
        if isinstance(failed, set):
            failed.difference_update(normalized)
        reasons = manager._progress.get("failure_reasons")
        if isinstance(reasons, dict):
            for model_hash in normalized:
                reasons.pop(model_hash, None)

    removed = 0
    for progress_file in _progress_file_candidates(library_name):
        removed += _remove_hashes_from_progress_file(progress_file, normalized)
    return removed


def get_default_download_manager(ws_manager) -> DownloadManager:
    """Return the singleton download manager used by default routes."""

    global _default_download_manager
    if (
        _default_download_manager is None
        or getattr(_default_download_manager, "_ws_manager", None) is not ws_manager
    ):
        _default_download_manager = DownloadManager(ws_manager=ws_manager)
    return _default_download_manager
