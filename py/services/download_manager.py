# pyright: reportImportCycles=false
# Lazy (function-local) imports still count as static edges in basedpyright's
# reportImportCycles, so the ServiceRegistry singleton pattern necessarily forms
# import cycles. Breaking them would require an architectural refactor.
import contextlib
import copy
import json
import logging
import os
import asyncio
import inspect
import shutil
import zipfile
from concurrent.futures import ThreadPoolExecutor
from collections import OrderedDict
from dataclasses import dataclass, field
import uuid
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple, cast
from urllib.parse import urlparse
from ..utils.models import (
    LoraMetadata,
    CheckpointMetadata,
    EmbeddingMetadata,
    OtherModelMetadata,
    WorkflowMetadata,
    WildcardMetadata,
)
from ..utils.constants import (
    CARD_PREVIEW_WIDTH,
    CIVITAI_FILE_TYPE_TO_OTHER_SUB_TYPE,
    MAX_FOLDER_NAME_LENGTH,
    MAX_PATH_TAG_LENGTH,
    MODEL_WEIGHT_FILE_TYPES,
    SUPPORTED_MEDIA_EXTENSIONS,
    VALID_LORA_TYPES,
    VALID_OTHER_CIVITAI_TYPES,
    WORKFLOW_CIVITAI_TYPES,
)
from ..utils.civitai_utils import normalize_civitai_download_url, rewrite_preview_url
from ..utils.paid_access import (
    is_early_access_deadline_active,
    is_gate_active,
    is_permanent_paid,
    normalize_paid_access,
    parse_civitai_timestamp,
)
from ..utils.file_utils import calculate_sha256, calculate_autov3, detect_media_extension, reconcile_media_extension
from ..utils.root_paths import is_same_or_child_path
from ..utils.preview_selection import resolve_mature_threshold, select_preview_media
from ..utils.utils import (
    calculate_filename_for_model,
    decode_percent_encoded_filename,
    fit_stem_to_path_budget,
    sanitize_folder_name,
    sanitize_priority_tag_path,
)
from ..utils.exif_utils import ExifUtils
from ..utils.metadata_manager import MetadataManager
from ..utils.sidecar_paths import get_metadata_path, get_preview_dir, get_preview_path
from .service_registry import ServiceRegistry
from .download_routing import (
    is_diffusion_model_download,
    resolve_download_root,
    resolve_other_download_sub_type,
)
from .settings_manager import get_settings_manager
from .metadata_service import get_default_metadata_provider, get_metadata_provider
from .downloader import get_downloader, DownloadProgress, DownloadStreamControl
from .errors import DownloadRateLimitError, RateLimitError
from .rate_limit_coordinator import RateLimitCoordinator
from .aria2_downloader import Aria2Error, get_aria2_downloader
from .aria2_transfer_state import Aria2TransferStateStore
from .download_queue_service import DownloadQueueService
from .model_lifecycle_service import ModelLifecycleService, load_local_metadata

# Download to temporary file first
import tempfile

logger = logging.getLogger(__name__)

CIVITAI_DOWNLOAD_URL_PREFIXES = (
    "https://civitai.com/api/download/",
    "https://civitai.red/api/download/",
)

# Hosts the pre-flight cooldown gate consults before a download occupies a
# concurrency slot. civarchive.com is deliberately absent: a CivArchive-sourced
# download can fall back to CivitAI for both metadata and file bytes, so a
# cooldown armed by CivArchive API throttling must not hard-block it. The
# CivArchive legs stay protected on their own — the metadata fetch goes
# through the coordinator's wait_for_slot, and mirrors whose host is cooling
# down are deprioritized once the concrete download URLs are known.
DOWNLOAD_PREFLIGHT_HOSTS = ("civitai.com", "civitai.red")

# Fallback retry_after when neither the vendor nor the coordinator can supply
# a number (matches the Retry-After parsing default in downloader.py).
DEFAULT_RATE_LIMIT_RETRY_AFTER_SECONDS = 60


# File types that are never the intended download target even when CivitAI
# marks them primary — configs/archives/workflows are auxiliary artifacts.
NON_DOWNLOADABLE_PRIMARY_TYPES = ("Config", "Archive", "Workflow", "Training Data")

# In-memory download states that still have a live worker task (or one that
# can still be cancelled) behind them.
ACTIVE_DOWNLOAD_STATUSES = frozenset(
    {"queued", "waiting", "downloading", "paused", "cancelling"}
)


def _other_models_disabled_response() -> Dict[str, Any]:
    """Structured rejection when the Other Models feature is turned off.

    The machine-readable ``reason`` is consumed by the companion browser
    extension (docs/other-models-support.md C4); keep the value stable.
    """
    return {
        "success": False,
        "error": (
            "Other Models management is disabled. Enable it in "
            "Settings > Library before downloading VAE, upscaler, "
            "text encoder or CLIP files."
        ),
        "reason": "other_models_disabled",
    }


def _workflows_disabled_response() -> Dict[str, Any]:
    """Structured rejection when Workflow management is turned off."""
    return {
        "success": False,
        "error": (
            "Workflow management is disabled. Enable it in "
            "Settings > Library before downloading workflow files."
        ),
        "reason": "workflows_disabled",
    }


def _wildcards_disabled_response() -> Dict[str, Any]:
    return {
        "success": False,
        "error": "Wildcard management is disabled. Enable it in Settings > Library before downloading wildcards.",
        "reason": "wildcards_disabled",
    }


def _is_generation_only_version(
    version_info: Dict[str, Any], source: str | None = None
) -> bool:
    """True when CivitAI only permits on-site generation for this version.

    ``usageControl`` is a creator-side setting ("Download" / "Generation" /
    "InternalGeneration") and is independent of the viewer's paid access. A
    Generation-Only version can never be downloaded — probing it only earns a
    misleading 401/403 that the generic error path reports as an early-access
    paywall. CivArchive has no equivalent field, so its source is exempt.
    """
    if source == "civarchive":
        return False
    usage_control = str(version_info.get("usageControl") or "").strip().lower()
    if usage_control not in ("generation", "internalgeneration"):
        return False
    # The public model-version API does not expose the viewer's canDownload,
    # but an authenticated response may; never override an explicit allowance
    # (e.g. the creator downloading their own model).
    return version_info.get("canDownload") is not True


def _generation_only_response() -> Dict[str, Any]:
    """Structured rejection for a Generation-Only version.

    The machine-readable ``reason`` is consumed by the companion browser
    extension, which localizes it; keep the value stable.
    """
    return {
        "success": False,
        "error": (
            "This model version is Generation-Only on Civitai and cannot be "
            "downloaded."
        ),
        "reason": "generation_only",
    }


@dataclass
class _PathSlot:
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    refs: int = 0


