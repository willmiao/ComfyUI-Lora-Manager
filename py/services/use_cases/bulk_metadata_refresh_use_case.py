"""Use case encapsulating the bulk metadata refresh orchestration."""

from __future__ import annotations

import asyncio
import contextlib
import copy
import logging
import time
from typing import (
    Any,
    Awaitable,
    Callable,
    Dict,
    List,
    NamedTuple,
    Optional,
    Protocol,
    Sequence,
    cast,
)

from ..metadata_sync_service import (
    MetadataSyncService,
    is_civitai_rate_limit_error,
    is_provider_cooldown_error,
)
from ..model_scanner import _normalized_root_prefix, _path_matches_prefix
from ..model_sources import has_external_source
from ...utils.constants import is_empty_placeholder_hash
from ...utils.legacy_checkpoint import get_lookup_sha256
from ...utils.metadata_manager import MetadataManager


class PrefetchWindow(NamedTuple):
    """Batch CivitAI results for one window of models."""

    versions: Dict[str, Dict[str, Any]]
    # Lowercase hashes the batch endpoint answered without a version; only
    # meaningful when ``complete`` is True.
    misses: frozenset
    complete: bool


def _unpack_prefetch_result(
    result: Any,
) -> "tuple[Dict[str, Dict[str, Any]], set[str], bool]":
    """Normalise a prefetch result to ``(versions, resolved, complete)``."""
    if isinstance(result, tuple) and len(result) == 3:
        versions, resolved, complete = result
        return (
            dict(versions or {}),
            {str(value).lower() for value in (resolved or ())},
            bool(complete),
        )
    if isinstance(result, dict):
        # Legacy/simple providers only return the mapping; a missing hash
        # cannot be trusted as a miss.
        return dict(result), set(), False
    return {}, set(), False


def _is_deferred_fetch_error(message: Optional[str]) -> bool:
    """True when a model was skipped because a provider is cooling down.

    CivArchive's cooldown only defers the misses: the model stays a fetch
    candidate and is retried once the window expires, so it must not be
    counted as a failure or abort the refresh.
    """
    if is_provider_cooldown_error(message):
        return True
    return bool(
        message
        and "Rate limited" in message
        and not is_civitai_rate_limit_error(message)
    )


class MetadataRefreshProgressReporter(Protocol):
    """Protocol for progress reporters used during metadata refresh."""

    async def on_progress(self, payload: Dict[str, Any]) -> None:
        """Handle a metadata refresh progress update."""


def _is_in_skip_path(folder: str, skip_paths: Sequence[str]) -> bool:
    if not skip_paths or not folder:
        return False
    normalized = folder.replace("\\", "/").strip("/")
    if not normalized:
        return False
    for sp in skip_paths:
        nsp = sp.replace("\\", "/").strip("/")
        if not nsp:
            continue
        if normalized == nsp or normalized.startswith(nsp + "/"):
            return True
    return False


def is_fetch_candidate(
    model: Dict[str, Any],
    *,
    skip_paths: Sequence[str],
    enable_metadata_archive_db: bool,
) -> bool:
    """Whether a cached model qualifies for a bulk metadata fetch.

    Shared by the refresh itself and the count endpoint behind the
    post-first-scan fetch prompt, so the advertised number matches what a
    fetch would actually process.
    """
    if model.get("skip_metadata_refresh", False):
        return False
    if _is_in_skip_path(model.get("folder", ""), skip_paths):
        return False
    if model.get("civitai") and model["civitai"].get("id"):
        return False
    # Skip models linked to an external model site (Hugging Face /
    # ModelScope / TensorArt) — they are not on CivitAI / CivArchive.
    # Users can still refresh them individually via the right-click
    # context menu.
    if has_external_source(model):
        return False
    # Skip models confirmed not on CivitAI when no need to retry.
    if (
        model.get("from_civitai") is False
        and model.get("civitai_deleted") is True
        and (not enable_metadata_archive_db or model.get("db_checked", False))
    ):
        return False
    return True


