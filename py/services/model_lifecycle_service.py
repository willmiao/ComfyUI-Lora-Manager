"""Service routines for model lifecycle mutations."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Awaitable, Callable, Dict, Iterable, List, Mapping, Optional, TYPE_CHECKING, cast

from ..services.service_registry import ServiceRegistry
from ..services.pending_delete_service import get_pending_delete_service
from ..utils.constants import PREVIEW_EXTENSIONS
from ..utils.example_images_paths import get_model_folder
from ..utils.file_utils import _calculate_sha256_sync
from ..utils.legacy_checkpoint import is_legacy_checkpoint, legacy_format_warning_active
from ..utils.legacy_checkpoint_converter import (
    LEGACY_BACKUP_SUFFIX,
    ConversionResult,
    LegacyCheckpointError,
    convert_legacy_checkpoint,
)
from ..utils.metadata_manager import MetadataManager
from ..utils.models import QUANTIZATION_SOURCE_MANUAL, resolve_quantization
from ..utils.sidecar_paths import (
    get_metadata_path,
    get_preview_dir,
    get_preview_path,
    get_sidecar_base_name,
    get_sidecar_dir,
)
from ..utils.workflow_extraction import (
    WORKFLOW_DOCUMENT_SUFFIX,
    get_workflow_document_path,
)

logger = logging.getLogger(__name__)

if TYPE_CHECKING:
    from ..services.model_update_service import ModelUpdateService


async def load_local_metadata(metadata_path: str) -> Dict[str, Any]:
    """Load a metadata sidecar JSON, returning an empty dict when missing.

    Thin equivalent of ``MetadataSyncService.load_local_metadata`` for callers
    (download manager, use cases) that do not hold a sync-service instance.
    """

    if not os.path.exists(metadata_path):
        return {}

    try:
        with open(metadata_path, "r", encoding="utf-8") as handle:
            payload = json.load(handle)
    except Exception as exc:
        logger.warning("Failed to load metadata from %s: %s", metadata_path, exc)
        return {}

    return payload if isinstance(payload, dict) else {}


async def delete_model_artifacts(
    target_dir: str, file_name: str, main_extension: str | None = None
) -> List[str]:
    """Delete the primary model artefacts within ``target_dir``.

    Sidecars and previews are taken from the model's sidecar directory — the
    model's own directory in alongside mode, the centralized mirror otherwise.
    """

    main_extension = ".safetensors" if main_extension is None else main_extension
    main_file = f"{file_name}{main_extension}" if main_extension else file_name
    model_path = os.path.join(target_dir, main_file)
    sidecar_dir = get_sidecar_dir(model_path)
    patterns = [os.path.basename(get_metadata_path(model_path))]
    patterns.append(os.path.basename(get_workflow_document_path(model_path)))
    for ext in PREVIEW_EXTENSIONS:
        patterns.append(os.path.basename(get_preview_path(model_path, ext)))

    deleted: List[str] = []
    main_path = model_path.replace(os.sep, "/")
    deleted_paths: set[str] = set()

    if os.path.exists(main_path):
        os.remove(main_path)
        deleted.append(main_path)
        deleted_paths.add(os.path.normcase(os.path.abspath(main_path)))
    else:
        logger.warning("Model file not found: %s", main_file)

    for pattern in patterns:
        path = os.path.join(sidecar_dir, pattern)
        # The model file can double as its own preview (workflow image
        # artifacts); never delete the same path twice.
        if os.path.normcase(os.path.abspath(path)) in deleted_paths:
            continue
        if os.path.exists(path):
            try:
                os.remove(path)
                deleted.append(pattern)
            except Exception as exc:  # pragma: no cover - defensive path
                logger.warning("Failed to delete %s: %s", pattern, exc)

    return deleted


def _require_path_in_library_roots(file_path: str, scanner, *, label: str = "path") -> None:
    """Raise ``ValueError`` if *file_path* is not inside a configured model root.

    Uses ``os.path.abspath()`` (NOT ``realpath``) to resolve ``..`` and ``.``
    while preserving symlinks — this keeps the check in business-path space.
    Raises when the scanner cannot provide any configured roots: an empty
    allowlist must never make every path valid.
    """

    roots = None
    if hasattr(scanner, "get_model_roots"):
        try:
            roots = scanner.get_model_roots()
        except NotImplementedError:
            roots = None
    if not roots:
        raise ValueError(
            f"{label} '{file_path}' cannot be validated because no model library directories are configured"
        )

    resolved = os.path.normcase(os.path.abspath(os.path.normpath(file_path)))

    for root in roots:
        root_resolved = os.path.normcase(os.path.abspath(os.path.normpath(root)))
        try:
            if os.path.commonpath((resolved, root_resolved)) == root_resolved:
                return
        except ValueError:
            continue

    raise ValueError(
        f"{label} '{file_path}' is outside configured library directories"
    )


class BulkRenameContext:
    """Per-session state threaded through ``rename_model`` calls of a bulk rename.

    Holds the lazily built recipe hash index so a bulk rename loop pays the
    O(recipes) index build at most once (on the first recipe-touching rename)
    instead of rescanning every recipe per renamed file. Also tracks whether
    any recipe was re-pointed so the session finalizes recipe maintenance only
    when needed.
    """

    def __init__(self, recipe_scanner: Any) -> None:
        self._recipe_scanner = recipe_scanner
        self._recipe_hash_index: Optional[Dict[str, List[Dict[str, Any]]]] = None
        self.recipes_touched = False

    @property
    def recipe_scanner(self) -> Any:
        return self._recipe_scanner

    async def get_recipe_hash_index(self) -> Optional[Dict[str, List[Dict[str, Any]]]]:
        """Return the lora-hash → recipes index, building it on first use."""
        if self._recipe_scanner is None:
            return None
        if self._recipe_hash_index is None:
            self._recipe_hash_index = (
                await self._recipe_scanner.build_lora_hash_index()
            )
        return self._recipe_hash_index


class ModelLifecycleService:
    """Co-ordinate destructive and mutating model operations."""

    def __init__(
        self,
        *,
        scanner,
        metadata_manager,
        metadata_loader: Callable[[str], Awaitable[Dict[str, object]]],
        recipe_scanner_factory: Callable[[], Awaitable[Any]] | None = None,
        update_service: Optional["ModelUpdateService"] = None,
    ) -> None:
        self._scanner = scanner
        self._metadata_manager = metadata_manager
        self._metadata_loader = metadata_loader
        self._recipe_scanner_factory = (
            recipe_scanner_factory or ServiceRegistry.get_recipe_scanner
        )
        self._update_service = update_service
        self._update_sync_tasks: set[asyncio.Task[Any]] = set()
        self._update_sync_lock = asyncio.Lock()
        self._conversion_lock = asyncio.Lock()

    async def delete_model(self, file_path: str) -> Dict[str, object]:
        """Delete a model file and associated artefacts."""

        if not file_path:
            raise ValueError("Model path is required")

        _require_path_in_library_roots(file_path, self._scanner, label="File path")

        cache = await self._scanner.get_cached_data()

        cached_entry = None
        if cache and hasattr(cache, "raw_data"):
            cached_entry = next(
                (item for item in cache.raw_data if item.get("file_path") == file_path),
                None,
            )

        metadata_payload = {}
        try:
            metadata_payload = await self._metadata_manager.load_metadata_payload(file_path)
        except Exception as exc:  # pragma: no cover - defensive guard
            logger.debug("Failed to load metadata payload for %s: %s", file_path, exc)

        model_id = (
            self._extract_model_id_from_payload(metadata_payload)
            or self._extract_model_id_from_payload(cached_entry)
        )

        target_dir = os.path.dirname(file_path)
        base_name = os.path.basename(file_path)
        file_name, main_extension = os.path.splitext(base_name)

        # Stage the delete into the pending-delete service when undo is
        # enabled; a successful stage renames the artifacts away, otherwise
        # fall back to the direct hard delete.
        pending_delete_service = await get_pending_delete_service()
        batch_id = await pending_delete_service.stage_model_delete(
            scanner=self._scanner,
            target_dir=target_dir,
            file_name=file_name,
            main_extension=main_extension,
            original_file_path=file_path,
            cached_entry=cached_entry,
        )
        deleted_files: List[str] = []
        if batch_id is None:
            deleted_files = await delete_model_artifacts(
                target_dir, file_name, main_extension=main_extension
            )

        if cache:
            cache.raw_data = [
                item for item in cache.raw_data if item.get("file_path") != file_path
            ]
            await cache.resort()
            bump_cache_version = getattr(self._scanner, "bump_cache_version", None)
            if callable(bump_cache_version):
                bump_cache_version()

        if hasattr(self._scanner, "_hash_index") and self._scanner._hash_index:
            self._scanner._hash_index.remove_by_path(file_path)

        persist_deleted_models = getattr(self._scanner, "_persist_deleted_models", None)
        if callable(persist_deleted_models):
            await cast(
                Callable[[List[str]], Awaitable[Any]], persist_deleted_models
            )([file_path])
        else:
            persist_current_cache = getattr(self._scanner, "_persist_current_cache", None)
            if callable(persist_current_cache):
                await cast(Callable[[], Awaitable[Any]], persist_current_cache)()

        tags_count = getattr(self._scanner, "_tags_count", None)
        if isinstance(tags_count, dict) and cached_entry:
            for tag in cached_entry.get("tags", []):
                if tag in tags_count:
                    tags_count[tag] = max(0, tags_count[tag] - 1)
                    if tags_count[tag] == 0:
                        del tags_count[tag]

        self._schedule_update_sync(model_id)

        return {
            "success": True,
            "deleted_files": deleted_files,
            "batch_id": batch_id,
        }

    @staticmethod
    def _extract_model_id_from_payload(payload: Any) -> Optional[int]:
        if not isinstance(payload, Mapping):
            return None
        civitai = payload.get("civitai")
        if isinstance(civitai, Mapping):
            candidate = civitai.get("modelId") or civitai.get("model_id")
            if candidate is None:
                model_section = civitai.get("model")
                if isinstance(model_section, Mapping):
                    candidate = model_section.get("id")
            normalized = ModelLifecycleService._coerce_int(candidate)
            if normalized is not None:
                return normalized
        fallback = payload.get("model_id") or payload.get("civitai_model_id")
        return ModelLifecycleService._coerce_int(fallback)

    @staticmethod
    def _coerce_int(value: Any) -> Optional[int]:
        try:
            return int(value)
        except (TypeError, ValueError):
            return None

    async def _sync_update_for_model(self, model_id: Optional[int]) -> None:
        """Serialize cache reads and writes so older syncs cannot win a race."""
        if self._update_service is None or model_id is None:
            return
        async with self._update_sync_lock:
            await self._sync_update_for_model_now(model_id)

    async def _sync_update_for_model_now(self, model_id: Optional[int]) -> None:
        if self._update_service is None or model_id is None:
            return

        try:
            versions = await self._scanner.get_model_versions_by_id(model_id)
        except Exception as exc:  # pragma: no cover - defensive log
            logger.debug(
                "Failed to collect local versions for model %s: %s", model_id, exc
            )
            # A transient cache read failure must not be persisted as "no local
            # versions remain". A later delete or update scan can retry safely.
            return

        version_ids = set()
        for version in versions or []:
            candidate = (
                version.get("versionId")
                or version.get("id")
                or version.get("version_id")
            )
            normalized = ModelLifecycleService._coerce_int(candidate)
            if normalized is not None:
                version_ids.add(normalized)

        try:
            await self._update_service.update_in_library_versions(
                self._scanner.model_type,
                model_id,
                sorted(version_ids),
            )
        except Exception as exc:  # pragma: no cover - defensive log
            logger.debug(
                "Failed to sync update record for model %s: %s", model_id, exc
            )

    def _schedule_update_sync(self, model_id: Optional[int]) -> None:
        """Sync update metadata without holding up the delete response."""
        self._schedule_update_syncs([model_id])

    def _schedule_update_syncs(self, model_ids: Iterable[Optional[int]]) -> None:
        """Run one tracked worker per delete operation, not one per model."""
        if self._update_service is None:
            return
        normalized_ids = sorted({model_id for model_id in model_ids if model_id is not None})
        if not normalized_ids:
            return
        task = asyncio.create_task(self._sync_updates_for_models(normalized_ids))
        self._update_sync_tasks.add(task)
        task.add_done_callback(self._update_sync_done)

    async def _sync_updates_for_models(self, model_ids: Iterable[int]) -> None:
        for model_id in model_ids:
            await self._sync_update_for_model(model_id)

    def _update_sync_done(self, task: asyncio.Task[Any]) -> None:
        self._update_sync_tasks.discard(task)
        if task.cancelled():
            return
        exc = task.exception()
        if exc is not None:  # pragma: no cover - defensive guard
            logger.warning("Background model update sync failed: %s", exc)

    async def _wait_for_update_sync_tasks(self) -> None:
        """Finish outstanding update syncs."""
        tasks = list(self._update_sync_tasks)
        if tasks:
            await asyncio.gather(*tasks)

    async def exclude_model(self, file_path: str) -> Dict[str, object]:
        """Mark a model as excluded and prune cache references."""

        if not file_path:
            raise ValueError("Model path is required")

        _require_path_in_library_roots(file_path, self._scanner, label="File path")

        metadata_path = get_metadata_path(file_path)
        metadata = await self._metadata_loader(metadata_path)
        metadata["exclude"] = True

        await self._metadata_manager.save_metadata(file_path, metadata)

        cache = await self._scanner.get_cached_data()
        model_to_remove = next(
            (item for item in cache.raw_data if item["file_path"] == file_path),
            None,
        )

        if model_to_remove:
            for tag in model_to_remove.get("tags", []):
                if tag in getattr(self._scanner, "_tags_count", {}):
                    self._scanner._tags_count[tag] = max(
                        0, self._scanner._tags_count[tag] - 1
                    )
                    if self._scanner._tags_count[tag] == 0:
                        del self._scanner._tags_count[tag]

            if hasattr(self._scanner, "_hash_index") and self._scanner._hash_index:
                self._scanner._hash_index.remove_by_path(file_path)

            cache.raw_data = [
                item for item in cache.raw_data if item["file_path"] != file_path
            ]
            await cache.resort()
            bump_cache_version = getattr(self._scanner, "bump_cache_version", None)
            if callable(bump_cache_version):
                bump_cache_version()

        excluded = getattr(self._scanner, "_excluded_models", None)
        if isinstance(excluded, list):
            if file_path not in excluded:
                excluded.append(file_path)

        persist_current_cache = getattr(self._scanner, "_persist_current_cache", None)
        if callable(persist_current_cache):
            await cast(Awaitable[Any], persist_current_cache())

        message = f"Model {os.path.basename(file_path)} excluded"
        return {"success": True, "message": message}

    async def unexclude_model(self, file_path: str) -> Dict[str, object]:
        """Restore a previously excluded model to the active cache."""

        if not file_path:
            raise ValueError("Model path is required")

        _require_path_in_library_roots(file_path, self._scanner, label="File path")

        if not os.path.exists(file_path):
            raise ValueError("Model file does not exist")

        metadata_path = get_metadata_path(file_path)
        metadata_payload = await self._metadata_loader(metadata_path)
        metadata_payload["exclude"] = False

        await self._metadata_manager.save_metadata(file_path, metadata_payload)

        metadata, should_skip = await MetadataManager.load_metadata(
            file_path,
            self._scanner.model_class,
        )
        if should_skip:
            metadata = None
        if metadata is None:
            metadata = metadata_payload

        excluded = getattr(self._scanner, "_excluded_models", None)
        if isinstance(excluded, list):
            self._scanner._excluded_models = [
                path for path in excluded if path != file_path
            ]

        await self._scanner.update_single_model_cache(
            file_path,
            file_path,
            metadata,
        )

        message = f"Model {os.path.basename(file_path)} restored"
        return {"success": True, "message": message}

    async def bulk_delete_models(self, file_paths: Iterable[str]) -> Dict[str, object]:
        """Delete a collection of models via the scanner bulk operation."""

        file_paths = list(file_paths)
        if not file_paths:
            raise ValueError("No file paths provided for deletion")

        for path in file_paths:
            _require_path_in_library_roots(path, self._scanner, label="File path")

        selected_paths = set(file_paths)
        model_ids_by_path: Dict[str, int] = {}
        get_cached_data = getattr(self._scanner, "get_cached_data", None)
        if callable(get_cached_data):
            cache = await get_cached_data()
            if cache and hasattr(cache, "raw_data"):
                for item in cache.raw_data:
                    path = item.get("file_path")
                    if path not in selected_paths:
                        continue
                    model_id = self._extract_model_id_from_payload(item)
                    if model_id is not None:
                        model_ids_by_path[path] = model_id

        result = await self._scanner.bulk_delete_models(file_paths)
        results = result.get("results", []) if isinstance(result, Mapping) else []
        model_ids = {
            model_ids_by_path[entry.get("file_path")]
            for entry in results
            if isinstance(entry, Mapping)
            and entry.get("success")
            and entry.get("file_path") in model_ids_by_path
        }
        self._schedule_update_syncs(model_ids)
        return result

    @asynccontextmanager
    async def bulk_rename_session(self) -> AsyncIterator[BulkRenameContext]:
        """Context for bulk rename loops (filename-template "Apply to Library").

        While active, the per-file ``update_single_model_cache`` resort/persist
        chain and the per-file recipe folder-metadata refresh/resort are
        deferred; both run exactly once when the outermost session exits — see
        ``ModelScanner.defer_cache_persist`` and
        ``RecipeScanner.finalize_bulk_filename_updates``. The finalize steps run
        even on cancellation or mid-loop errors, because files are already
        renamed on disk and the caches must not be left diverging.

        Yields a :class:`BulkRenameContext` to pass as ``bulk_context`` into
        each ``rename_model`` call of the loop.
        """
        recipe_scanner = await self._recipe_scanner_factory()
        context = BulkRenameContext(recipe_scanner)
        async with self._scanner.defer_cache_persist():
            try:
                yield context
            finally:
                if recipe_scanner is not None and context.recipes_touched:
                    try:
                        await recipe_scanner.finalize_bulk_filename_updates()
                    except Exception as exc:  # pragma: no cover - defensive logging
                        logger.error(
                            "Error finalizing bulk recipe updates: %s", exc
                        )

    async def rename_model(
        self, *, file_path: str, new_file_name: str, bulk_context: Optional[BulkRenameContext] = None
    ) -> Dict[str, object]:
        """Rename a model and its companion artefacts.

        When ``bulk_context`` is given (bulk rename loop), the recipe
        re-pointing uses the session's prebuilt hash index and defers recipe
        maintenance to the session finalize; the scanner cache persist is
        likewise deferred by the surrounding ``bulk_rename_session``.
        """

        if not file_path or not new_file_name:
            raise ValueError("File path and new file name are required")

        _require_path_in_library_roots(file_path, self._scanner, label="File path")

        invalid_chars = {"/", "\\", ":", "*", "?", '"', "<", ">", "|"}
        if any(char in new_file_name for char in invalid_chars):
            raise ValueError("Invalid characters in file name")

        target_dir = os.path.dirname(file_path)
        base_name = os.path.basename(file_path)
        old_file_name, old_extension = os.path.splitext(base_name)
        if not old_extension:
            old_extension = ".safetensors"
        new_file_path = os.path.join(
            target_dir, f"{new_file_name}{old_extension}"
        ).replace(os.sep, "/")

        if os.path.exists(new_file_path):
            raise ValueError("A file with this name already exists")

        metadata_filename = os.path.basename(get_metadata_path(file_path))
        # Sidecars/previews live in the sidecar dir (the model's own dir in
        # alongside mode, the centralized mirror otherwise); the model file
        # itself always stays in target_dir.
        sidecar_dir = get_sidecar_dir(file_path)
        patterns: List[tuple[str, str]] = [
            (target_dir, f"{old_file_name}{old_extension}"),
            (sidecar_dir, metadata_filename),
            (sidecar_dir, f"{metadata_filename}.bak"),
            (
                sidecar_dir,
                os.path.basename(get_workflow_document_path(file_path)),
            ),
        ]
        for ext in PREVIEW_EXTENSIONS:
            patterns.append(
                (sidecar_dir, os.path.basename(get_preview_path(file_path, ext)))
            )

        existing_files: List[tuple[str, str]] = []
        seen_paths: set[str] = set()
        for pattern_dir, pattern in patterns:
            path = os.path.join(pattern_dir, pattern)
            # Companion patterns may overlap the main artifact; rename each path once.
            dedupe_key = os.path.normcase(os.path.abspath(path))
            if dedupe_key in seen_paths:
                continue
            if os.path.exists(path):
                seen_paths.add(dedupe_key)
                existing_files.append((path, pattern))

        metadata_path = get_metadata_path(file_path)
        metadata: Optional[Dict[str, object]] = None
        hash_value: Optional[str] = None

        if os.path.exists(metadata_path):
            metadata = await self._metadata_loader(metadata_path)
            raw_hash = metadata.get("sha256") if isinstance(metadata, dict) else None
            hash_value = raw_hash if isinstance(raw_hash, str) else None

        new_preview: Optional[str] = None

        renamed_files, new_metadata_path = await asyncio.to_thread(
            self._rename_companion_files,
            existing_files,
            new_file_name,
            get_sidecar_base_name(file_path),
            get_sidecar_base_name(new_file_path),
        )

        if metadata and new_metadata_path:
            metadata["file_name"] = new_file_name
            metadata["file_path"] = new_file_path
            # Preserve the pre-rename stem so the original download filename
            # stays recoverable after template-driven renames.
            metadata.setdefault("original_file_name", old_file_name)

            if metadata.get("preview_url"):
                old_preview = str(metadata["preview_url"])
                ext = self._get_multipart_ext(old_preview)
                renamed_preview = get_preview_path(new_file_path, ext).replace(
                    os.sep, "/"
                )
                if os.path.exists(renamed_preview) or not os.path.exists(old_preview):
                    new_preview = renamed_preview
                else:
                    new_preview = old_preview
                metadata["preview_url"] = new_preview

            await self._metadata_manager.save_metadata(new_file_path, metadata)

        if metadata:
            await self._scanner.update_single_model_cache(
                file_path, new_file_path, metadata
            )

            if hash_value and getattr(self._scanner, "model_type", "") == "lora":
                if bulk_context is not None:
                    recipe_scanner = bulk_context.recipe_scanner
                    hash_index = await bulk_context.get_recipe_hash_index()
                    defer_maintenance = True
                else:
                    recipe_scanner = await self._recipe_scanner_factory()
                    hash_index = None
                    defer_maintenance = False
                if recipe_scanner:
                    try:
                        display_name = ""
                        if isinstance(metadata, dict):
                            raw_model_name = metadata.get("model_name")
                            if isinstance(raw_model_name, str) and raw_model_name.strip():
                                display_name = raw_model_name.strip()
                        if not display_name:
                            display_name = new_file_name
                        file_count, cache_count = (
                            await recipe_scanner.update_lora_filename_by_hash(
                                hash_value,
                                new_file_name,
                                hash_index=hash_index,
                                defer_maintenance=defer_maintenance,
                                display_name=display_name,
                            )
                        )
                        if bulk_context is not None and (file_count or cache_count):
                            bulk_context.recipes_touched = True
                    except Exception as exc:  # pragma: no cover - defensive logging
                        logger.error(
                            "Error updating recipe references for %s: %s",
                            file_path,
                            exc,
                        )

        return {
            "success": True,
            "new_file_path": new_file_path,
            "new_preview_path": new_preview,
            "renamed_files": renamed_files,
            "reload_required": False,
        }

    async def convert_legacy_model(self, file_path: str) -> Dict[str, object]:
        """Convert a pre-1.6 torch checkpoint to safetensors next to the original.

        The original is kept with a ``.legacy`` suffix. Sidecar and previews
        are named after the extension-less stem, so they carry over as they
        are. Conversion changes the file hash; the original one is stored as
        ``source_sha256`` because that is what CivitAI and OpenModelDB index.
        """

        if not isinstance(file_path, str) or not file_path:
            raise ValueError("File path is required")

        if not legacy_format_warning_active():
            raise LegacyCheckpointError(
                "Conversion is only needed in ComfyUI with PyTorch 2.16 or newer"
            )

        _require_path_in_library_roots(file_path, self._scanner, label="File path")

        # Serialized: conversions are disk-bound, and a double click must not
        # convert the same file twice.
        async with self._conversion_lock:
            return await self._convert_legacy_model_locked(file_path)

    async def _convert_legacy_model_locked(self, file_path: str) -> Dict[str, object]:
        if not os.path.isfile(file_path):
            raise ValueError("Model file not found")
        if not await asyncio.to_thread(is_legacy_checkpoint, file_path):
            raise LegacyCheckpointError("This model is not in the legacy PyTorch format")

        new_file_path = (os.path.splitext(file_path)[0] + ".safetensors").replace(
            os.sep, "/"
        )
        backup_path = file_path + LEGACY_BACKUP_SUFFIX
        for path in (new_file_path, backup_path):
            if os.path.lexists(path):
                raise LegacyCheckpointError(
                    f"A file named {os.path.basename(path)} already exists"
                )

        metadata: Dict[str, Any] = dict(
            await self._metadata_manager.load_metadata_payload(file_path) or {}
        )
        if not metadata:
            cache = await self._scanner.get_cached_data()
            metadata = dict(
                next(
                    (item for item in cache.raw_data if item.get("file_path") == file_path),
                    {},
                )
            )
        metadata.pop("folder", None)

        # One uninterrupted unit in a worker thread: it finishes or rolls back on
        # its own, whatever happens to this request. Not a task, because loop
        # shutdown cancels every task and would leave the thread unattended.
        worker = asyncio.get_running_loop().run_in_executor(
            None,
            self._convert_model_files,
            file_path,
            new_file_path,
            backup_path,
            metadata,
        )
        cancelled = False
        while not worker.done():
            try:
                await asyncio.wait([worker])
            except asyncio.CancelledError:
                cancelled = True
        try:
            result = worker.result()
        except Exception as exc:
            if cancelled:
                raise asyncio.CancelledError() from exc
            raise

        try:
            await self._scanner.update_single_model_cache(
                file_path, new_file_path, metadata
            )
        except Exception as exc:
            # The conversion is complete on disk; the next refresh picks it up.
            logger.error(
                "Converted %s, but could not update the model cache: %s",
                file_path,
                exc,
                exc_info=True,
            )
        logger.info(
            "Converted legacy checkpoint %s to safetensors (%d tensors, %d other values skipped)",
            file_path,
            result.tensor_count,
            result.skipped_count,
        )
        if cancelled:
            raise asyncio.CancelledError()
        return {
            "success": True,
            "new_file_path": new_file_path,
            "backup_path": backup_path.replace(os.sep, "/"),
            "tensor_count": result.tensor_count,
        }

    def _convert_model_files(
        self,
        file_path: str,
        new_file_path: str,
        backup_path: str,
        metadata: Dict[str, Any],
    ) -> ConversionResult:
        """Do all file work of a conversion, or leave the library as it was.

        Blocking; runs in a worker thread. ``metadata`` is updated in place to
        describe the converted file.
        """
        # Always computed: the hash in the sidecar may be stale or crafted, and
        # this one ends up in folder names and requests.
        source_sha256 = _calculate_sha256_sync(file_path).lower()
        result = convert_legacy_checkpoint(file_path, new_file_path)

        original_moved = False
        try:
            sha256 = _calculate_sha256_sync(new_file_path).lower()
            if not sha256:
                raise LegacyCheckpointError("The converted file could not be read back")

            metadata.update(
                {
                    "file_name": os.path.splitext(os.path.basename(new_file_path))[0],
                    "file_path": new_file_path,
                    "size": os.path.getsize(new_file_path),
                    "sha256": sha256,
                    "hash_status": "completed",
                    "source_sha256": source_sha256,
                    # The converted header carries no AutoV3 hash: checked, unavailable.
                    "autov3": None,
                }
            )
            if metadata.get("quantization_source") != QUANTIZATION_SOURCE_MANUAL:
                metadata["quantization"], metadata["quantization_source"] = (
                    resolve_quantization(new_file_path, None, sha256)
                )

            os.rename(file_path, backup_path)
            original_moved = True
            if not self._metadata_manager._save_metadata_sync(new_file_path, metadata):
                raise OSError("Failed to save the metadata of the converted model")
        except BaseException:
            if original_moved:
                os.rename(backup_path, file_path)
            if os.path.exists(new_file_path):
                os.remove(new_file_path)
            raise

        self._copy_example_images(source_sha256, sha256)
        return result

    @staticmethod
    def _copy_example_images(old_sha256: str, new_sha256: str) -> None:
        """Make a model's example images available under its new hash.

        Example folders are named after the file hash. They are copied, not
        moved, because the backup or a duplicate may still use the old one.
        """
        try:
            source = get_model_folder(old_sha256)
            destination = get_model_folder(new_sha256)
            if not source or not os.path.isdir(source) or os.path.exists(destination):
                return
            shutil.copytree(source, destination, symlinks=True)
        except Exception as exc:
            # The model itself converted fine; the originals are still there.
            logger.warning("Could not copy the example images of %s: %s", old_sha256, exc)

    def _rename_companion_files(
        self,
        existing_files: List[tuple[str, str]],
        new_file_name: str,
        old_sidecar_base: str,
        new_sidecar_base: str,
    ) -> tuple[List[str], Optional[str]]:
        """Rename all companion files, off the event loop thread.

        Runs the blocking ``os.rename`` sequence for one model in a worker
        thread so a single file's HDD I/O does not stall the event loop.
        Never parallelized across files: one model's renames stay sequential
        and the helper holds no locks.
        """
        renamed_files: List[str] = []
        new_metadata_path: Optional[str] = None

        for old_path, pattern in existing_files:
            if pattern.startswith(old_sidecar_base + "."):
                ext = pattern[len(old_sidecar_base):]
                new_pattern = new_sidecar_base + ext
            else:
                ext = self._get_multipart_ext(pattern)
                new_pattern = new_file_name + ext
            new_path = os.path.join(
                os.path.dirname(old_path), new_pattern
            ).replace(os.sep, "/")
            os.rename(old_path, new_path)
            renamed_files.append(new_path)

            if ext.endswith(".metadata.json"):
                new_metadata_path = new_path

        return renamed_files, new_metadata_path

    @staticmethod
    def _get_multipart_ext(filename: str) -> str:
        """Return the extension for files with compound suffixes."""

        known_suffixes = [
            ".metadata.json.bak",
            ".metadata.json",
            WORKFLOW_DOCUMENT_SUFFIX,
            ".safetensors",
            *PREVIEW_EXTENSIONS,
        ]

        for suffix in sorted(known_suffixes, key=len, reverse=True):
            if filename.endswith(suffix):
                return suffix

        basename = os.path.basename(filename)
        dot_index = basename.rfind(".")
        if dot_index != -1:
            return basename[dot_index:]

        return os.path.splitext(basename)[1]