class DownloadManager:
    _instance = None
    _lock = asyncio.Lock()

    @classmethod
    async def get_instance(cls):
        """Get singleton instance of DownloadManager"""
        async with cls._lock:
            if cls._instance is None:
                cls._instance = cls()
            return cls._instance

    def __init__(self):
        # Check if already initialized for singleton pattern
        if hasattr(self, "_initialized"):
            return
        self._initialized = True

        # Add download management
        self._active_downloads = OrderedDict()  # download_id -> download_info
        self._download_semaphore = asyncio.Semaphore(5)  # Limit concurrent downloads
        self._download_tasks = {}  # download_id -> asyncio.Task
        self._pause_events: Dict[str, DownloadStreamControl] = {}
        self._archive_executor = ThreadPoolExecutor(
            max_workers=2, thread_name_prefix="lm-archive"
        )
        self._aria2_state_store = Aria2TransferStateStore()
        self._restored_persisted_downloads = False
        self._restore_lock = asyncio.Lock()
        # Refcounted per-target-path locks: two downloads resolving to the
        # same save_path (e.g. model versions sharing one filename) must not
        # overlap, or one task's failure cleanup can delete the other's file.
        self._path_slot_guard: asyncio.Lock = asyncio.Lock()
        self._path_slots: dict[str, _PathSlot] = {}

    @staticmethod
    def _get_model_download_backend() -> str:
        backend = (get_settings_manager().get("download_backend") or "python").strip()
        return backend.lower() or "python"

    async def _schedule_auto_example_images_download(
        self,
        *,
        metadata,
        model_type: str,
    ) -> None:
        settings_manager = get_settings_manager()
        if not settings_manager.get("auto_download_example_images", False):
            return

        if not settings_manager.get("example_images_path"):
            logger.debug(
                "Skipping automatic example images download; example_images_path is not configured"
            )
            return

        raw_hash = getattr(metadata, "sha256", "") or ""
        model_hash = str(raw_hash).strip().lower()
        if not model_hash:
            logger.debug(
                "Skipping automatic example images download for %s; missing sha256",
                getattr(metadata, "file_path", ""),
            )
            return

        optimize = bool(settings_manager.get("optimize_example_images", True))

        async def _run_auto_example_images_download() -> None:
            try:
                from ..utils.example_images_download_manager import (
                    DownloadInProgressError,
                    get_default_download_manager,
                )

                ws_manager = await ServiceRegistry.get_websocket_manager()
                example_images_manager = get_default_download_manager(ws_manager)
                await example_images_manager.start_force_download(
                    {
                        "model_hashes": [model_hash],
                        "optimize": optimize,
                        "model_types": [model_type],
                        "delay": 0,
                    }
                )
            except DownloadInProgressError:  # pyright: ignore[reportPossiblyUnboundVariable]
                logger.info(
                    "Skipping automatic example images download for %s; another example images download is already running",
                    model_hash,
                )
            except Exception as exc:
                logger.warning(
                    "Automatic example images download failed for %s: %s",
                    model_hash,
                    exc,
                    exc_info=True,
                )

        asyncio.create_task(_run_auto_example_images_download())

    async def _download_model_file(
        self,
        download_url: str,
        save_path: str,
        *,
        backend: str,
        progress_callback,
        use_auth: bool,
        download_id: Optional[str],
        pause_control: Optional[DownloadStreamControl],
    ) -> Tuple[bool, str]:
        if backend == "aria2":
            if not download_id:
                return False, "aria2 downloads require a tracked download_id"

            headers: Dict[str, str] = {}
            if use_auth:
                api_key = (get_settings_manager().get("civitai_api_key") or "").strip()
                if api_key:
                    headers["Authorization"] = f"Bearer {api_key}"

            try:
                aria2_downloader = await get_aria2_downloader()
                return await aria2_downloader.download_file(
                    download_url,
                    save_path,
                    download_id=download_id,
                    progress_callback=progress_callback,
                    headers=headers or None,
                )
            except Aria2Error as exc:
                logger.error("aria2 download failed for %s: %s", download_url, exc)
                # Best-effort 429 detection: aria2 reports HTTP status errors
                # via its error message (e.g. "status=429") without exposing
                # the vendor's Retry-After. Surface the structured rate-limit
                # error so the queue contract behaves the same as the python
                # backend; the coordinator backoff supplies the wait time.
                message = str(exc)
                if "429" in message or "rate limit" in message.lower():
                    host = self._url_host(download_url)
                    coordinator = await RateLimitCoordinator.get_instance()
                    if coordinator.enabled:
                        coordinator.register_rate_limit(host, None)
                    raise DownloadRateLimitError(
                        f"Download rate limited (429): {message}",
                        retry_after=None,
                        host=host,
                    ) from exc
                return False, str(exc)

        download_kwargs: Dict[str, Any] = {
            "progress_callback": progress_callback,
            "use_auth": use_auth,
            # The model download queue contract requires structured 429
            # propagation (reason="rate_limited"), not a plain error string.
            "raise_on_rate_limit": True,
        }

        if pause_control is not None:
            download_kwargs["pause_event"] = pause_control

        downloader = await get_downloader()
        return await downloader.download_file(download_url, save_path, **download_kwargs)

    @staticmethod
    def _url_host(url: str) -> str:
        """Extract the normalized hostname from a URL (fallback: ``unknown``)."""
        hostname = urlparse(url).hostname
        return hostname.lower() if hostname else "unknown"

    async def _preflight_rate_limit_error(self) -> Optional[DownloadRateLimitError]:
        """Fail fast when a download target host is in a rate-limit cooldown.

        Consults the RateLimitCoordinator's per-host cooldown state for the
        hosts this download may hit. Runs BEFORE the concurrency semaphore
        is acquired so queued items never occupy a slot during a 429 episode.
        Deliberately non-blocking: the caller is expected to pace itself (the
        companion extension auto-pauses on the structured 429 response).

        Only the CivitAI hosts are gated here. civarchive.com is not: a
        CivArchive-sourced download can still resolve metadata and file bytes
        from CivitAI, and the CivArchive-specific legs are gated separately
        (metadata fetch via ``wait_for_slot``, mirrors via
        ``_deprioritize_cooled_down_urls``).
        """
        coordinator = await RateLimitCoordinator.get_instance()
        worst_host: Optional[str] = None
        worst_remaining = 0.0
        for host in DOWNLOAD_PREFLIGHT_HOSTS:
            remaining = coordinator.remaining_seconds(host)
            if remaining > worst_remaining:
                worst_host = host
                worst_remaining = remaining
        if worst_host is None or worst_remaining <= 0:
            return None
        retry_after = max(1, int(worst_remaining + 0.5))
        return DownloadRateLimitError(
            f"Download rate limited: '{worst_host}' is in cooldown, "
            f"retry after {retry_after}s",
            retry_after=worst_remaining,
            host=worst_host,
        )

    async def _handle_rate_limited_download(
        self,
        task_id: str,
        exc: RateLimitError,
    ) -> Dict[str, Any]:
        """Build the structured rate-limit result for a failed download.

        The queue row goes back to ``queued`` (NOT history) so a later retry
        simply starts the download again — this is what lets the companion
        extension auto-pause the queue during a 429 episode and resume it
        after ``retry_after`` seconds.
        """
        retry_after = exc.retry_after
        host = getattr(exc, "host", None) or exc.provider
        if retry_after is None or retry_after <= 0:
            # The coordinator clamps/backoffs via register_rate_limit, so its
            # remaining cooldown supplies the number when the vendor didn't.
            coordinator = await RateLimitCoordinator.get_instance()
            remaining = coordinator.remaining_seconds(host)
            if remaining > 0:
                retry_after = remaining
        if retry_after is None or retry_after <= 0:
            retry_after = float(DEFAULT_RATE_LIMIT_RETRY_AFTER_SECONDS)
        retry_after_seconds = max(1, int(retry_after + 0.5))

        message = str(exc) or (
            f"Download rate limited, retry after {retry_after_seconds}s"
        )

        if task_id in self._active_downloads:
            self._active_downloads[task_id]["status"] = "queued"
            self._active_downloads[task_id]["error"] = message
            self._active_downloads[task_id]["bytes_per_second"] = 0.0

        try:
            queue_service = await DownloadQueueService.get_instance()
            await queue_service.update_status(task_id, "queued", error=message)
        except Exception:
            logger.warning(
                "Failed to re-queue rate-limited download %s", task_id, exc_info=True
            )

        return {
            "success": False,
            "reason": "rate_limited",
            "retry_after": retry_after_seconds,
            "error": message,
        }

    async def _get_lora_scanner(self):
        """Get the lora scanner from registry"""
        return await ServiceRegistry.get_lora_scanner()

    async def _get_checkpoint_scanner(self):
        """Get the checkpoint scanner from registry"""
        return await ServiceRegistry.get_checkpoint_scanner()

    async def _has_been_downloaded(self, model_type: str, model_version_id: int) -> bool:
        try:
            history_service = await ServiceRegistry.get_downloaded_version_history_service()
            return await history_service.has_been_downloaded(model_type, model_version_id)
        except Exception as exc:
            logger.debug(
                "Failed to read download history for %s version %s: %s",
                model_type,
                model_version_id,
                exc,
            )
            return False

    async def _get_scanner_for_model_type(self, model_type: str):
        """Return the scanner responsible for the given model type.

        Every supported type resolves explicitly — an unknown type must never
        fall through to the lora scanner (an "other" download would silently
        dedupe against the lora library).
        """
        if model_type == "checkpoint":
            return await self._get_checkpoint_scanner()
        if model_type == "embedding":
            return await ServiceRegistry.get_embedding_scanner()
        if model_type == "other":
            return await ServiceRegistry.get_other_scanner()
        if model_type == "workflow":
            return await ServiceRegistry.get_workflow_scanner()
        if model_type == "wildcard":
            return await ServiceRegistry.get_wildcard_scanner()
        if model_type == "lora":
            return await self._get_lora_scanner()
        raise ValueError(f'Unknown model type "{model_type}"')

    @staticmethod
    def _resolve_target_file(
        files: Any, file_params: Dict[str, Any] | None
    ) -> Optional[Dict[str, Any]]:
        """Resolve the target file within a version's file list from file_params.

        Shared by the existence gate and the actual file selection so both
        always agree on which file a download refers to (#1058). Returns None
        when file_params is None or no file matches.
        """
        if not file_params or not isinstance(files, list):
            return None

        target_file_id = file_params.get("id")
        target_type = file_params.get("type", "Model")
        target_format = file_params.get("format")
        target_size = file_params.get("size")
        target_fp = file_params.get("fp")
        is_primary = file_params.get("isPrimary", False)

        logger.debug(
            "[download] file_params received: id=%s, type=%s, format=%s, size=%s, fp=%s, "
            "isPrimary=%s, total_files=%d",
            target_file_id, target_type, target_format, target_size, target_fp,
            is_primary, len(files),
        )

        file_info: Optional[Dict[str, Any]] = None

        if target_file_id:
            target_id_str = str(target_file_id)
            for f in files:
                if not isinstance(f, dict):
                    continue
                f_id = f.get("id")
                if str(f_id) == target_id_str:
                    file_info = f
                    logger.debug(
                        "[download] MATCH by ID: id=%s name='%s'",
                        f_id, f.get("name"),
                    )
                    break
            if not file_info:
                logger.debug("[download] No file found with id=%s", target_file_id)

        elif is_primary:
            file_info = next(
                (
                    f
                    for f in files
                    if isinstance(f, dict)
                    and f.get("primary")
                    and f.get("type") in MODEL_WEIGHT_FILE_TYPES
                ),
                None,
            )
        else:
            # Lenient metadata match: only compare fields present on both sides
            for f in files:
                if not isinstance(f, dict):
                    continue
                f_type = f.get("type", "")
                if f_type != target_type:
                    continue

                f_meta = f.get("metadata", {})
                f_format = f_meta.get("format") or f.get("format")
                f_size = f_meta.get("size") or f.get("size")
                f_fp = f_meta.get("fp") or f.get("fp")

                if target_format and f_format != target_format:
                    continue
                if target_size and f_size and f_size != target_size:
                    continue
                if target_fp and f_fp and f_fp != target_fp:
                    continue

                file_info = f
                break

        return file_info

    def _select_download_file(
        self,
        files: Any,
        file_params: Dict[str, Any] | None,
        model_type: str,
    ) -> Optional[Dict[str, Any]]:
        file_info = self._resolve_target_file(files, file_params) if file_params else None
        if not file_info and model_type == "workflow":
            file_info = self._select_workflow_download_file(files)
        if not file_info and model_type == "wildcard":
            file_info = self._select_wildcard_download_file(files)
        if file_info:
            return file_info

        candidates = [f for f in files or [] if isinstance(f, dict)]
        return (
            next(
                (
                    f for f in candidates
                    if f.get("primary") and f.get("type") in MODEL_WEIGHT_FILE_TYPES
                ),
                None,
            )
            or next((f for f in candidates if f.get("type") in MODEL_WEIGHT_FILE_TYPES), None)
            or next(
                (
                    f for f in candidates
                    if f.get("primary") and f.get("type") not in NON_DOWNLOADABLE_PRIMARY_TYPES
                ),
                None,
            )
        )

    async def resolve_download_target(
        self,
        *,
        model_id: Optional[int],
        model_version_id: Optional[int],
        source: str | None = None,
        file_params: Dict[str, Any] | None = None,
    ) -> Dict[str, Any]:
        metadata_provider = (
            await get_metadata_provider("civarchive_api")
            if source == "civarchive"
            else await get_default_metadata_provider()
        )
        try:
            version_info = await metadata_provider.get_model_version(
                cast(int, model_id), cast(int, model_version_id)
            )
        except Exception:
            if source != "civarchive":
                raise
            metadata_provider = await get_default_metadata_provider()
            version_info = await metadata_provider.get_model_version(
                cast(int, model_id), cast(int, model_version_id)
            )
        if not version_info:
            raise ValueError("Failed to fetch model metadata")

        resolved_version_id = model_version_id or version_info.get("id")
        resolved_model_id = model_id or version_info.get("modelId") or (version_info.get("model") or {}).get("id")
        model_type = str((version_info.get("model") or {}).get("type") or "").lower()
        selection_type = (
            "workflow"
            if model_type in WORKFLOW_CIVITAI_TYPES
            else "wildcard" if model_type == "wildcards" else "model"
        )
        file_info = self._select_download_file(
            version_info.get("files") or [], file_params or None, selection_type
        )
        if not file_info or file_info.get("id") is None:
            raise ValueError("No suitable file found in metadata")

        file_metadata = file_info.get("metadata") or {}
        resolved_file_params = {
            **(file_params or {}),
            "id": file_info["id"],
            "fileId": file_info["id"],
            "fileName": file_info.get("name") or "",
            "type": file_info.get("type") or "Model",
            "format": file_metadata.get("format"),
            "size": file_metadata.get("size"),
            "fp": file_metadata.get("fp"),
            "isPrimary": bool(file_info.get("primary")),
        }
        return {
            "model_id": int(resolved_model_id) if resolved_model_id is not None else None,
            "model_version_id": int(resolved_version_id) if resolved_version_id is not None else None,
            "model_name": (version_info.get("model") or {}).get("name") or "",
            "version_name": version_info.get("name") or "",
            "file_params": resolved_file_params,
        }

    @staticmethod
    def _select_workflow_download_file(
        files: Any,
    ) -> Optional[Dict[str, Any]]:
        """Pick the workflow artifact within a workflow version's file list.

        Workflow versions ship no weight files, so the generic
        primary/weights selection finds nothing. The ranking mirrors
        CivitAI's own default pick for Workflow resources (a single-workflow
        Config .json first, then an Archive .zip, then an image carrying an
        embedded workflow), with CivitAI's primary flag breaking ties.
        """

        def rank(file_info: Dict[str, Any]) -> int:
            name = str(file_info.get("name") or "").lower()
            if name.endswith(".json"):
                return 0
            if name.endswith(".zip"):
                return 1
            if name.endswith((".png", ".webp")):
                return 2
            return 3

        candidates = [f for f in files or [] if isinstance(f, dict)]
        if not candidates:
            return None
        candidates.sort(
            key=lambda f: (not bool(f.get("primary")), rank(f), f.get("id") or 0)
        )
        return candidates[0]

    @staticmethod
    def _select_wildcard_download_file(files: Any) -> Optional[Dict[str, Any]]:
        candidates = [
            item
            for item in files or []
            if isinstance(item, dict)
            and str(item.get("name") or "").lower().endswith(
                (".zip", ".txt", ".yaml", ".yml", ".json")
            )
        ]
        candidates.sort(
            key=lambda item: (not bool(item.get("primary")), item.get("id") or 0)
        )
        return candidates[0] if candidates else None

    async def _find_local_file_entry(
        self,
        model_type: str,
        model_version_id: int,
        target_file: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        """Find a local library entry for a specific file of a model version.

        Matches per design rule D2 (#1058): SHA256 is only compared when both
        sides carry a non-empty hash; otherwise fall back to (extension-less)
        file name equality. Never let two empty hashes compare equal.
        """
        try:
            normalized_version_id = int(model_version_id)
        except (TypeError, ValueError):
            return None

        try:
            scanner = await self._get_scanner_for_model_type(model_type)
            cache = await scanner.get_cached_data()
        except Exception as exc:
            logger.debug(
                "Failed to scan local entries for version %s file check: %s",
                model_version_id,
                exc,
            )
            return None

        raw_data = getattr(cache, "raw_data", None) if cache else None
        if not raw_data:
            return None

        target_hash = str(
            (target_file.get("hashes") or {}).get("SHA256") or ""
        ).strip().lower()
        target_name = str(target_file.get("name") or "").strip()
        target_base = os.path.splitext(target_name)[0] if target_name else ""

        for item in raw_data:
            if not isinstance(item, dict):
                continue
            civitai_data = item.get("civitai")
            if not isinstance(civitai_data, dict):
                continue
            try:
                item_version_id = int(civitai_data.get("id"))
            except (TypeError, ValueError):
                continue
            if item_version_id != normalized_version_id:
                continue

            local_hash = str(item.get("sha256") or "").strip().lower()
            if target_hash and local_hash:
                if local_hash == target_hash:
                    return item
                # Both sides carry hashes that differ: this is a different
                # file of the same version — do not fall back to name match.
                continue

            if target_base:
                local_name = str(item.get("file_name") or "").strip()
                if local_name == target_base:
                    return item

        return None

    async def download_from_civitai(
        self,
        model_id: int | None = None,
        model_version_id: int | None = None,
        save_dir: str | None = None,
        relative_path: str = "",
        progress_callback=None,
        use_default_paths: bool = False,
        download_id: str | None = None,
        source: str | None = None,
        file_params: Dict[str, Any] | None = None,
        use_save_dir_as_root: bool = False,
    ) -> Dict[str, Any]:
        """Download model from Civitai with task tracking and concurrency control

        Args:
            model_id: Civitai model ID (optional if model_version_id is provided)
            model_version_id: Civitai model version ID (optional if model_id is provided)
            save_dir: Directory to save the model
            relative_path: Relative path within save_dir
            progress_callback: Callback function for progress updates
            use_default_paths: Flag to use default paths
            download_id: Unique identifier for this download task
            source: Optional source parameter to specify metadata provider
            file_params: Optional dict with file selection params (type, format, size, fp, isPrimary)

        Returns:
            Dict with download result
        """
        # Normalize falsy file_params (e.g. an empty dict from API JSON
        # parsing) to None so gate conditions behave consistently (#1058).
        file_params = file_params or None

        logger.debug(
            "[download] download_from_civitai called: model_id=%s, model_version_id=%s, "
            "source=%s, file_params=%s",
            model_id, model_version_id, source, file_params,
        )

        # Validate that at least one identifier is provided
        if not model_id and not model_version_id:
            return {
                "success": False,
                "error": "Either model_id or model_version_id must be provided",
            }

        # Use provided download_id or generate new one
        task_id = download_id or str(uuid.uuid4())

        # Register download task in tracking dict
        self._active_downloads[task_id] = {
            "model_id": model_id,
            "model_version_id": model_version_id,
            "save_dir": save_dir,
            "relative_path": relative_path,
            "use_default_paths": bool(use_default_paths),
            "use_save_dir_as_root": bool(use_save_dir_as_root),
            "source": source,
            "file_params": copy.deepcopy(file_params) if file_params is not None else None,
            "progress": 0,

            "status": "queued",
            "transfer_backend": self._get_model_download_backend(),
            "bytes_downloaded": 0,
            "total_bytes": None,
            "bytes_per_second": 0.0,
            "last_progress_timestamp": None,
        }

        pause_control = DownloadStreamControl()
        self._pause_events[task_id] = pause_control

        if self._active_downloads[task_id]["transfer_backend"] == "aria2":
            await self._persist_aria2_state(task_id)

        # Create tracking task
        download_task = asyncio.create_task(
            self._download_with_semaphore(
                task_id,
                model_id,
                model_version_id,
                save_dir,
                relative_path,
                progress_callback,
                use_default_paths,
                source,
                file_params,
                use_save_dir_as_root,
            )
        )

        # Store task for tracking and cancellation
        self._download_tasks[task_id] = download_task

        try:
            # Wait for download to complete
            result = await download_task
            result["download_id"] = task_id  # Include download_id in result
            return result
        except asyncio.CancelledError:
            return {
                "success": True,
                "cancelled": True,
                "download_id": task_id,
            }
        finally:
            # Clean up task reference
            if task_id in self._download_tasks:
                del self._download_tasks[task_id]
            self._pause_events.pop(task_id, None)

    async def _download_with_semaphore(
        self,
        task_id: str,
        model_id: int | None,
        model_version_id: int | None,
        save_dir: str | None,
        relative_path: str,
        progress_callback=None,
        use_default_paths: bool = False,
        source: str | None = None,
        file_params: Dict[str, Any] | None = None,
        use_save_dir_as_root: bool = False,
    ):
        """Execute download with semaphore to limit concurrency"""
        # Update status to waiting
        if task_id in self._active_downloads:
            self._active_downloads[task_id]["status"] = "waiting"
            if self._active_downloads[task_id].get("transfer_backend") == "aria2":
                await self._persist_aria2_state(task_id)

        # Wrap progress callback to track progress in active_downloads
        original_callback = progress_callback

        async def tracking_callback(progress, metrics=None):
            progress_value, snapshot = self._normalize_progress(progress, metrics)

            if task_id in self._active_downloads:
                info = self._active_downloads[task_id]
                info["progress"] = round(progress_value)
                if snapshot is not None:
                    info["bytes_downloaded"] = snapshot.bytes_downloaded
                    info["total_bytes"] = snapshot.total_bytes
                    info["bytes_per_second"] = snapshot.bytes_per_second
                    pause_control = self._pause_events.get(task_id)
                    if isinstance(pause_control, DownloadStreamControl):
                        pause_control.mark_progress(snapshot.timestamp)
                        info["last_progress_timestamp"] = (
                            pause_control.last_progress_timestamp
                        )

            if original_callback:
                await self._dispatch_progress(
                    original_callback, snapshot, progress_value
                )

        # Pre-flight cooldown gate: fail fast (without holding a semaphore
        # slot) when a target host is still cooling down from an earlier 429.
        preflight_error = await self._preflight_rate_limit_error()
        if preflight_error is not None:
            logger.info(
                "Download %s skipped: %s", task_id, preflight_error
            )
            return await self._handle_rate_limited_download(task_id, preflight_error)

        # Acquire semaphore to limit concurrent downloads
        try:
            async with self._download_semaphore:
                pause_control = self._pause_events.get(task_id)
                if pause_control is not None and pause_control.is_paused():
                    if task_id in self._active_downloads:
                        self._active_downloads[task_id]["status"] = "paused"
                        self._active_downloads[task_id]["bytes_per_second"] = 0.0
                        if self._active_downloads[task_id].get("transfer_backend") == "aria2":
                            await self._persist_aria2_state(task_id)
                    await pause_control.wait()

                # Update status to downloading
                if task_id in self._active_downloads:
                    self._active_downloads[task_id]["status"] = "downloading"
                    if self._active_downloads[task_id].get("transfer_backend") == "aria2":
                        await self._persist_aria2_state(task_id)

                # Update SQLite queue status to 'downloading'
                try:
                    queue_service = await DownloadQueueService.get_instance()
                    await queue_service.update_status(task_id, "downloading")
                except Exception:
                    logger.warning(
                        "Failed to update queue status for %s", task_id, exc_info=True
                    )

                # Use original download implementation
                try:
                    # Check for cancellation before starting
                    current_task = asyncio.current_task()
                    if current_task is not None and current_task.cancelled():
                        raise asyncio.CancelledError()

                    result = await self._execute_original_download(
                        model_id,
                        model_version_id,
                        save_dir,
                        relative_path,
                        tracking_callback,
                        use_default_paths,
                        task_id,
                        self._active_downloads.get(task_id, {}).get(
                            "transfer_backend", "python"
                        ),
                        source,
                        file_params,
                        use_save_dir_as_root=use_save_dir_as_root,
                    )

                    # Update status based on result
                    if task_id in self._active_downloads:
                        self._active_downloads[task_id]["status"] = (
                            result.get("status", "completed")
                            if result["success"]
                            else "failed"
                        )
                        if not result["success"]:
                            self._active_downloads[task_id]["error"] = result.get(
                                "error", "Unknown error"
                            )
                        self._active_downloads[task_id]["bytes_per_second"] = 0.0
                        if self._active_downloads[task_id].get("transfer_backend") == "aria2":
                            await self._persist_aria2_state(task_id)

                    # Move queue item to history on completion
                    try:
                        queue_service = await DownloadQueueService.get_instance()
                        await queue_service.complete_download(
                            download_id=task_id,
                            status=result.get("status", "completed") if result.get("success") else "failed",
                            error=result.get("error") if not result.get("success") else None,
                            file_path=result.get("file_path"),
                            bytes_downloaded=self._active_downloads.get(task_id, {}).get("bytes_downloaded", 0),
                            total_bytes=self._active_downloads.get(task_id, {}).get("total_bytes"),
                        )
                    except Exception:
                        logger.warning(
                            "Failed to complete queue item for %s", task_id, exc_info=True
                        )

                    return result
                except asyncio.CancelledError:
                    # Handle cancellation
                    if task_id in self._active_downloads:
                        self._active_downloads[task_id]["status"] = "cancelled"
                        self._active_downloads[task_id]["bytes_per_second"] = 0.0
                        if self._active_downloads[task_id].get("transfer_backend") == "aria2":
                            await self._persist_aria2_state(task_id)

                    # Move queue item to history as canceled
                    try:
                        queue_service = await DownloadQueueService.get_instance()
                        await queue_service.complete_download(
                            download_id=task_id,
                            status="canceled",
                        )
                    except Exception:
                        logger.warning(
                            "Failed to cancel queue item for %s", task_id, exc_info=True
                        )

                    logger.info(f"Download cancelled for task {task_id}")
                    raise
                except RateLimitError as e:
                    # 429 (real vendor response or cooldown gate): re-queue
                    # instead of completing as failed so a later retry just
                    # starts the download again.
                    logger.info(f"Download rate limited for task {task_id}: {e}")
                    return await self._handle_rate_limited_download(task_id, e)
                except Exception as e:
                    # Handle other errors
                    logger.error(
                        f"Download error for task {task_id}: {str(e)}", exc_info=True
                    )
                    if task_id in self._active_downloads:
                        self._active_downloads[task_id]["status"] = "failed"
                        self._active_downloads[task_id]["error"] = str(e)
                        self._active_downloads[task_id]["bytes_per_second"] = 0.0
                        if self._active_downloads[task_id].get("transfer_backend") == "aria2":
                            await self._persist_aria2_state(task_id)

                    # Move queue item to history as failed
                    try:
                        queue_service = await DownloadQueueService.get_instance()
                        await queue_service.complete_download(
                            download_id=task_id,
                            status="failed",
                            error=str(e),
                            bytes_downloaded=self._active_downloads.get(task_id, {}).get("bytes_downloaded", 0),
                            total_bytes=self._active_downloads.get(task_id, {}).get("total_bytes"),
                        )
                    except Exception:
                        logger.warning(
                            "Failed to complete queue item for %s", task_id, exc_info=True
                        )

                    return {"success": False, "error": str(e)}
        finally:
            # Schedule cleanup of download record after delay
            asyncio.create_task(self._cleanup_download_record(task_id))

    def _start_background_download_task(self, download_id: str, coroutine) -> asyncio.Task[Any]:
        task = asyncio.create_task(coroutine)
        self._download_tasks[download_id] = task

        def _cleanup_done_task(done_task: asyncio.Task[Any]) -> None:
            current_task = self._download_tasks.get(download_id)
            if current_task is done_task:
                self._download_tasks.pop(download_id, None)
                self._pause_events.pop(download_id, None)

        task.add_done_callback(_cleanup_done_task)
        return task

    async def _cleanup_download_record(self, task_id: str):
        """Keep completed downloads in history for a short time"""
        await asyncio.sleep(600)  # Keep for 10 minutes
        if task_id in self._active_downloads:
            del self._active_downloads[task_id]

    async def _delete_file_with_retries(
        self,
        path: Optional[str],
        *,
        retries: int = 5,
        delay: float = 0.1,
    ) -> bool:
        if not path:
            return False

        for attempt in range(retries):
            if not os.path.exists(path):
                return True
            try:
                os.unlink(path)
                return True
            except FileNotFoundError:
                return True
            except Exception:
                if attempt == retries - 1:
                    return False
                await asyncio.sleep(delay)
        return False

    @staticmethod
    def _reconcile_failed_aria2_partial(save_path: str) -> None:
        """Reconcile on-disk partial state after a failed aria2 transfer.

        The payload and its ``.aria2`` control file form a resumable pair and
        are preserved together so a retry (with a refreshed URL when needed)
        can resume via aria2's ``continue=true``.  A control file without its
        payload cannot resume anything, so the orphan is reported and removed.
        """
        control_path = f"{save_path}.aria2"
        payload_exists = os.path.exists(save_path)
        control_exists = os.path.exists(control_path)

        if payload_exists and not control_exists:
            # If the .aria2 control file is missing, aria2 considers the
            # download complete.  A transient RPC failure may have made us
            # think the download failed even though the file is fully on disk.
            # Keep the file so a retry can find it already complete.
            logger.warning(
                "aria2 download reported failure but .aria2 file is absent "
                "for %s — the file is likely complete.  Preserving it for retry.",
                save_path,
            )
        elif payload_exists and control_exists:
            logger.info(
                "Preserving aria2 partial download for resume: %s", save_path
            )
        elif control_exists:
            logger.warning(
                "Orphaned aria2 control file without payload: %s — removing it",
                control_path,
            )
            try:
                os.remove(control_path)
            except OSError as exc:
                logger.warning(
                    "Failed to remove orphaned aria2 control file %s: %s",
                    control_path,
                    exc,
                )

    async def _is_target_file_complete(
        self,
        save_path: str,
        metadata,
        download_id: Optional[str] = None,
    ) -> bool:
        """Check whether ``save_path`` on disk already holds the complete file.

        Uses the CivitAI SHA256 when available so a transfer failure (for
        example aria2 error 13 when a concurrent writer finished and removed
        the ``.aria2`` control file) is not reported as a failed download of a
        perfectly good file.  Falls back to an exact ``total_bytes`` size check
        only when no ``.aria2`` control file indicates an unfinished download.
        """
        if not save_path or not os.path.isfile(save_path):
            return False

        expected_sha256 = (getattr(metadata, "sha256", "") or "").strip().lower()
        if expected_sha256:
            try:
                actual_sha256 = await calculate_sha256(save_path)
            except Exception as exc:
                logger.debug("Failed to hash existing target %s: %s", save_path, exc)
                return False
            return bool(actual_sha256) and actual_sha256.lower() == expected_sha256

        if os.path.exists(f"{save_path}.aria2"):
            return False

        info = self._active_downloads.get(download_id) if download_id else None
        total_bytes = info.get("total_bytes") if isinstance(info, dict) else None
        if isinstance(total_bytes, (int, float)) and total_bytes > 0:
            try:
                return os.path.getsize(save_path) == int(total_bytes)
            except OSError:
                return False
        return False

    async def _cleanup_cancelled_download_files(
        self,
        download_id: str,
        download_info: Optional[Dict[str, Any]],
    ) -> None:
        target_files = set()
        persisted = await self._aria2_state_store.get(download_id)

        primary_path = None
        if isinstance(download_info, dict):
            primary_path = download_info.get("file_path")
        if not primary_path and isinstance(persisted, dict):
            primary_path = persisted.get("save_path") or persisted.get("file_path")
        if primary_path:
            target_files.add(primary_path)

        if isinstance(download_info, dict):
            for extra_path in download_info.get("extracted_paths", []):
                if extra_path:
                    target_files.add(extra_path)

        for file_path in target_files:
            deleted = await self._delete_file_with_retries(file_path)
            if deleted:
                logger.debug(f"Deleted cancelled download: {file_path}")
            elif os.path.exists(file_path):
                logger.error(f"Error deleting file: {file_path}")

        part_path = None
        if isinstance(download_info, dict):
            part_path = download_info.get("part_path")
        if part_path:
            deleted = await self._delete_file_with_retries(part_path)
            if deleted:
                logger.debug(f"Deleted partial download: {part_path}")
            elif os.path.exists(part_path):
                logger.error(f"Error deleting part file: {part_path}")

        aria2_control_path = None
        if isinstance(download_info, dict):
            aria2_control_path = download_info.get("aria2_control_path")
        if not aria2_control_path and primary_path:
            aria2_control_path = f"{primary_path}.aria2"
        if aria2_control_path:
            deleted = await self._delete_file_with_retries(aria2_control_path)
            if deleted:
                logger.debug(f"Deleted aria2 control file: {aria2_control_path}")
            elif os.path.exists(aria2_control_path):
                logger.warning(
                    "Failed to delete aria2 control file after retries: %s",
                    aria2_control_path,
                )

        for file_path in target_files:
            metadata_path = get_metadata_path(file_path)
            deleted = await self._delete_file_with_retries(metadata_path)
            if not deleted and os.path.exists(metadata_path):
                logger.error(f"Error deleting metadata file: {metadata_path}")

        preview_candidates = set()
        if isinstance(download_info, dict):
            preview_path_value = download_info.get("preview_path")
            if preview_path_value:
                preview_candidates.add(preview_path_value)

        for preview_path in preview_candidates:
            deleted = await self._delete_file_with_retries(preview_path)
            if deleted and not os.path.exists(preview_path):
                logger.debug(f"Deleted preview file: {preview_path}")
            elif os.path.exists(preview_path):
                logger.error(f"Error deleting preview file: {preview_path}")

    async def _persist_aria2_state(
        self,
        download_id: str,
        *,
        extra: Optional[Dict[str, Any]] = None,
    ) -> None:
        info = self._active_downloads.get(download_id)
        if not info:
            return

        payload: Dict[str, Any] = {
            "download_id": download_id,
            "model_id": info.get("model_id"),
            "model_version_id": info.get("model_version_id"),
            "save_dir": info.get("save_dir"),
            "relative_path": info.get("relative_path", ""),
            "use_default_paths": bool(info.get("use_default_paths", False)),
            "use_save_dir_as_root": bool(info.get("use_save_dir_as_root", False)),
            "source": info.get("source"),
            "file_params": copy.deepcopy(info.get("file_params")),
            "transfer_backend": info.get("transfer_backend", "aria2"),
            "status": info.get("status", "queued"),
            "progress": info.get("progress", 0),
            "bytes_downloaded": info.get("bytes_downloaded", 0),
            "total_bytes": info.get("total_bytes"),
            "bytes_per_second": info.get("bytes_per_second", 0.0),
            "file_path": info.get("file_path"),
        }
        if extra:
            payload.update(extra)

        await self._aria2_state_store.upsert(download_id, payload)

    def _build_restored_download_info(self, record: Dict[str, Any], save_path: str) -> Dict[str, Any]:
        return {
            "model_id": record.get("model_id"),
            "model_version_id": record.get("model_version_id"),
            "save_dir": record.get("save_dir"),
            "relative_path": record.get("relative_path", ""),
            "use_default_paths": bool(record.get("use_default_paths", False)),
            "use_save_dir_as_root": bool(record.get("use_save_dir_as_root", False)),
            "source": record.get("source"),
            "file_params": copy.deepcopy(record.get("file_params")),
            "progress": record.get("progress", 0),
            "status": record.get("status", "paused"),
            "transfer_backend": "aria2",
            "bytes_downloaded": record.get("bytes_downloaded", 0),
            "total_bytes": record.get("total_bytes"),
            "bytes_per_second": record.get("bytes_per_second", 0.0),
            "last_progress_timestamp": None,
            "file_path": save_path,
            "aria2_control_path": f"{save_path}.aria2",
        }

    def _is_same_aria2_download_request(
        self,
        current_info: Optional[Dict[str, Any]],
        persisted_record: Dict[str, Any],
    ) -> bool:
        if not isinstance(current_info, dict):
            return False

        current_version_id = current_info.get("model_version_id")
        persisted_version_id = persisted_record.get("model_version_id")
        if current_version_id is None or persisted_version_id is None:
            return False

        return current_version_id == persisted_version_id

    def _build_download_urls_from_file_info(self, file_info: Dict[str, Any], source: str | None = None) -> List[str]:
        mirrors = file_info.get("mirrors") or []
        download_urls: List[str] = []
        if mirrors:
            for mirror in mirrors:
                if mirror.get("deletedAt") is None and mirror.get("url"):
                    normalized_url = normalize_civitai_download_url(mirror["url"])
                    if normalized_url:
                        download_urls.append(normalized_url)

            if source == "civarchive" and len(download_urls) > 1:
                civitai_urls = [
                    u for u in download_urls if u.startswith(CIVITAI_DOWNLOAD_URL_PREFIXES)
                ]
                non_civitai_urls = [
                    u for u in download_urls if not u.startswith(CIVITAI_DOWNLOAD_URL_PREFIXES)
                ]
                download_urls = non_civitai_urls + civitai_urls

        # Fallback: when mirrors is empty or all mirrors have been deleted,
        # use the file's downloadUrl directly (e.g. CivitAI download endpoint).
        if not download_urls:
            download_url = file_info.get("downloadUrl")
            if download_url:
                normalized_url = normalize_civitai_download_url(download_url)
                if normalized_url:
                    download_urls.append(normalized_url)

        return download_urls

    async def _deprioritize_cooled_down_urls(
        self, download_urls: List[str]
    ) -> List[str]:
        """Move mirrors whose host is in a rate-limit cooldown to the end.

        The transfer loop tries URLs in order and a cooled-down first URL
        would raise a structured 429 instead of falling through, so a cooldown
        armed on one mirror host (e.g. civarchive.com after its API throttled
        us) must not hold up the download while another mirror can serve the
        file immediately. Order within each group is preserved. When every
        host is cooling down the list is returned unchanged and the transfer's
        own rate-limit handling decides (wait within the cap, else structured
        429 and re-queue).
        """
        if len(download_urls) < 2:
            return download_urls
        coordinator = await RateLimitCoordinator.get_instance()
        cooled: List[str] = []
        ready: List[str] = []
        for url in download_urls:
            if coordinator.remaining_seconds(self._url_host(url)) > 0:
                cooled.append(url)
            else:
                ready.append(url)
        if not ready or not cooled:
            return download_urls
        logger.info(
            "Deprioritizing mirrors on cooled-down hosts: %s",
            sorted({self._url_host(url) for url in cooled}),
        )
        return ready + cooled

    async def _fetch_raw_file_name(
        self,
        metadata_provider,
        version_id: Optional[int],
        file_id: Any,
    ) -> Optional[str]:
        """Best-effort lookup of the raw stored filename via the CivitAI
        model-versions/mini endpoint (#1100). Returns None on any failure so
        the caller can fall back to the (possibly rewritten) REST name."""
        if version_id is None or file_id is None:
            return None
        fetch = getattr(metadata_provider, "get_version_file_mini", None)
        if fetch is None:
            return None
        try:
            mini_info = await fetch(int(version_id), int(file_id))
        except (TypeError, ValueError):
            return None
        except RateLimitError:
            raise
        except Exception as exc:
            logger.debug(
                "Mini endpoint lookup failed for version %s file %s: %s",
                version_id,
                file_id,
                exc,
            )
            return None
        if not isinstance(mini_info, dict):
            return None
        raw_name = mini_info.get("fileName")
        if not isinstance(raw_name, str) or not raw_name.strip():
            return None
        # Defensive: never let a path component slip into the filename.
        return os.path.basename(raw_name.strip()) or None

    def _build_metadata_for_resume(
        self,
        *,
        model_type: str,
        version_info: Dict[str, Any],
        file_info: Dict[str, Any],
        save_path: str,
    ):
        if model_type == "checkpoint":
            return CheckpointMetadata.from_civitai_info(version_info, file_info, save_path)
        if model_type == "embedding":
            return EmbeddingMetadata.from_civitai_info(version_info, file_info, save_path)
        if model_type == "other":
            return OtherModelMetadata.from_civitai_info(version_info, file_info, save_path)
        if model_type == "workflow":
            return WorkflowMetadata.from_civitai_info(version_info, file_info, save_path)
        if model_type == "wildcard":
            return WildcardMetadata.from_civitai_info(version_info, file_info, save_path)
        return LoraMetadata.from_civitai_info(version_info, file_info, save_path)

    def _resolve_save_path_from_persisted_record(self, record: Dict[str, Any]) -> Optional[str]:
        save_path = record.get("save_path") or record.get("file_path")
        if isinstance(save_path, str) and save_path:
            return os.path.abspath(save_path)

        resume_context = record.get("resume_context")
        if not isinstance(resume_context, dict):
            return None

        save_dir = resume_context.get("save_dir")
        file_info = resume_context.get("file_info")
        if not isinstance(save_dir, str) or not save_dir:
            return None
        if not isinstance(file_info, dict):
            return None

        file_name = file_info.get("name")
        if not isinstance(file_name, str) or not file_name:
            return None

        return os.path.abspath(os.path.join(save_dir, file_name))

    async def _resume_restored_aria2_download(self, download_id: str, record: Dict[str, Any]) -> Dict[str, Any]:
        try:
            if download_id in self._active_downloads:
                self._active_downloads[download_id]["status"] = "downloading"
                self._active_downloads[download_id]["bytes_per_second"] = 0.0
                if self._active_downloads[download_id].get("transfer_backend") == "aria2":
                    await self._persist_aria2_state(download_id)

            resume_context = record.get("resume_context")
            if not isinstance(resume_context, dict):
                result = {"success": False, "error": "Missing aria2 resume context"}
            else:
                version_info = copy.deepcopy(resume_context.get("version_info") or {})
                file_info = copy.deepcopy(resume_context.get("file_info") or {})
                model_type = (resume_context.get("model_type") or "").lower()
                relative_path = resume_context.get("relative_path", "")
                save_dir = resume_context.get("save_dir")
                source = record.get("source")

                if not version_info or not file_info or not model_type or not save_dir:
                    result = {"success": False, "error": "Incomplete aria2 resume context"}
                else:
                    save_path = (
                        record.get("save_path")
                        or record.get("file_path")
                        or os.path.join(save_dir, file_info.get("name", ""))
                    )
                    metadata = self._build_metadata_for_resume(
                        model_type=model_type,
                        version_info=version_info,
                        file_info=file_info,
                        save_path=save_path,
                    )
                    download_urls = resume_context.get("download_urls")
                    if not isinstance(download_urls, list) or not download_urls:
                        download_urls = self._build_download_urls_from_file_info(
                            file_info, source=source
                        )
                    if not download_urls:
                        result = {"success": False, "error": "No mirror URL found"}
                    else:
                        download_urls = await self._deprioritize_cooled_down_urls(
                            download_urls
                        )
                        result = await self._execute_download(
                            download_urls=download_urls,
                            save_dir=save_dir,
                            metadata=metadata,
                            version_info=version_info,
                            relative_path=relative_path,
                            progress_callback=None,
                            model_type=model_type,
                            download_id=download_id,
                            transfer_backend="aria2",
                        )

                        if result.get("success", False):
                            resolved_model_id = (
                                record.get("model_id")
                                or version_info.get("modelId")
                                or (version_info.get("model") or {}).get("id")
                            )
                            await self._record_downloaded_version_history(
                                model_type,
                                resolved_model_id,
                                version_info,
                                record.get("model_version_id"),
                                record.get("save_path") or record.get("file_path"),
                                file_info=file_info,
                            )
                            await self._sync_downloaded_version(
                                model_type,
                                resolved_model_id,
                                version_info,
                                record.get("model_version_id"),
                            )

            if download_id in self._active_downloads:
                self._active_downloads[download_id]["status"] = (
                    result.get("status", "completed")
                    if result["success"]
                    else "failed"
                )
                if not result["success"]:
                    self._active_downloads[download_id]["error"] = result.get(
                        "error", "Unknown error"
                    )
                self._active_downloads[download_id]["bytes_per_second"] = 0.0
                if self._active_downloads[download_id].get("transfer_backend") == "aria2":
                    await self._persist_aria2_state(download_id)

            return result
        except asyncio.CancelledError:
            if download_id in self._active_downloads:
                self._active_downloads[download_id]["status"] = "cancelled"
                self._active_downloads[download_id]["bytes_per_second"] = 0.0
                if self._active_downloads[download_id].get("transfer_backend") == "aria2":
                    await self._persist_aria2_state(download_id)
            logger.info(f"Download cancelled for task {download_id}")
            raise
        except Exception as exc:
            logger.error(
                f"Download error for task {download_id}: {str(exc)}", exc_info=True
            )
            if download_id in self._active_downloads:
                self._active_downloads[download_id]["status"] = "failed"
                self._active_downloads[download_id]["error"] = str(exc)
                self._active_downloads[download_id]["bytes_per_second"] = 0.0
                if self._active_downloads[download_id].get("transfer_backend") == "aria2":
                    await self._persist_aria2_state(download_id)
            return {"success": False, "error": str(exc)}
        finally:
            asyncio.create_task(self._cleanup_download_record(download_id))

    async def _adopt_existing_aria2_download(
        self,
        previous_download_id: str,
        new_download_id: str,
        persisted_record: Dict[str, Any],
        save_path: str,
    ) -> None:
        aria2_downloader = await get_aria2_downloader()
        await aria2_downloader.reassign_transfer(previous_download_id, new_download_id)

        old_task = self._download_tasks.get(previous_download_id)
        if old_task is not None and not old_task.done():
            old_task.cancel()
            old_pause_control = self._pause_events.get(previous_download_id)
            if old_pause_control is not None:
                old_pause_control.resume()
            try:
                await asyncio.wait_for(asyncio.shield(old_task), timeout=2.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass

        if previous_download_id != new_download_id:
            self._active_downloads.pop(previous_download_id, None)
            self._pause_events.pop(previous_download_id, None)
            self._download_tasks.pop(previous_download_id, None)

        reassigned = await self._aria2_state_store.reassign(
            previous_download_id, new_download_id
        )
        merged_record = dict(persisted_record)
        if reassigned:
            merged_record.update(reassigned)

        current_info = self._active_downloads.get(new_download_id)
        if current_info is not None:
            current_info.update(
                {
                    "model_id": merged_record.get("model_id", current_info.get("model_id")),
                    "model_version_id": merged_record.get(
                        "model_version_id", current_info.get("model_version_id")
                    ),
                    "save_dir": merged_record.get("save_dir", current_info.get("save_dir")),
                    "relative_path": merged_record.get(
                        "relative_path", current_info.get("relative_path", "")
                    ),
                    "source": merged_record.get("source", current_info.get("source")),
                    "file_params": copy.deepcopy(
                        merged_record.get("file_params", current_info.get("file_params"))
                    ),
                    "file_path": save_path,
                    "aria2_control_path": f"{save_path}.aria2",
                }
            )
        else:
            self._active_downloads[new_download_id] = self._build_restored_download_info(
                merged_record, save_path
            )

    async def _restore_persisted_downloads(self) -> None:
        if self._restored_persisted_downloads:
            return

        async with self._restore_lock:
            if self._restored_persisted_downloads:
                return

            persisted = await self._aria2_state_store.load_all()
            if not persisted:
                self._restored_persisted_downloads = True
                return

            aria2_downloader = await get_aria2_downloader()
            for download_id, record in persisted.items():
                if record.get("transfer_backend") != "aria2":
                    continue

                save_path = self._resolve_save_path_from_persisted_record(record)
                if save_path is None:
                    # No resolvable target path (e.g. a queued download whose
                    # paths were never resolved before shutdown): the record
                    # can never be restored, so drop it instead of letting it
                    # accumulate in the state store forever.
                    await self._aria2_state_store.remove(download_id)
                    continue

                if (
                    record.get("save_path") != save_path
                    or record.get("file_path") != save_path
                ):
                    await self._aria2_state_store.upsert(
                        download_id,
                        {
                            "save_path": save_path,
                            "file_path": save_path,
                        },
                    )
                control_path = f"{save_path}.aria2"
                gid = record.get("gid")
                status_payload = None
                if isinstance(gid, str) and gid:
                    try:
                        status_payload = await aria2_downloader.get_status_by_gid(gid)
                    except Exception:
                        status_payload = None

                if status_payload is not None and isinstance(gid, str):
                    remote_status = status_payload.get("status", "")
                    if remote_status in {"active", "waiting", "paused"}:
                        await aria2_downloader.restore_transfer(download_id, gid, save_path)
                        restored = self._active_downloads.setdefault(
                            download_id,
                            self._build_restored_download_info(record, save_path),
                        )
                        restored["status"] = (
                            "paused" if remote_status == "paused" else "downloading"
                        )
                        pause_control = self._pause_events.get(download_id)
                        if pause_control is None:
                            pause_control = DownloadStreamControl()
                            self._pause_events[download_id] = pause_control
                        if remote_status == "paused":
                            pause_control.pause()
                        else:
                            pause_control.resume()
                        await self._aria2_state_store.upsert(
                            download_id,
                            {
                                "gid": gid,
                                "save_path": save_path,
                                "file_path": save_path,
                                "status": restored["status"],
                            },
                        )
                        if (
                            remote_status in {"active", "waiting"}
                            and download_id not in self._download_tasks
                        ):
                            resume_context = record.get("resume_context")
                            if isinstance(resume_context, dict):
                                self._start_background_download_task(
                                    download_id,
                                    self._resume_restored_aria2_download(
                                        download_id,
                                        dict(record),
                                    )
                                )
                            else:
                                self._start_background_download_task(
                                    download_id,
                                    self._download_with_semaphore(
                                        download_id,
                                        restored.get("model_id"),
                                        restored.get("model_version_id"),
                                        restored.get("save_dir"),
                                        restored.get("relative_path", ""),
                                        None,
                                        bool(restored.get("use_default_paths", False)),
                                        restored.get("source"),
                                        restored.get("file_params"),
                                        bool(restored.get("use_save_dir_as_root", False)),
                                    )
                                )
                        continue

                    if remote_status == "complete" and not os.path.exists(control_path):
                        await self._aria2_state_store.remove(download_id)
                        continue

                if os.path.exists(save_path) and os.path.exists(control_path):
                    restored = self._active_downloads.setdefault(
                        download_id,
                        self._build_restored_download_info(record, save_path),
                    )
                    pause_control = self._pause_events.get(download_id)
                    if pause_control is None:
                        pause_control = DownloadStreamControl()
                        self._pause_events[download_id] = pause_control

                    # No live aria2 gid was found, so restore this partial as resumable-but-paused.
                    pause_control.pause()
                    restored["status"] = "paused"
                    await self._aria2_state_store.upsert(
                        download_id,
                        {
                            "save_path": save_path,
                            "file_path": save_path,
                            "status": "paused",
                        },
                    )
                    continue

                if not os.path.exists(save_path) and os.path.exists(control_path):
                    # A control file without its payload cannot resume
                    # anything; report it and clean up the orphan.
                    logger.warning(
                        "Orphaned aria2 control file without payload for %s: "
                        "%s — removing it",
                        download_id,
                        control_path,
                    )
                    try:
                        os.remove(control_path)
                    except OSError as exc:
                        logger.warning(
                            "Failed to remove orphaned aria2 control file %s: %s",
                            control_path,
                            exc,
                        )

                await self._aria2_state_store.remove(download_id)

            self._restored_persisted_downloads = True

    @staticmethod
    def _resolve_rule_routed_root(
        rule_key: str,
        base_model: str,
        default_root: str,
        tags=None,
    ) -> str:
        """Apply download_root_rules for the final model type's folder key.

        ``rule_key`` is a folder_paths key ("loras"/"checkpoints"/"unet"/
        "embeddings") — a checkpoint download routed to the unet roots
        consults the "unet" rules. ``tags`` are the model's CivitAI tags,
        used by rules with ``match_type == "tag"``.
        """
        rules = get_settings_manager().get_download_root_rules().get(rule_key)
        return resolve_download_root(rules, base_model, default_root, tags=tags)

    async def _resolve_download_target_path(
        self,
        save_dir: str,
        metadata,
        *,
        transfer_backend: str,
        download_id: Optional[str],
    ) -> Tuple[bool, str]:
        original_filename = os.path.basename(metadata.file_path)
        base_name, extension = os.path.splitext(original_filename)
        original_path = os.path.join(save_dir, original_filename)

        if transfer_backend == "aria2":
            control_path = f"{original_path}.aria2"
            if os.path.exists(original_path) and os.path.exists(control_path):
                persisted_record = None
                if download_id:
                    persisted_record = await self._aria2_state_store.get(download_id)
                    if persisted_record:
                        persisted_path = (
                            persisted_record.get("save_path")
                            or persisted_record.get("file_path")
                        )
                        if isinstance(persisted_path, str) and os.path.abspath(
                            persisted_path
                        ) == os.path.abspath(original_path):
                            logger.info(
                                "Reusing aria2 partial target %s for %s",
                                original_path,
                                download_id,
                            )
                            return True, original_path

                conflict_record = await self._aria2_state_store.find_by_save_path(
                    original_path, exclude_download_id=download_id
                )
                if conflict_record is not None:
                    current_info = self._active_downloads.get(download_id) if download_id else None
                    if download_id and self._is_same_aria2_download_request(
                        current_info, conflict_record
                    ):
                        logger.info(
                            "Reassigning aria2 partial target %s from %s to %s",
                            original_path,
                            conflict_record.get("download_id"),
                            download_id,
                        )
                        await self._adopt_existing_aria2_download(
                            conflict_record["download_id"],
                            download_id,
                            conflict_record,
                            original_path,
                        )
                        return True, original_path

                    return (
                        False,
                        f"Another aria2 download is already using '{original_filename}' for resume",
                    )

                if download_id:
                    logger.info(
                        "Reusing aria2 partial target %s for %s",
                        original_path,
                        download_id,
                    )
                    return True, original_path

        def hash_provider():
            return metadata.sha256

        unique_filename = metadata.generate_unique_filename(
            save_dir, base_name, extension, hash_provider=hash_provider
        )

        if unique_filename != original_filename:
            logger.info(
                f"Filename conflict detected. Changing '{original_filename}' to '{unique_filename}'"
            )
            save_path = os.path.join(save_dir, unique_filename)
            metadata.file_path = save_path.replace(os.sep, "/")
            metadata.file_name = os.path.splitext(unique_filename)[0]
            return True, save_path

        return True, metadata.file_path

    async def _execute_original_download(
        self,
        model_id: int | None,
        model_version_id: int | None,
        save_dir: str | None,
        relative_path: str,
        progress_callback,
        use_default_paths: bool,
        download_id: str | None = None,
        transfer_backend: str = "python",
        source: str | None = None,
        file_params: Dict[str, Any] | None = None,
        use_save_dir_as_root: bool = False,
    ) -> Dict[str, Any]:
        """Wrapper for original download_from_civitai implementation"""
        file_params = file_params or None
        try:
            # Check if model version already exists in library.
            # With an explicit file selection (file_params) the version-level
            # check is deferred until after the metadata fetch, when the target
            # file can be resolved and checked individually (#1058).
            if model_version_id is not None and file_params is None:
                # Check both scanners
                lora_scanner = await self._get_lora_scanner()
                checkpoint_scanner = await self._get_checkpoint_scanner()
                embedding_scanner = await ServiceRegistry.get_embedding_scanner()
                other_scanner = await ServiceRegistry.get_other_scanner()

                # Check lora scanner first
                if await lora_scanner.check_model_version_exists(model_version_id):
                    return {
                        "success": False,
                        "error": "Model version already exists in lora library",
                    }

                # Check checkpoint scanner
                if await checkpoint_scanner.check_model_version_exists(
                    model_version_id
                ):
                    return {
                        "success": False,
                        "error": "Model version already exists in checkpoint library",
                    }

                # Check embedding scanner
                if await embedding_scanner.check_model_version_exists(model_version_id):
                    return {
                        "success": False,
                        "error": "Model version already exists in embedding library",
                    }

                # Check other scanner
                if await other_scanner.check_model_version_exists(model_version_id):
                    return {
                        "success": False,
                        "error": "Model version already exists in other library",
                    }

                # Check workflow scanner (opt-in feature)
                if get_settings_manager().is_workflows_enabled():
                    workflow_scanner = await ServiceRegistry.get_workflow_scanner()
                    if await workflow_scanner.check_model_version_exists(
                        model_version_id
                    ):
                        return {
                            "success": False,
                            "error": "Model version already exists in workflow library",
                        }

                # Check wildcard scanner (opt-in feature)
                if get_settings_manager().is_wildcards_enabled():
                    wildcard_scanner = await ServiceRegistry.get_wildcard_scanner()
                    if await wildcard_scanner.check_model_version_exists(model_version_id):
                        return {
                            "success": False,
                            "error": "Model version already exists in wildcard library",
                        }

            # Use CivArchive provider directly when source is 'civarchive'
            # This prioritizes CivArchive metadata (with mirror availability info) over Civitai
            if source == "civarchive":
                metadata_provider = await get_metadata_provider("civarchive_api")
                if not metadata_provider:
                    logger.warning(
                        "CivArchive provider not available, falling back to default provider"
                    )
                    metadata_provider = await get_default_metadata_provider()
            else:
                metadata_provider = await get_default_metadata_provider()

            # Get version info based on the provided identifier
            civarchive_rate_limit: Optional[RateLimitError] = None
            try:
                version_info = await metadata_provider.get_model_version(
                    cast(int, model_id), cast(int, model_version_id)
                )
            except RateLimitError as exc:
                if source != "civarchive":
                    raise
                # A CivArchive cooldown must not block models that still live
                # on CivitAI: fall back to the default provider below and only
                # re-raise if that yields nothing either (archive-only model).
                logger.info(
                    "CivArchive metadata fetch rate limited, trying default provider"
                )
                civarchive_rate_limit = exc
                version_info = None

            if not version_info:
                # If CivArchive provider failed and source was 'civarchive', try default provider as fallback
                if source == "civarchive":
                    logger.info(
                        "CivArchive metadata fetch failed, trying default provider"
                    )
                    metadata_provider = await get_default_metadata_provider()
                    version_info = await metadata_provider.get_model_version(
                        cast(int, model_id), cast(int, model_version_id)
                    )

            if not version_info:
                if civarchive_rate_limit is not None:
                    # Archive-only model and CivArchive is cooling down: keep
                    # the structured 429 so the download is re-queued, not failed.
                    raise civarchive_rate_limit
                return {"success": False, "error": "Failed to fetch model metadata"}

            # A Generation-Only version cannot be downloaded at all. Refuse
            # before any file selection / download work: the metadata fetch
            # above already supplied usageControl, so this costs no extra
            # CivitAI request and avoids a misleading 401/403 later.
            if _is_generation_only_version(version_info, source=source):
                logger.info(
                    "Download refused: model version %s is Generation-Only on Civitai",
                    version_info.get("id") or model_version_id,
                )
                return _generation_only_response()

            model_type_from_info = version_info.get("model", {}).get("type", "").lower()

            resolved_version_id = model_version_id
            raw_version_id = version_info.get("id")
            if resolved_version_id is None and raw_version_id is not None:
                try:
                    resolved_version_id = int(raw_version_id)
                except (TypeError, ValueError):
                    resolved_version_id = None

            # Resolve the explicitly selected file (if any) up front so the
            # existence gates and the actual file selection below always agree
            # on the target file (#1058).
            target_file: Optional[Dict[str, Any]] = None
            if file_params is not None:
                target_file = self._resolve_target_file(
                    version_info.get("files") or [], file_params
                )
                if target_file is None:
                    logger.warning(
                        "[download] file_params provided but no file matched; "
                        "falling back to version-level checks and primary file "
                        "selection (model_version_id=%s)",
                        resolved_version_id,
                    )
            explicit_file = target_file is not None

            # file_type_routing is an explicit caller opt-in (companion browser
            # extension): when the resolved file's CivitAI file.type maps to an
            # other-model sub_type and model.type itself is not an other type
            # (e.g. a VAE file bundled on a Checkpoint model page), reroute the
            # download through the other-models pipeline. The locked default is
            # unchanged: without the flag, file.type never overrides model.type
            # (see resolve_other_download_sub_type in download_routing.py).
            file_type_reroute = (
                explicit_file
                and file_params is not None
                and bool(file_params.get("file_type_routing"))
                and model_type_from_info not in VALID_OTHER_CIVITAI_TYPES
                and target_file.get("type") in CIVITAI_FILE_TYPE_TO_OTHER_SUB_TYPE
            )

            # CivitAI ModelType has no model-level diffusion variant: DiT
            # models are uploaded as "Checkpoint" or "UNet". Both go through
            # the checkpoint branch so the standard diffusion routing chain
            # (file type -> baseModel lists -> unknown default) applies.
            if file_type_reroute:
                if not get_settings_manager().is_other_models_enabled():
                    return _other_models_disabled_response()
                model_type = "other"
                logger.info(
                    "[download] file_type_routing: file type '%s' reroutes "
                    "model version %s (model.type '%s') to the other-models pipeline",
                    target_file.get("type"),
                    resolved_version_id,
                    model_type_from_info,
                )
            elif model_type_from_info in ("checkpoint", "unet"):
                model_type = "checkpoint"
            elif model_type_from_info in VALID_LORA_TYPES:
                model_type = "lora"
            elif model_type_from_info == "textualinversion":
                model_type = "embedding"
            elif model_type_from_info in VALID_OTHER_CIVITAI_TYPES:
                if not get_settings_manager().is_other_models_enabled():
                    return _other_models_disabled_response()
                model_type = "other"
            elif model_type_from_info == "wildcards":
                if not get_settings_manager().is_wildcards_enabled():
                    return _wildcards_disabled_response()
                model_type = "wildcard"
            elif model_type_from_info in WORKFLOW_CIVITAI_TYPES:
                if not get_settings_manager().is_workflows_enabled():
                    return _workflows_disabled_response()
                model_type = "workflow"
            else:
                return {
                    "success": False,
                    "error": f'Model type "{model_type_from_info}" is not supported for download',
                }

            if (
                not explicit_file
                and get_settings_manager().get_skip_previously_downloaded_model_versions()
                and resolved_version_id is not None
                and await self._has_been_downloaded(model_type, resolved_version_id)
            ):
                file_name = ""
                files = version_info.get("files")
                if isinstance(files, list):
                    primary_file = next(
                        (
                            file_info
                            for file_info in files
                            if isinstance(file_info, dict) and file_info.get("primary")
                        ),
                        None,
                    )
                    selected_file = primary_file
                    if selected_file is None:
                        selected_file = next(
                            (file_info for file_info in files if isinstance(file_info, dict)),
                            None,
                        )
                    if isinstance(selected_file, dict):
                        raw_file_name = selected_file.get("name", "")
                        if isinstance(raw_file_name, str):
                            file_name = raw_file_name.strip()

                message = (
                    f"Skipped download for '{file_name or version_info.get('name') or f'model_version:{resolved_version_id}'}' "
                    f"because version {resolved_version_id} was already downloaded before"
                )
                logger.info(message)
                return {
                    "success": True,
                    "skipped": True,
                    "status": "skipped",
                    "reason": "previously_downloaded_version",
                    "message": message,
                    "model_version_id": resolved_version_id,
                    "file_name": file_name,
                    "download_id": download_id,
                }

            excluded_base_models = get_settings_manager().get_download_skip_base_models()
            base_model_value = version_info.get("baseModel", "")
            # Model-level CivitAI tags, used by download_root_rules with
            # match_type "tag" (same source as _calculate_relative_path's
            # {first_tag} placeholder).
            model_info = version_info.get("model")
            model_tags = (
                model_info.get("tags") or []
                if isinstance(model_info, dict)
                else []
            )
            # The settings manager preserves unrecognized values so a stale
            # base-model catalog cannot silently remove configured exclusions.
            if isinstance(base_model_value, str) and base_model_value in excluded_base_models:
                file_name = ""
                files = version_info.get("files")
                if isinstance(files, list):
                    primary_file = next(
                        (
                            file_info
                            for file_info in files
                            if isinstance(file_info, dict) and file_info.get("primary")
                        ),
                        None,
                    )
                    selected_file = primary_file
                    if selected_file is None:
                        selected_file = next(
                            (file_info for file_info in files if isinstance(file_info, dict)),
                            None,
                        )
                    if isinstance(selected_file, dict):
                        raw_file_name = selected_file.get("name", "")
                        if isinstance(raw_file_name, str):
                            file_name = raw_file_name.strip()

                message = (
                    f"Skipped download for '{file_name or version_info.get('name') or f'model_version:{model_version_id or model_id}'}' "
                    f"because base model '{base_model_value}' is excluded in settings"
                )
                logger.info(message)
                return {
                    "success": True,
                    "skipped": True,
                    "status": "skipped",
                    "reason": "base_model_excluded",
                    "message": message,
                    "base_model": base_model_value,
                    "file_name": file_name,
                    "download_id": download_id,
                }

            # Check if this checkpoint should be treated as a diffusion model
            # (shared with the download routing endpoint so the UI location
            # step and the actual download agree on the target roots).
            is_diffusion_model = is_diffusion_model_download(
                model_type,
                file_types=(f.get("type", "") for f in version_info.get("files", [])),
                base_model=base_model_value,
                unknown_base_model_default=get_settings_manager().get(
                    "unknown_base_model_routing", "diffusion_model"
                ),
            )

            # Existence check after the metadata fetch (#1058):
            # - An explicit file selection only blocks when THIS file is
            #   already in the library; other files of the same version
            #   remain downloadable.
            # - Without file_params (or when file_params failed to resolve),
            #   keep version-level protection. The case "model_version_id
            #   given + no file_params" was already covered by the early
            #   gate above.
            if explicit_file and resolved_version_id is not None:
                existing_entry = await self._find_local_file_entry(
                    model_type, resolved_version_id, target_file
                )
                if existing_entry is not None:
                    error_message = (
                        f"File '{target_file.get('name')}' from model version "
                        f"{resolved_version_id} already exists in {model_type} library"
                    )
                    logger.info("[download] %s", error_message)
                    return {"success": False, "error": error_message}
                logger.info(
                    "[download] File '%s' of model version %s not in %s library — "
                    "download allowed (other files of this version may exist locally)",
                    target_file.get("name"), resolved_version_id, model_type,
                )
            elif file_params is not None or model_version_id is None:
                # Case 2: model_version_id was None, or file_params did not
                # resolve to a concrete file — check at version level.
                version_id = (
                    resolved_version_id
                    if resolved_version_id is not None
                    else version_info.get("id")
                )

                if model_type == "lora":
                    # Check lora scanner
                    lora_scanner = await self._get_lora_scanner()
                    if await lora_scanner.check_model_version_exists(version_id):
                        return {
                            "success": False,
                            "error": "Model version already exists in lora library",
                        }
                elif model_type == "checkpoint":
                    # Check checkpoint scanner
                    checkpoint_scanner = await self._get_checkpoint_scanner()
                    if await checkpoint_scanner.check_model_version_exists(version_id):
                        return {
                            "success": False,
                            "error": "Model version already exists in checkpoint library",
                        }
                elif model_type == "embedding":
                    # Embeddings are not checked in scanners, but we can still check if it exists
                    embedding_scanner = await ServiceRegistry.get_embedding_scanner()
                    if await embedding_scanner.check_model_version_exists(version_id):
                        return {
                            "success": False,
                            "error": "Model version already exists in embedding library",
                        }
                elif model_type == "other":
                    other_scanner = await ServiceRegistry.get_other_scanner()
                    if await other_scanner.check_model_version_exists(version_id):
                        return {
                            "success": False,
                            "error": "Model version already exists in other library",
                        }
                elif model_type == "wildcard":
                    wildcard_scanner = await ServiceRegistry.get_wildcard_scanner()
                    if await wildcard_scanner.check_model_version_exists(version_id):
                        return {
                            "success": False,
                            "error": "Model version already exists in wildcard library",
                        }
                elif model_type == "workflow":
                    workflow_scanner = await ServiceRegistry.get_workflow_scanner()
                    if await workflow_scanner.check_model_version_exists(version_id):
                        return {
                            "success": False,
                            "error": "Model version already exists in workflow library",
                        }

            # Handle use_default_paths
            if use_default_paths:
                settings_manager = get_settings_manager()
                # With use_save_dir_as_root, an explicitly provided save_dir is kept
                # as the base root and the path template is resolved underneath it.
                # Otherwise fall back to the configured default root, which keeps the
                # classic "download to default root" behavior for regular downloads.
                if not save_dir or not use_save_dir_as_root:
                    # Set save_dir based on model type
                    if model_type == "checkpoint":
                        if is_diffusion_model:
                            default_path = settings_manager.get("default_unet_root")
                            error_msg = "Default unet root path not set in settings"
                            rule_key = "unet"
                        else:
                            default_path = settings_manager.get("default_checkpoint_root")
                            error_msg = "Default checkpoint root path not set in settings"
                            rule_key = "checkpoints"
                        if not default_path:
                            return {
                                "success": False,
                                "error": error_msg,
                            }
                        save_dir = self._resolve_rule_routed_root(
                            rule_key, base_model_value, default_path, tags=model_tags
                        )
                    elif model_type == "lora":
                        default_path = settings_manager.get("default_lora_root")
                        if not default_path:
                            return {
                                "success": False,
                                "error": "Default lora root path not set in settings",
                            }
                        save_dir = self._resolve_rule_routed_root(
                            "loras", base_model_value, default_path, tags=model_tags
                        )
                    elif model_type == "embedding":
                        default_path = settings_manager.get("default_embedding_root")
                        if not default_path:
                            return {
                                "success": False,
                                "error": "Default embedding root path not set in settings",
                            }
                        save_dir = self._resolve_rule_routed_root(
                            "embeddings", base_model_value, default_path, tags=model_tags
                        )
                    elif model_type == "other":
                        other_sub_type = resolve_other_download_sub_type(
                            model_type_from_info,
                            file_types=(
                                f.get("type", "")
                                for f in version_info.get("files", [])
                                if isinstance(f, dict)
                            ),
                            selected_file_type=(
                                target_file.get("type") if explicit_file else None
                            ),
                        )
                        default_other_roots = (
                            settings_manager.get("default_other_roots") or {}
                        )
                        if other_sub_type and not settings_manager.is_other_sub_type_enabled(
                            other_sub_type
                        ):
                            return {
                                "success": False,
                                "error": (
                                    f"Other-model sub-type '{other_sub_type}' is "
                                    f"disabled in settings. Please pick a destination "
                                    f"folder explicitly instead of using default paths."
                                ),
                                "reason": "other_sub_type_disabled",
                            }
                        default_path = (
                            default_other_roots.get(other_sub_type)
                            if other_sub_type
                            else None
                        )
                        if not isinstance(default_path, str) or not default_path:
                            if other_sub_type:
                                detail = (
                                    f"No default root configured for other-model "
                                    f"sub-type '{other_sub_type}'"
                                )
                                reason = "other_no_default_root"
                            else:
                                detail = (
                                    "Could not determine the other-model sub-type "
                                    "from the model metadata"
                                )
                                reason = "other_sub_type_undecidable"
                            return {
                                "success": False,
                                "error": (
                                    f"{detail}. Please pick a destination folder "
                                    f"explicitly instead of using default paths."
                                ),
                                "reason": reason,
                            }
                        save_dir = default_path
                    elif model_type == "wildcard":
                        wildcard_scanner = await ServiceRegistry.get_wildcard_scanner()
                        wildcard_roots = wildcard_scanner.get_model_roots()
                        if not wildcard_roots:
                            return {
                                "success": False,
                                "error": "No wildcard folder configured. Add one in Settings > Library before downloading wildcards.",
                                "reason": "wildcards_no_paths",
                            }
                        save_dir = wildcard_roots[0]
                    elif model_type == "workflow":
                        # Workflows have no default-root setting: the first
                        # configured workflow root is the download target.
                        # The workflow path template (Settings > Organization)
                        # is applied below, like every other model type.
                        workflow_scanner = await ServiceRegistry.get_workflow_scanner()
                        workflow_roots = workflow_scanner.get_model_roots()
                        if not workflow_roots:
                            return {
                                "success": False,
                                "error": (
                                    "No workflow folder configured. Add one in "
                                    "Settings > Library before downloading workflows."
                                ),
                                "reason": "workflows_no_paths",
                            }
                        save_dir = workflow_roots[0]

                # Calculate relative path using template
                relative_path = self._calculate_relative_path(version_info, model_type)

            # Update save directory with relative path if provided
            if not save_dir:
                return {"success": False, "error": "No save directory specified"}
            if relative_path:
                base_save_dir = save_dir
                # relative_path is posix-normalized ("SDXL 1.0/utility"), so
                # normalize the joined directory back to native separators.
                save_dir = os.path.normpath(os.path.join(save_dir, relative_path))
                # Security: validate path containment after joining
                resolved_dir = os.path.abspath(os.path.normpath(save_dir))
                base_dir = os.path.abspath(os.path.normpath(base_save_dir))
                if not is_same_or_child_path(resolved_dir, base_dir):
                    logger.warning(
                        "Path traversal detected: %s escapes %s",
                        resolved_dir, base_dir,
                    )
                    return {"success": False, "error": "Download path is outside allowed directory"}
                # Create directory if it doesn't exist
                os.makedirs(save_dir, exist_ok=True)

            # Check if this is a paid or early access model
            # CivitAI reports a non-null paidAccess only for an ACTIVE gate, so
            # {"permanent": false, "endsAt": null} (a timed gate whose end is not
            # recorded yet) still counts as gated here.
            paid_access = normalize_paid_access(version_info.get("paidAccess"))
            legacy_ea_ends_at = version_info.get("earlyAccessEndsAt")
            gate_active = is_gate_active(paid_access) or is_early_access_deadline_active(
                legacy_ea_ends_at
            )
            if gate_active:
                permanent_paid = is_permanent_paid(paid_access)
                if permanent_paid:
                    early_access_msg = (
                        "This model requires payment. Please ensure you have "
                        "purchased access and are logged in to Civitai."
                    )
                else:
                    early_access_date = legacy_ea_ends_at
                    if not early_access_date and paid_access:
                        early_access_date = paid_access.get("endsAt")
                    if not early_access_date:
                        early_access_date = ""
                    # Convert to a readable date if possible
                    try:
                        formatted_date = parse_civitai_timestamp(
                            early_access_date
                        ).strftime("%Y-%m-%d")
                        early_access_msg = (
                            f"This model requires payment (until {formatted_date}). "
                        )
                    except Exception:
                        early_access_msg = "This model requires payment. "

                    early_access_msg += "Please ensure you have purchased early access and are logged in to Civitai."
                logger.warning(
                    f"Early access model detected: {version_info.get('name', 'Unknown')}"
                )

                # We'll still try to download, but log a warning and prepare for potential failure
                if progress_callback:
                    await progress_callback(
                        1
                    )  # Show minimal progress to indicate we're trying

            # Report initial progress
            if progress_callback:
                await progress_callback(0)

            # 2. Get file information. Queue canonicalization uses this same
            # selection logic, so the recorded file id is the file downloaded.
            files = version_info.get("files", [])
            file_info = self._select_download_file(files, file_params, model_type)
            if not file_info:
                return {"success": False, "error": "No suitable file found in metadata"}

            download_urls = self._build_download_urls_from_file_info(file_info, source=source)

            if not download_urls:
                return {"success": False, "error": "No mirror URL found"}

            download_urls = await self._deprioritize_cooled_down_urls(download_urls)

            # The public REST API rewrites files[].name to
            # "{model}_{version}" for non-LoRA model types, so every
            # precision variant of a multi-file version shares one name and
            # lands on disk with a random short-hash suffix. The mini
            # endpoint returns the raw stored filename (#1100). CivArchive
            # already serves raw names.
            if source != "civarchive":
                raw_file_name = await self._fetch_raw_file_name(
                    metadata_provider, resolved_version_id, file_info.get("id")
                )
                if raw_file_name and raw_file_name != file_info.get("name"):
                    logger.info(
                        "[download] Using raw stored filename '%s' instead of REST name '%s'",
                        raw_file_name,
                        file_info.get("name"),
                    )
                    file_info = {**file_info, "name": raw_file_name}

            # 3. Prepare download
            file_name = file_info.get("name", "")
            if not file_name:
                return {"success": False, "error": "No filename found in file info"}
            # CivitAI stores non-ASCII file names percent-encoded; the mini
            # endpoint (and CivArchive) return that raw stored name, which
            # must be decoded before it becomes the on-disk name — otherwise
            # the literal "%E7%8A%AC..." string lands on the filesystem.
            decoded_file_name = decode_percent_encoded_filename(file_name)
            if decoded_file_name != file_name:
                logger.info(
                    "[download] Decoded percent-encoded filename '%s' to '%s'",
                    file_name,
                    decoded_file_name,
                )
                file_name = decoded_file_name
                file_info = {**file_info, "name": file_name}
            # Raw stored filenames carry no length cap, and the fixed stem
            # cap only applies to template renames; trim to the real path
            # budget (model path and sidecar mirror alike) so the target
            # stays writable on Windows (#1142).
            file_stem, file_ext = os.path.splitext(file_name)
            fitted_stem = fit_stem_to_path_budget(save_dir, file_stem, file_ext)
            if not fitted_stem:
                return {
                    "success": False,
                    "error": (
                        "Download target path would exceed the OS path length "
                        "limit. Choose a shallower destination folder."
                    ),
                }
            if fitted_stem != file_stem:
                logger.info(
                    "[download] Truncating filename '%s' to fit the path length limit",
                    file_name,
                )
                # Rewrite file_info like the raw-name lookup above (#1100):
                # from this point the name is the on-disk identity, which is
                # what metadata, history and the scanner all agree on.
                file_name = fitted_stem + file_ext
                file_info = {**file_info, "name": file_name}
            save_path = os.path.join(save_dir, file_name)

            # 5. Prepare metadata based on model type
            if model_type == "checkpoint":
                metadata = CheckpointMetadata.from_civitai_info(
                    version_info, file_info, save_path
                )
                logger.info(f"Creating CheckpointMetadata for {file_name}")
            elif model_type == "lora":
                metadata = LoraMetadata.from_civitai_info(
                    version_info, file_info, save_path
                )
                logger.info(f"Creating LoraMetadata for {file_name}")
            elif model_type == "embedding":
                metadata = EmbeddingMetadata.from_civitai_info(
                    version_info, file_info, save_path
                )
                logger.info(f"Creating EmbeddingMetadata for {file_name}")
            elif model_type == "other":
                metadata = OtherModelMetadata.from_civitai_info(
                    version_info, file_info, save_path
                )
                logger.info(f"Creating OtherModelMetadata for {file_name}")
            elif model_type == "wildcard":
                metadata = WildcardMetadata.from_civitai_info(
                    version_info, file_info, save_path
                )
                logger.info(f"Creating WildcardMetadata for {file_name}")
            elif model_type == "workflow":
                metadata = WorkflowMetadata.from_civitai_info(
                    version_info, file_info, save_path
                )
                logger.info(f"Creating WorkflowMetadata for {file_name}")
            else:
                return {
                    "success": False,
                    "error": f'Unsupported model type "{model_type}"',
                }

            # 6. Start download process
            if transfer_backend == "aria2" and download_id:
                await self._persist_aria2_state(
                    download_id,
                    extra={
                        "save_dir": save_dir,
                        "relative_path": relative_path,
                        "resume_context": {
                            "version_info": copy.deepcopy(version_info),
                            "file_info": copy.deepcopy(file_info),
                            "model_type": model_type,
                            "relative_path": relative_path,
                            "save_dir": save_dir,
                            "download_urls": copy.deepcopy(download_urls),
                        },
                    },
                )

            execute_kwargs: Dict[str, Any] = {
                "download_urls": download_urls,
                "save_dir": save_dir,
                "metadata": metadata,
                "version_info": version_info,
                "relative_path": relative_path,
                "progress_callback": progress_callback,
                "model_type": model_type,
                "download_id": download_id,
            }
            execute_signature = inspect.signature(self._execute_download)
            if (
                "transfer_backend" in execute_signature.parameters
                or any(
                    parameter.kind == inspect.Parameter.VAR_KEYWORD
                    for parameter in execute_signature.parameters.values()
                )
            ):
                execute_kwargs["transfer_backend"] = transfer_backend

            result = await self._execute_download(**execute_kwargs)

            if result.get("success", False):
                resolved_model_id = (
                    model_id
                    or version_info.get("modelId")
                    or (version_info.get("model") or {}).get("id")
                )
                await self._record_downloaded_version_history(
                    model_type,
                    resolved_model_id,
                    version_info,
                    model_version_id,
                    save_path,
                    file_info=file_info,
                )
                await self._sync_downloaded_version(
                    model_type,
                    resolved_model_id,
                    version_info,
                    model_version_id,
                )
                await self._schedule_auto_example_images_download(
                    metadata=metadata,
                    model_type=model_type,
                )

            # If early_access_msg exists and download failed, replace error message
            early_access_msg = locals().get("early_access_msg")
            if early_access_msg and not result.get("success", False):
                result["error"] = early_access_msg

            return result

        except RateLimitError:
            # Structured 429 propagation must reach _download_with_semaphore
            # unmodified so the queue row is re-queued instead of failed.
            raise
        except Exception as e:
            logger.error(f"Error in download_from_civitai: {e}", exc_info=True)
            # Check if this might be an early access error
            error_str = str(e).lower()
            if (
                "403" in error_str
                or "401" in error_str
                or "unauthorized" in error_str
                or "early access" in error_str
            ):
                return {
                    "success": False,
                    "error": f"Early access restriction: {str(e)}. Please ensure you have purchased early access and are logged in to Civitai.",
                }
            return {"success": False, "error": str(e)}

    async def _record_downloaded_version_history(
        self,
        model_type: str,
        model_id_value,
        version_info: Dict[str, Any],
        fallback_version_id=None,
        file_path: str | None = None,
        file_info: Dict[str, Any] | None = None,
    ) -> None:
        try:
            history_service = await ServiceRegistry.get_downloaded_version_history_service()
        except Exception as exc:
            logger.debug(
                "Skipping download history sync; failed to acquire history service: %s",
                exc,
            )
            return

        if history_service is None:
            return

        resolved_model_id = model_id_value
        if resolved_model_id is None:
            resolved_model_id = version_info.get("modelId")
        if resolved_model_id is None:
            model_info = version_info.get("model")
            if isinstance(model_info, dict):
                resolved_model_id = model_info.get("id")

        version_id = version_info.get("id")
        if version_id is None:
            version_id = fallback_version_id

        # Per-file identity for multi-file versions (#1058)
        file_id = None
        file_name = None
        if isinstance(file_info, dict):
            file_id = file_info.get("id")
            raw_file_name = file_info.get("name")
            if isinstance(raw_file_name, str) and raw_file_name.strip():
                file_name = raw_file_name.strip()

        try:
            await history_service.mark_downloaded(
                model_type,
                int(cast(Any, version_id)),
                model_id=int(cast(Any, resolved_model_id)) if resolved_model_id is not None else None,
                source="download",
                file_path=file_path,
                file_id=file_id,
                file_name=file_name,
            )
        except (TypeError, ValueError):
            logger.debug(
                "Skipping download history sync; invalid identifiers model=%s version=%s",
                resolved_model_id,
                version_id,
            )
        except Exception as exc:
            logger.debug("Failed to sync download history for %s: %s", model_type, exc)

    async def _sync_downloaded_version(
        self,
        model_type: str,
        model_id_value,
        version_info: Dict[str, Any],
        fallback_version_id=None,
    ) -> None:
        """Ensure update tracking reflects a newly downloaded version."""

        try:
            update_service = await ServiceRegistry.get_model_update_service()
        except Exception as exc:
            logger.debug(
                "Skipping update sync; failed to acquire update service: %s", exc
            )
            return

        if update_service is None:
            return

        resolved_model_id = model_id_value
        if resolved_model_id is None:
            resolved_model_id = version_info.get("modelId")
        if resolved_model_id is None:
            model_info = version_info.get("model")
            if isinstance(model_info, dict):
                resolved_model_id = model_info.get("id")
        try:
            resolved_model_id = int(cast(Any, resolved_model_id))
        except (TypeError, ValueError):
            logger.debug(
                "Skipping update sync; invalid model id: %s", resolved_model_id
            )
            return

        version_id = version_info.get("id")
        if version_id is None:
            version_id = fallback_version_id
        try:
            version_id = int(cast(Any, version_id))
        except (TypeError, ValueError):
            logger.debug(
                "Skipping update sync; invalid version id for model %s: %s",
                resolved_model_id,
                version_id,
            )
            return

        version_ids = set()
        scanner = None
        try:
            if model_type == "lora":
                scanner = await self._get_lora_scanner()
            elif model_type == "checkpoint":
                scanner = await self._get_checkpoint_scanner()
            elif model_type == "embedding":
                scanner = await ServiceRegistry.get_embedding_scanner()
            elif model_type == "other":
                scanner = await ServiceRegistry.get_other_scanner()
            elif model_type == "wildcard":
                scanner = await ServiceRegistry.get_wildcard_scanner()
            elif model_type == "workflow":
                scanner = await ServiceRegistry.get_workflow_scanner()
        except Exception as exc:
            logger.debug("Failed to acquire scanner for %s models: %s", model_type, exc)

        if scanner is not None:
            try:
                local_versions = await scanner.get_model_versions_by_id(
                    resolved_model_id
                )
            except Exception as exc:
                logger.debug(
                    "Failed to collect local versions for %s model %s: %s",
                    model_type,
                    resolved_model_id,
                    exc,
                )
            else:
                for entry in local_versions or []:
                    vid = entry.get("versionId")
                    try:
                        version_ids.add(int(cast(Any, vid)))
                    except (TypeError, ValueError):
                        continue

        version_ids.add(version_id)

        try:
            await update_service.update_in_library_versions(
                model_type,
                resolved_model_id,
                sorted(version_ids),
                version_info=version_info,
            )
        except Exception as exc:
            logger.debug(
                "Failed to update in-library versions for %s model %s: %s",
                model_type,
                resolved_model_id,
                exc,
            )

    def _calculate_relative_path(
        self, version_info: Dict[str, Any], model_type: str = "lora"
    ) -> str:
        """Calculate relative path using template from settings

        Args:
            version_info: Version info from Civitai API
            model_type: Type of model ('lora', 'checkpoint', 'embedding')

        Returns:
            Relative path string
        """
        # Get path template from settings for specific model type
        settings_manager = get_settings_manager()
        path_template = settings_manager.get_download_path_template(model_type)

        # If template is empty, return empty path (flat structure)
        if not path_template:
            return ""

        # Get base model name
        base_model = version_info.get("baseModel", "")

        # Get author from creator data
        creator_info = version_info.get("creator")
        if creator_info and isinstance(creator_info, dict):
            author = creator_info.get("username") or "Anonymous"
        else:
            author = "Anonymous"

        # Apply mapping if available
        base_model_mappings = settings_manager.get("base_model_path_mappings", {})
        mapped_base_model = base_model_mappings.get(base_model, base_model)

        model_info = version_info.get("model") or {}

        # Get model tags
        model_tags = model_info.get("tags", [])

        tag_resolution = settings_manager.resolve_tag_for_model(
            model_tags, model_type
        )
        first_tag = tag_resolution.value

        if not first_tag:
            first_tag = "no tags"  # Default if no tags available

        # Explicit canonicals may describe nested folders. Raw CivitAI and
        # unsorted-fallback values remain a single sanitized segment (#1119).
        if tag_resolution.is_priority:
            first_tag = sanitize_priority_tag_path(
                first_tag, max_length=MAX_PATH_TAG_LENGTH
            )
        else:
            first_tag = sanitize_folder_name(
                first_tag, max_length=MAX_PATH_TAG_LENGTH
            )

        # Format the template with available data
        formatted_path = path_template
        formatted_path = formatted_path.replace("{base_model}", mapped_base_model)
        formatted_path = formatted_path.replace("{first_tag}", first_tag)
        formatted_path = formatted_path.replace("{author}", author)
        formatted_path = formatted_path.replace(
            "{model_name}",
            sanitize_folder_name(
                model_info.get("name", ""), max_length=MAX_FOLDER_NAME_LENGTH
            ),
        )
        formatted_path = formatted_path.replace(
            "{version_name}",
            sanitize_folder_name(
                version_info.get("name", ""), max_length=MAX_FOLDER_NAME_LENGTH
            ),
        )

        if model_type == "embedding":
            formatted_path = formatted_path.replace(" ", "_")

        # Sanitize the resolved path to prevent path traversal:
        # - Strip leading slashes (prevents os.path.join from treating path as absolute)
        # - Collapse double slashes from empty placeholder substitutions
        # - Strip trailing slashes for cleanliness
        formatted_path = formatted_path.lstrip("/")
        while "//" in formatted_path:
            formatted_path = formatted_path.replace("//", "/")
        formatted_path = formatted_path.rstrip("/")

        return formatted_path

    @contextlib.asynccontextmanager
    async def _exclusive_target_slot(self, target_key: str):
        async with self._path_slot_guard:
            slot = self._path_slots.get(target_key)
            if slot is None:
                slot = _PathSlot()
                self._path_slots[target_key] = slot
            slot.refs += 1
        try:
            async with slot.lock:
                yield
        finally:
            async with self._path_slot_guard:
                slot.refs -= 1
                if slot.refs <= 0:
                    _ = self._path_slots.pop(target_key, None)

    def _target_slot_key(self, save_dir: str, metadata) -> str:
        return os.path.normcase(
            os.path.abspath(
                os.path.join(save_dir, os.path.basename(metadata.file_path))
            )
        )

    async def _execute_download(
        self,
        download_urls: List[str],
        save_dir: str,
        metadata,
        version_info: Dict[str, Any],
        relative_path: str,
        progress_callback=None,
        model_type: str = "lora",
        download_id: str | None = None,
        transfer_backend: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Execute the download serialized against other downloads targeting the same path."""
        target_key = self._target_slot_key(save_dir, metadata)
        async with self._exclusive_target_slot(target_key):
            return await self._execute_download_pipeline(
                download_urls=download_urls,
                save_dir=save_dir,
                metadata=metadata,
                version_info=version_info,
                relative_path=relative_path,
                progress_callback=progress_callback,
                model_type=model_type,
                download_id=download_id,
                transfer_backend=transfer_backend,
            )

    async def _execute_download_pipeline(
        self,
        download_urls: List[str],
        save_dir: str,
        metadata,
        version_info: Dict[str, Any],
        relative_path: str,
        progress_callback=None,
        model_type: str = "lora",
        download_id: str | None = None,
        transfer_backend: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Execute the actual download process including preview images and model files"""
        metadata_entries: List[Any] = []
        metadata_files_for_cleanup: List[str] = []
        extracted_paths: List[str] = []
        metadata_path = ""
        preview_targets: List[str] = []
        preview_path: str | None = None
        preview_nsfw_level = 0
        save_path: str | None = None
        transfer_backend = (transfer_backend or self._get_model_download_backend()).lower()
        try:
            resolved, save_path = await self._resolve_download_target_path(
                save_dir,
                metadata,
                transfer_backend=transfer_backend,
                download_id=download_id,
            )
            if not resolved:
                return {"success": False, "error": save_path}

            part_path = save_path + ".part"
            metadata_path = get_metadata_path(save_path)

            pause_control = self._pause_events.get(download_id) if download_id else None

            # Store file paths in active_downloads for potential cleanup
            if download_id and download_id in self._active_downloads:
                self._active_downloads[download_id]["file_path"] = save_path
                if transfer_backend == "python":
                    self._active_downloads[download_id]["part_path"] = part_path
                if transfer_backend == "aria2":
                    self._active_downloads[download_id]["aria2_control_path"] = (
                        f"{save_path}.aria2"
                    )

            # Download preview image if available
            images = version_info.get("images", [])
            if images:
                # Centralized preview mirrors may not exist yet (unlike the
                # model's own directory in alongside mode).
                os.makedirs(get_preview_dir(save_path), exist_ok=True)

                if progress_callback:
                    await progress_callback(
                        1
                    )  # 1% progress for starting preview download

                settings_manager = get_settings_manager()
                blur_mature_content = bool(
                    settings_manager.get("blur_mature_content", True)
                )
                mature_threshold = resolve_mature_threshold(
                    {"mature_blur_level": settings_manager.get("mature_blur_level", "R")}
                )
                selected_image, nsfw_level = select_preview_media(
                    images,
                    blur_mature_content=blur_mature_content,
                    mature_threshold=mature_threshold,
                )

                preview_url = cast(Optional[str], selected_image.get("url")) if selected_image else None
                media_type = (
                    cast(str, selected_image.get("type") or "").lower() if selected_image else ""
                )

                def _extension_from_url(url: str, fallback: str) -> str:
                    try:
                        parsed = urlparse(url)
                    except ValueError:
                        return fallback
                    ext = os.path.splitext(parsed.path)[1]
                    return ext or fallback

                preview_downloaded = False
                preview_path = None

                if preview_url:
                    downloader = await get_downloader()

                    if media_type == "video":
                        preview_ext = _extension_from_url(preview_url, ".mp4")
                        preview_path = get_preview_path(save_path, preview_ext)
                        rewritten_url, rewritten = rewrite_preview_url(
                            preview_url, media_type="video"
                        )
                        attempt_urls: List[str] = []
                        if rewritten and rewritten_url:
                            attempt_urls.append(rewritten_url)
                        if preview_url:
                            attempt_urls.append(preview_url)

                        seen_attempts = set()
                        for attempt in attempt_urls:
                            if not attempt or attempt in seen_attempts:
                                continue
                            seen_attempts.add(attempt)
                            success, _ = await downloader.download_file(
                                attempt, preview_path, use_auth=False
                            )
                            if success:
                                preview_path = reconcile_media_extension(preview_path)
                                preview_downloaded = True
                                break
                    else:
                        rewritten_url, rewritten = rewrite_preview_url(
                            preview_url, media_type="image"
                        )
                        if rewritten and rewritten_url:
                            # Civitai's optimized renditions are re-encoded
                            # (typically WebP) regardless of the URL's
                            # extension, so the saved extension must come from
                            # the actual bytes/headers.
                            (
                                success,
                                content,
                                headers,
                            ) = await downloader.download_to_memory(
                                rewritten_url, use_auth=False, return_headers=True
                            )
                            if success and isinstance(content, bytes):
                                preview_ext = detect_media_extension(
                                    content, headers, fallback_url=preview_url
                                )
                                if preview_ext in SUPPORTED_MEDIA_EXTENSIONS["images"]:
                                    preview_path = get_preview_path(save_path, preview_ext)
                                    with open(preview_path, "wb") as preview_file:
                                        preview_file.write(content)
                                    preview_downloaded = True

                        if not preview_downloaded:
                            temp_path: str | None = None
                            try:
                                with tempfile.NamedTemporaryFile(
                                    suffix=".png", delete=False
                                ) as temp_file:
                                    temp_path = temp_file.name

                                (
                                    success,
                                    content,
                                    _,
                                ) = await downloader.download_to_memory(
                                    preview_url, use_auth=False
                                )
                                if success:
                                    with open(temp_path, "wb") as temp_file_handle:
                                        temp_file_handle.write(
                                            content if isinstance(content, bytes) else content.encode("utf-8")
                                        )
                                    preview_path = get_preview_path(save_path, ".webp")

                                    optimized_data, _ = ExifUtils.optimize_image(
                                        image_data=temp_path,
                                        target_width=CARD_PREVIEW_WIDTH,
                                        format="webp",
                                        quality=85,
                                        preserve_metadata=False,
                                    )

                                    with open(preview_path, "wb") as preview_file:
                                        preview_file.write(optimized_data)

                                    preview_downloaded = True
                            finally:
                                if temp_path and os.path.exists(temp_path):
                                    try:
                                        os.unlink(temp_path)
                                    except Exception as e:
                                        logger.warning(
                                            f"Failed to delete temp file: {e}"
                                        )

                if preview_downloaded and preview_path:
                    preview_nsfw_level = nsfw_level
                    metadata.preview_url = preview_path.replace(os.sep, "/")
                    metadata.preview_nsfw_level = nsfw_level
                    if download_id and download_id in self._active_downloads:
                        self._active_downloads[download_id]["preview_path"] = preview_path

                if progress_callback:
                    await progress_callback(3)  # 3% progress after preview download

            # Download model file with progress tracking using the configured backend
            downloader = None
            if transfer_backend == "python":
                downloader = await get_downloader()
                if pause_control is not None:
                    pause_control.update_stall_timeout(downloader.stall_timeout)
            if pause_control is not None and pause_control.is_paused():
                if download_id and download_id in self._active_downloads:
                    self._active_downloads[download_id]["status"] = "paused"
                    self._active_downloads[download_id]["bytes_per_second"] = 0.0
                await pause_control.wait()
                if download_id and download_id in self._active_downloads:
                    self._active_downloads[download_id]["status"] = "downloading"
            last_error = None
            transfer_succeeded = False
            if not os.path.exists(f"{save_path}.aria2") and (
                await self._is_target_file_complete(save_path, metadata, download_id)
            ):
                logger.info(
                    "Target file already verified on disk, skipping download: %s",
                    save_path,
                )
                transfer_succeeded = True
            else:
                for download_url in download_urls:
                    download_url = normalize_civitai_download_url(download_url)
                    if download_url is None:
                        continue
                    use_auth = download_url.startswith(CIVITAI_DOWNLOAD_URL_PREFIXES)
                    if transfer_backend == "aria2" and download_id:
                        await self._persist_aria2_state(
                            download_id,
                            extra={
                                "status": self._active_downloads.get(
                                    download_id, {}
                                ).get("status", "downloading"),
                                "save_path": save_path,
                                "file_path": save_path,
                                "url": download_url,
                            },
                        )
                    success, result = await self._download_model_file(
                        download_url,
                        save_path,
                        backend=transfer_backend,
                        progress_callback=lambda progress, snapshot=None: (
                            self._handle_download_progress(
                                progress,
                                progress_callback,
                                snapshot,
                            )
                        ),
                        use_auth=use_auth,
                        download_id=download_id,
                        pause_control=pause_control,
                    )

                    if success:
                        transfer_succeeded = True
                        break

                    last_error = result
                    if transfer_backend == "aria2":
                        self._reconcile_failed_aria2_partial(save_path)
                    elif os.path.exists(save_path):
                        try:
                            os.remove(save_path)
                        except Exception as e:
                            logger.warning(
                                f"Failed to remove incomplete file {save_path}: {e}"
                            )

                if not transfer_succeeded and await self._is_target_file_complete(
                    save_path, metadata, download_id
                ):
                    # Another writer finished the file (e.g. an overlapping
                    # aria2 gid that removed the .aria2 control file when it
                    # completed), so this failure is a false negative.
                    logger.info(
                        "Transfer reported failure but target file is complete and verified: %s",
                        save_path,
                    )
                    transfer_succeeded = True

            if transfer_succeeded:
                # A complete file never needs an .aria2 control file; leaving a
                # stale one behind would make future attempts try to resume it.
                if transfer_backend == "aria2":
                    control_path = f"{save_path}.aria2"
                    if os.path.exists(control_path):
                        await self._delete_file_with_retries(control_path)
            else:
                # Clean up files on failure, but preserve .part file for resume
                cleanup_files = [metadata_path]
                preview_path_value = getattr(metadata, "preview_url", None)
                if preview_path_value and os.path.exists(preview_path_value):
                    cleanup_files.append(preview_path_value)

                for path in cleanup_files:
                    if path and os.path.exists(path):
                        try:
                            os.remove(path)
                        except Exception as e:
                            logger.warning(f"Failed to cleanup file {path}: {e}")

                # Keep resumable partial state for the matching backend.
                if transfer_backend == "python" and os.path.exists(part_path):
                    logger.info(f"Preserving partial download for resume: {part_path}")
                elif transfer_backend == "aria2" and os.path.exists(f"{save_path}.aria2"):
                    if download_id:
                        await self._persist_aria2_state(
                            download_id,
                            extra={
                                "status": "failed",
                                "save_path": save_path,
                                "file_path": save_path,
                            },
                        )

                return {
                    "success": False,
                    "error": last_error or "Failed to download file",
                }

            # 4. Handle archive extraction and prepare per-file metadata
            actual_file_paths = [save_path]
            # Workflow and wildcard downloads never extract archives: the zip IS
            # the artifact, kept byte-identical so its SHA256 stays the CivitAI
            # identity. Their scanners derive documents or key indexes instead.
            if model_type not in ("workflow", "wildcard") and zipfile.is_zipfile(save_path):
                supported_extensions = self._get_supported_extensions_for_type(
                    model_type
                )
                extracted_paths = await self._extract_model_files_from_archive(
                    save_path, supported_extensions
                )
                if not extracted_paths:
                    supported_text = ", ".join(sorted(supported_extensions))
                    return {
                        "success": False,
                        "error": f"Zip archive does not contain any supported model files ({supported_text})",
                    }
                actual_file_paths = extracted_paths
                # The archive entry's AutoV3 (if any) describes the zip itself,
                # not the extracted models; clear it so per-file header
                # resolution applies to every extracted model.
                metadata.autov3 = None
                try:
                    os.remove(save_path)
                except OSError as exc:
                    logger.warning(
                        f"Unable to delete temporary archive {save_path}: {exc}"
                    )
                if download_id and download_id in self._active_downloads:
                    self._active_downloads[download_id]["file_path"] = extracted_paths[
                        0
                    ]
                    self._active_downloads[download_id]["extracted_paths"] = (
                        extracted_paths
                    )

            metadata_entries = await self._build_metadata_entries(
                metadata, actual_file_paths
            )
            if preview_path:
                preview_targets = self._distribute_preview_to_entries(
                    preview_path, metadata_entries
                )
                for entry, target in zip(metadata_entries, preview_targets):
                    entry.preview_url = target.replace(os.sep, "/")
                    entry.preview_nsfw_level = preview_nsfw_level
                if (
                    download_id
                    and download_id in self._active_downloads
                    and preview_targets
                ):
                    self._active_downloads[download_id]["preview_path"] = (
                        preview_targets[0]
                    )

            scanner = None
            if model_type == "checkpoint":
                scanner = await self._get_checkpoint_scanner()
                logger.info(f"Updating checkpoint cache for {actual_file_paths[0]}")
            elif model_type == "lora":
                scanner = await self._get_lora_scanner()
                logger.info(f"Updating lora cache for {actual_file_paths[0]}")
            elif model_type == "embedding":
                scanner = await ServiceRegistry.get_embedding_scanner()
                logger.info(f"Updating embedding cache for {actual_file_paths[0]}")
            elif model_type == "other":
                scanner = await ServiceRegistry.get_other_scanner()
                logger.info(f"Updating other-model cache for {actual_file_paths[0]}")
            elif model_type == "wildcard":
                scanner = await ServiceRegistry.get_wildcard_scanner()
                logger.info(f"Updating wildcard cache for {actual_file_paths[0]}")
            elif model_type == "workflow":
                scanner = await ServiceRegistry.get_workflow_scanner()
                logger.info(f"Updating workflow cache for {actual_file_paths[0]}")

            adjust_cached_entry = (
                getattr(scanner, "adjust_cached_entry", None)
                if scanner is not None
                else None
            )

            downloaded_metadata: List[Dict[str, Any]] = []
            for index, entry in enumerate(metadata_entries):
                file_path_for_adjust = getattr(
                    entry, "file_path", actual_file_paths[index]
                )
                normalized_file_path = (
                    file_path_for_adjust.replace(os.sep, "/")
                    if isinstance(file_path_for_adjust, str)
                    else str(file_path_for_adjust)
                )

                if scanner is not None:
                    find_root = getattr(scanner, "_find_root_for_file", None)
                    adjust_root = None
                    if callable(find_root):
                        try:
                            adjust_root = find_root(normalized_file_path)
                        except TypeError:
                            adjust_root = None

                    adjust_metadata = getattr(scanner, "adjust_metadata", None)
                    if callable(adjust_metadata):
                        adjusted_entry = adjust_metadata(
                            entry, normalized_file_path, adjust_root
                        )
                        if adjusted_entry is not None:
                            entry = cast(Any, adjusted_entry)
                            metadata_entries[index] = entry

                metadata_file_path = get_metadata_path(entry.file_path)
                metadata_files_for_cleanup.append(metadata_file_path)

                await MetadataManager.save_metadata(entry.file_path, entry)

                metadata_dict = entry.to_dict()
                if callable(adjust_cached_entry):
                    metadata_dict = adjust_cached_entry(metadata_dict)

                if scanner is not None:
                    await scanner.add_model_to_cache(metadata_dict, relative_path)

                downloaded_metadata.append(metadata_dict)

            await self._apply_download_filename_template(
                scanner=scanner,
                model_type=model_type,
                downloaded_metadata=downloaded_metadata,
                download_id=download_id,
            )

            if transfer_backend == "aria2" and download_id:
                await self._aria2_state_store.remove(download_id)

            # Report 100% completion
            if progress_callback:
                await progress_callback(100)

            return {"success": True}

        except RateLimitError:
            # Structured 429 propagation must reach _download_with_semaphore
            # unmodified so the queue row is re-queued instead of failed.
            raise
        except Exception as e:
            logger.error(f"Error in _execute_download: {e}", exc_info=True)
            cleanup_targets = {
                path
                for path in [
                    save_path,
                    metadata_path,
                    *metadata_files_for_cleanup,
                    *extracted_paths,
                ]
                if path
            }
            preview_candidate = (
                metadata_entries[0].preview_url
                if metadata_entries
                else getattr(metadata, "preview_url", None)
            )
            if preview_candidate:
                cleanup_targets.add(preview_candidate)

            cleanup_targets.update(preview_targets)
            for path in cleanup_targets:
                if path and os.path.exists(path):
                    try:
                        os.remove(path)
                    except Exception as exc:
                        logger.warning(f"Failed to cleanup file {path}: {exc}")

            return {"success": False, "error": str(e)}

    async def _apply_download_filename_template(
        self,
        *,
        scanner,
        model_type: str,
        downloaded_metadata: List[Dict[str, Any]],
        download_id: Optional[str],
    ) -> None:
        """Rename freshly downloaded models according to the filename template.

        Best-effort post-download step: any failure (including name conflicts)
        is logged and skipped so a successful download is never turned into a
        failure by a rename problem.
        """
        try:
            if scanner is None or not downloaded_metadata:
                return

            template = get_settings_manager().get_download_filename_template(
                model_type
            )
            if not template:
                return

            lifecycle_service = ModelLifecycleService(
                scanner=scanner,
                metadata_manager=MetadataManager,
                metadata_loader=load_local_metadata,
                recipe_scanner_factory=ServiceRegistry.get_recipe_scanner,
            )

            for metadata_dict in downloaded_metadata:
                file_path = metadata_dict.get("file_path")
                if not isinstance(file_path, str) or not file_path:
                    continue

                new_stem = calculate_filename_for_model(
                    metadata_dict, model_type, target_dir=os.path.dirname(file_path)
                )
                if not new_stem:
                    # An empty stem here also covers "no viable name fits the
                    # path budget": keep the name already on disk.
                    continue

                current_stem = os.path.splitext(os.path.basename(file_path))[0]
                if new_stem == current_stem or os.path.normcase(
                    new_stem
                ) == os.path.normcase(current_stem):
                    continue

                try:
                    result = await lifecycle_service.rename_model(
                        file_path=file_path, new_file_name=new_stem
                    )
                except ValueError as exc:
                    logger.warning(
                        "Keeping original filename for %s: %s", file_path, exc
                    )
                    continue

                new_file_path = result.get("new_file_path")
                if download_id and isinstance(new_file_path, str):
                    info = self._active_downloads.get(download_id)
                    if info is None:
                        continue
                    if info.get("file_path") == file_path:
                        info["file_path"] = new_file_path
                    extracted = info.get("extracted_paths")
                    if isinstance(extracted, list):
                        info["extracted_paths"] = [
                            new_file_path if path == file_path else path
                            for path in extracted
                        ]
        except Exception as exc:  # Rename phase must never fail the download
            logger.warning(
                "Filename template rename failed for %s download: %s",
                model_type,
                exc,
                exc_info=True,
            )

    def _get_supported_extensions_for_type(self, model_type: str) -> Set[str]:
        if model_type in ("checkpoint", "other"):
            return {
                ".ckpt",
                ".pt",
                ".pt2",
                ".bin",
                ".pth",
                ".safetensors",
                ".pkl",
                ".sft",
                ".gguf",
            }
        if model_type == "embedding":
            return {
                ".ckpt",
                ".pt",
                ".pt2",
                ".bin",
                ".pth",
                ".safetensors",
                ".pkl",
                ".sft",
            }
        return {".safetensors"}

    async def _extract_model_files_from_archive(
        self,
        archive_path: str,
        allowed_extensions: Optional[Set[str]] = None,
    ) -> List[str]:
        if not zipfile.is_zipfile(archive_path):
            return []

        target_dir = os.path.dirname(archive_path)
        normalized_extensions = {
            ext.lower() for ext in allowed_extensions or {".safetensors"}
        }

        def _extract_sync() -> List[str]:
            extracted_files: List[str] = []
            with zipfile.ZipFile(archive_path, "r") as archive:
                for info in archive.infolist():
                    if info.is_dir():
                        continue
                    extension = os.path.splitext(info.filename)[1].lower()
                    if extension not in normalized_extensions:
                        continue
                    file_name = os.path.basename(info.filename)
                    if not file_name:
                        continue
                    # Archive member names come from the uploader uncapped;
                    # fit each to the destination budget like any other
                    # download target so the create cannot fail with
                    # ENAMETOOLONG (a CJK-heavy member name passes every
                    # character cap yet still overflows NAME_MAX in bytes).
                    member_stem, member_ext = os.path.splitext(file_name)
                    fitted_stem = fit_stem_to_path_budget(
                        target_dir, member_stem, member_ext
                    )
                    if not fitted_stem:
                        logger.warning(
                            "Skipping archive member whose name cannot fit the "
                            "destination path budget: %s",
                            file_name,
                        )
                        continue
                    dest_path = self._resolve_extracted_destination(
                        target_dir, fitted_stem + member_ext
                    )
                    with archive.open(info) as source, open(dest_path, "wb") as target:
                        shutil.copyfileobj(source, target)
                    extracted_files.append(dest_path)
            return extracted_files

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._archive_executor, _extract_sync)

    async def _build_metadata_entries(
        self, base_metadata, file_paths: List[str]
    ) -> List[Any]:
        if not file_paths:
            return []

        entries: List[Any] = []
        for index, file_path in enumerate(file_paths):
            entry = base_metadata if index == 0 else copy.deepcopy(base_metadata)
            # Update file paths without modifying size and modified timestamps
            # modified should remain as the download start time (import time)
            # size will be updated below to reflect actual downloaded file size
            entry.file_path = file_path.replace(os.sep, "/")
            entry.file_name = os.path.splitext(os.path.basename(file_path))[0]
            # Update size to actual downloaded file size
            entry.size = os.path.getsize(file_path)
            # Compute SHA256 locally when the API response didn't include it
            if not entry.sha256:
                sha256 = await calculate_sha256(file_path)
                if sha256:
                    entry.sha256 = sha256.lower()
            # AutoV3: the Civitai-reported value for the downloaded file (set
            # by from_civitai_info) takes precedence. Only the un-checked
            # state (None) triggers a header read; '' (checked-unavailable)
            # is never re-read, honoring the three-state contract so rows
            # marked at download time stay untouched by later passes.
            if entry.autov3 is None:
                autov3 = await asyncio.get_running_loop().run_in_executor(
                    None, calculate_autov3, file_path
                )
                entry.autov3 = (autov3 or "").lower()
            entries.append(entry)

        return entries

    def _resolve_extracted_destination(self, target_dir: str, filename: str) -> str:
        base_name, extension = os.path.splitext(filename)
        candidate = filename
        destination = os.path.join(target_dir, candidate)
        counter = 1

        while os.path.exists(destination):
            candidate = f"{base_name}-{counter}{extension}"
            destination = os.path.join(target_dir, candidate)
            counter += 1

        return destination

    def _distribute_preview_to_entries(
        self, preview_path: str, entries: List[Any]
    ) -> List[str]:
        if not preview_path or not entries:
            return []

        if not os.path.exists(preview_path):
            return []

        extension = os.path.splitext(preview_path)[1] or ".webp"

        targets = [
            get_preview_path(entry.file_path, extension) for entry in entries
        ]

        if not targets:
            return []

        first_target = targets[0]
        if preview_path != first_target:
            os.makedirs(os.path.dirname(first_target), exist_ok=True)
            os.replace(preview_path, first_target)
        source_path = first_target

        for target in targets[1:]:
            os.makedirs(os.path.dirname(target), exist_ok=True)
            shutil.copyfile(source_path, target)

        return targets

    async def _handle_download_progress(
        self,
        progress_update,
        progress_callback,
        snapshot=None,
    ):
        """Convert file download progress to overall progress."""

        if not progress_callback:
            return

        file_progress, original_snapshot = self._normalize_progress(
            progress_update, snapshot
        )
        overall_progress = 3 + (file_progress * 0.97)
        overall_progress = max(0.0, min(overall_progress, 100.0))
        rounded_progress = round(overall_progress)

        normalized_snapshot: Optional[DownloadProgress] = None
        if original_snapshot is not None:
            normalized_snapshot = DownloadProgress(
                percent_complete=overall_progress,
                bytes_downloaded=original_snapshot.bytes_downloaded,
                total_bytes=original_snapshot.total_bytes,
                bytes_per_second=original_snapshot.bytes_per_second,
                timestamp=original_snapshot.timestamp,
            )

        await self._dispatch_progress(
            progress_callback, normalized_snapshot, rounded_progress
        )

    def has_active_download(self, download_id: str) -> bool:
        """Return whether ``download_id`` still has a tracked worker task.

        Mirrors the activity check in :meth:`cancel_download` so callers can
        decide whether a cancel request has anything to stop before issuing it.
        """
        if download_id in self._download_tasks:
            return True
        download_info = self._active_downloads.get(download_id)
        return (
            isinstance(download_info, dict)
            and download_info.get("status") in ACTIVE_DOWNLOAD_STATUSES
        )

    async def cancel_download(self, download_id: str) -> Dict[str, Any]:
        """Cancel an active download by download_id

        Args:
            download_id: The unique identifier of the download task

        Returns:
            Dict: Status of the cancellation operation
        """
        logger.info("Cancel requested for download %s", download_id)
        await self._restore_persisted_downloads()

        if download_id not in self._download_tasks and download_id not in self._active_downloads:
            logger.info(
                "Cancel requested for download %s but no active task is tracked",
                download_id,
            )
            return {"success": False, "error": "Download task not found"}

        download_info = self._active_downloads.get(download_id)
        task = self._download_tasks.get(download_id)
        active_statuses = ACTIVE_DOWNLOAD_STATUSES
        if task is None and (
            not isinstance(download_info, dict)
            or download_info.get("status") not in active_statuses
        ):
            logger.info(
                "Cancel requested for download %s but its status is not active (%s)",
                download_id,
                download_info.get("status") if isinstance(download_info, dict) else "unknown",
            )
            return {"success": False, "error": "Download task not found"}

        should_cleanup_local_tracking = False
        try:
            backend = (
                self._active_downloads.get(download_id, {}).get("transfer_backend")
                or "python"
            )

            if backend == "aria2":
                try:
                    aria2_downloader = await get_aria2_downloader()
                    cancel_result = await aria2_downloader.cancel_download(download_id)
                    if (
                        not cancel_result.get("success")
                        and cancel_result.get("error") != "Download task not found"
                    ):
                        logger.warning(
                            "Cancel failed for download %s: aria2 cancel returned %s",
                            download_id,
                            cancel_result.get("error"),
                        )
                        return cancel_result
                    should_cleanup_local_tracking = True
                except Exception as exc:
                    logger.warning(
                        "Failed to cancel aria2 transfer for %s, continuing with local task cancellation: %s",
                        download_id,
                        exc,
                    )
                    should_cleanup_local_tracking = True
            else:
                should_cleanup_local_tracking = True

            logger.info(
                "Cancelling download %s (backend=%s, task=%s)",
                download_id,
                backend,
                "present" if task is not None else "absent",
            )

            if task is not None:
                task.cancel()

            pause_control = self._pause_events.get(download_id)
            if pause_control is not None:
                pause_control.resume()

            # Update status in active downloads
            if download_id in self._active_downloads:
                self._active_downloads[download_id]["status"] = "cancelling"
                self._active_downloads[download_id]["bytes_per_second"] = 0.0

            # Wait briefly for the task to acknowledge cancellation
            if task is not None:
                try:
                    await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
                except (asyncio.CancelledError, asyncio.TimeoutError):
                    pass

            # Clean up ALL files including .part when user cancels
            download_info = self._active_downloads.get(download_id)
            await self._cleanup_cancelled_download_files(download_id, download_info)
            return {"success": True, "message": "Download cancelled successfully"}
        except Exception as e:
            logger.error(f"Error cancelling download: {e}", exc_info=True)
            return {"success": False, "error": str(e)}
        finally:
            if should_cleanup_local_tracking:
                self._pause_events.pop(download_id, None)
                self._download_tasks.pop(download_id, None)
                await self._aria2_state_store.remove(download_id)

    async def skip_download(self, download_id: str) -> Dict[str, Any]:
        """Skip a download while preserving all partial files on disk.

        Removes all in-memory tracking (asyncio task, semaphore, active/pause
        state) but keeps partial files (.part / .aria2) on disk so that a
        subsequent download-model-get request for the same save path can
        auto-resume from the preserved partial download.

        Args:
            download_id: The unique identifier of the download task

        Returns:
            Dict: Status of the skip operation
        """
        await self._restore_persisted_downloads()

        if download_id not in self._download_tasks and download_id not in self._active_downloads:
            return {"success": False, "error": "Download task not found"}

        download_info = self._active_downloads.get(download_id)
        task = self._download_tasks.get(download_id)
        active_statuses = {"queued", "waiting", "downloading", "paused", "cancelling"}
        if task is None and (
            not isinstance(download_info, dict)
            or download_info.get("status") not in active_statuses
        ):
            return {"success": False, "error": "Download task not found"}

        backend = (
            self._active_downloads.get(download_id, {}).get("transfer_backend")
            or "python"
        )

        try:
            # For aria2: pause the transfer rather than force-removing it, so
            # the .aria2 control file stays on disk for future resume
            if backend == "aria2":
                try:
                    aria2_downloader = await get_aria2_downloader()
                    pause_result = await aria2_downloader.pause_download(download_id)
                    if not pause_result.get("success"):
                        logger.warning(
                            "Failed to pause aria2 transfer for %s during skip: %s",
                            download_id,
                            pause_result.get("error"),
                        )
                except Exception as exc:
                    logger.warning(
                        "Failed to pause aria2 transfer for %s during skip: %s",
                        download_id,
                        exc,
                    )

            # Cancel the asyncio task so the semaphore slot is released
            if task is not None:
                task.cancel()

            # Resume pause event so the task can exit cleanly
            pause_control = self._pause_events.get(download_id)
            if pause_control is not None:
                pause_control.resume()

            # Wait briefly for task to acknowledge cancellation
            if task is not None:
                try:
                    await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
                except (asyncio.CancelledError, asyncio.TimeoutError):
                    pass

            logger.info(f"Download skipped for task {download_id} (partial files preserved)")
            return {"success": True, "message": "Download skipped successfully"}
        except Exception as e:
            logger.error(f"Error skipping download: {e}", exc_info=True)
            return {"success": False, "error": str(e)}
        finally:
            # Clean up local in-memory tracking only - NO file deletion
            self._pause_events.pop(download_id, None)
            self._download_tasks.pop(download_id, None)
            if download_id in self._active_downloads:
                del self._active_downloads[download_id]
            # Preserve aria2 state store entry so the partial download
            # info survives restarts and can be resumed later

    async def discard_cleared_downloads(self, download_ids: Iterable[str]) -> int:
        """Stop in-memory tracking for downloads cleared from the queue.

        Cancels asyncio tasks, removes live aria2 transfers and drops the
        persisted aria2 state so cleared downloads cannot keep polling the
        daemon or be resurrected as ghost entries on the next restart.
        Partial files on disk are preserved; unlike ``cancel_download`` no
        files are deleted.

        Returns the number of downloads that had any in-memory or persisted
        tracking removed.
        """
        discarded = 0
        aria2_downloader = None

        for download_id in download_ids:
            task = self._download_tasks.get(download_id)
            info = self._active_downloads.get(download_id)
            persisted = await self._aria2_state_store.get(download_id)
            if task is None and info is None and persisted is None:
                continue

            discarded += 1

            if task is not None:
                task.cancel()

            pause_control = self._pause_events.pop(download_id, None)
            if pause_control is not None:
                pause_control.resume()

            if task is not None:
                try:
                    await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
                except (asyncio.CancelledError, asyncio.TimeoutError):
                    pass

            self._download_tasks.pop(download_id, None)
            self._active_downloads.pop(download_id, None)

            backend = (info or persisted or {}).get("transfer_backend") or "python"
            if backend == "aria2":
                if aria2_downloader is None:
                    aria2_downloader = await get_aria2_downloader()
                if await aria2_downloader.has_transfer(download_id):
                    try:
                        await aria2_downloader.cancel_download(download_id)
                    except Exception as exc:
                        logger.warning(
                            "Failed to remove aria2 transfer for cleared download %s: %s",
                            download_id,
                            exc,
                        )

            await self._aria2_state_store.remove(download_id)

        return discarded

    async def pause_download(self, download_id: str) -> Dict[str, Any]:
        """Pause an active download without losing progress."""

        await self._restore_persisted_downloads()

        if download_id not in self._download_tasks and download_id not in self._active_downloads:
            return {"success": False, "error": "Download task not found"}

        pause_control = self._pause_events.get(download_id)
        if pause_control is None:
            return {"success": False, "error": "Download task not found"}

        if pause_control.is_paused():
            return {"success": False, "error": "Download is already paused"}

        pause_control.pause()

        backend = (
            self._active_downloads.get(download_id, {}).get("transfer_backend")
            or "python"
        )
        if backend == "aria2":
            try:
                aria2_downloader = await get_aria2_downloader()
                if await aria2_downloader.has_transfer(download_id):
                    result = await aria2_downloader.pause_download(download_id)
                    if not result.get("success"):
                        pause_control.resume()
                        return result
            except Exception as exc:
                pause_control.resume()
                return {"success": False, "error": str(exc)}

            download_info = self._active_downloads.get(download_id)
            if download_info is not None:
                download_info["status"] = "paused"
                download_info["bytes_per_second"] = 0.0
                await self._persist_aria2_state(download_id)
            return {"success": True, "message": "Download paused successfully"}

        download_info = self._active_downloads.get(download_id)
        if download_info is not None:
            download_info["status"] = "paused"
            download_info["bytes_per_second"] = 0.0

        return {"success": True, "message": "Download paused successfully"}

    async def resume_download(self, download_id: str) -> Dict[str, Any]:
        """Resume a previously paused download."""

        await self._restore_persisted_downloads()

        pause_control = self._pause_events.get(download_id)
        if pause_control is None:
            persisted = await self._aria2_state_store.get(download_id)
            if not persisted or persisted.get("transfer_backend") != "aria2":
                return {"success": False, "error": "Download task not found"}

            save_path = persisted.get("save_path") or persisted.get("file_path")
            pause_control = DownloadStreamControl()
            pause_control.pause()
            self._pause_events[download_id] = pause_control
            self._active_downloads[download_id] = self._build_restored_download_info(
                persisted,
                os.path.abspath(cast(str, save_path)),
            )

        if pause_control.is_set():
            return {"success": False, "error": "Download is not paused"}

        download_info = self._active_downloads.get(download_id)
        backend = (
            self._active_downloads.get(download_id, {}).get("transfer_backend")
            or "python"
        )
        if backend == "aria2":
            try:
                persisted = None
                if download_id not in self._download_tasks:
                    persisted = await self._aria2_state_store.get(download_id)
                aria2_downloader = await get_aria2_downloader()
                if await aria2_downloader.has_transfer(download_id):
                    result = await aria2_downloader.resume_download(download_id)
                    if not result.get("success"):
                        return result
                if download_id not in self._download_tasks and persisted:
                    resume_context = persisted.get("resume_context")
                    if isinstance(resume_context, dict):
                        self._start_background_download_task(
                            download_id,
                            self._resume_restored_aria2_download(
                                download_id,
                                dict(persisted),
                            ),
                        )
                    else:
                        self._start_background_download_task(
                            download_id,
                            self._download_with_semaphore(
                                download_id,
                                persisted.get("model_id"),
                                persisted.get("model_version_id"),
                                persisted.get("save_dir"),
                                persisted.get("relative_path", ""),
                                None,
                                bool(persisted.get("use_default_paths", False)),
                                persisted.get("source"),
                                persisted.get("file_params"),
                                bool(persisted.get("use_save_dir_as_root", False)),
                            ),
                        )
            except Exception as exc:
                return {"success": False, "error": str(exc)}

            pause_control.resume()

            if download_info is not None:
                if download_info.get("status") == "paused":
                    download_info["status"] = "downloading"
                download_info.setdefault("bytes_per_second", 0.0)
                await self._persist_aria2_state(download_id)
            return {"success": True, "message": "Download resumed successfully"}

        force_reconnect = False
        if pause_control is not None:
            elapsed = pause_control.time_since_last_progress()
            threshold = max(30.0, pause_control.stall_timeout / 2.0)
            if elapsed is not None and elapsed >= threshold:
                force_reconnect = True
                logger.info(
                    "Forcing reconnect for download %s after %.1f seconds without progress",
                    download_id,
                    elapsed,
                )

        pause_control.resume(force_reconnect=force_reconnect)

        if download_info is not None:
            if download_info.get("status") == "paused":
                download_info["status"] = "downloading"
            download_info.setdefault("bytes_per_second", 0.0)

        return {"success": True, "message": "Download resumed successfully"}

    @staticmethod
    def _coerce_progress_value(progress) -> float:
        try:
            return float(progress)
        except (TypeError, ValueError):
            return 0.0

    @classmethod
    def _normalize_progress(
        cls,
        progress,
        snapshot: Optional[DownloadProgress] = None,
    ) -> Tuple[float, Optional[DownloadProgress]]:
        if isinstance(progress, DownloadProgress):
            return progress.percent_complete, progress

        if isinstance(snapshot, DownloadProgress):
            return snapshot.percent_complete, snapshot

        if isinstance(progress, dict):
            if "percent_complete" in progress:
                return cls._coerce_progress_value(
                    progress["percent_complete"]
                ), snapshot
            if "progress" in progress:
                return cls._coerce_progress_value(progress["progress"]), snapshot

        return cls._coerce_progress_value(progress), None

    async def _dispatch_progress(
        self,
        callback,
        snapshot: Optional[DownloadProgress],
        progress_value: float,
    ) -> None:
        try:
            if snapshot is not None:
                result = callback(snapshot, snapshot)
            else:
                result = callback(progress_value)
        except TypeError:
            result = callback(progress_value)

        if inspect.isawaitable(result):
            await result
        elif asyncio.iscoroutine(result):
            await result

    async def get_active_downloads(self) -> Dict[str, Any]:
        """Get information about all active downloads

        Returns:
            Dict: List of active downloads and their status
        """
        await self._restore_persisted_downloads()
        return {
            "downloads": [
                {
                    "download_id": task_id,
                    "model_id": info.get("model_id"),
                    "model_version_id": info.get("model_version_id"),
                    "progress": info.get("progress", 0),
                    "status": info.get("status", "unknown"),
                    "error": info.get("error", None),
                    "bytes_downloaded": info.get("bytes_downloaded", 0),
                    "total_bytes": info.get("total_bytes"),
                    "bytes_per_second": info.get("bytes_per_second", 0.0),
                }
                for task_id, info in self._active_downloads.items()
            ]
        }