def count_fetch_candidates(
    raw_data: Sequence[Dict[str, Any]], *, settings: Any
) -> int:
    """Count cached models eligible for a bulk metadata fetch."""
    skip_paths = settings.get("metadata_refresh_skip_paths", [])
    enable_metadata_archive_db = settings.get("enable_metadata_archive_db", False)
    return sum(
        1
        for model in raw_data
        if is_fetch_candidate(
            model,
            skip_paths=skip_paths,
            enable_metadata_archive_db=enable_metadata_archive_db,
        )
    )


class BulkMetadataRefreshUseCase:
    """Coordinate bulk metadata refreshes with progress emission."""

    def __init__(
        self,
        *,
        service,
        metadata_sync: MetadataSyncService,
        settings_service,
        logger: Optional[logging.Logger] = None,
    ) -> None:
        self._service = service
        self._metadata_sync = metadata_sync
        self._settings = settings_service
        self._logger = logger or logging.getLogger(__name__)

    async def execute(
        self,
        *,
        progress_callback: Optional[MetadataRefreshProgressReporter] = None,
    ) -> Dict[str, Any]:
        """Refresh metadata for all qualifying models."""

        cache = await self._service.scanner.get_cached_data()
        total_models = len(cache.raw_data)

        enable_metadata_archive_db = self._settings.get("enable_metadata_archive_db", False)
        skip_paths = self._settings.get("metadata_refresh_skip_paths", [])
        eligible: Sequence[Dict[str, Any]] = [
            dict(model)
            for model in cache.raw_data
            if is_fetch_candidate(
                model,
                skip_paths=skip_paths,
                enable_metadata_archive_db=enable_metadata_archive_db,
            )
        ]

        # Models on a drive that cannot be read right now stay in the cache
        # (scoped scan keeps them), but fetching their metadata would only
        # spend CivitAI rate limit on sidecar/preview writes that cannot land.
        offline_roots = self._offline_root_details()
        if offline_roots:
            to_process = [
                model
                for model in eligible
                if not self._is_under_offline_root(model.get("file_path", ""), offline_roots)
            ]
        else:
            to_process = list(eligible)
        offline_skipped = len(eligible) - len(to_process)
        if offline_skipped:
            self._logger.info(
                "Bulk metadata refresh: %d model(s) skipped, drive offline: %s",
                offline_skipped,
                ", ".join(root["label"] for root in offline_roots),
            )

        total_to_process = len(to_process)
        initial_skipped = total_models - total_to_process  # models excluded from fetch queue
        processed = 0
        success = 0
        skipped_count = initial_skipped
        handled_count = initial_skipped
        cooldown_skipped = 0  # models deferred because a provider is cooling down
        start_time = time.monotonic()
        failures: List[Dict[str, str]] = []

        self._service.scanner.reset_cancellation()

        emit_lock = asyncio.Lock()

        async def emit(status: str, **extra: Any) -> None:
            if progress_callback is None:
                return
            async with emit_lock:
                payload: Dict[str, Any] = {
                    "status": status,
                    "total": total_models,
                    "processed": processed,
                    "success": success,
                    "failure_count": len(failures),
                    "skipped_count": skipped_count,
                    "offline_skipped": offline_skipped,
                    "handled": handled_count,
                    # The models an abort never reached; without it the summary
                    # totals do not reconcile with Total Scanned.
                    "not_processed": max(0, total_to_process - processed),
                    "deferred_count": cooldown_skipped,
                    "elapsed_seconds": int(time.monotonic() - start_time),
                }
                if status in ("completed", "cancelled", "rate_limited"):
                    if failures:
                        payload["failures"] = failures
                    if offline_roots:
                        payload["offline_roots"] = [
                            {"path": root["path"], "label": root["label"]}
                            for root in offline_roots
                        ]
                payload.update(extra)
                await progress_callback.on_progress(payload)

        await emit("started")

        RATE_LIMIT_ABORT_THRESHOLD = 3
        consecutive_rate_limits = 0
        stop_reason: Optional[str] = None  # "cancelled" | "rate_limited"
        stop = asyncio.Event()

        scanner = self._service.scanner
        use_prefetch = bool(self._settings.get("bulk_refresh_batch_prefetch", True))
        try:
            concurrency = min(16, max(1, int(self._settings.get("bulk_refresh_concurrency", 4))))
        except (TypeError, ValueError):
            concurrency = 4
        cache_lock = asyncio.Lock()
        hash_gate = asyncio.Semaphore(1)
        sync_cache = cast(
            Optional[Callable[..., Awaitable[Any]]],
            getattr(scanner, "sync_cache_from_metadata", None),
        )
        sync_history = cast(
            Optional[Callable[..., Awaitable[Any]]],
            getattr(scanner, "_sync_download_history", None),
        )

        async def update_cache_serialised(
            original_path: str,
            new_path: str,
            metadata: Optional[Dict[str, Any]],
        ) -> Any:
            async with cache_lock:
                if original_path == new_path and metadata is not None and callable(sync_cache):
                    result = await sync_cache(original_path, metadata)
                else:
                    result = await scanner.update_single_model_cache(
                        original_path, new_path, metadata
                    )
                if metadata is not None and callable(sync_history):
                    await sync_history([metadata], source="scan")
                return result

        def prefetch_eligible(model: Dict[str, Any]) -> bool:
            sha = get_lookup_sha256(model)
            return bool(
                len(sha) == 64
                and all(char in "0123456789abcdefABCDEF" for char in sha)
                and not is_empty_placeholder_hash(sha)
                and model.get("civitai_deleted") is not True
                and not has_external_source(model)
            )

        async def prefetch_window(window: Sequence[Dict[str, Any]]) -> PrefetchWindow:
            if not use_prefetch:
                return PrefetchWindow({}, frozenset(), False)
            hashes = [get_lookup_sha256(m) for m in window if prefetch_eligible(m)]
            if not hashes:
                return PrefetchWindow({}, frozenset(), False)
            try:
                result = await self._metadata_sync.prefetch_civitai_versions(hashes)
            except Exception as exc:  # prefetch is an optimisation, never fatal
                self._logger.warning("Batch prefetch skipped: %s", exc)
                return PrefetchWindow({}, frozenset(), False)
            versions, resolved, complete = _unpack_prefetch_result(result)
            misses = (
                frozenset(
                    value.lower()
                    for value in hashes
                    if value.lower() not in resolved
                )
                if complete
                else frozenset()
            )
            self._logger.info(
                "Batch prefetch resolved %d/%d models via CivitAI", len(versions), len(hashes)
            )
            return PrefetchWindow(versions, misses, complete)

        async def process_model(
            model: Dict[str, Any], prefetch: PrefetchWindow
        ) -> None:
            nonlocal processed, success, skipped_count, handled_count
            nonlocal consecutive_rate_limits, stop_reason, cooldown_skipped
            try:
                # Handle lazy hash calculation for models with pending hash status
                sha256 = model.get("sha256", "")
                hash_status = model.get("hash_status", "completed")
                file_path = model.get("file_path")

                if not sha256 and hash_status == "pending" and file_path:
                    self._logger.info(f"Calculating pending hash for {file_path}")
                    # Check if scanner has calculate_hash_for_model method (CheckpointScanner)
                    calculate_hash_method = getattr(scanner, "calculate_hash_for_model", None)
                    if calculate_hash_method:
                        async with hash_gate:
                            sha256 = await calculate_hash_method(file_path)
                        if sha256:
                            model["sha256"] = sha256
                            model["hash_status"] = "completed"
                            hash_status = "completed"
                        else:
                            self._logger.error(f"Failed to calculate hash for {file_path}")
                            failures.append({"name": model.get("model_name", file_path or "Unknown"), "error": "Failed to calculate hash"})
                            processed += 1
                            handled_count += 1
                            return
                    else:
                        self._logger.warning(f"Scanner does not support lazy hash calculation for {file_path}")
                        skipped_count += 1
                        processed += 1
                        handled_count += 1
                        return

                # Skip models without valid hash
                if not model.get("sha256"):
                    self._logger.warning(f"Skipping model without hash: {file_path}")
                    skipped_count += 1
                    processed += 1
                    handled_count += 1
                    return

                await MetadataManager.hydrate_model_data(model)

                # hydrate_model_data replaces model with .metadata.json content,
                # which may lack sha256. Restore from cache and persist the fix.
                if not model.get("sha256"):
                    model["sha256"] = sha256
                    # A hash is present, so the status is "completed" by
                    # definition. Trusting the stale value here used to write
                    # "pending" back over a finished hash, which made the next
                    # fetch queue the model for another full-file re-read.
                    model["hash_status"] = "completed"
                    data_to_save = model.copy()
                    data_to_save.pop("folder", None)
                    await MetadataManager.save_metadata(file_path, data_to_save)

                model_hash = get_lookup_sha256(model).lower()
                # Deep copy: two local files can resolve to the same CivitAI
                # version, and the merge below must not alias nested objects
                # between their records.
                prefetched = prefetch.versions.get(model_hash)
                if prefetched is not None:
                    prefetched = copy.deepcopy(prefetched)
                known_civitai_miss = bool(
                    prefetch.complete and model_hash in prefetch.misses
                )

                result, error_msg = await self._metadata_sync.fetch_and_update_model(
                    sha256=model["sha256"],
                    file_path=model["file_path"],
                    model_data=model,
                    update_cache_func=update_cache_serialised,
                    prefetched_metadata=prefetched,
                    known_civitai_miss=known_civitai_miss,
                )

                if not result:
                    if _is_deferred_fetch_error(error_msg):
                        # A provider cooldown (CivArchive) is not a failure and
                        # must not abort the run; the model stays a fetch
                        # candidate for the next run.
                        cooldown_skipped += 1
                        skipped_count += 1
                        processed += 1
                        handled_count += 1
                        consecutive_rate_limits = 0
                        await emit(
                            "processing",
                            processed=processed,
                            success=success,
                            current_name=model.get("model_name", "Unknown"),
                        )
                        return
                    if error_msg and "Rate limited" in error_msg:
                        consecutive_rate_limits += 1
                    else:
                        consecutive_rate_limits = 0
                    current_name = model.get("model_name", file_path or "Unknown")
                    failures.append({"name": current_name, "error": error_msg or "Unknown error"})
                    self._logger.warning("Failed to fetch metadata for %s: %s", current_name, error_msg)
                else:
                    consecutive_rate_limits = 0

                if consecutive_rate_limits >= RATE_LIMIT_ABORT_THRESHOLD:
                    # The current model was attempted and failed due to rate limiting;
                    # count it before aborting so the summary is consistent.
                    processed += 1
                    handled_count += 1
                    if stop_reason is None:
                        self._logger.warning(
                            "Bulk metadata refresh aborted: %d consecutive rate limits detected. "
                            "Processed %d/%d models.",
                            consecutive_rate_limits,
                            processed,
                            total_to_process,
                        )
                        stop_reason = "rate_limited"
                        stop.set()
                    return

                if result:
                    success += 1
                processed += 1
                handled_count += 1
                await emit(
                    "processing",
                    processed=processed,
                    success=success,
                    current_name=model.get("model_name", "Unknown"),
                )
            except Exception as exc:  # pragma: no cover - logging path
                processed += 1
                handled_count += 1
                current_name = model.get("model_name", model.get("file_path", "Unknown"))
                failures.append({"name": current_name, "error": str(exc)})
                self._logger.error(
                    "Error fetching CivitAI data for %s: %s",
                    model.get("file_path"),
                    exc,
                )

        async def run_window(
            window: Sequence[Dict[str, Any]], prefetch: PrefetchWindow
        ) -> None:
            nonlocal stop_reason
            pending = iter(window)  # next() is synchronous, so sharing it is safe

            async def worker() -> None:
                nonlocal stop_reason
                for model in pending:
                    if stop.is_set():
                        return
                    if scanner.is_cancelled():
                        self._logger.info("Bulk metadata refresh cancelled by user")
                        if stop_reason is None:
                            stop_reason = "cancelled"
                        stop.set()
                        return
                    await process_model(model, prefetch)

            await asyncio.gather(*(worker() for _ in range(min(concurrency, len(window)))))

        prefetch_window_size = 100
        windows = [
            to_process[index : index + prefetch_window_size]
            for index in range(0, len(to_process), prefetch_window_size)
        ]

        next_prefetch: Optional["asyncio.Task[PrefetchWindow]"] = None
        try:
            for index, window in enumerate(windows):
                if stop.is_set() or scanner.is_cancelled():
                    if stop_reason is None and scanner.is_cancelled():
                        self._logger.info("Bulk metadata refresh cancelled by user")
                        stop_reason = "cancelled"
                    break
                if next_prefetch is None:
                    next_prefetch = asyncio.create_task(prefetch_window(window))
                prefetch = await next_prefetch
                next_prefetch = None
                if index + 1 < len(windows) and not stop.is_set():
                    next_prefetch = asyncio.create_task(
                        prefetch_window(windows[index + 1])
                    )
                await run_window(window, prefetch)
        finally:
            if next_prefetch is not None and not next_prefetch.done():
                next_prefetch.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await next_prefetch

        elapsed = int(time.monotonic() - start_time)
        not_processed = max(0, total_to_process - processed)

        if stop_reason == "cancelled":
            await emit("cancelled", processed=processed, success=success)
            return {"success": False, "message": "Operation cancelled", "processed": processed, "updated": success, "total": total_models, "failures": failures, "failure_count": len(failures), "skipped_count": skipped_count, "offline_skipped": offline_skipped, "not_processed": not_processed, "deferred_count": cooldown_skipped, "elapsed_seconds": elapsed}

        if stop_reason == "rate_limited":
            await emit("rate_limited")
            return {
                "success": False,
                "message": f"Rate limit detected; {not_processed} models skipped",
                "processed": processed,
                "updated": success,
                "total": total_models,
                "failures": failures,
                "failure_count": len(failures),
                "skipped_count": skipped_count,
                "offline_skipped": offline_skipped,
                "not_processed": not_processed,
                "deferred_count": cooldown_skipped,
                "elapsed_seconds": elapsed,
            }

        await emit("completed", processed=processed, success=success)

        message = (
            "Successfully updated "
            f"{success} of {processed} processed {self._service.model_type}s (total: {total_models})"
        )
        if offline_skipped:
            message += (
                f"; {offline_skipped} skipped, drive offline ("
                + ", ".join(root["label"] for root in offline_roots)
                + ")"
            )
        if cooldown_skipped:
            message += f"; {cooldown_skipped} deferred, CivArchive cooling down"

        return {"success": True, "message": message, "processed": processed, "updated": success, "total": total_models, "failures": failures, "failure_count": len(failures), "skipped_count": skipped_count, "offline_skipped": offline_skipped, "not_processed": not_processed, "deferred_count": cooldown_skipped, "elapsed_seconds": elapsed}

    def _offline_root_details(self) -> List[Dict[str, str]]:
        """Configured roots whose directory cannot be read right now.

        Uses the scanner's root description (live ``os.path.exists`` per root),
        so both a drive switched off at startup and one unplugged mid-session
        are covered. Root probing must never break a fetch: any failure yields
        an empty list, which disables the offline filter.
        """
        describe = getattr(self._service.scanner, "describe_model_roots", None)
        if describe is None:
            return []
        try:
            details = describe()
        except Exception as exc:  # pragma: no cover - defensive logging
            self._logger.debug("Failed to describe model roots: %s", exc)
            return []

        offline: List[Dict[str, str]] = []
        for detail in details:
            if not isinstance(detail, dict) or detail.get("reachable", True):
                continue
            path = detail.get("path") or ""
            if not path:
                continue
            offline.append(
                {
                    "path": path,
                    "label": detail.get("label") or path,
                    "prefix": _normalized_root_prefix(path),
                }
            )
        return offline

    @staticmethod
    def _is_under_offline_root(
        file_path: str, offline_roots: Sequence[Dict[str, str]]
    ) -> bool:
        """Match a cached business path against offline root prefixes."""
        if not file_path:
            return False
        return any(
            _path_matches_prefix(file_path, root["prefix"]) for root in offline_roots
        )

    async def execute_with_error_handling(
        self,
        *,
        progress_callback: Optional[MetadataRefreshProgressReporter] = None,
    ) -> Dict[str, Any]:
        """Wrapper providing progress notification on unexpected failures."""

        try:
            return await self.execute(progress_callback=progress_callback)
        except Exception as exc:
            if progress_callback is not None:
                await progress_callback.on_progress({"status": "error", "error": str(exc)})
            raise
