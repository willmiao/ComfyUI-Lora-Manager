"""Handlers for base model routes."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Dict, Iterable, List, Mapping, Optional

from aiohttp import web
import jinja2

from ...config import config
from ...services.active_filters_store import (
    ActiveFiltersStore,
    active_filters_to_query_kwargs,
)
from ...services.download_coordinator import DownloadCoordinator
from ...services.connectivity_guard import (
    OFFLINE_FRIENDLY_MESSAGE,
    is_expected_offline_error,
)
from ...services.metadata_sync_service import MetadataSyncService, normalize_creator_updates
from ...services.model_file_service import (
    ModelMoveService,
    normalize_relative_folder,
)
from ...services.model_lifecycle_service import _require_path_in_library_roots
from ...services.model_scanner import ReconcileScope
from ...services.pending_delete_service import get_pending_delete_service
from ...services.preview_asset_service import PreviewAssetService
from ...services.service_registry import ServiceRegistry
from ...services.settings_manager import SettingsManager, get_settings_manager
from ...services.first_run_manager import get_first_run_manager
from ...services.tag_update_service import TagUpdateService
from ...services.use_cases import (
    AutoOrganizeInProgressError,
    AutoOrganizeUseCase,
    BulkMetadataRefreshUseCase,
    DownloadModelEarlyAccessError,
    DownloadModelUseCase,
    DownloadModelValidationError,
    FilenameTemplateUseCase,
    MetadataRefreshProgressReporter,
)
from ...services.websocket_manager import WebSocketManager
from ...services.websocket_progress_callback import (
    WebSocketFilenameTemplateProgressCallback,
    WebSocketProgressCallback,
)
from ...services.download_queue_service import DownloadQueueService
from ...services.errors import RateLimitError, ResourceNotFoundError
from ...services.civitai_version_enrichment import (
    enrich_versions_with_usage_control,
)
from ...utils.civitai_utils import (
    ADVANCED_LICENSE_PERMISSION_KEYS,
    resolve_license_payload,
)
from ...utils.file_utils import calculate_sha256
from ...utils.legacy_checkpoint import get_source_sha256
from ...utils.metadata_manager import MetadataManager
from ...utils.paid_access import is_early_access_deadline_active
from ...utils.preview_selection import normalize_preview_source, preview_source_for_url
from ...utils.root_paths import normalize_root_identity
from ...utils.sidecar_paths import get_metadata_path
from ...utils.url_utils import relative_root_prefix

LICENSE_FIELDS = (
    "allowNoCredit",
    "allowCommercialUse",
    "allowDerivatives",
    "allowDifferentLicense",
)


def _parse_license_permissions(request: web.Request) -> Dict[str, str]:
    """Parse repeated ``license_permission=<key>:<include|exclude>`` params.

    Only known permission keys and the two valid states are kept, so a stale
    client or a hand-edited URL cannot widen or silently change the filter.
    """
    permissions: Dict[str, str] = {}
    for raw in request.query.getall("license_permission", []):
        key, _, state = raw.partition(":")
        key = key.strip()
        state = state.strip().lower()
        if key in ADVANCED_LICENSE_PERMISSION_KEYS and state in ("include", "exclude"):
            permissions[key] = state
    return permissions


_broadcast_models_changed_tasks: set = set()


def _broadcast_models_changed() -> None:
    """Notify connected clients that the local model library changed.

    The ComfyUI graph page listens for this event to invalidate its cached
    model availability data (loras widget missing-model cues / error flags)
    without waiting for the cache TTL to expire.
    """
    try:
        from ...services.websocket_manager import ws_manager

        task = asyncio.create_task(ws_manager.broadcast({"type": "models_changed"}))
        # Keep a reference so the task is not garbage-collected mid-await.
        _broadcast_models_changed_tasks.add(task)
        task.add_done_callback(_broadcast_models_changed_tasks.discard)
    except Exception:
        logging.getLogger(__name__).debug(
            "Failed to broadcast models_changed", exc_info=True
        )


class ModelPageView:
    """Render the HTML view for model listings."""

    def __init__(
        self,
        *,
        template_env: jinja2.Environment,
        template_name: str,
        service,
        settings_service: SettingsManager,
        server_i18n,
        logger: logging.Logger,
        page_context_provider: Callable[[web.Request], Dict[str, Any]] | None = None,
    ) -> None:
        self._template_env = template_env
        self._template_name = template_name
        self._service = service
        self._settings = settings_service
        self._server_i18n = server_i18n
        self._logger = logger
        self._page_context_provider = page_context_provider

    def _load_supporters(self) -> dict[str, Any]:
        """Load supporters data from JSON file."""
        try:
            current_file = os.path.abspath(__file__)
            root_dir = os.path.dirname(
                os.path.dirname(os.path.dirname(os.path.dirname(current_file)))
            )
            supporters_path = os.path.join(root_dir, "data", "supporters.json")

            if os.path.exists(supporters_path):
                with open(supporters_path, "r", encoding="utf-8") as f:
                    return json.load(f)
        except Exception as e:
            self._logger.debug(f"Failed to load supporters data: {e}")

        return {"specialThanks": [], "allSupporters": [], "totalCount": 0}

    def _get_app_version(self) -> str:
        version = "1.0.0"
        short_hash = "stable"
        try:
            import toml

            current_file = os.path.abspath(__file__)
            # Navigate up from py/routes/handlers/model_handlers.py to project root
            root_dir = os.path.dirname(
                os.path.dirname(os.path.dirname(os.path.dirname(current_file)))
            )
            pyproject_path = os.path.join(root_dir, "pyproject.toml")

            if os.path.exists(pyproject_path):
                with open(pyproject_path, "r", encoding="utf-8") as f:
                    data = toml.load(f)
                    version = (
                        data.get("project", {}).get("version", "1.0.0").replace("v", "")
                    )

            # Try to get git info for granular cache busting
            git_dir = os.path.join(root_dir, ".git")
            if os.path.exists(git_dir):
                try:
                    import git

                    repo = git.Repo(root_dir)
                    short_hash = repo.head.commit.hexsha[:7]
                except Exception:
                    # Fallback if git is not available or not a repo
                    pass
        except Exception as e:
            self._logger.debug(f"Failed to read version info for cache busting: {e}")

        return f"{version}-{short_hash}"

    async def handle(self, request: web.Request) -> web.Response:
        try:
            is_initializing = (
                self._service.scanner._cache is None
                or (
                    hasattr(self._service.scanner, "is_initializing")
                    and callable(self._service.scanner.is_initializing)
                    and self._service.scanner.is_initializing()
                )
                or (
                    hasattr(self._service.scanner, "_is_initializing")
                    and self._service.scanner._is_initializing
                )
            )

            if not self._template_env or not self._template_name:
                return web.Response(
                    text="Template environment or template name not set",
                    status=500,
                )

            user_language = self._settings.get("language", "en")
            self._server_i18n.set_locale(user_language)

            if not hasattr(self._template_env, "_i18n_filter_added"):
                self._template_env.filters["t"] = (
                    self._server_i18n.create_template_filter()
                )
                self._template_env._i18n_filter_added = True  # pyright: ignore[reportAttributeAccessIssue]

            from ...services.llm_service import get_provider_presets

            # Provider presets are embedded directly (local, no await needed).
            # Provider model catalogs are fetched asynchronously by the
            # frontend via GET /api/lm/llm/provider-models so page rendering
            # never blocks on the remote model catalog (which can take up to
            # 30s on cold cache).

            template_context = {
                "is_initializing": is_initializing,
                # First-run gate: the welcome page takes precedence over the
                # initialization screen (the scanner cache is empty because no
                # scan has run yet, not because one is in flight).
                "awaiting_first_scan": get_first_run_manager().is_awaiting_first_scan(),
                "settings": self._settings,
                "request": request,
                "folders": [],
                "t": self._server_i18n.get_translation,
                "version": self._get_app_version(),
                "provider_presets_json": json.dumps(get_provider_presets(self._settings)),
                "provider_models_json": "{}",
                "rel_prefix": relative_root_prefix(request.path),
            }

            if not is_initializing:
                try:
                    cache = await self._service.scanner.get_cached_data(
                        force_refresh=False
                    )
                    template_context["folders"] = getattr(cache, "folders", [])
                except Exception as cache_error:
                    self._logger.error("Error loading cache data: %s", cache_error)
                    # Render the initialization view in its explicit error
                    # state: pretending to be initializing would send the
                    # page into a poll/reload loop, because init-status
                    # reports the (idle) scanner as complete.
                    template_context["is_initializing"] = True
                    template_context["init_error"] = str(cache_error)

            if self._page_context_provider is not None:
                try:
                    extra_context = self._page_context_provider(request)
                    if isinstance(extra_context, dict):
                        template_context.update(extra_context)
                except Exception as context_error:  # pragma: no cover - logging path
                    self._logger.error(
                        "Error building page context: %s", context_error
                    )

            rendered = self._template_env.get_template(self._template_name).render(
                **template_context
            )
            return web.Response(text=rendered, content_type="text/html")
        except Exception as exc:  # pragma: no cover - logging path
            self._logger.error("Error handling models page: %s", exc, exc_info=True)
            return web.Response(text="Error loading models page", status=500)


class ModelListingHandler:
    """Provide paginated model listings."""

    def __init__(
        self,
        *,
        service,
        parse_specific_params: Callable[[web.Request], Dict[str, Any]],
        logger: logging.Logger,
    ) -> None:
        self._service = service
        self._parse_specific_params = parse_specific_params
        self._logger = logger

    async def get_models(self, request: web.Request) -> web.Response:
        start_time = time.perf_counter()
        try:
            params = self._parse_common_params(request)
            result = await self._service.get_paginated_data(**params)

            format_start = time.perf_counter()
            formatted_raw = [
                await self._service.format_response(entry)
                for entry in result["items"]
            ]
            # Filter out None entries returned for corrupted cache rows (issue #730).
            # Note: "total" intentionally remains the pre-filter count to reflect
            # the true number of models in the cache; corrupted entries are rare
            # and adjusting total would cause pagination drift on every page.
            formatted_items = [item for item in formatted_raw if item is not None]
            formatted_result = {
                "items": formatted_items,
                "total": result["total"],
                "page": result["page"],
                "page_size": result["page_size"],
                "total_pages": result["total_pages"],
            }
            format_duration = time.perf_counter() - format_start

            duration = time.perf_counter() - start_time
            self._logger.debug(
                "Request for %s/list took %.3fs (formatting: %.3fs)",
                self._service.model_type,
                duration,
                format_duration,
            )
            return web.json_response(formatted_result)
        except Exception as exc:
            self._logger.error(
                "Error retrieving %ss: %s", self._service.model_type, exc, exc_info=True
            )
            return web.json_response({"error": str(exc)}, status=500)

    async def get_model_paths(self, request: web.Request) -> web.Response:
        """Return every file path matching the current filters.

        Used by the New UI "select all matching filters" bulk selection so it can
        resolve the selected set lazily without loading card payloads.
        """
        start_time = time.perf_counter()
        try:
            params = self._parse_common_params(request)
            result = await self._service.get_paginated_data(**params, paths_only=True)
            paths = result.get("paths", [])
            self._logger.debug(
                "Request for %s/list-paths took %.3fs (%d paths)",
                self._service.model_type,
                time.perf_counter() - start_time,
                len(paths),
            )
            return web.json_response({"paths": paths, "total": len(paths)})
        except Exception as exc:
            self._logger.error(
                "Error retrieving %s paths: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"error": str(exc)}, status=500)

    async def get_excluded_models(self, request: web.Request) -> web.Response:
        start_time = time.perf_counter()
        try:
            params = self._parse_common_params(request)
            # group_by_model is meaningless for excluded view; strip it
            params.pop("group_by_model", None)
            result = await self._service.get_excluded_paginated_data(**params)

            format_start = time.perf_counter()
            formatted_raw = [
                await self._service.format_response(entry)
                for entry in result["items"]
            ]
            # Filter out None entries returned for corrupted cache rows (issue #730).
            # "total" stays at the pre-filter count; see get_models for rationale.
            formatted_items = [item for item in formatted_raw if item is not None]
            formatted_result = {
                "items": formatted_items,
                "total": result["total"],
                "page": result["page"],
                "page_size": result["page_size"],
                "total_pages": result["total_pages"],
            }
            format_duration = time.perf_counter() - format_start

            duration = time.perf_counter() - start_time
            self._logger.debug(
                "Request for %s/excluded took %.3fs (formatting: %.3fs)",
                self._service.model_type,
                duration,
                format_duration,
            )
            return web.json_response(formatted_result)
        except Exception as exc:
            self._logger.error(
                "Error retrieving excluded %ss: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"error": str(exc)}, status=500)

    def _parse_common_params(self, request: web.Request) -> Dict[str, Any]:
        page = int(request.query.get("page", "1"))
        page_size = min(int(request.query.get("page_size", "20")), 100)
        sort_by = request.query.get("sort_by", "name")
        folder = request.query.get("folder")
        folder_include = list(request.query.getall("folder_include", []))
        search = request.query.get("search")
        fuzzy_search = request.query.get("fuzzy_search", "false").lower() == "true"

        base_models = request.query.getall("base_model", [])
        folder_exclude = list(request.query.getall("folder_exclude", []))
        model_types = list(request.query.getall("model_type", []))
        model_types.extend(request.query.getall("civitai_model_type", []))
        # Support legacy ?tag=foo plus new ?tag_include/foo & ?tag_exclude parameters
        legacy_tags = request.query.getall("tag", [])
        if not legacy_tags:
            legacy_csv = request.query.get("tags")
            if legacy_csv:
                legacy_tags = [
                    tag.strip() for tag in legacy_csv.split(",") if tag.strip()
                ]

        include_tags = request.query.getall("tag_include", [])
        exclude_tags = request.query.getall("tag_exclude", [])

        tag_filters: Dict[str, str] = {}
        for tag in legacy_tags:
            if tag:
                tag_filters[tag] = "include"

        for tag in include_tags:
            if tag:
                tag_filters[tag] = "include"

        for tag in exclude_tags:
            if tag:
                tag_filters[tag] = "exclude"

        auto_tag_filters: Dict[str, str] = {}
        for tag in request.query.getall("auto_tag_include", []):
            if tag:
                auto_tag_filters[tag] = "include"
        for tag in request.query.getall("auto_tag_exclude", []):
            if tag:
                auto_tag_filters[tag] = "exclude"

        favorites_only = request.query.get("favorites_only", "false").lower() == "true"

        search_options = {
            "filename": request.query.get("search_filename", "true").lower() == "true",
            "modelname": request.query.get("search_modelname", "true").lower()
            == "true",
            "tags": request.query.get("search_tags", "false").lower() == "true",
            "creator": request.query.get("search_creator", "false").lower() == "true",
            "trigger_words": (
                request.query.get("search_trigger_words", "false").lower() == "true"
            ),
            "wildcard_keys": (
                request.query.get("search_wildcard_keys", "false").lower() == "true"
            ),
            "recursive": request.query.get("recursive", "true").lower() == "true",
        }

        hash_filters: Dict[str, object] = {}
        if "hash" in request.query:
            hash_filters["single_hash"] = request.query["hash"]
        elif "hashes" in request.query:
            try:
                hash_list = json.loads(request.query["hashes"])
                if isinstance(hash_list, list):
                    hash_filters["multiple_hashes"] = hash_list
            except (json.JSONDecodeError, TypeError):
                pass

        update_available_only = (
            request.query.get("update_available_only", "false").lower() == "true"
        )

        # Tag logic: "any" (OR) or "all" (AND) for include tags
        tag_logic = request.query.get("tag_logic", "any").lower()
        if tag_logic not in ("any", "all"):
            tag_logic = "any"

        # New license-based query filters
        credit_required = request.query.get("credit_required")
        if credit_required is not None:
            credit_required = credit_required.lower() not in ("false", "0", "")
        else:
            credit_required = None  # None means no filter applied

        allow_selling_generated_content = request.query.get(
            "allow_selling_generated_content"
        )
        if allow_selling_generated_content is not None:
            allow_selling_generated_content = (
                allow_selling_generated_content.lower() not in ("false", "0", "")
            )
        else:
            allow_selling_generated_content = None  # None means no filter applied

        # Fine-grained license permissions (the collapsible filter group)
        license_permissions = _parse_license_permissions(request)

        # Name pattern filters for LoRA Pool
        name_pattern_include = request.query.getall("name_pattern_include", [])
        name_pattern_exclude = request.query.getall("name_pattern_exclude", [])
        name_pattern_use_regex = (
            request.query.get("name_pattern_use_regex", "false").lower() == "true"
        )

        # Group-by-model flag: deduplicate versions sharing the same civitai modelId
        group_by_model = (
            request.query.get("group_by_model", "false").lower() == "true"
        )

        # View-local-versions filter: show all local versions of a specific model
        # Accepts either a CivitAI modelId (int) or a HF group key like "hf:user/repo"
        civitai_model_id = request.query.get("civitai_model_id")
        if civitai_model_id is not None:
            try:
                civitai_model_id = int(civitai_model_id)
            except (TypeError, ValueError):
                # Keep as string — could be an HF group key (e.g. "hf:user/repo")
                pass

        return {
            "page": page,
            "page_size": page_size,
            "sort_by": sort_by,
            "folder": folder,
            "folder_include": folder_include,
            "folder_exclude": folder_exclude,
            "search": search,
            "fuzzy_search": fuzzy_search,
            "base_models": base_models,
            "tags": tag_filters,
            "auto_tags": auto_tag_filters,
            "tag_logic": tag_logic,
            "search_options": search_options,
            "hash_filters": hash_filters,
            "favorites_only": favorites_only,
            "update_available_only": update_available_only,
            "credit_required": credit_required,
            "allow_selling_generated_content": allow_selling_generated_content,
            "license_permissions": license_permissions,
            "model_types": model_types,
            "name_pattern_include": name_pattern_include,
            "name_pattern_exclude": name_pattern_exclude,
            "name_pattern_use_regex": name_pattern_use_regex,
            "group_by_model": group_by_model,
            "civitai_model_id": civitai_model_id,
            **self._parse_specific_params(request),
        }


class ModelManagementHandler:
    """Handle mutation operations on models."""

    def __init__(
        self,
        *,
        service,
        logger: logging.Logger,
        metadata_sync: MetadataSyncService,
        preview_service: PreviewAssetService,
        tag_update_service: TagUpdateService,
        lifecycle_service,
    ) -> None:
        self._service = service
        self._logger = logger
        self._metadata_sync = metadata_sync
        self._preview_service = preview_service
        self._tag_update_service = tag_update_service
        self._lifecycle_service = lifecycle_service

    @staticmethod
    async def _attach_undo_window_ms(result: object) -> None:
        """Attach authoritative backend Undo window remaining ms when batch exists."""
        if not isinstance(result, dict):
            return
        batch_ids: list[str] = []
        single = result.get("batch_id")
        if isinstance(single, str) and single:
            batch_ids.append(single)
        multi = result.get("batch_ids")
        if isinstance(multi, list):
            batch_ids.extend(b for b in multi if isinstance(b, str) and b)
        if not batch_ids:
            return
        try:
            service = await get_pending_delete_service()
            remaining_ms = await service.remaining_undo_ms(batch_ids)
            if remaining_ms is not None:
                result["undo_expires_in_ms"] = remaining_ms
        except Exception:  # pragma: no cover - defensive best-effort metadata
            return

    async def delete_model(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            if not file_path:
                return web.Response(text="Model path is required", status=400)

            result = await self._lifecycle_service.delete_model(file_path)
            await self._attach_undo_window_ms(result)
            _broadcast_models_changed()
            return web.json_response(result)
        except ValueError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._logger.error("Error deleting model: %s", exc, exc_info=True)
            return web.Response(text=str(exc), status=500)

    async def exclude_model(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            if not file_path:
                return web.Response(text="Model path is required", status=400)

            result = await self._lifecycle_service.exclude_model(file_path)
            return web.json_response(result)
        except ValueError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._logger.error("Error excluding model: %s", exc, exc_info=True)
            return web.Response(text=str(exc), status=500)

    async def unexclude_model(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            if not file_path:
                return web.Response(text="Model path is required", status=400)

            result = await self._lifecycle_service.unexclude_model(file_path)
            return web.json_response(result)
        except ValueError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._logger.error("Error restoring model: %s", exc, exc_info=True)
            return web.Response(text=str(exc), status=500)

    async def fetch_civitai(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            if not file_path:
                return web.json_response(
                    {"success": False, "error": "File path is required"}, status=400
                )

            cache = await self._service.scanner.get_cached_data()
            model_data = next(
                (item for item in cache.raw_data if item["file_path"] == file_path),
                None,
            )
            if not model_data:
                return web.json_response(
                    {"success": False, "error": "Model not found in cache"}, status=404
                )

            # Check if hash needs to be calculated (lazy hash for checkpoints)
            sha256 = model_data.get("sha256")
            hash_status = model_data.get("hash_status", "completed")

            if not sha256 or hash_status != "completed":
                # For checkpoints, calculate hash on-demand
                scanner = self._service.scanner
                if hasattr(scanner, "calculate_hash_for_model"):
                    self._logger.info(
                        f"Lazy hash calculation triggered for {file_path}"
                    )
                    sha256 = await scanner.calculate_hash_for_model(file_path)
                    if not sha256:
                        return web.json_response(
                            {
                                "success": False,
                                "error": "Failed to calculate SHA256 hash",
                            },
                            status=500,
                        )
                    # Update model_data with new hash
                    model_data["sha256"] = sha256
                    model_data["hash_status"] = "completed"
                    hash_status = "completed"
                else:
                    return web.json_response(
                        {"success": False, "error": "No SHA256 hash found"}, status=400
                    )

            await MetadataManager.hydrate_model_data(model_data)

            # hydrate_model_data replaces model_data with .metadata.json content,
            # which may lack sha256. Restore from cache and persist the fix.
            if not model_data.get("sha256"):
                if sha256:
                    model_data["sha256"] = sha256
                    # A hash is present, so the status is "completed" by
                    # definition. Trusting the stale value here used to write
                    # "pending" back over a finished hash, which made the next
                    # fetch re-read the whole multi-GB file.
                    model_data["hash_status"] = "completed"
                    data_to_save = model_data.copy()
                    data_to_save.pop("folder", None)
                    await MetadataManager.save_metadata(file_path, data_to_save)
                else:
                    sha256 = await calculate_sha256(file_path)
                    if sha256:
                        model_data["sha256"] = sha256.lower()
                        model_data["hash_status"] = "completed"
                        data_to_save = model_data.copy()
                        data_to_save.pop("folder", None)
                        await MetadataManager.save_metadata(file_path, data_to_save)
                    else:
                        return web.json_response(
                            {
                                "success": False,
                                "error": "Failed to compute SHA256 hash for model",
                            },
                            status=500,
                        )

            success, error = await self._metadata_sync.fetch_and_update_model(
                sha256=model_data["sha256"],
                file_path=file_path,
                model_data=model_data,
                update_cache_func=self._persist_fetched_metadata,
            )
            formatted = await self._service.format_response(model_data)
            if not success:
                # The lookup failed (e.g. the model is not on CivitAI), but the
                # on-demand hash calculation above may just have stored a hash
                # and the failed lookup may have flagged the entry. Hand the
                # refreshed entry back so the card shows it without a reload.
                payload: Dict[str, Any] = {"success": False, "error": error}
                if formatted is not None:
                    payload["metadata"] = formatted
                return web.json_response(payload)

            if formatted is None:
                return web.json_response(
                    {"success": False, "error": "Model entry is corrupted (missing file_path)"},
                    status=500,
                )
            return web.json_response({"success": True, "metadata": formatted})
        except Exception as exc:
            if is_expected_offline_error(str(exc)):
                return web.json_response(
                    {"success": False, "error": OFFLINE_FRIENDLY_MESSAGE},
                    status=503,
                )
            self._logger.error(
                "Error fetching from CivitAI for %s: %s",
                locals().get("file_path", "unknown"),
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def _persist_fetched_metadata(
        self,
        original_path: str,
        new_path: str,
        metadata: Optional[Dict[str, Any]],
    ) -> Any:
        """Persist one fetched metadata row without rewriting the whole cache.

        The single-model refresh used to run the full cache maintenance chain
        (whole-table SQLite save + re-sort + download-history scan) for one
        model, which costs seconds per model on a large library. A fetch never
        moves the file, so the targeted single-row path is enough; scanners
        without it (test doubles, older builds) keep the full path.
        """
        scanner = self._service.scanner
        persist = getattr(scanner, "update_single_model_from_fetch", None)
        if callable(persist):
            return await persist(original_path, new_path, metadata)
        return await scanner.update_single_model_cache(original_path, new_path, metadata)

    async def relink_civitai(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            model_id = data.get("model_id")
            model_version_id = data.get("model_version_id")
            source = data.get("source")

            if source not in (None, "", "civarchive"):
                return web.json_response(
                    {
                        "success": False,
                        "error": f"Unsupported relink source: {source}",
                    },
                    status=400,
                )

            if not file_path or model_id is None:
                return web.json_response(
                    {
                        "success": False,
                        "error": "Both file_path and model_id are required",
                    },
                    status=400,
                )

            _require_path_in_library_roots(
                file_path, self._service.scanner, label="file_path"
            )

            metadata_path = get_metadata_path(file_path)
            local_metadata = await self._metadata_sync.load_local_metadata(
                metadata_path
            )

            # The relink payload is built from the sidecar and then becomes the
            # cache entry. For checkpoint/other libraries sub_type is derived
            # from the root that holds the file, but the sidecar may be stale
            # (imported before the move), missing (freshly recreated) or seeded
            # with CivitAI's own model type ("Checkpoint" for a UNet file).
            # Carry the location-derived value into the payload so the rebuilt
            # sidecar and cache keep the model under the loader that can load
            # it, instead of flipping it to a checkpoint until the next restart.
            resolve_sub_type = getattr(
                self._service.scanner, "resolve_sub_type_for_path", None
            )
            if callable(resolve_sub_type) and isinstance(local_metadata, dict):
                resolved_sub_type = resolve_sub_type(file_path)
                if resolved_sub_type:
                    local_metadata["sub_type"] = resolved_sub_type

            relink_kwargs = {
                "file_path": file_path,
                "metadata": local_metadata,
                "model_id": int(model_id),
                "model_version_id": int(model_version_id) if model_version_id else None,
            }
            if source == "civarchive":
                relink_kwargs["provider_name"] = "civarchive_api"

            updated_metadata = await self._metadata_sync.relink_metadata(
                **relink_kwargs
            )

            cache_entry = await self._service.scanner.update_single_model_cache(
                file_path, file_path, updated_metadata
            )

            if source == "civarchive":
                message = (
                    f"Model successfully re-linked to CivArchive model {model_id}"
                    + (f" version {model_version_id}" if model_version_id else "")
                )
            else:
                message = (
                    f"Model successfully re-linked to Civitai model {model_id}"
                    + (f" version {model_version_id}" if model_version_id else "")
                )
            response_payload: Dict[str, Any] = {
                "success": True,
                "message": message,
                "hash": updated_metadata.get("sha256", ""),
            }
            # Hand the reformatted cache entry back so the grid can patch the
            # one re-linked card in place. Without it the frontend has to
            # re-fetch the listing, which drops a user who re-links a card far
            # down the library back to the top of page 1. Formatting failures
            # must not fail the request: the re-link is already persisted.
            if isinstance(cache_entry, dict):
                try:
                    formatted = await self._service.format_response(cache_entry)
                except Exception as exc:
                    self._logger.warning(
                        "Unable to format re-linked entry for %s: %s", file_path, exc
                    )
                    formatted = None
                if formatted is not None:
                    response_payload["metadata"] = formatted
            return web.json_response(response_payload)
        except ValueError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:
            if is_expected_offline_error(str(exc)):
                return web.json_response(
                    {"success": False, "error": OFFLINE_FRIENDLY_MESSAGE},
                    status=503,
                )
            self._logger.error("Error re-linking to CivitAI: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def replace_preview(self, request: web.Request) -> web.Response:
        try:
            reader = await request.multipart()

            field: Any = await reader.next()
            if field is None or field.name != "preview_file":
                raise ValueError("Expected 'preview_file' field")
            content_type = field.headers.get("Content-Type", "image/png")
            content_disposition = field.headers.get("Content-Disposition", "")

            original_filename = None
            import re

            match = re.search(r'filename="(.*?)"', content_disposition)
            if match:
                original_filename = match.group(1)

            preview_data = await field.read()

            field = await reader.next()
            if field is None or field.name != "model_path":
                raise ValueError("Expected 'model_path' field")
            model_path = (await field.read()).decode()
            try:
                _require_path_in_library_roots(
                    model_path, self._service.scanner, label="model_path"
                )
            except ValueError as exc:
                return web.json_response(
                    {"success": False, "error": str(exc)}, status=400
                )
            if not os.path.isfile(os.path.abspath(model_path)):
                return web.json_response(
                    {"success": False, "error": "Model file not found"}, status=409
                )

            nsfw_level = 0
            preview_source: Optional[Dict[str, Any]] = None
            while True:
                field = await reader.next()
                if field is None:
                    break
                if field.name == "nsfw_level":
                    try:
                        nsfw_level = int((await field.read()).decode())
                    except (ValueError, TypeError):
                        self._logger.warning("Invalid NSFW level format, using default 0")
                elif field.name == "preview_source":
                    try:
                        parsed_source = json.loads((await field.read()).decode())
                    except (ValueError, TypeError):
                        parsed_source = None
                    if isinstance(parsed_source, Mapping):
                        preview_source = normalize_preview_source(parsed_source)

            result = await self._preview_service.replace_preview(
                model_path=model_path,
                preview_data=preview_data,
                content_type=content_type,
                original_filename=original_filename,
                nsfw_level=nsfw_level,
                update_preview_in_cache=self._service.scanner.update_preview_in_cache,
                metadata_loader=self._metadata_sync.load_local_metadata,
                preview_source=preview_source,
            )

            return web.json_response(
                {
                    "success": True,
                    "preview_url": config.get_preview_static_url(
                        str(result["preview_path"])
                    ),
                    "preview_nsfw_level": result["preview_nsfw_level"],
                    "preview_source": result.get("preview_source"),
                }
            )
        except Exception as exc:
            self._logger.error("Error replacing preview: %s", exc, exc_info=True)
            return web.Response(text=str(exc), status=500)

    async def set_preview_from_url(self, request: web.Request) -> web.Response:
        """Set a preview image from a remote URL (e.g., CivitAI)."""
        try:
            from ...utils.civitai_utils import rewrite_preview_url
            from ...services.downloader import get_downloader

            data = await request.json()
            model_path = data.get("model_path")
            image_url = data.get("image_url")
            nsfw_level = data.get("nsfw_level", 0)

            if not model_path:
                return web.json_response(
                    {"success": False, "error": "Model path is required"}, status=400
                )

            if not image_url:
                return web.json_response(
                    {"success": False, "error": "Image URL is required"}, status=400
                )

            try:
                _require_path_in_library_roots(
                    model_path, self._service.scanner, label="model_path"
                )
            except ValueError as exc:
                return web.json_response(
                    {"success": False, "error": str(exc)}, status=400
                )
            if not os.path.isfile(os.path.abspath(model_path)):
                return web.json_response(
                    {"success": False, "error": "Model file not found"}, status=409
                )

            # Rewrite URL to use optimized rendition if it's a Civitai URL
            optimized_url, was_rewritten = rewrite_preview_url(
                image_url, media_type="image"
            )
            if was_rewritten and optimized_url:
                self._logger.info(
                    f"Rewritten preview URL to optimized version: {optimized_url}"
                )
            else:
                optimized_url = image_url

            # Download the image using the Downloader service
            self._logger.info(
                f"Downloading preview from {optimized_url} for {model_path}"
            )
            downloader = await get_downloader()
            success, preview_data, headers = await downloader.download_public_to_memory(
                optimized_url
            )

            if not success:
                return web.json_response(
                    {
                        "success": False,
                        "error": f"Failed to download image: {preview_data}",
                    },
                    status=502,
                )

            # preview_data is bytes when success is True
            preview_bytes = (
                preview_data
                if isinstance(preview_data, bytes)
                else preview_data.encode("utf-8")
            )

            # Determine content type from response headers
            content_type = (
                headers.get("Content-Type", "image/jpeg") if headers else "image/jpeg"
            )

            # Extract original filename from URL
            original_filename = None
            if "?" in image_url:
                url_path = image_url.split("?")[0]
            else:
                url_path = image_url
            original_filename = url_path.split("/")[-1] if "/" in url_path else None

            raw_source = data.get("preview_source")
            resolved_preview_source = (
                normalize_preview_source(raw_source)
                if isinstance(raw_source, Mapping)
                else None
            )
            if resolved_preview_source is None:
                try:
                    local_meta = await self._metadata_sync.load_local_metadata(
                        get_metadata_path(model_path)
                    )
                    civitai_data = (
                        local_meta.get("civitai")
                        if isinstance(local_meta, Mapping)
                        else None
                    )
                    resolved_preview_source = preview_source_for_url(
                        civitai_data, image_url
                    )
                except Exception as exc:
                    self._logger.warning(
                        "Failed to infer preview source for %s: %s",
                        model_path,
                        exc,
                    )
                    resolved_preview_source = {
                        "type": "external",
                        "url": image_url,
                    }

            result = await self._preview_service.replace_preview(
                model_path=model_path,
                preview_data=preview_bytes,
                content_type=content_type,
                original_filename=original_filename,
                nsfw_level=nsfw_level,
                update_preview_in_cache=self._service.scanner.update_preview_in_cache,
                metadata_loader=self._metadata_sync.load_local_metadata,
                preview_source=resolved_preview_source,
            )

            return web.json_response(
                {
                    "success": True,
                    "preview_url": config.get_preview_static_url(
                        str(result["preview_path"])
                    ),
                    "preview_nsfw_level": result["preview_nsfw_level"],
                    "preview_source": result.get("preview_source"),
                }
            )
        except Exception as exc:
            self._logger.error("Error setting preview from URL: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

            if not image_url:
                return web.json_response(
                    {"success": False, "error": "Image URL is required"}, status=400
                )

            # Download the image from the remote URL
            self._logger.info(f"Downloading preview from {image_url} for {model_path}")
            async with aiohttp.ClientSession() as session:
                async with session.get(image_url) as response:
                    if response.status != 200:
                        return web.json_response(
                            {
                                "success": False,
                                "error": f"Failed to download image: HTTP {response.status}",
                            },
                            status=502,
                        )

                    content_type = response.headers.get("Content-Type", "image/jpeg")
                    preview_data = await response.read()

                    # Extract original filename from URL
                    original_filename = None
                    if "?" in image_url:
                        url_path = image_url.split("?")[0]
                    else:
                        url_path = image_url
                    original_filename = (
                        url_path.split("/")[-1] if "/" in url_path else None
                    )

            result = await self._preview_service.replace_preview(
                model_path=model_path,
                preview_data=preview_bytes,
                content_type=content_type,
                original_filename=original_filename,
                nsfw_level=nsfw_level,
                update_preview_in_cache=self._service.scanner.update_preview_in_cache,
                metadata_loader=self._metadata_sync.load_local_metadata,
            )

            return web.json_response(
                {
                    "success": True,
                    "preview_url": config.get_preview_static_url(
                        result["preview_path"]
                    ),
                    "preview_nsfw_level": result["preview_nsfw_level"],
                }
            )
        except Exception as exc:
            self._logger.error("Error setting preview from URL: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def save_metadata(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            if not file_path:
                return web.Response(text="File path is required", status=400)

            try:
                _require_path_in_library_roots(
                    file_path, self._service.scanner, label="file_path"
                )
            except ValueError as exc:
                return web.json_response(
                    {"success": False, "error": str(exc)}, status=400
                )

            if not os.path.isfile(os.path.abspath(file_path)):
                return web.json_response(
                    {
                        "success": False,
                        "error": "Model file no longer exists; refresh the model list before editing metadata",
                    },
                    status=409,
                )

            metadata_updates = {k: v for k, v in data.items() if k != "file_path"}
            try:
                metadata_updates = normalize_creator_updates(metadata_updates)
            except ValueError as exc:
                return web.json_response(
                    {"success": False, "error": str(exc)},
                    status=400,
                )

            updated_metadata = await self._metadata_sync.save_metadata_updates(
                file_path=file_path,
                updates=metadata_updates,
                metadata_loader=self._metadata_sync.load_local_metadata,
                update_cache=self._service.scanner.update_single_model_cache,
            )

            if "model_name" in metadata_updates:
                cache = await self._service.scanner.get_cached_data()
                await cache.resort()
                new_model_name = str(metadata_updates.get("model_name") or "").strip()
                scanner = getattr(self._service, "scanner", None)
                model_type = getattr(scanner, "model_type", "") or getattr(
                    self._service, "model_type", ""
                )
                hash_value = (
                    updated_metadata.get("sha256")
                    if isinstance(updated_metadata, dict)
                    else None
                )
                if new_model_name and model_type == "lora" and hash_value:
                    try:
                        recipe_scanner = await ServiceRegistry.get_recipe_scanner()
                        if recipe_scanner:
                            await recipe_scanner.update_lora_display_name_by_hash(
                                str(hash_value), new_model_name
                            )
                    except Exception as exc:
                        self._logger.error(
                            "Error updating recipe LoRA names for %s: %s",
                            file_path,
                            exc,
                        )

            from ...services.auto_tag_service import extract_auto_tags
            auto_tags = extract_auto_tags(updated_metadata)

            response_payload: Dict[str, Any] = {"success": True, "auto_tags": auto_tags}
            if "quantization" in metadata_updates:
                # Let the client refresh the badge with the authoritative
                # (normalized / recomputed) value instead of its own input.
                response_payload["quantization"] = updated_metadata.get("quantization")
                response_payload["quantization_source"] = updated_metadata.get(
                    "quantization_source"
                )

            return web.json_response(response_payload)
        except Exception as exc:
            self._logger.error("Error saving metadata: %s", exc, exc_info=True)
            return web.Response(text=str(exc), status=500)

    async def add_tags(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            new_tags = data.get("tags", [])

            if not file_path:
                return web.Response(text="File path is required", status=400)

            if not isinstance(new_tags, list):
                return web.Response(text="Tags must be a list", status=400)

            try:
                _require_path_in_library_roots(
                    file_path, self._service.scanner, label="file_path"
                )
            except ValueError as exc:
                return web.json_response(
                    {"success": False, "error": str(exc)}, status=400
                )

            if not os.path.isfile(os.path.abspath(file_path)):
                return web.json_response(
                    {
                        "success": False,
                        "error": "Model file no longer exists; refresh the model list before editing metadata",
                    },
                    status=409,
                )

            tags, auto_tags = await self._tag_update_service.add_tags(
                file_path=file_path,
                new_tags=new_tags,
                metadata_loader=self._metadata_sync.load_local_metadata,
                update_cache=self._service.scanner.update_single_model_cache,
            )

            return web.json_response(
                {"success": True, "tags": tags, "auto_tags": auto_tags}
            )
        except Exception as exc:
            self._logger.error("Error adding tags: %s", exc, exc_info=True)
            return web.Response(text=str(exc), status=500)

    async def rename_model(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            new_file_name = data.get("new_file_name")

            if not file_path or not new_file_name:
                return web.json_response(
                    {
                        "success": False,
                        "error": "File path and new file name are required",
                    },
                    status=400,
                )

            result = await self._lifecycle_service.rename_model(
                file_path=file_path, new_file_name=new_file_name
            )

            _broadcast_models_changed()

            return web.json_response(
                {
                    **result,
                    "new_preview_path": config.get_preview_static_url(
                        result.get("new_preview_path")
                    ),
                }
            )
        except ValueError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._logger.error("Error renaming model: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def bulk_delete_models(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_paths = data.get("file_paths", [])
            if not file_paths:
                return web.json_response(
                    {
                        "success": False,
                        "error": "No file paths provided for deletion",
                    },
                    status=400,
                )

            result = await self._lifecycle_service.bulk_delete_models(file_paths)
            await self._attach_undo_window_ms(result)
            _broadcast_models_changed()
            return web.json_response(result)
        except ValueError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._logger.error("Error in bulk delete: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def verify_duplicates(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_paths = data.get("file_paths", [])

            if not file_paths:
                return web.json_response(
                    {
                        "success": False,
                        "error": "No file paths provided for verification",
                    },
                    status=400,
                )

            scanner = getattr(self._service, "scanner", None)
            if scanner is not None and callable(getattr(scanner, "get_model_roots", None)):
                try:
                    for path in file_paths:
                        _require_path_in_library_roots(
                            path, scanner, label="file_path"
                        )
                except ValueError as exc:
                    return web.json_response(
                        {"success": False, "error": str(exc)}, status=400
                    )

            results = await self._metadata_sync.verify_duplicate_hashes(
                file_paths=file_paths,
                metadata_loader=self._metadata_sync.load_local_metadata,
                hash_calculator=calculate_sha256,
                update_cache=self._service.scanner.update_single_model_cache,
            )

            return web.json_response({"success": True, **results})
        except Exception as exc:
            self._logger.error(
                "Error verifying duplicate models: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def convert_legacy_model(self, request: web.Request) -> web.Response:
        """Convert a pre-1.6 torch checkpoint to safetensors, keeping a backup."""
        try:
            data = await request.json()
        except Exception:
            data = {}
        file_path = data.get("file_path") if isinstance(data, dict) else None
        try:
            result = await self._lifecycle_service.convert_legacy_model(file_path)
        except ValueError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._logger.error("Error converting model: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)
        _broadcast_models_changed()
        return web.json_response(result)

    async def calculate_model_hash(self, request: web.Request) -> web.Response:
        """Calculate the SHA256 hash of a single model on demand.

        Checkpoint and other-model scans deliberately leave ``sha256`` empty
        and store ``hash_status="pending"`` (hashing a 10 GB file during
        startup is not acceptable).  The model modal exposes the pending state
        and calls this endpoint so the user can obtain the hash to search for
        the file on other sites.
        """
        try:
            data = await request.json()
        except Exception:
            data = {}
        file_path = data.get("file_path") if isinstance(data, dict) else None
        if not file_path:
            return web.json_response(
                {"success": False, "error": "File path is required"}, status=400
            )

        cache = await self._service.scanner.get_cached_data()
        model_data = next(
            (item for item in cache.raw_data if item.get("file_path") == file_path),
            None,
        )
        if not model_data:
            return web.json_response(
                {"success": False, "error": "Model not found in cache"}, status=404
            )

        existing_hash = (model_data.get("sha256") or "").strip()
        if existing_hash and model_data.get("hash_status", "completed") == "completed":
            return web.json_response(
                {
                    "success": True,
                    "sha256": existing_hash,
                    "hash_status": "completed",
                }
            )

        scanner = self._service.scanner
        calculate_hash = getattr(scanner, "calculate_hash_for_model", None)
        if calculate_hash is None:
            return web.json_response(
                {
                    "success": False,
                    "error": "On-demand hash calculation is not supported for this model type",
                },
                status=400,
            )

        self._logger.info("On-demand hash calculation triggered for %s", file_path)
        sha256 = await calculate_hash(file_path)
        if not sha256:
            return web.json_response(
                {
                    "success": False,
                    "error": "Failed to calculate SHA256 hash",
                    "hash_status": "failed",
                },
                status=500,
            )

        # calculate_hash_for_model already rewrote .metadata.json and updated
        # the in-memory cache entry; persist the cache so the hash survives a
        # restart without waiting for the next full scan.
        model_data["sha256"] = sha256.lower()
        model_data["hash_status"] = "completed"
        persist_cache = getattr(scanner, "_persist_current_cache", None)
        if persist_cache is not None:
            await persist_cache()

        formatted = await self._service.format_response(model_data)
        return web.json_response(
            {
                "success": True,
                "sha256": sha256,
                "hash_status": "completed",
                "metadata": formatted,
            }
        )


class ModelQueryHandler:
    """Serve read-only model queries."""

    def __init__(self, *, service, logger: logging.Logger) -> None:
        self._service = service
        self._logger = logger

    @staticmethod
    def _parse_include_empty(request: web.Request) -> bool:
        """Parse the include_empty query flag (``1``/``true``)."""
        return request.query.get("include_empty", "").lower() in ("1", "true")

    async def get_top_tags(self, request: web.Request) -> web.Response:
        try:
            limit = int(request.query.get("limit", "20"))
            if limit < 0:
                limit = 20
            elif limit > 200:
                limit = 20
            top_tags = await self._service.get_top_tags(limit)
            return web.json_response({"success": True, "tags": top_tags})
        except Exception as exc:
            self._logger.error("Error getting top tags: %s", exc, exc_info=True)
            return web.json_response(
                {"success": False, "error": "Internal server error"}, status=500
            )

    async def search_tags(self, request: web.Request) -> web.Response:
        try:
            query = request.query.get("q", "")
            limit = int(request.query.get("limit", "20"))
            if limit < 0:
                limit = 20
            elif limit > 200:
                limit = 20
            tags = await self._service.search_tags(query, limit)
            return web.json_response({"success": True, "tags": tags})
        except Exception as exc:
            self._logger.error("Error searching tags: %s", exc, exc_info=True)
            return web.json_response(
                {"success": False, "error": "Internal server error"}, status=500
            )

    async def get_base_models(self, request: web.Request) -> web.Response:
        try:
            limit = int(request.query.get("limit", "20"))
            if limit < 0 or limit > 100:
                limit = 20
            base_models = await self._service.get_base_models(limit)
            return web.json_response({"success": True, "base_models": base_models})
        except Exception as exc:
            self._logger.error("Error retrieving base models: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_model_types(self, request: web.Request) -> web.Response:
        try:
            limit = int(request.query.get("limit", "20"))
            if limit < 1 or limit > 100:
                limit = 20
            model_types = await self._service.get_model_types(limit)
            return web.json_response({"success": True, "model_types": model_types})
        except Exception as exc:
            self._logger.error("Error retrieving model types: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def scan_models(self, request: web.Request) -> web.Response:
        try:
            full_rebuild = request.query.get("full_rebuild", "false").lower() == "true"
            requested_roots = [
                value for value in request.query.getall("roots", []) if value
            ]
            raw_folder = (request.query.get("folder") or "").strip()
            if (requested_roots or raw_folder) and full_rebuild:
                return web.json_response(
                    {
                        "error": "Scoped scans are not supported with "
                        "full_rebuild=true; a full rebuild always walks every root"
                    },
                    status=400,
                )

            folder = None
            if raw_folder:
                try:
                    folder = normalize_relative_folder(raw_folder)
                except ValueError as exc:
                    return web.json_response({"error": str(exc)}, status=400)

            # A drive that was plugged in after startup must be scannable without
            # a restart, and callers that never open the Refresh menu (the browser
            # extension) have no other chance to admit it.
            self._service.refresh_model_roots()

            if requested_roots:
                configured = self._service.get_model_roots()
                # Compare by identity, not by string: callers may pass the host's
                # own spelling of a root (backslashes or a differently cased drive
                # letter on Windows, as settings.json and ComfyUI show it), which
                # names the same directory the live list holds forward-slashed.
                known_roots = {
                    normalize_root_identity(root) for root in configured
                }
                unknown = [
                    root
                    for root in requested_roots
                    if normalize_root_identity(root) not in known_roots
                ]
                if unknown:
                    return web.json_response(
                        {"error": "Unknown model root(s)", "roots": unknown}, status=400
                    )

            # `folder` alone means "this relative folder in every root that has
            # it" — the sidebar's unified tree carries no root identity.
            scope = None
            if requested_roots or folder:
                scope = ReconcileScope(
                    roots=tuple(requested_roots) if requested_roots else None,
                    folder=folder,
                )

            summary = await self._service.scan_models(
                force_refresh=True, rebuild_cache=full_rebuild, scope=scope
            )
            _broadcast_models_changed()
            if self._service.scanner.is_cancelled():
                return web.json_response(
                    {
                        "status": "cancelled",
                        "message": f"{self._service.model_type.capitalize()} scan cancelled",
                    }
                )
            payload: Dict[str, Any] = {
                "status": "success",
                "message": f"{self._service.model_type.capitalize()} scan completed",
            }
            if summary:
                payload.update(summary)
            return web.json_response(payload)
        except Exception as exc:
            self._logger.error(
                "Error scanning %ss: %s", self._service.model_type, exc, exc_info=True
            )
            return web.json_response({"error": str(exc)}, status=500)

    async def get_model_roots(self, request: web.Request) -> web.Response:
        try:
            # A drive plugged in after startup is admitted here, so the menu shows
            # it as a normal row instead of "unavailable" until the next restart.
            self._service.refresh_model_roots()
            roots = self._service.get_model_roots()
            try:
                root_details = self._service.describe_model_roots()
            except Exception as exc:  # pragma: no cover - defensive
                self._logger.debug("Root details unavailable: %s", exc)
                root_details = []
            return web.json_response(
                {"success": True, "roots": roots, "root_details": root_details}
            )
        except Exception as exc:
            self._logger.error(
                "Error getting %s roots: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_folders(self, request: web.Request) -> web.Response:
        try:
            include_empty = self._parse_include_empty(request)
            if include_empty:
                # Live enumeration includes empty OS-created directories.
                folders = await self._service.scanner.get_all_folders()
            else:
                cache = await self._service.scanner.get_cached_data()
                folders = cache.folders
            return web.json_response({"folders": folders})
        except Exception as exc:
            self._logger.error("Error getting folders: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def cancel_task(self, request: web.Request) -> web.Response:
        try:
            self._service.scanner.cancel_task()
            return web.json_response(
                {"status": "success", "message": "Cancellation requested"}
            )
        except Exception as exc:
            self._logger.error(
                "Error cancelling task for %s: %s", self._service.model_type, exc
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_folder_tree(self, request: web.Request) -> web.Response:
        try:
            model_root = request.query.get("model_root")
            if not model_root:
                return web.json_response(
                    {"success": False, "error": "model_root parameter is required"},
                    status=400,
                )
            folder_tree = await self._service.get_folder_tree(
                model_root, include_empty=self._parse_include_empty(request)
            )
            return web.json_response({"success": True, "tree": folder_tree})
        except Exception as exc:
            self._logger.error("Error getting folder tree: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_unified_folder_tree(self, request: web.Request) -> web.Response:
        try:
            unified_tree = await self._service.get_unified_folder_tree(
                include_empty=self._parse_include_empty(request)
            )
            return web.json_response({"success": True, "tree": unified_tree})
        except Exception as exc:
            self._logger.error("Error getting unified folder tree: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def find_duplicate_models(self, request: web.Request) -> web.Response:
        try:
            filters = self._parse_duplicate_filters(request)
            duplicates = self._service.find_duplicate_hashes()
            result = []
            cache = await self._service.scanner.get_cached_data()
            models_by_path = {
                model["file_path"]: model for model in cache.raw_data
            }

            for sha256, paths in duplicates.items():
                # Collect all models in this group
                all_models = []
                for path in paths:
                    model = models_by_path.get(path)
                    if model:
                        all_models.append(model)

                # Include primary if not already in paths
                primary_path = self._service.get_path_by_hash(sha256)
                if primary_path and primary_path not in paths:
                    primary_model = models_by_path.get(primary_path)
                    if primary_model:
                        all_models.insert(0, primary_model)

                # Apply filters
                filtered = self._apply_duplicate_filters(all_models, filters)

                # Sort: originals first, copies last
                sorted_models = self._sort_duplicate_group(filtered)

                # Format response, filtering out corrupted entries (issue #730)
                group = {"hash": sha256, "models": []}
                for model in sorted_models:
                    formatted = await self._service.format_response(model)
                    if formatted is not None:
                        group["models"].append(formatted)

                # Only include groups with 2+ models after filtering
                if len(group["models"]) > 1:
                    result.append(group)

            return web.json_response(
                {"success": True, "duplicates": result, "count": len(result)}
            )
        except Exception as exc:
            self._logger.error(
                "Error finding duplicate %ss: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    def _parse_duplicate_filters(self, request: web.Request) -> Dict[str, Any]:
        """Parse filter parameters from the request for duplicate finding."""
        return {
            "base_models": request.query.getall("base_model", []),
            "tag_include": request.query.getall("tag_include", []),
            "tag_exclude": request.query.getall("tag_exclude", []),
            "model_types": request.query.getall("model_type", []),
            "folder": request.query.get("folder"),
            "favorites_only": request.query.get("favorites_only", "").lower() == "true",
        }

    def _apply_duplicate_filters(
        self, models: List[Dict[str, Any]], filters: Dict[str, Any]
    ) -> List[Dict[str, Any]]:
        """Apply filters to a list of models within a duplicate group."""
        result = models

        # Apply base model filter
        if filters.get("base_models"):
            base_set = set(filters["base_models"])
            result = [m for m in result if m.get("base_model") in base_set]

        # Apply tag filters (include)
        for tag in filters.get("tag_include", []):
            if tag == "__no_tags__":
                result = [m for m in result if not m.get("tags")]
            else:
                result = [m for m in result if tag in (m.get("tags") or [])]

        # Apply tag filters (exclude)
        for tag in filters.get("tag_exclude", []):
            if tag == "__no_tags__":
                result = [m for m in result if m.get("tags")]
            else:
                result = [m for m in result if tag not in (m.get("tags") or [])]

        # Apply model type filter
        if filters.get("model_types"):
            type_set = {t.lower() for t in filters["model_types"]}
            result = [
                m for m in result if (m.get("model_type") or "").lower() in type_set
            ]

        # Apply folder filter
        if filters.get("folder"):
            # Match the folder and its subfolders, not "SDXL_old" for "SDXL"
            folder = filters["folder"].rstrip("/")
            result = [
                m
                for m in result
                if m.get("folder", "") == folder
                or m.get("folder", "").startswith(f"{folder}/")
            ]

        # Apply favorites filter
        if filters.get("favorites_only"):
            result = [m for m in result if m.get("favorite", False)]

        return result

    def _sort_duplicate_group(
        self, models: List[Dict[str, Any]]
    ) -> List[Dict[str, Any]]:
        """Sort models: originals first (left), copies (with -????. pattern) last (right)."""
        if len(models) <= 1:
            return models

        min_len = min(len(m.get("file_name", "")) for m in models)

        def copy_score(m):
            fn = m.get("file_name", "")
            score = 0
            # Match -0001.safetensors, -1234.safetensors etc.
            if re.search(r"-\d{4}\.", fn):
                score += 100
            # Match (1), (2) etc.
            if re.search(r"\(\d+\)", fn):
                score += 50
            # Match 'copy' in filename
            if "copy" in fn.lower():
                score += 50
            # Longer filenames are more likely copies
            score += len(fn) - min_len
            return (score, fn.lower())

        return sorted(models, key=copy_score)

    async def find_filename_conflicts(self, request: web.Request) -> web.Response:
        try:
            settings = get_settings_manager()
            if settings.get("lora_syntax_format", "legacy") == "full":
                return web.json_response(
                    {"success": True, "conflicts": [], "count": 0}
                )

            duplicates = self._service.find_duplicate_filenames()
            result = []
            cache = await self._service.scanner.get_cached_data()
            for filename, paths in duplicates.items():
                group = {"filename": filename, "models": []}
                for path in paths:
                    model = next(
                        (m for m in cache.raw_data if m["file_path"] == path), None
                    )
                    if model:
                        formatted = await self._service.format_response(model)
                        if formatted is not None:
                            group["models"].append(formatted)
                hash_val = self._service.scanner.get_hash_by_filename(filename)
                if hash_val:
                    main_path = self._service.get_path_by_hash(hash_val)
                    if main_path and main_path not in paths:
                        main_model = next(
                            (m for m in cache.raw_data if m["file_path"] == main_path),
                            None,
                        )
                        if main_model:
                            formatted = await self._service.format_response(main_model)
                            if formatted is not None:
                                group["models"].insert(0, formatted)
                if group["models"]:
                    result.append(group)
            return web.json_response(
                {"success": True, "conflicts": result, "count": len(result)}
            )
        except Exception as exc:
            self._logger.error(
                "Error finding filename conflicts for %ss: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_model_notes(self, request: web.Request) -> web.Response:
        try:
            model_name = request.query.get("name")
            if not model_name:
                return web.Response(
                    text=f"{self._service.model_type.capitalize()} file name is required",
                    status=400,
                )
            result = await self._service.get_model_notes(model_name)
            if result is not None:
                return web.json_response({
                    "success": True,
                    "notes": result["notes"],
                    "file_path": result["file_path"],
                })
            return web.json_response(
                {
                    "success": False,
                    "error": f"{self._service.model_type.capitalize()} not found in cache",
                },
                status=404,
            )
        except Exception as exc:
            self._logger.error(
                "Error getting %s notes: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_model_preview_url(self, request: web.Request) -> web.Response:
        try:
            model_name = request.query.get("name")
            if not model_name:
                return web.Response(
                    text=f"{self._service.model_type.capitalize()} file name is required",
                    status=400,
                )
            include_license_flags = request.query.get(
                "license_flags", ""
            ).strip().lower() in {"1", "true", "yes", "on"}
            preview_url = await self._service.get_model_preview_url(model_name)
            if preview_url:
                response_payload: dict[str, object] = {
                    "success": True,
                    "preview_url": preview_url,
                }
                if include_license_flags:
                    model_data = await self._service.get_model_info_by_name(model_name)
                    # Only return license_flags when real CivitAI model license
                    # data exists. This mirrors ModelModal's guard
                    # (modelData?.civitai?.model) so the preview tooltip never
                    # shows misleading license icons for HF or other models
                    # without actual license metadata.
                    civitai_data = (model_data or {}).get("civitai") or {}
                    has_license_data = (
                        isinstance(civitai_data, dict)
                        and isinstance(civitai_data.get("model"), dict)
                    )
                    if has_license_data:
                        license_flags = (model_data or {}).get("license_flags")
                        if license_flags is not None:
                            response_payload["license_flags"] = int(license_flags)
                    # Include the user's license icon style preference so the
                    # ComfyUI tooltip can pick the right set without a separate
                    # API call.
                    try:
                        settings = get_settings_manager()
                        response_payload["use_new_license_icons"] = settings.get("use_new_license_icons", True)
                    except Exception:
                        pass
                return web.json_response(response_payload)
            return web.json_response(
                {
                    "success": False,
                    "error": f"No preview URL found for the specified {self._service.model_type}",
                },
                status=404,
            )
        except Exception as exc:
            self._logger.error(
                "Error getting %s preview URL: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_model_civitai_url(self, request: web.Request) -> web.Response:
        try:
            model_name = request.query.get("name")
            if not model_name:
                return web.Response(
                    text=f"{self._service.model_type.capitalize()} file name is required",
                    status=400,
                )
            result = await self._service.get_model_civitai_url(model_name)
            if result["civitai_url"]:
                return web.json_response({"success": True, **result})
            return web.json_response(
                {
                    "success": False,
                    "error": f"No Civitai data found for the specified {self._service.model_type}",
                },
                status=404,
            )
        except Exception as exc:
            self._logger.error(
                "Error getting %s Civitai URL: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_model_metadata(self, request: web.Request) -> web.Response:
        try:
            file_path = request.query.get("file_path")
            if not file_path:
                return web.Response(text="File path is required", status=400)
            metadata, partial, offline = await self._service.get_model_metadata_with_fallback(
                file_path
            )
            if metadata is not None:
                return web.json_response(
                    {
                        "success": True,
                        "metadata": metadata,
                        # ``partial``: rebuilt from the cache because the
                        # .metadata.json could not be read (offline drive,
                        # unmounted share, missing/corrupt sidecar).
                        # ``offline``: the model path is not under a reachable
                        # root, so file actions will fail even when the sidecar
                        # itself is readable (centralized sidecar storage).
                        "partial": partial,
                        "offline": offline,
                    }
                )
            return web.json_response(
                {
                    "success": False,
                    "error": f"{self._service.model_type.capitalize()} not found or no CivitAI metadata available",
                },
                status=404,
            )
        except Exception as exc:
            self._logger.error(
                "Error getting %s metadata: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_model_details(self, request: web.Request) -> web.Response:
        """Local cached details for deep links and the detail focus sheet."""
        from .model_query_support import build_model_details_response

        return await build_model_details_response(
            self._service,
            request,
            logger=self._logger,
            settings_manager_factory=get_settings_manager,
        )

    async def get_folder_index(self, request: web.Request) -> web.Response:
        """Complete library-relative folder tree with subtree counts from cache."""
        from .model_query_support import build_folder_index_response

        return await build_folder_index_response(
            self._service,
            request,
            cache_owner=self,
            logger=self._logger,
        )

    async def get_model_description(self, request: web.Request) -> web.Response:
        try:
            file_path = request.query.get("file_path")
            if not file_path:
                return web.Response(text="File path is required", status=400)
            description = await self._service.get_model_description(file_path)
            if description is not None:
                return web.json_response({"success": True, "description": description})
            return web.json_response(
                {
                    "success": False,
                    "error": f"{self._service.model_type.capitalize()} not found or no description available",
                },
                status=404,
            )
        except Exception as exc:
            self._logger.error(
                "Error getting %s description: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_relative_paths(self, request: web.Request) -> web.Response:
        try:
            search = request.query.get("search", "").strip()
            limit = min(int(request.query.get("limit", "15")), 100)
            offset = max(0, int(request.query.get("offset", "0")))

            folder = request.query.get("folder")
            recursive = request.query.get("recursive", "true").lower() == "true"
            base_models = list(request.query.getall("base_model", []))
            model_types = list(request.query.getall("model_type", []))

            tag_filters: Dict[str, str] = {}
            for tag in request.query.getall("tag_include", []):
                if tag:
                    tag_filters[tag] = "include"
            for tag in request.query.getall("tag_exclude", []):
                if tag:
                    tag_filters[tag] = "exclude"

            auto_tag_filters: Dict[str, str] = {}
            for tag in request.query.getall("auto_tag_include", []):
                if tag:
                    auto_tag_filters[tag] = "include"
            for tag in request.query.getall("auto_tag_exclude", []):
                if tag:
                    auto_tag_filters[tag] = "exclude"

            tag_logic = request.query.get("tag_logic", "any").lower()
            if tag_logic not in ("any", "all"):
                tag_logic = "any"

            credit_required = request.query.get("credit_required")
            if credit_required is not None:
                credit_required = credit_required.lower() not in ("false", "0", "")

            allow_selling_generated_content = request.query.get(
                "allow_selling_generated_content"
            )
            if allow_selling_generated_content is not None:
                allow_selling_generated_content = (
                    allow_selling_generated_content.lower() not in ("false", "0", "")
                )

            license_permissions = _parse_license_permissions(request)

            # When requested, merge the manager page's active filters stored
            # server-side. Explicit query parameters take precedence over the
            # stored values.
            use_active_filters = (
                request.query.get("use_active_filters", "").lower() in ("1", "true")
            )
            if use_active_filters:
                stored = ActiveFiltersStore.get_instance().get_filters(
                    self._service.model_type
                )
                injected = active_filters_to_query_kwargs(stored)
                if folder is None and "folder" in injected:
                    folder = injected["folder"]
                if "recursive" not in request.query and "recursive" in injected:
                    recursive = injected["recursive"]
                if not base_models and injected.get("base_models"):
                    base_models = injected["base_models"]
                if not model_types and injected.get("model_types"):
                    model_types = injected["model_types"]
                if not tag_filters and injected.get("tags"):
                    tag_filters = injected["tags"]
                if not auto_tag_filters and injected.get("auto_tags"):
                    auto_tag_filters = injected["auto_tags"]
                if "tag_logic" not in request.query and injected.get("tag_logic"):
                    injected_logic = str(injected["tag_logic"]).lower()
                    if injected_logic in ("any", "all"):
                        tag_logic = injected_logic
                if credit_required is None and "credit_required" in injected:
                    credit_required = injected["credit_required"]
                if (
                    allow_selling_generated_content is None
                    and "allow_selling_generated_content" in injected
                ):
                    allow_selling_generated_content = injected[
                        "allow_selling_generated_content"
                    ]
                if not license_permissions and injected.get("license_permissions"):
                    license_permissions = injected["license_permissions"]

            # The presence of the recursive param (always sent by the loras
            # widget when filter mode is on) signals that the filter pipeline
            # must run even when no concrete filter is set, so global settings
            # like show_only_sfw stay consistent with the list endpoint.
            apply_filters = (
                use_active_filters
                or "recursive" in request.query
                or folder is not None
                or bool(base_models)
                or bool(model_types)
                or bool(tag_filters)
                or bool(auto_tag_filters)
                or credit_required is not None
                or allow_selling_generated_content is not None
                or bool(license_permissions)
            )

            match_model_name = request.query.get("match_model_name", "").lower() in (
                "1",
                "true",
            )
            include_model_name = request.query.get("include_model_name", "").lower() in (
                "1",
                "true",
            )

            search_kwargs = dict(
                folder=folder,
                recursive=recursive,
                base_models=base_models,
                model_types=model_types,
                tags=tag_filters,
                auto_tags=auto_tag_filters,
                tag_logic=tag_logic,
                credit_required=credit_required,
                allow_selling_generated_content=allow_selling_generated_content,
                license_permissions=license_permissions,
                apply_filters=apply_filters,
            )

            if match_model_name or include_model_name:
                matches = await self._service.search_relative_path_matches(
                    search,
                    limit,
                    offset,
                    match_model_name=match_model_name,
                    **search_kwargs,
                )
                payload = {
                    "success": True,
                    "relative_paths": [match["relative_path"] for match in matches],
                }
                if include_model_name:
                    payload["items"] = matches
                return web.json_response(payload)

            matching_paths = await self._service.search_relative_paths(
                search,
                limit,
                offset,
                **search_kwargs,
            )
            return web.json_response(
                {"success": True, "relative_paths": matching_paths}
            )
        except Exception as exc:
            self._logger.error(
                "Error getting relative paths for autocomplete: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def update_active_filters(self, request: web.Request) -> web.Response:
        """Store the manager page's active filters for this model type."""
        try:
            payload = await request.json()
        except Exception:
            return web.json_response(
                {"success": False, "error": "Invalid JSON body"}, status=400
            )

        if not isinstance(payload, dict):
            return web.json_response(
                {"success": False, "error": "Body must be a JSON object"}, status=400
            )

        try:
            ActiveFiltersStore.get_instance().set_filters(
                self._service.model_type, payload
            )
            return web.json_response({"success": True})
        except Exception as exc:
            self._logger.error(
                "Error updating active filters for %s: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_active_filters(self, request: web.Request) -> web.Response:
        """Return the stored active filters for this model type."""
        try:
            filters = ActiveFiltersStore.get_instance().get_filters(
                self._service.model_type
            )
            return web.json_response({"success": True, "filters": filters})
        except Exception as exc:
            self._logger.error(
                "Error getting active filters for %s: %s",
                self._service.model_type,
                exc,
                exc_info=True,
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)


def _is_truthy(value: Any) -> bool:
    """Parse an optional boolean flag from a query string or JSON body.

    Strict: only ``True``/``1`` and the strings ``1``/``true``/``yes``/``on``
    count, so ``"false"`` or ``0`` stay false.
    """
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}


class ModelDownloadHandler:
    """Coordinate downloads and progress reporting."""

    def __init__(
        self,
        *,
        ws_manager: WebSocketManager,
        logger: logging.Logger,
        download_use_case: DownloadModelUseCase,
        download_coordinator: DownloadCoordinator,
    ) -> None:
        self._ws_manager = ws_manager
        self._logger = logger
        self._download_use_case = download_use_case
        self._download_coordinator = download_coordinator

    async def download_model(self, request: web.Request) -> web.Response:
        try:
            payload = await request.json()
            result = await self._download_use_case.execute(payload)
            if not result.get("success", False):
                status = 429 if result.get("reason") == "rate_limited" else 500
                return web.json_response(result, status=status)
            return web.json_response(result)
        except DownloadModelValidationError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except DownloadModelEarlyAccessError as exc:
            self._logger.warning("Early access error: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=401)
        except Exception as exc:
            error_message = str(exc)
            self._logger.error(
                "Error downloading model: %s", error_message, exc_info=True
            )
            return web.json_response(
                {"success": False, "error": error_message}, status=500
            )

    async def download_model_get(self, request: web.Request) -> web.Response:
        try:
            model_id = request.query.get("model_id")
            if not model_id:
                return web.Response(
                    status=400,
                    text="Missing required parameter: Please provide 'model_id'",
                )

            model_version_id = request.query.get("model_version_id")
            download_id = request.query.get("download_id")
            use_default_paths = (
                request.query.get("use_default_paths", "false").lower() == "true"
            )
            source = request.query.get("source")
            file_params_json = request.query.get("file_params")

            data = {"model_id": model_id, "use_default_paths": use_default_paths}
            if model_version_id:
                data["model_version_id"] = model_version_id
            if download_id:
                data["download_id"] = download_id
            if source:
                data["source"] = source
            if file_params_json:
                import json

                try:
                    # Normalize falsy payloads (e.g. {}) to None (#1058)
                    data["file_params"] = json.loads(file_params_json) or None
                except json.JSONDecodeError:
                    self._logger.warning(
                        "Invalid file_params JSON: %s", file_params_json
                    )

            loop = asyncio.get_event_loop()
            future = loop.create_future()
            future.set_result(data)

            mock_request = type("MockRequest", (), {"json": lambda self=None: future})()
            result = await self._download_use_case.execute(data)
            if not result.get("success", False):
                status = 429 if result.get("reason") == "rate_limited" else 500
                return web.json_response(result, status=status)
            return web.json_response(result)
        except DownloadModelValidationError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except DownloadModelEarlyAccessError as exc:
            self._logger.warning("Early access error: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=401)
        except Exception as exc:
            self._logger.error(
                "Error downloading model via GET: %s", exc, exc_info=True
            )
            return web.Response(status=500, text=str(exc))

    async def skip_download_get(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "Download ID is required"}, status=400
                )
            result = await self._download_coordinator.skip_download(download_id)
            return web.json_response(result)
        except Exception as exc:
            self._logger.error(
                "Error skipping download via GET: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def cancel_download_get(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "Download ID is required"}, status=400
                )
            result = await self._download_coordinator.cancel_download(download_id)
            return web.json_response(result)
        except Exception as exc:
            self._logger.error(
                "Error cancelling download via GET: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def pause_download_get(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "Download ID is required"}, status=400
                )
            result = await self._download_coordinator.pause_download(download_id)
            status = 200 if result.get("success") else 400
            return web.json_response(result, status=status)
        except Exception as exc:
            self._logger.error("Error pausing download via GET: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def resume_download_get(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "Download ID is required"}, status=400
                )
            result = await self._download_coordinator.resume_download(download_id)
            status = 200 if result.get("success") else 400
            return web.json_response(result, status=status)
        except Exception as exc:
            self._logger.error(
                "Error resuming download via GET: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_download_progress(self, request: web.Request) -> web.Response:
        try:
            download_id = request.match_info.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "Download ID is required"}, status=400
                )
            progress_data = self._ws_manager.get_download_progress(download_id)
            if progress_data is None:
                return web.json_response(
                    {"success": False, "error": "Download ID not found"}, status=404
                )
            response_payload = {
                "success": True,
                "progress": progress_data.get("progress", 0),
                "bytes_downloaded": progress_data.get("bytes_downloaded"),
                "total_bytes": progress_data.get("total_bytes"),
                "bytes_per_second": progress_data.get("bytes_per_second", 0.0),
            }

            status = progress_data.get("status")
            if status and status != "progress":
                response_payload["status"] = status
                if "message" in progress_data:
                    response_payload["message"] = progress_data["message"]
                # Post-transfer stage (indexing / source metadata); polling
                # consumers need it to tell "working" from "stuck".
                for field in ("stage", "platform"):
                    if field in progress_data:
                        response_payload[field] = progress_data[field]
            elif status is None and "message" in progress_data:
                response_payload["message"] = progress_data["message"]

            return web.json_response(response_payload)
        except Exception as exc:
            self._logger.error(
                "Error getting download progress: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    # ------------------------------------------------------------------
    # Download queue / history handlers
    # ------------------------------------------------------------------

    async def get_download_queue(self, request: web.Request) -> web.Response:
        try:
            service = await DownloadQueueService.get_instance()
            queue = await service.get_queue()
            stats = await service.get_stats()
            return web.json_response({"success": True, "queue": queue, "stats": stats})
        except Exception as exc:
            self._logger.error(
                "Error getting download queue: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def add_to_download_queue(self, request: web.Request) -> web.Response:
        try:
            import uuid

            download_id = request.query.get("download_id") or str(uuid.uuid4())
            model_id_str = request.query.get("model_id")
            model_version_id_str = request.query.get("model_version_id")
            model_name = request.query.get("model_name", "")
            version_name = request.query.get("version_name", "")
            thumbnail_url = request.query.get("thumbnail_url", "")
            source = request.query.get("source")
            file_params_json = request.query.get("file_params")

            model_id = int(model_id_str) if model_id_str else None
            model_version_id = int(model_version_id_str) if model_version_id_str else None
            # Normalize falsy payloads (e.g. {}) to None (#1058)
            file_params = (json.loads(file_params_json) if file_params_json else None) or None

            resolved = {}
            if self._download_coordinator is not None:
                try:
                    resolved = await self._download_coordinator.resolve_download_target({
                        "model_id": model_id,
                        "model_version_id": model_version_id,
                        "source": source,
                        "file_params": file_params,
                    })
                except Exception as exc:
                    # Queueing remains available during metadata outages. The
                    # queue service conservatively dedups these unresolved rows.
                    self._logger.warning("Could not canonicalize download target: %s", exc)

            model_id = resolved.get("model_id", model_id)
            model_version_id = resolved.get("model_version_id", model_version_id)
            model_name = model_name or resolved.get("model_name", "")
            version_name = version_name or resolved.get("version_name", "")
            file_params = resolved.get("file_params", file_params)

            service = await DownloadQueueService.get_instance()
            item = await service.add_to_queue(
                download_id=download_id,
                model_id=model_id,
                model_version_id=model_version_id,
                model_name=model_name,
                version_name=version_name,
                thumbnail_url=thumbnail_url,
                source=source,
                file_params=file_params,
            )
            duplicate = item.pop("duplicate", False)
            return web.json_response({
                "success": True,
                "queued": bool(item) and not duplicate,
                "duplicate": duplicate,
                "reason": "already_queued" if duplicate else None,
                "item": item,
            })
        except Exception as exc:
            self._logger.error(
                "Error adding to download queue: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def remove_from_download_queue(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "download_id is required"}, status=400
                )

            service = await DownloadQueueService.get_instance()
            removed = await service.remove_from_queue(download_id)
            return web.json_response({"success": removed})
        except Exception as exc:
            self._logger.error(
                "Error removing from download queue: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def move_queue_item_to_top(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "download_id is required"}, status=400
                )

            service = await DownloadQueueService.get_instance()
            moved = await service.move_to_top(download_id)
            return web.json_response({"success": moved})
        except Exception as exc:
            self._logger.error(
                "Error moving queue item to top: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def move_queue_item_to_end(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "download_id is required"}, status=400
                )

            service = await DownloadQueueService.get_instance()
            moved = await service.move_to_end(download_id)
            return web.json_response({"success": moved})
        except Exception as exc:
            self._logger.error(
                "Error moving queue item to end: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def clear_download_queue(self, request: web.Request) -> web.Response:
        try:
            status_filter = request.query.get("status") or None
            service = await DownloadQueueService.get_instance()
            cleared_ids = await service.clear_queue(status_filter=status_filter)
            # Clearing the queue rows alone would orphan any in-memory tasks
            # and persisted aria2 state for those downloads, leaving them
            # polling the daemon invisibly.  Tear that tracking down too.
            try:
                await self._download_coordinator.discard_cleared_downloads(cleared_ids)
            except Exception:
                self._logger.warning(
                    "Failed to discard in-memory state for cleared downloads",
                    exc_info=True,
                )
            return web.json_response({"success": True, "cleared": len(cleared_ids)})
        except Exception as exc:
            self._logger.error(
                "Error clearing download queue: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_download_history(self, request: web.Request) -> web.Response:
        try:
            limit = min(int(request.query.get("limit", "50")), 500)
            offset = int(request.query.get("offset", "0"))
            status_filter = request.query.get("status") or None
            service = await DownloadQueueService.get_instance()
            result = await service.get_history(
                limit=limit, offset=offset, status_filter=status_filter
            )
            return web.json_response(
                {
                    "success": True,
                    "items": result["items"],
                    "total": result["total"],
                    "limit": result["limit"],
                    "offset": result["offset"],
                }
            )
        except Exception as exc:
            self._logger.error(
                "Error getting download history: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def clear_download_history(self, request: web.Request) -> web.Response:
        try:
            status_filter = request.query.get("status") or None
            service = await DownloadQueueService.get_instance()
            cleared = await service.clear_history(status_filter=status_filter)
            return web.json_response({"success": True, "cleared": cleared})
        except Exception as exc:
            self._logger.error(
                "Error clearing download history: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def delete_download_history_item(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            id_str = request.query.get("id")
            item_id = int(id_str) if id_str else None

            if not download_id and not item_id:
                return web.json_response(
                    {"success": False, "error": "id or download_id is required"},
                    status=400,
                )

            service = await DownloadQueueService.get_instance()
            deleted = await service.delete_history_item(
                id=item_id, download_id=download_id
            )
            return web.json_response({"success": deleted})
        except Exception as exc:
            self._logger.error(
                "Error deleting download history item: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def retry_download_from_history(self, request: web.Request) -> web.Response:
        try:
            download_id = request.query.get("download_id")
            id_str = request.query.get("id")
            item_id = int(id_str) if id_str else None
            # ``start=true`` runs the retried download on the backend. The
            # companion extension omits it (it drains the queue itself); a
            # client without the extension would otherwise leave the row
            # ``queued`` forever, since the SQLite queue has no executor.
            start = _is_truthy(request.query.get("start"))

            if not download_id and not item_id:
                return web.json_response(
                    {"success": False, "error": "id or download_id is required"},
                    status=400,
                )

            service = await DownloadQueueService.get_instance()
            item = await service.retry_from_history(
                item_id=item_id, download_id=download_id
            )
            if item is None:
                # Missing or non-retryable history entry is a business
                # outcome, not a routing error: 200 lets the extension's
                # apiFetch 404-fallback and error middleware stay quiet.
                return web.json_response(
                    {"success": False, "error": "History item not found or not retryable"}
                )
            if not start:
                return web.json_response({"success": True, "item": item})

            result = await self._start_queued_download(item)
            payload = dict(result)
            payload["item"] = item
            payload["started"] = True
            if not result.get("success", False):
                status = 429 if result.get("reason") == "rate_limited" else 500
                return web.json_response(payload, status=status)
            return web.json_response(payload)
        except DownloadModelValidationError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except DownloadModelEarlyAccessError as exc:
            self._logger.warning("Early access error: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=401)
        except Exception as exc:
            self._logger.error(
                "Error retrying download from history: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def _start_queued_download(self, item: dict[str, Any]) -> dict[str, Any]:
        """Start a re-queued download without a client-side executor.

        ``retry_from_history`` only writes a ``queued`` row. The queue is
        normally drained by the companion browser extension, so callers
        without it (headless or third-party integrations) pass
        ``start=true`` to have the backend run the download now. The payload
        mirrors what the extension sends on retry, and reuses the re-queued
        ``download_id`` so the normal status transitions keep updating the
        same row.
        """
        file_params: Any = item.get("file_params")
        if isinstance(file_params, str):
            try:
                file_params = json.loads(file_params) or None
            except json.JSONDecodeError:
                file_params = None

        payload = {
            "model_id": item.get("model_id"),
            "model_version_id": item.get("model_version_id"),
            "download_id": item.get("download_id"),
            "use_default_paths": True,
            "source": item.get("source") or "retry",
            "file_params": file_params or None,
        }
        return await self._download_use_case.execute(payload)

    async def retry_all_failed_downloads(self, request: web.Request) -> web.Response:
        try:
            service = await DownloadQueueService.get_instance()
            retry_count = await service.retry_all_failed()
            return web.json_response({"success": True, "retry_count": retry_count})
        except Exception as exc:
            self._logger.error(
                "Error retrying all failed downloads: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def complete_download_in_queue(self, request: web.Request) -> web.Response:
        """Atomically move a download from queue to history with terminal status."""
        try:
            download_id = request.query.get("download_id")
            if not download_id:
                return web.json_response(
                    {"success": False, "error": "download_id is required"}, status=400
                )
            status = request.query.get("status", "completed")
            error = request.query.get("error")
            file_path = request.query.get("file_path")
            try:
                bytes_downloaded = int(request.query.get("bytes_downloaded", "0"))
            except (TypeError, ValueError):
                bytes_downloaded = 0
            total_bytes_raw = request.query.get("total_bytes")
            total_bytes = int(total_bytes_raw) if total_bytes_raw else None
            completed_at_raw = request.query.get("completed_at")
            completed_at = float(completed_at_raw) if completed_at_raw else None

            cancel_requested = status.strip().lower() in {"canceled", "cancelled"}
            cancelled_active = False
            if cancel_requested and self._download_coordinator is not None:
                # The companion extension records a cancel locally before the
                # backend answers, and may mark an item canceled while this
                # backend is still transferring it (for example when the
                # extension shows it as queued). Stop that worker before
                # moving the row out of the queue, or the transfer would keep
                # running with no queue record left to cancel.
                is_active = False
                checker = getattr(self._download_coordinator, "has_active_download", None)
                if checker is not None:
                    try:
                        is_active = bool(await checker(download_id))
                    except Exception:
                        self._logger.warning(
                            "Failed to check active state for download %s while cancelling",
                            download_id,
                            exc_info=True,
                        )
                if is_active:
                    self._logger.info(
                        "Queue item %s marked canceled while active; stopping backend task",
                        download_id,
                    )
                    cancel_result = await self._download_coordinator.cancel_download(
                        download_id
                    )
                    if not cancel_result.get("success"):
                        if cancel_result.get("error") == "Download task not found":
                            # The worker finished between the activity check and
                            # the cancel request; fall through to the terminal
                            # transition as usual.
                            is_active = False
                        else:
                            self._logger.warning(
                                "Failed to stop active download %s while marking it "
                                "canceled: %s",
                                download_id,
                                cancel_result.get("error") or cancel_result,
                            )
                            return web.json_response(cancel_result)
                    else:
                        cancelled_active = True

            service = await DownloadQueueService.get_instance()
            item = await service.complete_download(
                download_id=download_id,
                status=status,
                error=error,
                file_path=file_path,
                bytes_downloaded=bytes_downloaded,
                total_bytes=total_bytes,
                completed_at=completed_at,
            )
            if item is None:
                if cancelled_active:
                    # The worker's cancellation handler already moved the row
                    # into history as canceled.
                    return web.json_response(
                        {"success": True, "item": None, "canceled": True}
                    )
                if cancel_requested:
                    self._logger.info(
                        "Queue complete (canceled) for download %s: no queue row "
                        "and no active task found",
                        download_id,
                    )
                # A missing queue item (already completed, or never queued) is
                # a normal business outcome, not a routing error. Return 200
                # so the browser extension's apiFetch 404-fallback and the
                # error middleware stay quiet.
                return web.json_response(
                    {"success": False, "error": "Download not found in queue"}
                )
            return web.json_response({"success": True, "item": item})
        except Exception as exc:
            self._logger.error(
                "Error completing download: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_download_stats(self, request: web.Request) -> web.Response:
        try:
            service = await DownloadQueueService.get_instance()
            stats = await service.get_stats()
            return web.json_response({"success": True, "stats": stats})
        except Exception as exc:
            self._logger.error(
                "Error getting download stats: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def update_download_queue_status(self, request: web.Request) -> web.Response:
        """Update the status of a queue item (non-terminal transitions).

        Supported transitions include ``queued → downloading``,
        ``downloading → paused``, ``paused → downloading``, etc.
        Terminal transitions (``completed``, ``failed``, ``canceled``)
        should use ``complete_download_in_queue`` instead.
        """
        try:
            download_id = request.query.get("download_id")
            status = request.query.get("status")
            if not download_id or not status:
                return web.json_response(
                    {
                        "success": False,
                        "error": "download_id and status are required",
                    },
                    status=400,
                )
            service = await DownloadQueueService.get_instance()
            updated = await service.update_status(download_id, status)
            if not updated:
                # Same rationale as complete_download_in_queue: a missing
                # queue item is a business outcome, not a routing error.
                return web.json_response(
                    {"success": False, "error": "Download not found in queue"}
                )
            return web.json_response({"success": True})
        except Exception as exc:
            self._logger.error(
                "Error updating download queue status: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class ModelCivitaiHandler:
    """CivitAI integration endpoints."""

    def __init__(
        self,
        *,
        service,
        settings_service: SettingsManager,
        ws_manager: WebSocketManager,
        logger: logging.Logger,
        metadata_provider_factory: Callable[[], Awaitable[Any]],
        validate_model_type: Callable[[str], bool],
        expected_model_types: Callable[[], str],
        find_model_file: Callable[
            [Iterable[Mapping[str, object]]], Optional[Mapping[str, object]]
        ],
        metadata_sync: MetadataSyncService,
        metadata_refresh_use_case: BulkMetadataRefreshUseCase,
        metadata_progress_callback: MetadataRefreshProgressReporter,
    ) -> None:
        self._service = service
        self._settings = settings_service
        self._ws_manager = ws_manager
        self._logger = logger
        self._metadata_provider_factory = metadata_provider_factory
        self._validate_model_type = validate_model_type
        self._expected_model_types = expected_model_types
        self._find_model_file = find_model_file
        self._metadata_sync = metadata_sync
        self._metadata_refresh_use_case = metadata_refresh_use_case
        self._metadata_progress_callback = metadata_progress_callback
        self._metadata_refresh_lock = asyncio.Lock()

    async def fetch_all_civitai(self, request: web.Request) -> web.Response:
        if self._metadata_refresh_lock.locked():
            return web.json_response(
                {"success": False, "error": "Bulk metadata refresh is already running"},
                status=409,
            )
        try:
            async with self._metadata_refresh_lock:
                result = await self._metadata_refresh_use_case.execute_with_error_handling(
                    progress_callback=self._metadata_progress_callback
                )
                return web.json_response(result)
        except Exception as exc:
            self._logger.error(
                "Error in fetch_all_civitai for %ss: %s",
                self._service.model_type, exc,
                exc_info=True,
            )
            return web.Response(text=str(exc), status=500)

    async def get_civitai_versions(self, request: web.Request) -> web.Response:
        try:
            model_id = request.match_info["model_id"]
            metadata_provider = await self._metadata_provider_factory()
            try:
                response = await metadata_provider.get_model_versions(model_id)
            except ResourceNotFoundError as exc:
                return web.json_response({"error": str(exc)}, status=404)
            if not response or not response.get("modelVersions"):
                return web.Response(status=404, text="Model not found")

            versions = response.get("modelVersions", [])
            model_type = response.get("type", "")
            if not self._validate_model_type(model_type):
                return web.json_response(
                    {
                        "error": f"Model type mismatch. Expected {self._expected_model_types()}, got {model_type}"
                    },
                    status=400,
                )

            # The model-level response omits usageControl, which tells the
            # download review whether a version is Generation-Only. Enrich
            # before returning the list so those versions are disabled there
            # instead of failing after the download starts.
            await enrich_versions_with_usage_control(metadata_provider, versions)

            cache = await self._service.scanner.get_cached_data()
            version_index = cache.version_index
            downloaded_version_ids: set[int] = set()
            try:
                history_service = await ServiceRegistry.get_downloaded_version_history_service()
                downloaded_version_ids = set(
                    await history_service.get_downloaded_version_ids(
                        self._service.model_type,
                        int(model_id),
                    )
                )
            except Exception as exc:  # pragma: no cover - defensive logging
                self._logger.debug(
                    "Failed to load download history for CivitAI versions: %s",
                    exc,
                )

            # Model-level tags travel with each version so the download
            # location step can preview download_root_rules tag matches.
            model_tags = response.get("tags") or []
            model_name = response.get("name") or ""

            for version in versions:
                version["modelTags"] = model_tags
                version["modelName"] = model_name
                version["modelType"] = model_type
                version_id = None
                version_id_raw = version.get("id")
                if version_id_raw is not None:
                    try:
                        version_id = int(str(version_id_raw))
                    except (TypeError, ValueError):
                        version_id = None

                cache_entry = (
                    version_index.get(version_id)
                    if (version_id is not None and version_index)
                    else None
                )
                version["existsLocally"] = cache_entry is not None
                version["hasBeenDownloaded"] = (
                    version_id in downloaded_version_ids if version_id is not None else False
                )
                if cache_entry and isinstance(cache_entry, Mapping):
                    local_path = cache_entry.get("file_path")
                    if local_path:
                        version["localPath"] = local_path
                else:
                    version.pop("localPath", None)

                # Per-file downloaded state so multi-file versions can show
                # which individual files are already in the library (#1058)
                local_entries: List[Any] = []
                if version_id is not None and cache:
                    files_getter = getattr(cache, "get_files_by_version_id", None)
                    if files_getter is not None:
                        local_entries = files_getter(version_id)
                    elif cache_entry is not None:
                        local_entries = [cache_entry]
                version["downloadedFiles"] = self._match_downloaded_files(
                    version, local_entries
                )

                model_file = (
                    self._find_model_file(version.get("files", []))
                    if isinstance(version.get("files"), Iterable)
                    else None
                )
                if model_file and isinstance(model_file, Mapping):
                    version["modelSizeKB"] = model_file.get("sizeKB")
            return web.json_response(versions)
        except Exception as exc:
            self._logger.error(
                "Error fetching %s model versions: %s", self._service.model_type, exc
            )
            return web.Response(status=500, text=str(exc))

    @staticmethod
    def _match_downloaded_files(
        version: Mapping[str, Any], local_entries: List[Any]
    ) -> List[Dict[str, Any]]:
        """Map local library entries back to individual files of a version.

        Matching follows rule D2 (#1058): SHA256 is authoritative when the
        local entry carries one (for a converted legacy checkpoint also the
        hash of the file it was downloaded as); otherwise fall back to
        extension-less file name equality. Returns ``[{fileId, fileName, filePath}]``.
        """
        files = version.get("files")
        if not isinstance(files, list) or not local_entries:
            return []

        by_hash: Dict[str, Mapping[str, Any]] = {}
        by_name: Dict[str, Mapping[str, Any]] = {}
        for file_info in files:
            if not isinstance(file_info, Mapping):
                continue
            sha = str(
                (file_info.get("hashes") or {}).get("SHA256") or ""
            ).strip().lower()
            if sha:
                by_hash.setdefault(sha, file_info)
            name = str(file_info.get("name") or "").strip()
            if name:
                by_name.setdefault(os.path.splitext(name)[0], file_info)

        downloaded: List[Dict[str, Any]] = []
        seen_keys: set = set()
        for entry in local_entries:
            if not isinstance(entry, Mapping):
                continue
            matched: Optional[Mapping[str, Any]] = None
            local_hash = str(entry.get("sha256") or "").strip().lower()
            if local_hash:
                matched = by_hash.get(local_hash) or by_hash.get(
                    get_source_sha256(entry)
                )
            if matched is None:
                local_name = str(entry.get("file_name") or "").strip()
                if local_name:
                    matched = by_name.get(local_name)
            if matched is None:
                continue

            file_id = matched.get("id")
            dedupe_key = file_id if file_id is not None else matched.get("name")
            if dedupe_key in seen_keys:
                continue
            seen_keys.add(dedupe_key)
            downloaded.append(
                {
                    "fileId": file_id,
                    "fileName": matched.get("name"),
                    "filePath": entry.get("file_path"),
                }
            )
        return downloaded

    async def get_civitai_model_by_version(self, request: web.Request) -> web.Response:
        try:
            model_version_id = request.match_info.get("modelVersionId")
            metadata_provider = await self._metadata_provider_factory()
            model, error_msg = await metadata_provider.get_model_version_info(
                model_version_id
            )
            if not model:
                self._logger.warning(
                    "Failed to fetch model version %s: %s", model_version_id, error_msg
                )
                status_code = (
                    404 if error_msg and "not found" in error_msg.lower() else 500
                )
                return web.json_response(
                    {
                        "success": False,
                        "error": error_msg or "Failed to fetch model information",
                    },
                    status=status_code,
                )
            return web.json_response(model)
        except Exception as exc:
            self._logger.error("Error fetching model details: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_civitai_model_by_hash(self, request: web.Request) -> web.Response:
        try:
            hash_value = request.match_info.get("hash")
            metadata_provider = await self._metadata_provider_factory()
            model, error = await metadata_provider.get_model_by_hash(hash_value)
            if error:
                self._logger.warning("Error getting model by hash: %s", error)
                return web.json_response({"success": False, "error": error}, status=404)
            return web.json_response(model)
        except Exception as exc:
            self._logger.error("Error fetching model details by hash: %s", exc)
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class ModelMoveHandler:
    """Move model files between folders."""

    def __init__(
        self, *, move_service: ModelMoveService, logger: logging.Logger
    ) -> None:
        self._move_service = move_service
        self._logger = logger

    async def create_folder(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
        except Exception:
            return web.json_response(
                {"success": False, "error": "Invalid JSON body"}, status=400
            )
        try:
            folder_path = data.get("folder_path")
            if not folder_path:
                return web.json_response(
                    {"success": False, "error": "Folder path is required"}, status=400
                )
            result = await self._move_service.create_folder(folder_path)
            status = 200 if result.get("success") else 400
            return web.json_response(result, status=status)
        except Exception as exc:
            self._logger.error("Error creating folder: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def resolve_folder(self, request: web.Request) -> web.Response:
        """Resolve a library-relative folder onto the roots that hold it.

        The unified folder tree is a merged relative-path namespace, so the
        client cannot tell which root a node came from; this is what lets the
        sidebar act on the directory the user actually sees.
        """
        try:
            folder = request.query.get("folder", "")
            result = self._move_service.resolve_folder(folder)
            status = 200 if result.get("success") else 400
            return web.json_response(result, status=status)
        except Exception as exc:
            self._logger.error("Error resolving folder: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def delete_folder(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
        except Exception:
            return web.json_response(
                {"success": False, "error": "Invalid JSON body"}, status=400
            )
        try:
            folder_path = data.get("folder_path")
            if not folder_path:
                return web.json_response(
                    {"success": False, "error": "Folder path is required"}, status=400
                )
            dry_run = _is_truthy(data.get("dry_run"))
            result = await self._move_service.delete_folder(
                folder_path, dry_run=dry_run
            )
            if result.get("success"):
                if not dry_run:
                    _broadcast_models_changed()
                return web.json_response(result, status=200)

            # "not_empty" / "busy" are conflicts between the tree the client
            # rendered and the on-disk truth; everything else is a bad request.
            code = result.get("code")
            status = 409 if code in ("not_empty", "busy") else 400
            return web.json_response(result, status=status)
        except Exception as exc:
            self._logger.error("Error deleting folder: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def forget_folder(self, request: web.Request) -> web.Response:
        """Drop the records of a folder that no longer exists on disk (#1145).

        The sidebar's delete flow reaches this when the node it holds maps to no
        directory any more: there is nothing to delete, so the only cleanup left
        is forgetting the folder entry and the cached models under it.
        """
        data: Dict[str, Any] = {}
        if request.method == "POST":
            try:
                data = await request.json()
            except Exception:
                data = {}
        folder = str(data.get("folder") or request.query.get("folder") or "").strip()
        if not folder:
            return web.json_response(
                {"success": False, "error": "Folder is required"}, status=400
            )

        try:
            result = await self._move_service.forget_folder(folder)
            if result.get("success"):
                _broadcast_models_changed()
                return web.json_response(result, status=200)

            # `exists` is a conflict between the tree the client rendered and the
            # on-disk truth: the folder is still there, so it must be deleted.
            status = 409 if result.get("code") == "exists" else 400
            return web.json_response(result, status=status)
        except Exception as exc:
            self._logger.error("Error forgetting folder: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def rename_folder(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
        except Exception:
            return web.json_response(
                {"success": False, "error": "Invalid JSON body"}, status=400
            )
        try:
            folder_path = data.get("folder_path")
            new_name = data.get("new_name")
            if not folder_path:
                return web.json_response(
                    {"success": False, "error": "Folder path is required"}, status=400
                )
            if not new_name:
                return web.json_response(
                    {"success": False, "error": "New folder name is required"}, status=400
                )
            result = await self._move_service.rename_folder(folder_path, new_name)
            if result.get("success"):
                if result.get("renamed"):
                    _broadcast_models_changed()
                return web.json_response(result, status=200)

            # A name collision or a staged delete inside the subtree is a
            # conflict with the state the client rendered, not a bad request.
            code = result.get("code")
            status = 409 if code in ("target_exists", "busy") else 400
            return web.json_response(result, status=status)
        except Exception as exc:
            self._logger.error("Error renaming folder: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def move_model(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_path = data.get("file_path")
            target_path = data.get("target_path")
            use_default_paths = data.get("use_default_paths", False)
            if not file_path or not target_path:
                return web.Response(
                    text="File path and target path are required", status=400
                )
            result = await self._move_service.move_model(
                file_path, target_path, use_default_paths=use_default_paths
            )
            if result.get("success"):
                _broadcast_models_changed()
            status = 200 if result.get("success") else 500
            return web.json_response(result, status=status)
        except Exception as exc:
            self._logger.error("Error moving model: %s", exc, exc_info=True)
            return web.Response(text=str(exc), status=500)

    async def move_models_bulk(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
            file_paths = data.get("file_paths", [])
            target_path = data.get("target_path")
            use_default_paths = data.get("use_default_paths", False)
            if not file_paths or not target_path:
                return web.Response(
                    text="File paths and target path are required", status=400
                )
            result = await self._move_service.move_models_bulk(
                file_paths, target_path, use_default_paths=use_default_paths
            )
            if result.get("success"):
                _broadcast_models_changed()
            return web.json_response(result)
        except Exception as exc:
            self._logger.error("Error moving models in bulk: %s", exc, exc_info=True)
            return web.Response(text=str(exc), status=500)


class ModelAutoOrganizeHandler:
    """Manage auto-organize operations."""

    def __init__(
        self,
        *,
        use_case: AutoOrganizeUseCase,
        progress_callback: WebSocketProgressCallback,
        ws_manager: WebSocketManager,
        logger: logging.Logger,
    ) -> None:
        self._use_case = use_case
        self._progress_callback = progress_callback
        self._ws_manager = ws_manager
        self._logger = logger

    async def auto_organize_models(self, request: web.Request) -> web.Response:
        # ``dry_run`` may come from the query string or the POST body; either
        # one set to a true value makes the request a preview. ``file_paths``
        # scopes a preview and may come from either side too: a POST body, or
        # repeated ``file_paths`` query params for GET-only clients. A body
        # value wins when both are present.
        dry_run = False
        try:
            file_paths = [
                path for path in request.query.getall("file_paths", None) or [] if path
            ] or None
            exclusion_patterns = None
            settings_manager = get_settings_manager()
            dry_run = _is_truthy(request.query.get("dry_run"))
            if request.method == "POST":
                try:
                    data = await request.json()
                    file_paths = data.get("file_paths") or file_paths
                    dry_run = dry_run or _is_truthy(data.get("dry_run"))
                    if "exclusion_patterns" in data:
                        exclusion_patterns = (
                            settings_manager.normalize_auto_organize_exclusions(
                                data.get("exclusion_patterns")
                            )
                        )
                except Exception:  # pragma: no cover - permissive path
                    pass

            result = await self._use_case.execute(
                file_paths=file_paths,
                # A dry run is a plain request/response preview: no progress
                # toast, and nothing changed on disk to broadcast.
                progress_callback=None if dry_run else self._progress_callback,
                exclusion_patterns=exclusion_patterns,
                dry_run=dry_run,
            )
            if not dry_run:
                _broadcast_models_changed()
            return web.json_response(result.to_dict())
        except AutoOrganizeInProgressError:
            return web.json_response(
                {
                    "success": False,
                    "error": "Auto-organize is already running. Please wait for it to complete.",
                },
                status=409,
            )
        except Exception as exc:
            self._logger.error("Error in auto_organize_models: %s", exc, exc_info=True)
            # A dry run never reports progress, so its failure must not either.
            if not dry_run:
                try:
                    await self._progress_callback.on_progress(
                        {
                            "type": "auto_organize_progress",
                            "status": "error",
                            "error": str(exc),
                        }
                    )
                except Exception:  # pragma: no cover - defensive reporting
                    pass
            return web.json_response({"success": False, "error": str(exc)}, status=500)

    async def get_auto_organize_progress(self, request: web.Request) -> web.Response:
        try:
            progress_data = self._ws_manager.get_auto_organize_progress()
            if progress_data is None:
                return web.json_response(
                    {
                        "success": False,
                        "error": "No auto-organize operation in progress",
                    },
                    status=404,
                )
            return web.json_response({"success": True, "progress": progress_data})
        except Exception as exc:
            self._logger.error(
                "Error getting auto-organize progress: %s", exc, exc_info=True
            )
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class ModelFilenameTemplateHandler:
    """Apply the configured filename template to existing library models."""

    def __init__(
        self,
        *,
        use_case: FilenameTemplateUseCase,
        progress_callback: WebSocketFilenameTemplateProgressCallback,
        logger: logging.Logger,
    ) -> None:
        self._use_case = use_case
        self._progress_callback = progress_callback
        self._logger = logger

    async def apply_filename_template(self, request: web.Request) -> web.Response:
        # ``file_paths`` scopes a bulk-selection apply, ``folder_paths`` scopes
        # it to one or more absolute directories (recursive), and ``dry_run``
        # returns the rename plan without touching the disk. All three may come
        # from the POST body or the query string (the browser extension is
        # GET-only); a body value wins when both are present.
        file_paths = None
        folder_paths = None
        dry_run = False
        try:
            dry_run = _is_truthy(request.query.get("dry_run"))
            raw_query_folder_paths = [
                path.strip()
                for value in request.query.getall("folder_paths", [])
                for path in value.split(",")
                if path.strip()
            ]
            folder_paths = raw_query_folder_paths or None
            if request.method == "POST":
                try:
                    data = await request.json()
                    file_paths = data.get("file_paths")
                    body_folder_paths = data.get("folder_paths")
                    if isinstance(body_folder_paths, str):
                        body_folder_paths = [body_folder_paths]
                    if isinstance(body_folder_paths, (list, tuple)):
                        folder_paths = [
                            path
                            for path in body_folder_paths
                            if isinstance(path, str) and path.strip()
                        ]
                    dry_run = dry_run or _is_truthy(data.get("dry_run"))
                except Exception:  # pragma: no cover - permissive path
                    pass
            else:
                # GET variant (browser extension is GET-only): comma-separated
                # file_paths query parameter.
                raw_file_paths = request.query.get("file_paths")
                if raw_file_paths:
                    file_paths = [
                        path.strip()
                        for path in raw_file_paths.split(",")
                        if path.strip()
                    ]

            result = await self._use_case.execute(
                file_paths=file_paths,
                folder_paths=folder_paths,
                dry_run=dry_run,
                progress_callback=None if dry_run else self._progress_callback,
            )
            if not dry_run:
                _broadcast_models_changed()
            return web.json_response(result.to_dict())
        except AutoOrganizeInProgressError:
            return web.json_response(
                {
                    "success": False,
                    "error": "Another library operation is already running. Please wait for it to complete.",
                },
                status=409,
            )
        except ValueError as exc:
            # A folder outside the configured library roots is a request error,
            # not a server failure: report it without a progress toast.
            return web.json_response({"success": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._logger.error(
                "Error in apply_filename_template: %s", exc, exc_info=True
            )
            # A dry run never reports progress, so its failure must not either.
            if not dry_run:
                try:
                    await self._progress_callback.on_progress(
                        {
                            "type": "filename_template_progress",
                            "status": "error",
                            "error": str(exc),
                        }
                    )
                except Exception:  # pragma: no cover - defensive reporting
                    pass
            return web.json_response({"success": False, "error": str(exc)}, status=500)


class ModelUpdateHandler:
    """Handle update tracking requests."""

    def __init__(
        self,
        *,
        service,
        update_service,
        metadata_provider_selector,
        settings_service,
        logger: logging.Logger,
        ws_manager: Optional[WebSocketManager] = None,
    ) -> None:
        self._service = service
        self._update_service = update_service
        self._metadata_provider_selector = metadata_provider_selector
        self._settings = settings_service
        self._logger = logger
        self._ws_manager = ws_manager

    async def fetch_missing_civitai_license_data(
        self, request: web.Request
    ) -> web.Response:
        payload = await self._read_json(request)
        target_model_ids = self._extract_target_model_ids(payload)

        provider = await self._get_civitai_provider()
        if provider is None:
            return web.json_response(
                {"success": False, "error": "Civitai provider not available"},
                status=503,
            )

        try:
            cache = await self._service.scanner.get_cached_data()
        except Exception as exc:
            self._logger.error(
                "Failed to load cache for license refresh: %s", exc, exc_info=True
            )
            cache = None

        target_set = set(target_model_ids) if target_model_ids is not None else None
        candidates = await self._collect_models_missing_license(cache, target_set)
        if not candidates:
            return web.json_response({"success": True, "updated": []})

        model_ids = sorted(candidates.keys())
        try:
            license_map = await self._fetch_license_info(provider, model_ids)
        except RateLimitError as exc:
            return web.json_response(
                {"success": False, "error": str(exc) or "Rate limited"},
                status=429,
            )
        except Exception as exc:  # pragma: no cover - defensive log
            if is_expected_offline_error(str(exc)):
                return web.json_response(
                    {"success": False, "error": OFFLINE_FRIENDLY_MESSAGE},
                    status=503,
                )
            self._logger.error("Failed to fetch license info: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

        updated: List[Dict[str, Any]] = []
        errors: List[Dict[str, Any]] = []
        for model_id in model_ids:
            license_payload = license_map.get(model_id)
            if not license_payload:
                continue
            resolved_payload = resolve_license_payload(license_payload)
            for context in candidates.get(model_id, []):
                metadata_path = context["file_path"]
                metadata_payload = context["metadata"]
                civitai_section = metadata_payload.setdefault("civitai", {})
                model_section = civitai_section.get("model")
                if not isinstance(model_section, Mapping):
                    model_section = {}
                model_section = dict(model_section)
                model_section.update(resolved_payload)
                civitai_section["model"] = model_section
                metadata_payload["civitai"] = civitai_section
                try:
                    await MetadataManager.save_metadata(metadata_path, metadata_payload)
                    updated.append({"modelId": model_id, "filePath": metadata_path})
                except Exception as exc:
                    self._logger.error(
                        "Failed to save metadata for %s: %s",
                        metadata_path,
                        exc,
                        exc_info=True,
                    )
                    errors.append({"filePath": metadata_path, "error": str(exc)})

        response_payload: Dict[str, Any] = {"success": True, "updated": updated}
        missing_model_ids = [mid for mid in model_ids if mid not in license_map]
        if missing_model_ids:
            response_payload["missingModelIds"] = missing_model_ids
        if errors:
            response_payload["errors"] = errors
        return web.json_response(response_payload)

    async def refresh_model_updates(self, request: web.Request) -> web.Response:
        payload = await self._read_json(request)
        force_refresh = self._parse_bool(
            request.query.get("force")
        ) or self._parse_bool(payload.get("force"))

        raw_model_ids = payload.get("modelIds")
        if raw_model_ids is None:
            raw_model_ids = payload.get("model_ids")

        target_model_ids: list[int] = []
        if isinstance(raw_model_ids, (list, tuple, set)):
            for value in raw_model_ids:
                normalized = self._normalize_model_id(value)
                if normalized is not None:
                    target_model_ids.append(normalized)

        if target_model_ids:
            target_model_ids = sorted(set(target_model_ids))

        folder_path: Optional[str] = payload.get("folder_path")
        if folder_path is not None and not isinstance(folder_path, str):
            folder_path = None

        raw_task_id = payload.get("task_id")
        if raw_task_id is None:
            raw_task_id = request.query.get("task_id")
        task_id: Optional[str] = None
        if isinstance(raw_task_id, str) and raw_task_id:
            task_id = raw_task_id[:200]

        async def report_update_progress(update: Mapping[str, Any]) -> None:
            if self._ws_manager is None:
                return
            frame = dict(update)
            frame["type"] = "model_updates_progress"
            frame["model_type"] = self._service.model_type
            if task_id:
                frame["task_id"] = task_id
            try:
                await self._ws_manager.broadcast(frame)
            except Exception as exc:  # pragma: no cover - defensive logging
                self._logger.debug(
                    "Failed to broadcast update refresh progress: %s", exc
                )

        provider = await self._get_civitai_provider()
        if provider is None:
            return web.json_response(
                {"success": False, "error": "Civitai provider not available"},
                status=503,
            )

        try:
            records = await self._update_service.refresh_for_model_type(
                self._service.model_type,
                self._service.scanner,
                provider,
                force_refresh=force_refresh,
                target_model_ids=target_model_ids or None,
                folder_path=folder_path,
                progress_callback=report_update_progress,
            )
            if self._service.scanner.is_cancelled():
                return web.json_response(
                    {
                        "success": False,
                        "status": "cancelled",
                        "message": "Update refresh cancelled",
                    }
                )
        except RateLimitError as exc:
            return web.json_response(
                {"success": False, "error": str(exc) or "Rate limited"}, status=429
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            if is_expected_offline_error(str(exc)):
                return web.json_response(
                    {"success": False, "error": OFFLINE_FRIENDLY_MESSAGE},
                    status=503,
                )
            self._logger.error("Failed to refresh model updates: %s", exc, exc_info=True)
            return web.json_response({"success": False, "error": str(exc)}, status=500)

        hide_early_access = False
        hide_paid = False
        if self._settings is not None:
            try:
                hide_early_access = bool(
                    self._settings.get("hide_early_access_updates", False)
                )
            except Exception:
                pass
            try:
                hide_paid = bool(self._settings.get("hide_paid_updates", False))
            except Exception:
                pass

        same_base_scope = self._uses_same_base_update_scope()

        # Gate/price transitions are reported for every refreshed model, not only
        # for the ones that qualify as updates: "this version became free" matters
        # for a version the user already has, which never shows up as an update.
        events = []
        for record in records.values():
            for event in getattr(record, "events", None) or []:
                events.append(
                    {
                        "modelId": record.model_id,
                        "modelType": record.model_type,
                        **event,
                    }
                )

        serialized_records = []
        for record in records.values():
            has_update_fn = getattr(record, "has_update", None)
            if not callable(has_update_fn):
                continue
            scoped_fn = (
                getattr(record, "has_update_for_local_bases", None)
                if same_base_scope
                else None
            )
            qualifies_fn = scoped_fn if callable(scoped_fn) else has_update_fn
            if qualifies_fn(
                hide_early_access=hide_early_access,
                hide_paid=hide_paid,
            ):
                serialized_records.append(self._serialize_record(record))

        return web.json_response(
            {
                "success": True,
                "records": serialized_records,
                "events": events,
            }
        )

    def _uses_same_base_update_scope(self) -> bool:
        """Return True when update reporting must honor same-base scoping.

        Mirrors ``BaseModelService._annotate_update_flags``: the Updates filter
        evaluates updates per local base model when ``version_grouping`` is
        ``same_base`` (its default). The refresh summary counts with the same
        scope so the "Found N update(s)" toast matches what the filter
        displays. See issue #1083.
        """

        if self._settings is None:
            return True
        try:
            strategy_value = self._settings.get("version_grouping")
        except Exception:
            return True
        if isinstance(strategy_value, str) and strategy_value.strip():
            return strategy_value.strip().lower() == "same_base"
        return True

    async def set_model_update_ignore(self, request: web.Request) -> web.Response:
        payload = await self._read_json(request)
        model_id = self._normalize_model_id(payload.get("modelId"))
        if model_id is None:
            return web.json_response(
                {"success": False, "error": "modelId is required"}, status=400
            )

        should_ignore = self._parse_bool(payload.get("shouldIgnore"))
        record = await self._update_service.set_should_ignore(
            self._service.model_type, model_id, should_ignore
        )
        return web.json_response(
            {"success": True, "record": self._serialize_record(record)}
        )

    async def set_version_update_ignore(self, request: web.Request) -> web.Response:
        payload = await self._read_json(request)
        model_id = self._normalize_model_id(payload.get("modelId"))
        version_id = self._normalize_model_id(payload.get("versionId"))
        if model_id is None or version_id is None:
            return web.json_response(
                {"success": False, "error": "modelId and versionId are required"},
                status=400,
            )

        should_ignore = self._parse_bool(payload.get("shouldIgnore"))
        record = await self._update_service.set_version_should_ignore(
            self._service.model_type,
            model_id,
            version_id,
            should_ignore,
        )
        overrides = await self._build_version_context(record)
        return web.json_response(
            {
                "success": True,
                "record": self._serialize_record(record, version_context=overrides),
            }
        )

    async def get_model_update_status(self, request: web.Request) -> web.Response:
        model_id = self._normalize_model_id(request.match_info.get("model_id"))
        if model_id is None:
            return web.json_response(
                {"success": False, "error": "model_id must be an integer"}, status=400
            )

        refresh = self._parse_bool(request.query.get("refresh"))
        force = self._parse_bool(request.query.get("force"))

        try:
            record = await self._get_or_refresh_record(
                model_id, refresh=refresh, force=force
            )
        except RateLimitError as exc:
            return web.json_response(
                {"success": False, "error": str(exc) or "Rate limited"}, status=429
            )

        if record is None:
            return web.json_response(
                {"success": False, "error": "Model not tracked"}, status=404
            )

        return web.json_response(
            {"success": True, "record": self._serialize_record(record)}
        )

    async def get_model_versions(self, request: web.Request) -> web.Response:
        model_id = self._normalize_model_id(request.match_info.get("model_id"))
        if model_id is None:
            return web.json_response(
                {"success": False, "error": "model_id must be an integer"}, status=400
            )

        refresh = self._parse_bool(request.query.get("refresh"))
        force = self._parse_bool(request.query.get("force"))

        try:
            record = await self._get_or_refresh_record(
                model_id, refresh=refresh, force=force
            )
        except RateLimitError as exc:
            return web.json_response(
                {"success": False, "error": str(exc) or "Rate limited"}, status=429
            )

        if record is None:
            return web.json_response(
                {"success": False, "error": "Model not tracked"}, status=404
            )

        # Enrich EA versions with detailed info if needed
        record = await self._enrich_early_access_details(record)

        overrides = await self._build_version_context(record)
        return web.json_response(
            {
                "success": True,
                "record": self._serialize_record(record, version_context=overrides),
            }
        )

    async def _get_or_refresh_record(
        self, model_id: int, *, refresh: bool, force: bool
    ) -> Optional[object]:
        record = await self._update_service.get_record(
            self._service.model_type, model_id
        )
        if record and not refresh and not force:
            return record

        provider = await self._get_civitai_provider()
        if provider is None:
            return record

        return await self._update_service.refresh_single_model(
            self._service.model_type,
            model_id,
            self._service.scanner,
            provider,
            force_refresh=force or refresh,
        )

    async def _get_civitai_provider(self):
        try:
            return await self._metadata_provider_selector("civitai_api")
        except Exception as exc:  # pragma: no cover - defensive log
            self._logger.error(
                "Failed to acquire civitai provider: %s", exc, exc_info=True
            )
            return None

    async def _enrich_early_access_details(self, record):
        """Fetch detailed EA info for versions missing exact end time.

        Identifies versions with is_early_access=True but no early_access_ends_at,
        then fetches detailed info from CivitAI to get the exact end time.
        """
        if not record or not record.versions:
            return record

        # Find versions that need enrichment. Permanent paid versions are not
        # early access (mirror _is_early_access_active) and never carry an end
        # time, so skip them to avoid pointless per-version API calls.
        versions_needing_update = []
        for version in record.versions:
            if (
                version.is_early_access
                and not version.early_access_ends_at
                and not getattr(version, "is_paid", False)
            ):
                versions_needing_update.append(version)

        if not versions_needing_update:
            return record

        provider = await self._get_civitai_provider()
        if not provider:
            return record

        # Fetch detailed info for each version needing update
        updated_versions = []
        for version in versions_needing_update:
            try:
                version_info, error = await provider.get_model_version_info(
                    str(version.version_id)
                )
                if version_info and not error:
                    ea_ends_at = version_info.get("earlyAccessEndsAt")
                    if ea_ends_at:
                        # Create updated version with EA end time
                        from dataclasses import replace

                        updated_version = replace(
                            version, early_access_ends_at=ea_ends_at
                        )
                        updated_versions.append(updated_version)
                        self._logger.debug(
                            "Enriched EA info for version %s: %s",
                            version.version_id,
                            ea_ends_at,
                        )
            except Exception as exc:
                self._logger.debug(
                    "Failed to fetch EA details for version %s: %s",
                    version.version_id,
                    exc,
                )

        if not updated_versions:
            return record

        # Update record with enriched versions
        version_map = {v.version_id: v for v in record.versions}
        for updated in updated_versions:
            version_map[updated.version_id] = updated

        # Create new record with updated versions
        from dataclasses import replace

        new_record = replace(
            record,
            versions=list(version_map.values()),
        )

        # Optionally persist to database for caching
        # Note: We don't persist here to avoid side effects; the data will be
        # refreshed on next bulk update if still needed

        return new_record

    async def _collect_models_missing_license(
        self,
        cache,
        target_model_ids: Optional[set[int]],
    ) -> Dict[int, List[Dict[str, Any]]]:
        entries: Dict[int, List[Dict[str, Any]]] = {}
        if cache is None:
            return entries

        raw_data = getattr(cache, "raw_data", None) or []
        seen_paths: set[str] = set()
        target_set = target_model_ids

        for item in raw_data:
            if not isinstance(item, Mapping):
                continue
            file_path = item.get("file_path")
            if (
                not isinstance(file_path, str)
                or not file_path
                or file_path in seen_paths
            ):
                continue
            seen_paths.add(file_path)

            civitai_entry = item.get("civitai")
            if not isinstance(civitai_entry, Mapping):
                continue

            model_id = self._normalize_model_id(civitai_entry.get("modelId"))
            if model_id is None:
                continue
            if target_set is not None and model_id not in target_set:
                continue

            try:
                metadata_obj, should_skip = await MetadataManager.load_metadata(
                    file_path
                )
            except Exception as exc:
                self._logger.debug("Failed to load metadata for %s: %s", file_path, exc)
                continue
            if metadata_obj is None or should_skip:
                continue

            metadata_payload = self._convert_metadata_to_dict(metadata_obj)
            civitai_payload = metadata_payload.get("civitai")
            if not isinstance(civitai_payload, Mapping):
                civitai_payload = {}
            civitai_payload = dict(civitai_payload)

            model_payload = civitai_payload.get("model")
            if not isinstance(model_payload, Mapping):
                model_payload = {}

            missing = [key for key in LICENSE_FIELDS if key not in model_payload]
            if not missing:
                continue

            civitai_payload["model"] = model_payload
            metadata_payload["civitai"] = civitai_payload
            entries.setdefault(model_id, []).append(
                {"file_path": file_path, "metadata": metadata_payload}
            )

        return entries

    async def _fetch_license_info(
        self,
        provider,
        model_ids: List[int],
    ) -> Dict[int, Dict[str, Any]]:
        if not model_ids:
            return {}

        BATCH_SIZE = 100
        aggregated: Dict[int, Dict[str, Any]] = {}
        for start in range(0, len(model_ids), BATCH_SIZE):
            chunk = model_ids[start : start + BATCH_SIZE]
            response = await provider.get_model_versions_bulk(chunk)
            if not isinstance(response, Mapping):
                continue

            for raw_id, payload in response.items():
                normalized_id = self._normalize_model_id(raw_id)
                if normalized_id is None or not isinstance(payload, Mapping):
                    continue
                license_data: Dict[str, Any] = {}
                for field in LICENSE_FIELDS:
                    license_data[field] = payload.get(field)
                aggregated[normalized_id] = license_data

        return aggregated

    def _extract_target_model_ids(self, payload: Dict[str, Any]) -> Optional[List[int]]:
        if not isinstance(payload, Mapping):
            return None

        raw_ids = payload.get("modelIds")
        if raw_ids is None:
            raw_ids = payload.get("model_ids")

        if not isinstance(raw_ids, (list, tuple, set)):
            return None

        normalized: List[int] = []
        for candidate in raw_ids:
            model_id = self._normalize_model_id(candidate)
            if model_id is not None:
                normalized.append(model_id)

        if not normalized:
            return None

        return sorted(set(normalized))

    @staticmethod
    def _convert_metadata_to_dict(metadata: Any) -> Dict[str, Any]:
        if metadata is None:
            return {}

        to_dict = getattr(metadata, "to_dict", None)
        if to_dict:
            try:
                return to_dict()
            except Exception:
                pass

        if isinstance(metadata, Mapping):
            return dict(metadata)

        return {}

    async def _read_json(self, request: web.Request) -> Dict[str, Any]:
        if not request.can_read_body:
            return {}
        try:
            return await request.json()
        except Exception:
            return {}

    @staticmethod
    def _parse_bool(value) -> bool:
        if isinstance(value, bool):
            return value
        if isinstance(value, str):
            return value.lower() in {"1", "true", "yes"}
        if isinstance(value, (int, float)):
            return bool(value)
        return False

    @staticmethod
    def _normalize_model_id(value) -> Optional[int]:
        try:
            if value is None:
                return None
            return int(value)
        except (TypeError, ValueError):
            return None

    def _serialize_record(
        self,
        record,
        *,
        version_context: Optional[Dict[int, Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        context = version_context or {}
        # Check user setting for hiding early access versions
        hide_early_access = False
        hide_paid = False
        if self._settings is not None:
            try:
                hide_early_access = bool(
                    self._settings.get("hide_early_access_updates", False)
                )
            except Exception:
                pass
            try:
                hide_paid = bool(self._settings.get("hide_paid_updates", False))
            except Exception:
                pass
        return {
            "modelType": record.model_type,
            "modelId": record.model_id,
            "largestVersionId": record.largest_version_id,
            "versionIds": record.version_ids,
            "inLibraryVersionIds": record.in_library_version_ids,
            "lastCheckedAt": record.last_checked_at,
            "shouldIgnore": record.should_ignore_model,
            "hasUpdate": record.has_update(
                hide_early_access=hide_early_access,
                hide_paid=hide_paid,
            ),
            "events": list(getattr(record, "events", None) or []),
            "versions": [
                self._serialize_version(version, context.get(version.version_id))
                for version in record.versions
            ],
        }

    @staticmethod
    def _serialize_version(
        version, context: Optional[Dict[str, Any]]
    ) -> Dict[str, Any]:
        context = context or {}
        preview_override = context.get("preview_override")
        preview_url = (
            preview_override if preview_override is not None else version.preview_url
        )

        # Determine if version is currently in early access
        # Two-phase detection: use exact end time if available, otherwise fallback to basic flag
        # Mirror _is_early_access_active: permanent paid versions (no end time) are NOT early access
        is_early_access = False
        if getattr(version, "is_paid", False) and not version.early_access_ends_at:
            is_early_access = False
        elif version.early_access_ends_at:
            # Shared with the update service and the download gate so the badge,
            # the update filter and the download warning cannot disagree.
            is_early_access = is_early_access_deadline_active(
                version.early_access_ends_at
            )
        elif getattr(version, "is_early_access", False):
            # Fallback to basic EA flag from bulk API
            is_early_access = True

        paid_access_payload = None
        if getattr(version, "paid_access", None):
            try:
                paid_access_payload = json.loads(version.paid_access)
            except (TypeError, ValueError):
                paid_access_payload = None

        return {
            "versionId": version.version_id,
            "name": version.name,
            "baseModel": version.base_model,
            "releasedAt": version.released_at,
            "sizeBytes": version.size_bytes,
            "previewUrl": preview_url,
            "isInLibrary": version.is_in_library,
            "hasBeenDownloaded": bool(context.get("has_been_downloaded", False)),
            "shouldIgnore": version.should_ignore,
            "earlyAccessEndsAt": version.early_access_ends_at,
            "isEarlyAccess": is_early_access,
            "usageControl": version.usage_control,
            "isPaid": bool(getattr(version, "is_paid", False)),
            "paidAccess": paid_access_payload,
            # Set when a version that used to be gated became free, so the UI can
            # keep showing "Free" long after the transition.
            "gateLapsedAt": getattr(version, "gate_lapsed_at", None),
            "priceBuzz": getattr(version, "price_buzz", None),
            "listPriceBuzz": getattr(version, "list_price_buzz", None),
            "generationPriceBuzz": getattr(version, "generation_price_buzz", None),
            "acceptsBlueBuzz": bool(getattr(version, "accepts_blue_buzz", False)),
            "priceSaleEndsAt": getattr(version, "price_sale_ends_at", None),
            "priceCheckedAt": getattr(version, "price_checked_at", None),
            "filePath": context.get("file_path"),
            "fileName": context.get("file_name"),
            # Weight-file variant count (None when unknown); lets the UI hide
            # the download affordance for single-file in-library versions.
            "fileCount": getattr(version, "file_count", None),
        }

    async def _build_version_context(
        self, record
    ) -> Dict[int, Dict[str, Any]]:
        context: Dict[int, Dict[str, Any]] = {}
        downloaded_version_ids: set[int] = set()
        try:
            history_service = await ServiceRegistry.get_downloaded_version_history_service()
            downloaded_version_ids = set(
                await history_service.get_downloaded_version_ids(
                    record.model_type,
                    record.model_id,
                )
            )
        except Exception as exc:  # pragma: no cover - defensive logging
            self._logger.debug(
                "Failed to load download history while building version context: %s",
                exc,
            )

        for version in record.versions:
            context[version.version_id] = {
                "file_path": None,
                "file_name": None,
                "preview_override": None,
                "has_been_downloaded": version.version_id in downloaded_version_ids,
            }

        try:
            cache = await self._service.scanner.get_cached_data()
        except Exception as exc:  # pragma: no cover - defensive logging
            self._logger.debug(
                "Failed to load cache while building preview overrides: %s", exc
            )
            return context

        version_index = getattr(cache, "version_index", None)
        if not version_index:
            return context

        for version in record.versions:
            if not version.is_in_library:
                continue
            cache_entry = version_index.get(version.version_id)
            if isinstance(cache_entry, Mapping):
                preview = cache_entry.get("preview_url")
                context_entry = context.setdefault(
                    version.version_id,
                    {
                        "file_path": None,
                        "file_name": None,
                        "preview_override": None,
                        "has_been_downloaded": version.version_id in downloaded_version_ids,
                    },
                )
                context_entry["file_path"] = cache_entry.get("file_path")
                context_entry["file_name"] = cache_entry.get("file_name")
                if isinstance(preview, str) and preview:
                    context_entry["preview_override"] = config.get_preview_static_url(
                        preview
                    )
        return context


@dataclass
class ModelHandlerSet:
    """Aggregate concrete handlers into a flat mapping."""

    page_view: ModelPageView
    listing: ModelListingHandler
    management: ModelManagementHandler
    query: ModelQueryHandler
    download: ModelDownloadHandler
    civitai: ModelCivitaiHandler
    move: ModelMoveHandler
    auto_organize: ModelAutoOrganizeHandler
    filename_template: ModelFilenameTemplateHandler
    updates: ModelUpdateHandler

    def to_route_mapping(
        self,
    ) -> Dict[str, Callable[[web.Request], Awaitable[web.Response]]]:
        return {
            "handle_models_page": self.page_view.handle,
            "get_models": self.listing.get_models,
            "get_model_paths": self.listing.get_model_paths,
            "get_excluded_models": self.listing.get_excluded_models,
            "delete_model": self.management.delete_model,
            "exclude_model": self.management.exclude_model,
            "unexclude_model": self.management.unexclude_model,
            "fetch_civitai": self.management.fetch_civitai,
            "fetch_all_civitai": self.civitai.fetch_all_civitai,
            "relink_civitai": self.management.relink_civitai,
            "replace_preview": self.management.replace_preview,
            "set_preview_from_url": self.management.set_preview_from_url,
            "save_metadata": self.management.save_metadata,
            "add_tags": self.management.add_tags,
            "rename_model": self.management.rename_model,
            "bulk_delete_models": self.management.bulk_delete_models,
            "verify_duplicates": self.management.verify_duplicates,
            "calculate_model_hash": self.management.calculate_model_hash,
            "convert_legacy_model": self.management.convert_legacy_model,
            "get_top_tags": self.query.get_top_tags,
            "search_tags": self.query.search_tags,
            "get_base_models": self.query.get_base_models,
            "get_model_types": self.query.get_model_types,
            "scan_models": self.query.scan_models,
            "get_model_roots": self.query.get_model_roots,
            "get_folders": self.query.get_folders,
            "get_folder_tree": self.query.get_folder_tree,
            "get_unified_folder_tree": self.query.get_unified_folder_tree,
            "find_duplicate_models": self.query.find_duplicate_models,
            "find_filename_conflicts": self.query.find_filename_conflicts,
            "download_model": self.download.download_model,
            "download_model_get": self.download.download_model_get,
            "cancel_download_get": self.download.cancel_download_get,
            "skip_download_get": self.download.skip_download_get,
            "pause_download_get": self.download.pause_download_get,
            "resume_download_get": self.download.resume_download_get,
            "get_download_progress": self.download.get_download_progress,
            "get_download_queue": self.download.get_download_queue,
            "add_to_download_queue": self.download.add_to_download_queue,
            "remove_from_download_queue": self.download.remove_from_download_queue,
            "move_queue_item_to_top": self.download.move_queue_item_to_top,
            "move_queue_item_to_end": self.download.move_queue_item_to_end,
            "clear_download_queue": self.download.clear_download_queue,
            "get_download_history": self.download.get_download_history,
            "clear_download_history": self.download.clear_download_history,
            "delete_download_history_item": self.download.delete_download_history_item,
            "retry_download_from_history": self.download.retry_download_from_history,
            "retry_all_failed_downloads": self.download.retry_all_failed_downloads,
            "complete_download_in_queue": self.download.complete_download_in_queue,
            "get_download_stats": self.download.get_download_stats,
            "update_download_queue_status": self.download.update_download_queue_status,
            "get_civitai_versions": self.civitai.get_civitai_versions,
            "get_civitai_model_by_version": self.civitai.get_civitai_model_by_version,
            "get_civitai_model_by_hash": self.civitai.get_civitai_model_by_hash,
            "move_model": self.move.move_model,
            "move_models_bulk": self.move.move_models_bulk,
            "create_folder": self.move.create_folder,
            "resolve_folder": self.move.resolve_folder,
            "delete_folder": self.move.delete_folder,
            "forget_folder": self.move.forget_folder,
            "rename_folder": self.move.rename_folder,
            "auto_organize_models": self.auto_organize.auto_organize_models,
            "get_auto_organize_progress": self.auto_organize.get_auto_organize_progress,
            "apply_filename_template": self.filename_template.apply_filename_template,
            "get_model_notes": self.query.get_model_notes,
            "get_model_preview_url": self.query.get_model_preview_url,
            "get_model_civitai_url": self.query.get_model_civitai_url,
            "get_model_metadata": self.query.get_model_metadata,
            "get_model_details": self.query.get_model_details,
            "get_folder_index": self.query.get_folder_index,
            "get_model_description": self.query.get_model_description,
            "get_relative_paths": self.query.get_relative_paths,
            "update_active_filters": self.query.update_active_filters,
            "get_active_filters": self.query.get_active_filters,
            "refresh_model_updates": self.updates.refresh_model_updates,
            "fetch_missing_civitai_license_data": self.updates.fetch_missing_civitai_license_data,
            "set_model_update_ignore": self.updates.set_model_update_ignore,
            "set_version_update_ignore": self.updates.set_version_update_ignore,
            "get_model_update_status": self.updates.get_model_update_status,
            "get_model_versions": self.updates.get_model_versions,
            "cancel_task": self.query.cancel_task,
        }
