from abc import ABC, abstractmethod
import asyncio
from collections import OrderedDict
import re
import random
from typing import Any, Awaitable, ClassVar, Dict, List, NamedTuple, Optional, Type, Union, TYPE_CHECKING, cast
import logging
import os
import time

from ..utils.constants import VALID_LORA_SUB_TYPES, VALID_CHECKPOINT_SUB_TYPES, VALID_OTHER_SUB_TYPES
from ..utils.legacy_checkpoint import (
    PICKLE_EXTENSIONS,
    is_legacy_checkpoint_cached,
    legacy_format_warning_active,
)
from ..utils.models import BaseModelMetadata
from ..utils.metadata_manager import MetadataManager
from ..utils.usage_stats import UsageStats
from .model_query import (
    FilterCriteria,
    ModelCacheRepository,
    ModelFilterSet,
    SearchStrategy,
    SettingsProvider,
    normalize_sub_type,
    resolve_sub_type,
    strip_model_file_extension,
)
from .settings_manager import get_settings_manager
from .auto_tag_service import extract_auto_tags
from .model_sources import source_group_key
from .model_cache import ModelCache, sort_by_published_at, sort_by_tag_order
from ..utils.civitai_utils import (
    LICENSE_PERMISSION_BITS,
    build_civitai_model_page_url,
    decode_license_flags,
)
from ..utils.root_paths import find_containing_root, normalize_root_identity
from ..utils.sidecar_paths import is_centralized

logger = logging.getLogger(__name__)

if TYPE_CHECKING:
    from .model_scanner import ReconcileScope
    from .model_update_service import ModelUpdateService


class _UpdateFlagContext(NamedTuple):
    """Bulk update-check results shared by pre-filtering and page annotation."""

    resolved: Optional[Dict[int, bool]]
    records: Optional[Dict[int, Any]]
    same_base_mode: bool
    hide_early_access: bool
    hide_paid: bool


class BaseModelService(ABC):
    """Base service class for all model types"""

    # Short-lived memo for the pre-pagination filter+group pipeline so concurrent
    # window-page bursts (New UI useQueries) and sequential page turns (Classic)
    # compute the O(N) filter/group passes once per filter signature rather than
    # once per page request.
    FILTERED_CACHE_TTL_SECONDS: ClassVar[float] = 3.0
    FILTERED_CACHE_SIZE: ClassVar[int] = 4

    def __init__(
        self,
        model_type: str,
        scanner,
        metadata_class: Type[BaseModelMetadata],
        *,
        cache_repository: Optional[ModelCacheRepository] = None,
        filter_set: Optional[ModelFilterSet] = None,
        search_strategy: Optional[SearchStrategy] = None,
        settings_provider: Optional[SettingsProvider] = None,
        update_service: Optional["ModelUpdateService"] = None,
    ):
        """Initialize the service.

        Args:
            model_type: Type of model (lora, checkpoint, etc.).
            scanner: Model scanner instance.
            metadata_class: Metadata class for this model type.
            cache_repository: Custom repository for cache access (primarily for tests).
            filter_set: Filter component controlling folder/tag/favorites logic.
            search_strategy: Search component for fuzzy/text matching.
            settings_provider: Settings object; defaults to the global settings manager.
            update_service: Service used to determine whether models have remote updates available.
        """
        self.model_type = model_type
        self.scanner = scanner
        self.metadata_class = metadata_class
        self.settings = settings_provider or get_settings_manager()
        self.cache_repository = cache_repository or ModelCacheRepository(scanner)
        self.filter_set = filter_set or ModelFilterSet(self.settings)
        self.search_strategy = search_strategy or SearchStrategy()
        self.update_service = update_service
        self._filtered_result_cache: "OrderedDict[tuple, tuple]" = OrderedDict()
        self._filtered_inflight: Dict[tuple, asyncio.Task] = {}

    async def get_paginated_data(
        self,
        page: int,
        page_size: int,
        sort_by: str = "name",
        folder: str | None = None,
        folder_include: list[str] | None = None,
        folder_exclude: list[str] | None = None,
        search: str | None = None,
        fuzzy_search: bool = False,
        base_models: list[str] | None = None,
        model_types: list[str] | None = None,
        tags: Optional[Dict[str, str]] = None,
        auto_tags: Optional[Dict[str, str]] = None,
        search_options: dict[str, Any] | None = None,
        hash_filters: dict[str, Any] | None = None,
        favorites_only: bool = False,
        update_available_only: bool = False,
        credit_required: Optional[bool] = None,
        allow_selling_generated_content: Optional[bool] = None,
        license_permissions: Optional[Dict[str, str]] = None,
        tag_logic: str = "any",
        paths_only: bool = False,
        **kwargs,
    ) -> Dict[str, Any]:
        """Get paginated and filtered model data.

        When ``paths_only`` is true, skip pagination/formatting and return every
        matching file path plus its total. Bulk selection uses this to resolve
        "select all matching filters" without loading card payloads.
        """
        overall_start = time.perf_counter()

        sort_params = self.cache_repository.parse_sort(sort_by)
        if sort_params.key == "published":
            backfill = getattr(self.scanner, "ensure_published_at_backfill", None)
            if callable(backfill):
                await backfill()
        t0 = time.perf_counter()
        if sort_params.key == "usage":
            sorted_data = await self._fetch_with_usage_sort(sort_params)
        else:
            sorted_data = await self.cache_repository.fetch_sorted(sort_params)
        # auto_tags are served from ModelCache's side table for filters; page
        # items are filled below after pagination so no full-list regex pass runs.
        fetch_duration = time.perf_counter() - t0
        initial_count = len(sorted_data)

        async def _run_filter_pipeline() -> tuple[List[Dict[str, Any]], int, int]:
            pipeline_data = sorted_data
            # Optionally filter by civitai model ID (shows all local versions of a specific model)
            civitai_model_id = kwargs.get("civitai_model_id")
            if civitai_model_id is not None:
                pipeline_data = [
                    item for item in pipeline_data
                    if self._extract_group_key(item) == civitai_model_id
                ]
                # VLM mode: always sort by version ID descending (newest version first),
                # regardless of the current sort_by preference.
                # Fall back to modified timestamp for non-CivitAI sources.
                pipeline_data.sort(
                    key=lambda x: self._extract_version_id(x)
                    or x.get("modified", 0)
                    or 0,
                    reverse=True,
                )

            # Optionally group by civitai modelId, showing only the latest version per model
            dedup_lost = 0
            if kwargs.get("group_by_model") and civitai_model_id is None:
                # Determine whether to further sub-group by base model
                # When version_grouping is "same_base", versions with different
                # base models are effectively different groups — the dedup key
                # needs to include base_model so the version count and VLM flow
                # stay consistent (card shows correct count for its base model).
                group_by_base = self._resolve_version_grouping() == "same_base"

                # Group-aware filters must see every local version: a card stands
                # for the whole model, so a base-model or search match on a version
                # hidden behind the newest one must keep the card — and that
                # matching version should be the one shown. Narrow the candidates
                # for the representative slot, but keep counting every version so
                # the "N versions" badge keeps the model's total.
                # Only the filters evaluated here are group-aware; the remaining
                # criteria (folder, tags, favorites, license, ...) still run against
                # the chosen representative in the pipeline below.
                # ``hash_filters`` bypass the common filter pipeline below, so only
                # narrow when those filters will actually be applied.
                # See issue #1210.
                base_model_filter = (
                    set(base_models)
                    if base_models and not hash_filters
                    else set()
                )
                candidates = pipeline_data
                if base_model_filter:
                    candidates = [
                        item
                        for item in candidates
                        if item.get("base_model") in base_model_filter
                    ]
                if search and not hash_filters:
                    candidates = self.search_strategy.apply(
                        candidates,
                        search,
                        self.search_strategy.normalize_options(search_options),
                        fuzzy_search,
                    )

                version_counter = {}  # group key -> version count (all versions)
                grouped_items = 0
                for item in pipeline_data:
                    key = self._group_key(item, group_by_base)
                    if key is None:
                        continue
                    grouped_items += 1
                    version_counter[key] = version_counter.get(key, 0) + 1
                dedup_lost = grouped_items - len(version_counter)

                dedup_map = {}  # group key -> (representative, version_or_modified)
                standalone = []
                for item in candidates:
                    key = self._group_key(item, group_by_base)
                    if key is None:
                        standalone.append(item)
                        continue
                    # Prefer CivitAI version_id; fall back to modified timestamp
                    vid = self._extract_version_id(item)
                    if vid is None:
                        vid = item.get("modified", 0) or 0
                    if key not in dedup_map or vid > dedup_map[key][1]:
                        dedup_map[key] = (item, vid)
                # Attach version_count to each surviving grouped item (shallow copy
                # to avoid mutating cached dicts — the cache is shared across requests)
                for key, (item, vid) in dedup_map.items():
                    item = dict(item)
                    item["version_count"] = version_counter[key]
                    dedup_map[key] = (item, vid)
                pipeline_data = [entry[0] for entry in dedup_map.values()] + standalone

            # Re-sort by version_count (grouped: after dedup; non-grouped: group internally, sort, expand)
            if sort_params.key == "versions_count" and civitai_model_id is None:
                reverse = sort_params.order == "desc"
                if kwargs.get("group_by_model"):
                    # Grouped mode: items are already dedup'd with version_count attached
                    pipeline_data.sort(
                        key=lambda x: (
                            x.get("version_count", 0),
                            (x.get("model_name") or x.get("file_name") or "").lower(),
                            x.get("file_path", "").lower(),
                        ),
                        reverse=reverse,
                    )
                else:
                    # Non-grouped mode: group internally, sort groups by count, expand
                    # Respect the version_grouping setting (same logic as grouped dedup)
                    group_by_base = self._resolve_version_grouping() == "same_base"

                    model_groups: Dict[Any, List[Dict[str, Any]]] = {}
                    ungrouped_standalone: List[Dict[str, Any]] = []
                    for item in pipeline_data:
                        key = self._group_key(item, group_by_base)
                        if key is None:
                            ungrouped_standalone.append(item)
                            continue
                        model_groups.setdefault(key, []).append(item)
                    # Sort versions within each group by version id (descending);
                    # fall back to modified timestamp for non-CivitAI sources.
                    for items in model_groups.values():
                        items.sort(
                            key=lambda x: self._extract_version_id(x)
                            or x.get("modified", 0)
                            or 0,
                            reverse=True,
                        )
                    # Sort groups by version count
                    sorted_groups = sorted(
                        model_groups.values(),
                        key=lambda items: len(items),
                        reverse=reverse,
                    )
                    # Flatten: grouped items first, standalone items last
                    pipeline_data = []
                    for items in sorted_groups:
                        pipeline_data.extend(items)
                    pipeline_data.extend(ungrouped_standalone)

            if (
                sort_params.key == "published"
                and kwargs.get("group_by_model")
                and civitai_model_id is None
            ):
                pipeline_data = sort_by_published_at(
                    pipeline_data,
                    sort_params.order,
                    lambda item: (item.get("model_name") or item.get("file_name") or ""),
                )

            if sort_params.key == "tag_order" and civitai_model_id is None:
                pipeline_data = sort_by_tag_order(
                    pipeline_data,
                    sort_params.order,
                    self.settings.get("tag_sort_order", ""),
                    lambda item: (item.get("model_name") or item.get("file_name") or ""),
                )

            auto_tags_getter = await self._get_auto_tags_getter() if auto_tags else None
            lower_tags_getter = await self._get_lower_tags_getter() if tags else None
            if hash_filters:
                filtered_data = await self._apply_hash_filters(pipeline_data, hash_filters)
            else:
                filtered_data = await self._apply_common_filters(
                    pipeline_data,
                    folder=folder,
                    folder_include=folder_include,
                    folder_exclude=folder_exclude,
                    base_models=base_models,
                    model_types=model_types,
                    tags=tags,
                    auto_tags=auto_tags,
                    favorites_only=favorites_only,
                    search_options=search_options,
                    tag_logic=tag_logic,
                    auto_tags_getter=auto_tags_getter,
                    lower_tags_getter=lower_tags_getter,
                )

                if search:
                    filtered_data = await self._apply_search_filters(
                        filtered_data,
                        search,
                        fuzzy_search,
                        search_options,
                    )

                filtered_data = await self._apply_specific_filters(filtered_data, **kwargs)

                # Apply license-based filters
                if credit_required is not None:
                    filtered_data = await self._apply_credit_required_filter(
                        filtered_data, credit_required
                    )

                if allow_selling_generated_content is not None:
                    filtered_data = await self._apply_allow_selling_filter(
                        filtered_data, allow_selling_generated_content
                    )

                if license_permissions:
                    filtered_data = await self._apply_license_permissions_filter(
                        filtered_data, license_permissions
                    )
            return filtered_data, len(filtered_data), dedup_lost

        filter_start = time.perf_counter()
        filter_cache_key = None
        if not hash_filters:
            try:
                filter_cache_key = await self._build_filtered_cache_key(
                    sort_params=sort_params,
                    params={
                        "folder": folder,
                        "folder_include": folder_include,
                        "folder_exclude": folder_exclude,
                        "search": search,
                        "fuzzy_search": fuzzy_search,
                        "base_models": base_models,
                        "model_types": model_types,
                        "tags": tags,
                        "auto_tags": auto_tags,
                        "search_options": search_options,
                        "favorites_only": favorites_only,
                        "credit_required": credit_required,
                        "allow_selling_generated_content": allow_selling_generated_content,
                        "license_permissions": license_permissions,
                        "tag_logic": tag_logic,
                        "extra": kwargs,
                    },
                )
            except Exception:
                filter_cache_key = None

        if filter_cache_key is not None:
            filtered_data, post_filter_count, dedup_lost = await self._get_or_compute_filtered_list(
                filter_cache_key, _run_filter_pipeline
            )
        else:
            filtered_data, post_filter_count, dedup_lost = await _run_filter_pipeline()
        filter_duration = time.perf_counter() - filter_start

        t2 = time.perf_counter()
        update_context: Optional[_UpdateFlagContext] = None
        highest_cache: Dict[int, Dict[str, int]] = {}
        if update_available_only:
            if self.update_service is None:
                filtered_data = []
            else:
                ordered_ids: List[int] = []
                seen_ids = set()
                item_model_ids: List[Optional[int]] = []
                im_append = item_model_ids.append
                dget = dict.get
                for item in filtered_data:
                    civitai = dget(item, "civitai")
                    model_id = (
                        dget(civitai, "modelId") if isinstance(civitai, dict) else None
                    )
                    if model_id is not None and type(model_id) is not int:
                        try:
                            model_id = int(model_id)
                        except (TypeError, ValueError):
                            model_id = None
                    im_append(model_id)
                    if model_id is not None and model_id not in seen_ids:
                        seen_ids.add(model_id)
                        ordered_ids.append(model_id)
                if ordered_ids:
                    update_context = await self._resolve_update_bulk_context(ordered_ids)
                    # Filter original item references without dict(item) copies;
                    # shallow copies are made only for the final page below.
                    filtered_data = self._filter_update_available_items(
                        filtered_data,
                        item_model_ids,
                        update_context,
                        highest_cache,
                    )
                else:
                    filtered_data = []
        update_filter_duration = time.perf_counter() - t2
        final_count = len(filtered_data)

        if paths_only:
            paths = [
                # Match format_response's API spelling (forward slashes) so the
                # resolved selection keys line up with model.file_path on every
                # platform.
                str(item["file_path"]).replace(os.sep, "/")
                for item in filtered_data
                if item.get("file_path")
            ]
            overall_duration = time.perf_counter() - overall_start
            logger.debug(
                "%s.get_paginated_data(paths_only) took %.3fs (fetch: %.3fs, filter: %.3fs). "
                "Counts: initial=%d, final=%d",
                self.__class__.__name__,
                overall_duration,
                fetch_duration,
                filter_duration,
                initial_count,
                len(paths),
            )
            return {
                "paths": paths,
                "total": len(paths),
                "items": [],
                "page": 1,
                "page_size": len(paths),
                "total_pages": 1 if paths else 0,
            }

        t3 = time.perf_counter()
        paginated = self._paginate(filtered_data, page, page_size)
        pagination_duration = time.perf_counter() - t3

        t4 = time.perf_counter()
        page_items = paginated["items"]
        # Refresh auto_tags for only the page items (<= page_size) on shallow
        # response copies so original ModelCache item dicts stay untouched.
        if update_available_only:
            # Attach flags from the pre-filter resolution to page copies only,
            # never mutating ModelCache item dicts or re-querying update_service.
            annotated_page: List[Dict[str, Any]] = []
            for item in page_items:
                copied = dict(item)
                copied["auto_tags"] = extract_auto_tags(item)
                copied["update_available"] = (
                    self._compute_item_update_flag(item, update_context, highest_cache)
                    if update_context is not None
                    else False
                )
                annotated_page.append(copied)
            paginated["items"] = annotated_page
        else:
            annotated_page = await self._annotate_update_flags(page_items)
            for item in annotated_page:
                item["auto_tags"] = extract_auto_tags(item)
            paginated["items"] = annotated_page
        annotate_duration = time.perf_counter() - t4

        overall_duration = time.perf_counter() - overall_start
        logger.debug(
            "%s.get_paginated_data took %.3fs (fetch: %.3fs, filter: %.3fs, update_filter: %.3fs, pagination: %.3fs, annotate: %.3fs). "
            "Counts: initial=%d, dedup=%d, post_filter=%d, final=%d",
            self.__class__.__name__,
            overall_duration,
            fetch_duration,
            filter_duration,
            update_filter_duration,
            pagination_duration,
            annotate_duration,
            initial_count,
            dedup_lost,
            post_filter_count,
            final_count,
        )
        return paginated


    @staticmethod
    def _freeze_filter_key(value: Any) -> Any:
        """Convert nested filter parameters into a canonical hashable tuple."""
        if isinstance(value, dict):
            return tuple(sorted((str(k), BaseModelService._freeze_filter_key(v)) for k, v in value.items()))
        if isinstance(value, (list, tuple)):
            return tuple(BaseModelService._freeze_filter_key(v) for v in value)
        if isinstance(value, (set, frozenset)):
            return tuple(sorted(BaseModelService._freeze_filter_key(v) for v in value))
        if isinstance(value, (str, int, float, bool)) or value is None:
            return value
        return repr(value)

    async def _build_filtered_cache_key(self, *, sort_params: Any, params: Dict[str, Any]) -> Optional[tuple]:
        """Build a data-revision-scoped cache key, or None to disable caching."""
        cache_obj = await self.cache_repository.get_cache()
        revision = getattr(cache_obj, "cache_revision", None)
        if revision is None:
            return None
        raw_data = getattr(cache_obj, "raw_data", None)
        raw_info = (id(raw_data), len(raw_data) if raw_data is not None else 0)
        settings_get = getattr(self.settings, "get", None)
        settings_tuple = (
            settings_get("show_only_sfw", False) if callable(settings_get) else None,
            settings_get("version_grouping", "same_base") if callable(settings_get) else None,
            settings_get("tag_sort_order", "") if callable(settings_get) else None,
        )
        return (
            self.model_type,
            revision,
            raw_info,
            settings_tuple,
            sort_params.key,
            sort_params.order,
            sort_params.seed,
            self._freeze_filter_key(params),
        )

    async def _get_or_compute_filtered_list(
        self,
        key: tuple,
        factory,
    ) -> tuple[List[Dict[str, Any]], int, int]:
        """Memoize or coalesce the pre-pagination filter computation.

        Concurrent page requests for the same filter signature share one task;
        asyncio.shield keeps an aborted page request from cancelling the shared
        computation needed by sibling window pages.
        """
        now = time.monotonic()
        entry = self._filtered_result_cache.get(key)
        if entry is not None and entry[0] > now:
            self._filtered_result_cache.move_to_end(key)
            cached_list = entry[1]
            return list(cached_list), len(cached_list), entry[2]
        if entry is not None:
            self._filtered_result_cache.pop(key, None)

        task = self._filtered_inflight.get(key)
        if task is None:
            async def _produce() -> tuple[List[Dict[str, Any]], int, int]:
                items, _, dedup_lost = await factory()
                self._filtered_result_cache[key] = (
                    time.monotonic() + self.FILTERED_CACHE_TTL_SECONDS,
                    items,
                    dedup_lost,
                )
                self._filtered_result_cache.move_to_end(key)
                while len(self._filtered_result_cache) > self.FILTERED_CACHE_SIZE:
                    self._filtered_result_cache.popitem(last=False)
                return items, len(items), dedup_lost

            task = asyncio.create_task(_produce())
            self._filtered_inflight[key] = task

            def _on_done(t: asyncio.Task, k: tuple = key) -> None:
                self._filtered_inflight.pop(k, None)
                if not t.cancelled():
                    try:
                        t.exception()
                    except Exception:
                        pass

            task.add_done_callback(_on_done)

        items, count, dedup_lost = await asyncio.shield(task)
        return list(items), count, dedup_lost

    async def get_excluded_paginated_data(
        self,
        page: int,
        page_size: int,
        sort_by: str = "name",
        search: str | None = None,
        fuzzy_search: bool = False,
        search_options: dict[str, Any] | None = None,
        **kwargs,
    ) -> Dict[str, Any]:
        """Get paginated excluded model data."""
        excluded_paths = list(self.scanner.get_excluded_models())
        excluded_entries: List[Dict[str, Any]] = []
        stale_paths: List[str] = []

        for file_path in excluded_paths:
            if not file_path or not os.path.exists(file_path):
                stale_paths.append(file_path)
                continue

            entry = await self._build_excluded_entry(file_path)
            if entry:
                excluded_entries.append(entry)
            else:
                stale_paths.append(file_path)

        if stale_paths:
            current_excluded = getattr(self.scanner, "_excluded_models", None)
            if isinstance(current_excluded, list):
                stale_set = set(stale_paths)
                self.scanner._excluded_models = [
                    path for path in current_excluded if path not in stale_set
                ]
                persist_current_cache = getattr(self.scanner, "_persist_current_cache", None)
                if callable(persist_current_cache):
                    await cast(Awaitable[Any], persist_current_cache())

        excluded_entries = self._sort_entries(excluded_entries, sort_by)

        if search:
            excluded_entries = await self._apply_search_filters(
                excluded_entries,
                search,
                fuzzy_search,
                search_options,
            )

        paginated = self._paginate(excluded_entries, page, page_size)
        paginated["items"] = await self._annotate_update_flags(paginated["items"])
        return paginated

    async def _fetch_with_usage_sort(self, sort_params):
        """Fetch data sorted by usage count (desc/asc)."""
        cache = await self.cache_repository.get_cache()
        raw_items = cache.raw_data or []

        # Map model type to usage stats bucket
        bucket_map = {
            "lora": "loras",
            "checkpoint": "checkpoints",
            # 'embedding': 'embeddings',  # TODO: Enable when embedding usage tracking is implemented
        }
        bucket_key = bucket_map.get(self.model_type, "")

        usage_stats = UsageStats()
        stats = await usage_stats.get_stats()
        usage_bucket = stats.get(bucket_key, {}) if bucket_key else {}

        annotated = []
        for item in raw_items:
            sha = (item.get("sha256") or "").lower()
            usage_info = (
                usage_bucket.get(sha, {}) if isinstance(usage_bucket, dict) else {}
            )
            usage_count = (
                usage_info.get("total", 0) if isinstance(usage_info, dict) else 0
            )
            annotated.append({**item, "usage_count": usage_count})

        reverse = sort_params.order == "desc"
        annotated.sort(
            key=lambda x: (
                x.get("usage_count", 0),
                x.get("model_name", "").lower(),
                x.get("file_path", "").lower()
            ),
            reverse=reverse,
        )
        return annotated

    def _sort_entries(self, data: List[Dict[str, Any]], sort_by: str) -> List[Dict[str, Any]]:
        sort_params = self.cache_repository.parse_sort(sort_by)
        key_name = sort_params.key

        if key_name == "date":
            key_fn = lambda item: (
                float(item.get("modified", 0.0) or 0.0),
                (item.get("model_name") or item.get("file_name") or "").lower(),
                item.get("file_path", "").lower(),
            )
        elif key_name == "published":
            return sort_by_published_at(
                data,
                sort_params.order,
                lambda item: (item.get("model_name") or item.get("file_name") or ""),
            )
        elif key_name == "random":
            # Seeded random shuffle: same seed -> same order (stable pagination)
            rng = random.Random(sort_params.seed or "random")
            result = list(data)
            rng.shuffle(result)
            return result
        elif key_name == "tag_order":
            return sort_by_tag_order(
                data,
                sort_params.order,
                self.settings.get("tag_sort_order", ""),
                lambda item: (item.get("model_name") or item.get("file_name") or ""),
            )
        elif key_name == "size":
            key_fn = lambda item: (
                int(item.get("size", 0) or 0),
                (item.get("model_name") or item.get("file_name") or "").lower(),
                item.get("file_path", "").lower(),
            )
        elif key_name == "usage":
            key_fn = lambda item: (
                int(item.get("usage_count", 0) or 0),
                (item.get("model_name") or item.get("file_name") or "").lower(),
                item.get("file_path", "").lower(),
            )
        else:
            key_fn = lambda item: (
                (item.get("model_name") or item.get("file_name") or "").lower(),
                item.get("file_path", "").lower(),
            )

        return sorted(data, key=key_fn, reverse=sort_params.order == "desc")

    async def _build_excluded_entry(self, file_path: str) -> Optional[Dict[str, Any]]:
        root_path = self.scanner._find_root_for_file(file_path)
        if not root_path:
            return None

        metadata, should_skip = await MetadataManager.load_metadata(
            file_path,
            self.metadata_class,
        )
        if should_skip:
            return None

        if metadata is None:
            metadata = await self.scanner._create_default_metadata(file_path)
            if metadata is None:
                return None

        metadata = self.scanner.adjust_metadata(metadata, file_path, root_path)
        folder = os.path.dirname(os.path.relpath(file_path, root_path)).replace(
            os.path.sep, "/"
        )
        entry = self.scanner._build_cache_entry(metadata, folder=folder)
        entry = self.scanner.adjust_cached_entry(entry)
        entry["exclude"] = True
        return entry

    async def _apply_hash_filters(
        self, data: List[Dict[str, Any]], hash_filters: Dict[str, Any]
    ) -> List[Dict[str, Any]]:
        """Apply hash-based filtering (SHA256 and AutoV3)."""

        def matches_hash_set(item: Dict[str, Any], hash_set: set[str]) -> bool:
            """Check whether an item matches any hash in the set.

            Compares the item's ``sha256`` field and its non-empty ``autov3``
            field, both case-insensitively.
            """
            if item.get("sha256", "").lower() in hash_set:
                return True
            autov3 = item.get("autov3", "")
            return bool(autov3) and autov3.lower() in hash_set

        single_hash = hash_filters.get("single_hash")
        multiple_hashes = hash_filters.get("multiple_hashes")

        if single_hash:
            # Filter by single hash (SHA256 or AutoV3)
            return [
                item for item in data if matches_hash_set(item, {single_hash.lower()})
            ]
        elif multiple_hashes:
            # Filter by multiple hashes (SHA256 or AutoV3)
            hash_set = {hash.lower() for hash in multiple_hashes}
            return [item for item in data if matches_hash_set(item, hash_set)]

        return data

    async def _apply_common_filters(
        self,
        data: List[Dict[str, Any]],
        folder: str | None = None,
        folder_include: list[str] | None = None,
        folder_exclude: list[str] | None = None,
        base_models: list[str] | None = None,
        model_types: list[str] | None = None,
        tags: Optional[Dict[str, str]] = None,
        auto_tags: Optional[Dict[str, str]] = None,
        favorites_only: bool = False,
        search_options: dict[str, Any] | None = None,
        tag_logic: str = "any",
        auto_tags_getter=None,
        lower_tags_getter=None,
    ) -> List[Dict[str, Any]]:
        """Apply common filters that work across all model types"""
        normalized_options = self.search_strategy.normalize_options(search_options)
        criteria = FilterCriteria(
            folder=folder,
            folder_include=folder_include,
            folder_exclude=folder_exclude,
            base_models=base_models,
            model_types=model_types,
            tags=tags,
            auto_tags=auto_tags,
            favorites_only=favorites_only,
            search_options=normalized_options,
            tag_logic=tag_logic,
            auto_tags_getter=auto_tags_getter,
            lower_tags_getter=lower_tags_getter,
        )
        return self.filter_set.apply(data, criteria)

    async def _get_auto_tags_getter(self):
        """Return ModelCache's precomputed auto_tags lookup when available."""
        try:
            cache = await self.cache_repository.get_cache()
        except Exception:
            return None
        if isinstance(cache, ModelCache):
            return cache.get_auto_tags_for_item
        return None

    async def _get_lower_tags_getter(self):
        """Return ModelCache's precomputed lowercase tag-set lookup when available."""
        try:
            cache = await self.cache_repository.get_cache()
        except Exception:
            return None
        if isinstance(cache, ModelCache):
            return cache.get_lower_tags_for_item
        return None

    async def _apply_search_filters(
        self,
        data: List[Dict[str, Any]],
        search: str,
        fuzzy_search: bool,
        search_options: dict[str, Any] | None,
    ) -> List[Dict[str, Any]]:
        """Apply search filtering"""
        normalized_options = self.search_strategy.normalize_options(search_options)
        return self.search_strategy.apply(
            data, search, normalized_options, fuzzy_search
        )

    async def _apply_specific_filters(self, data: List[Dict[str, Any]], **kwargs) -> List[Dict[str, Any]]:
        """Apply model-specific filters - to be overridden by subclasses if needed"""
        return data

    async def _apply_credit_required_filter(
        self, data: List[Dict[str, Any]], credit_required: bool
    ) -> List[Dict[str, Any]]:
        """Apply credit required filtering based on license_flags.

        Args:
            data: List of model data items
            credit_required:
                - True: Return items where credit is required (allowNoCredit=False)
                - False: Return items where credit is not required (allowNoCredit=True)
        """
        filtered_data = []
        for item in data:
            license_flags = item.get(
                "license_flags", 127
            )  # Default to all permissions enabled

            # Bit 0 represents allowNoCredit (1 = no credit required, 0 = credit required)
            allow_no_credit = bool(license_flags & (1 << 0))

            # If credit_required is True, we want items where allowNoCredit is False (credit required)
            # If credit_required is False, we want items where allowNoCredit is True (no credit required)
            if credit_required:
                if not allow_no_credit:  # Credit is required
                    filtered_data.append(item)
            else:
                if allow_no_credit:  # Credit is not required
                    filtered_data.append(item)

        return filtered_data

    async def _apply_allow_selling_filter(
        self, data: List[Dict[str, Any]], allow_selling: bool
    ) -> List[Dict[str, Any]]:
        """Apply allow selling generated content filtering based on license_flags.

        Args:
            data: List of model data items
            allow_selling:
                - True: Return items where selling generated content is allowed (allowCommercialUse contains Image)
                - False: Return items where selling generated content is not allowed (allowCommercialUse does not contain Image)
        """
        filtered_data = []
        for item in data:
            license_flags = item.get(
                "license_flags", 127
            )  # Default to all permissions enabled

            # Bits 1-4 represent commercial use permissions
            # Bit 1 specifically represents Image permission (allowCommercialUse contains Image)
            has_image_permission = bool(license_flags & (1 << 1))

            # If allow_selling is True, we want items where Image permission is granted
            # If allow_selling is False, we want items where Image permission is not granted
            if allow_selling:
                if has_image_permission:  # Selling generated content is allowed
                    filtered_data.append(item)
            else:
                if not has_image_permission:  # Selling generated content is not allowed
                    filtered_data.append(item)

        return filtered_data

    async def _apply_license_permissions_filter(
        self,
        data: List[Dict[str, Any]],
        permissions: Dict[str, str],
    ) -> List[Dict[str, Any]]:
        """Filter items by individual CivitAI permissions.

        Args:
            data: List of model data items.
            permissions: Mapping of permission key (see
                :data:`py.utils.civitai_utils.LICENSE_PERMISSION_BITS`) to
                ``"include"`` (keep items that grant the permission) or
                ``"exclude"`` (keep items that do not). Unknown keys and states
                are ignored so an older client cannot break the request.

        Items without real license metadata keep the cache's all-permissions
        default (127), exactly like the two legacy license filters.
        """
        active = {
            key: state
            for key, state in (permissions or {}).items()
            if key in LICENSE_PERMISSION_BITS and state in ("include", "exclude")
        }
        if not active:
            return data

        def matches(item: Dict[str, Any]) -> bool:
            raw_flags = item.get("license_flags", 127)
            try:
                flags = int(raw_flags)
            except (TypeError, ValueError):
                flags = 127
            return all(
                bool(flags & LICENSE_PERMISSION_BITS[key]) == (state == "include")
                for key, state in active.items()
            )

        return [item for item in data if matches(item)]

    async def annotate_update_flags(
        self,
        items: List[Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        """Attach ``update_available`` to a one-off set of response items.

        Paginated listing paths call the private implementation directly; the
        details endpoint uses this wrapper for a single model.
        """
        return await self._annotate_update_flags(items)

    async def _annotate_update_flags(
        self,
        items: List[Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        """Attach an update_available flag to each response item.

        Items without a civitai model id default to False.
        """
        if not items:
            return []

        annotated = [dict(item) for item in items]

        if self.update_service is None:
            for item in annotated:
                item["update_available"] = False
            return annotated

        seen_ids = set()
        ordered_ids: List[int] = []
        for item in annotated:
            model_id = self._extract_model_id(item)
            if model_id is None:
                item["update_available"] = False
                continue
            if model_id not in seen_ids:
                seen_ids.add(model_id)
                ordered_ids.append(model_id)

        if not ordered_ids:
            return annotated

        context = await self._resolve_update_bulk_context(ordered_ids)
        highest_cache: Dict[int, Dict[str, int]] = {}
        for item in annotated:
            item["update_available"] = self._compute_item_update_flag(
                item, context, highest_cache
            )

        return annotated

    async def _resolve_update_bulk_context(
        self,
        ordered_ids: List[int],
    ) -> _UpdateFlagContext:
        """Resolve bulk update flags/records for ``ordered_ids`` (shared helper).

        Caller must ensure ``self.update_service is not None`` and ``ordered_ids``
        is non-empty. Fallback behavior on bulk errors matches historical
        ``_annotate_update_flags`` semantics (per-id ``has_update`` gather).
        """
        assert self.update_service is not None
        same_base_mode = self._resolve_version_grouping() == "same_base"

        # Check user setting for hiding early access updates
        hide_early_access = False
        try:
            hide_early_access = bool(
                self.settings.get("hide_early_access_updates", False)
            )
        except Exception:
            hide_early_access = False

        # Check user setting for hiding permanent paid updates
        hide_paid = False
        try:
            hide_paid = bool(self.settings.get("hide_paid_updates", False))
        except Exception:
            hide_paid = False

        records = None
        resolved: Optional[Dict[int, bool]] = None
        if same_base_mode:
            record_method = getattr(self.update_service, "get_records_bulk", None)
            if callable(record_method):
                try:
                    records = await cast(Awaitable[Any], record_method(self.model_type, ordered_ids))
                    resolved = {
                        model_id: record.has_update(
                            hide_early_access=hide_early_access,
                            hide_paid=hide_paid,
                        )
                        for model_id, record in records.items()
                    }
                except Exception as exc:
                    logger.error(
                        "Failed to resolve update records in bulk for %s models (%s): %s",
                        self.model_type,
                        ordered_ids,
                        exc,
                        exc_info=True,
                    )
                    records = None
                    resolved = None

        if resolved is None:
            bulk_method = getattr(self.update_service, "has_updates_bulk", None)
            if callable(bulk_method):
                try:
                    resolved = await cast(Awaitable[Any], bulk_method(
                        self.model_type,
                        ordered_ids,
                        hide_early_access=hide_early_access,
                        hide_paid=hide_paid,
                    ))
                except Exception as exc:
                    logger.error(
                        "Failed to resolve update status in bulk for %s models (%s): %s",
                        self.model_type,
                        ordered_ids,
                        exc,
                        exc_info=True,
                    )
                    resolved = None

        if resolved is None:
            tasks = [
                self.update_service.has_update(
                    self.model_type,
                    model_id,
                    hide_early_access=hide_early_access,
                    hide_paid=hide_paid,
                )
                for model_id in ordered_ids
            ]
            results = await asyncio.gather(*tasks, return_exceptions=True)
            resolved = {}
            for model_id, result in zip(ordered_ids, results):
                if isinstance(result, Exception):
                    logger.error(
                        "Failed to resolve update status for model %s (%s): %s",
                        model_id,
                        self.model_type,
                        result,
                    )
                    continue
                resolved[model_id] = bool(result)

        return _UpdateFlagContext(
            resolved=resolved,
            records=records,
            same_base_mode=same_base_mode,
            hide_early_access=hide_early_access,
            hide_paid=hide_paid,
        )

    def _compute_item_update_flag(
        self,
        item: Dict[str, Any],
        context: _UpdateFlagContext,
        highest_cache: Optional[Dict[int, Dict[str, int]]] = None,
    ) -> bool:
        """Compute ``update_available`` for a single item from a bulk context."""
        model_id = self._extract_model_id(item)
        if model_id is None:
            return False

        default_flag = (
            bool(context.resolved.get(model_id, False)) if context.resolved else False
        )
        record = context.records.get(model_id) if context.records else None
        if context.same_base_mode and record is not None:
            if highest_cache is not None and model_id in highest_cache:
                base_highest_versions = highest_cache[model_id]
            else:
                base_highest_versions = self._build_highest_local_versions_by_base(record)
                if highest_cache is not None:
                    highest_cache[model_id] = base_highest_versions
            base_model = self._extract_base_model(item)
            normalized_base = self._normalize_base_model_name(base_model)
            threshold_version = (
                base_highest_versions.get(normalized_base) if normalized_base else None
            )
            if threshold_version is None:
                threshold_version = self._extract_version_id(item)
            return bool(
                record.has_update_for_base(
                    threshold_version,
                    base_model,
                    hide_early_access=context.hide_early_access,
                    hide_paid=context.hide_paid,
                )
            )
        return default_flag

    def _filter_update_available_items(
        self,
        items: List[Dict[str, Any]],
        item_model_ids: List[Optional[int]],
        context: _UpdateFlagContext,
        highest_cache: Dict[int, Dict[str, int]],
    ) -> List[Dict[str, Any]]:
        """Filter original item refs by update flag with minimal per-item overhead."""
        resolved_bool = (
            {mid: bool(value) for mid, value in context.resolved.items()}
            if context.resolved
            else {}
        )
        resolved_get = resolved_bool.get
        records = context.records
        same_base = context.same_base_mode and bool(records)
        result: List[Dict[str, Any]] = []
        append = result.append
        compute_flag = self._compute_item_update_flag
        for item, mid in zip(items, item_model_ids):
            if mid is None:
                continue
            if same_base and mid in records:
                if compute_flag(item, context, highest_cache):
                    append(item)
            elif resolved_get(mid, False):
                append(item)
        return result

    @staticmethod
    def _extract_source_group_key(item: Dict[str, Any]) -> Optional[str]:
        """Return the external-source group key for *item*, or None.

        Only sources with a site-native model identity yield a key:
        ModelScope groups by its published-model id (``ms:{id}``), TensorArt
        by its numeric model id (``ta:{id}``); Hugging Face models never
        group (see :meth:`ModelSource.group_key`).
        """
        return source_group_key(item)

    @staticmethod
    def _extract_group_key(item: Dict[str, Any]) -> Union[int, str, None]:
        """Return the group identity key.

        Preference order:
        1. CivitAI ``modelId`` (int)
        2. External model source identity, e.g. ``ms:{model_id}``,
           ``ta:{model_id}`` (str)
        3. ``None`` (no known grouping source)
        """
        mid = BaseModelService._extract_model_id(item)
        if mid is not None:
            return mid
        return BaseModelService._extract_source_group_key(item)

    def _group_key(self, item: Dict[str, Any], group_by_base: bool) -> Any:
        """Return the version-group key for *item*, or ``None`` when ungrouped.

        With ``group_by_base`` the base model is part of the identity, so
        versions for different base models are distinct cards; otherwise the
        model identity alone decides the group.
        """
        mid = self._extract_group_key(item)
        if mid is None:
            return None
        return (mid, item.get("base_model") or "") if group_by_base else mid

    @staticmethod
    def _extract_model_id(item: Dict[str, Any]) -> Optional[int]:
        civitai = item.get("civitai") if isinstance(item, dict) else None
        if not isinstance(civitai, dict):
            return None
        try:
            value = civitai.get("modelId")
            if value is None:
                return None
            return int(value)
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _extract_version_id(item: Dict[str, Any]) -> Optional[int]:
        civitai = item.get("civitai") if isinstance(item, dict) else None
        if not isinstance(civitai, dict):
            return None
        value = civitai.get("id")
        if value is None:
            return None
        try:
            return int(value)
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _extract_base_model(item: Dict[str, Any]) -> Optional[str]:
        value = item.get("base_model")
        if value is None:
            return None
        if isinstance(value, str):
            candidate = value.strip()
        else:
            try:
                candidate = str(value).strip()
            except Exception:
                return None
        return candidate if candidate else None

    @staticmethod
    def _normalize_base_model_name(value: Optional[str]) -> Optional[str]:
        """Return a lowercased, trimmed base model name for comparison."""

        if value is None:
            return None
        if isinstance(value, str):
            candidate = value.strip()
        else:
            try:
                candidate = str(value).strip()
            except Exception:
                return None
        return candidate.lower() if candidate else None

    def _resolve_version_grouping(self) -> str:
        """Return the normalized ``version_grouping`` strategy.

        The value is stored as-is in ``settings.json``, so legacy or hand-edited
        entries can carry surrounding whitespace or a different case. List
        grouping, the ``versions_count`` sort and the update-badge scope must
        all interpret the strategy the same way, hence one normalize helper.
        Anything that is not a usable string falls back to ``same_base``.
        """
        value = self.settings.get("version_grouping", "same_base")
        if isinstance(value, str) and value.strip():
            return value.strip().lower()
        return "same_base"

    def _build_highest_local_versions_by_base(self, record) -> Dict[str, int]:
        """Return the highest local version id known for each normalized base model."""

        if record is None:
            return {}

        highest_by_base: Dict[str, int] = {}
        for version in getattr(record, "versions", []):
            if not getattr(version, "is_in_library", False):
                continue
            normalized_base = self._normalize_base_model_name(
                getattr(version, "base_model", None)
            )
            if normalized_base is None:
                continue
            version_id = getattr(version, "version_id", None)
            if version_id is None:
                continue
            current_max = highest_by_base.get(normalized_base)
            if current_max is None or version_id > current_max:
                highest_by_base[normalized_base] = version_id

        return highest_by_base

    def _paginate(self, data: List[Dict[str, Any]], page: int, page_size: int) -> Dict[str, Any]:
        """Apply pagination to filtered data"""
        total_items = len(data)
        start_idx = (page - 1) * page_size
        end_idx = min(start_idx + page_size, total_items)

        return {
            "items": data[start_idx:end_idx],
            "total": total_items,
            "page": page,
            "page_size": page_size,
            "total_pages": (total_items + page_size - 1) // page_size,
        }

    @staticmethod
    async def is_legacy_format(model_data: Dict[str, Any]) -> bool:
        """Return whether an entry should be flagged as a legacy torch checkpoint.

        Only old-format files in a runtime that refuses them (ComfyUI plugin
        mode on PyTorch 2.16+) are flagged. Reads a few bytes of pickle files
        only, off the event loop, and remembers the answer per path and size.
        """
        if not legacy_format_warning_active():
            return False
        file_path = model_data.get("file_path") or ""
        if os.path.splitext(file_path)[1].lower() not in PICKLE_EXTENSIONS:
            return False
        return await asyncio.to_thread(
            is_legacy_checkpoint_cached, file_path, int(model_data.get("size") or 0)
        )

    @abstractmethod
    async def format_response(self, model_data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Format model data for API response - must be implemented by subclasses.

        Subclasses should return None for corrupted entries so the handler
        layer can filter them out. See issue #730.
        """
        pass

    # Common service methods that delegate to scanner
    async def get_top_tags(self, limit: int = 20) -> List[Dict[str, Any]]:
        """Get top tags sorted by frequency"""
        return await self.scanner.get_top_tags(limit)

    async def search_tags(
        self, query: str, limit: int = 50
    ) -> List[Dict[str, Any]]:
        """Search tags by substring, sorted by frequency"""
        return await self.scanner.search_tags(query, limit)

    async def get_base_models(self, limit: int = 20) -> List[Dict[str, Any]]:
        """Get base models sorted by frequency"""
        return await self.scanner.get_base_models(limit)

    async def get_model_types(self, limit: int = 20) -> List[Dict[str, Any]]:
        """Get counts of sub-types present in the cache."""
        cache = await self.scanner.get_cached_data()

        type_counts: Dict[str, int] = {}
        for entry in cache.raw_data:
            normalized_type = normalize_sub_type(resolve_sub_type(entry))
            if not normalized_type:
                continue

            # Filter by valid sub-types based on scanner type
            if (
                self.model_type == "lora"
                and normalized_type not in VALID_LORA_SUB_TYPES
            ):
                continue
            if (
                self.model_type == "checkpoint"
                and normalized_type not in VALID_CHECKPOINT_SUB_TYPES
            ):
                continue
            if (
                self.model_type == "other"
                and normalized_type not in VALID_OTHER_SUB_TYPES
            ):
                continue

            type_counts[normalized_type] = type_counts.get(normalized_type, 0) + 1

        sorted_types = sorted(
            [
                {"type": model_type, "count": count}
                for model_type, count in type_counts.items()
            ],
            key=lambda value: value["count"],
            reverse=True,
        )

        return sorted_types[:limit]

    def has_hash(self, sha256: str) -> bool:
        """Check if a model with given hash exists"""
        return self.scanner.has_hash(sha256)

    def get_path_by_hash(self, sha256: str) -> Optional[str]:
        """Get file path for a model by its hash"""
        return self.scanner.get_path_by_hash(sha256)

    def get_hash_by_path(self, file_path: str) -> Optional[str]:
        """Get hash for a model by its file path"""
        return self.scanner.get_hash_by_path(file_path)

    async def scan_models(
        self,
        force_refresh: bool = False,
        rebuild_cache: bool = False,
        scope: Optional["ReconcileScope"] = None,
    ) -> Optional[Dict[str, Any]]:
        """Trigger model scanning, optionally restricted to a scope.

        Returns the reconcile summary (added / removed / repaired / skipped
        roots / kept entries) for incremental scans, ``None`` for a full
        rebuild.
        """
        await self.scanner.get_cached_data(
            force_refresh=force_refresh, rebuild_cache=rebuild_cache, scope=scope
        )
        return self.scanner.last_reconcile_summary

    def describe_model_roots(self) -> List[Dict[str, Any]]:
        """Describe configured roots (label / reachability / cached count).

        Pure read: callers that want a drive which was plugged in after startup to
        appear as a normal row call :meth:`refresh_model_roots` first.
        """
        return self.scanner.describe_model_roots()

    def refresh_model_roots(self) -> List[str]:
        """Admit configured roots that became readable again (append-only)."""
        return self.scanner.refresh_model_roots()

    async def get_model_info_by_name(self, name: str):
        """Get model information by name"""
        return await self.scanner.get_model_info_by_name(name)

    def get_model_roots(self) -> List[str]:
        """Get model root directories"""
        return self.scanner.get_model_roots()

    def filter_civitai_data(self, data: Dict[str, Any], minimal: bool = False) -> Dict[str, Any]:
        """Filter relevant fields from CivitAI data"""
        if not data:
            return {}

        fields = (
            # ``creator`` travels with the lightweight payload so the model modal
            # can still show who published the model when the on-disk metadata
            # (the only full-payload source) lives on an offline drive.
            ["id", "modelId", "name", "creator", "trainedWords"]
            if minimal
            else [
                "id",
                "modelId",
                "name",
                "createdAt",
                "updatedAt",
                "publishedAt",
                "trainedWords",
                "baseModel",
                "description",
                "model",
                "images",
                "customImages",
                "creator",
            ]
        )
        return {k: data[k] for k in fields if k in data}

    async def _get_tree_folders(self, cache, include_empty: bool) -> List[str]:
        """Return the folder list backing folder tree responses.

        With ``include_empty`` the directories are enumerated live from the
        filesystem (including empty ones) via the scanner; otherwise the
        models-only ``cache.folders`` list is used unchanged.
        """
        if include_empty:
            return await self.scanner.get_all_folders()
        return cache.folders

    async def get_folder_tree(self, model_root: str, include_empty: bool = False) -> Dict[str, Any]:
        """Get hierarchical folder tree for a specific model root"""
        cache = await self.scanner.get_cached_data()

        # Build tree structure from folders
        tree = {}

        for folder in await self._get_tree_folders(cache, include_empty):
            # Check if this folder belongs to the specified model root
            folder_belongs_to_root = False
            for root in self.scanner.get_model_roots():
                if root == model_root:
                    folder_belongs_to_root = True
                    break

            if not folder_belongs_to_root:
                continue

            # Split folder path into components
            parts = folder.split("/") if folder else []
            current_level = tree

            for part in parts:
                if part not in current_level:
                    current_level[part] = {}
                current_level = current_level[part]

        return tree

    async def get_unified_folder_tree(self, include_empty: bool = False) -> Dict[str, Any]:
        """Get unified folder tree across all model roots"""
        cache = await self.scanner.get_cached_data()

        # Build unified tree structure by analyzing all relative paths
        unified_tree = {}

        # Get all model roots for path normalization
        model_roots = self.scanner.get_model_roots()

        for folder in await self._get_tree_folders(cache, include_empty):
            if not folder:  # Skip empty folders
                continue

            # Find which root this folder belongs to by checking the actual file paths
            # This is a simplified approach - we'll use the folder as-is since it should already be relative
            relative_path = folder

            # Split folder path into components
            parts = relative_path.split("/")
            current_level = unified_tree

            for part in parts:
                if part not in current_level:
                    current_level[part] = {}
                current_level = current_level[part]

        return unified_tree

    async def get_model_notes(self, model_name: str) -> Optional[dict[str, Any]]:
        """Get notes and file_path for a specific model file.

        Supports both simple names (``OWSMianne_ANIMA_V1``) and full-path
        syntax (``Anima/character/OWSMianne_ANIMA_V1``).
        """
        cache = await self.scanner.get_cached_data()

        for model in cache.raw_data:
            file_name = model.get("file_name", "")
            if file_name == model_name or model_name.endswith("/" + file_name) or model_name.endswith("\\" + file_name):
                return {
                    "notes": model.get("notes", ""),
                    "file_path": model.get("file_path", ""),
                }

        return None

    async def get_model_preview_url(self, model_name: str) -> Optional[str]:
        """Get the static preview URL for a model file"""
        cache = await self.scanner.get_cached_data()

        name_normalized = model_name.replace("\\", "/")
        name_no_ext = name_normalized
        for ext in (".safetensors", ".ckpt", ".pt", ".bin"):
            if name_no_ext.lower().endswith(ext):
                name_no_ext = name_no_ext[: -len(ext)]
                break

        has_path = "/" in name_no_ext
        basename = os.path.basename(name_no_ext) if has_path else name_no_ext
        best_fallback = None

        for model in cache.raw_data:
            file_name = model.get("file_name", "")
            folder = model.get("folder", "")
            file_name_no_ext = file_name
            for ext in (".safetensors", ".ckpt", ".pt", ".bin"):
                if file_name_no_ext.lower().endswith(ext):
                    file_name_no_ext = file_name_no_ext[: -len(ext)]
                    break
            path_name = f"{folder}/{file_name_no_ext}".replace("\\", "/") if folder else file_name_no_ext

            if name_no_ext == file_name_no_ext or name_no_ext == path_name:
                preview_url = model.get("preview_url")
                if preview_url:
                    from ..config import config

                    return config.get_preview_static_url(preview_url)

            if has_path and file_name_no_ext == basename:
                if folder and name_no_ext.startswith(folder.replace("\\", "/") + "/"):
                    best_fallback = model
                elif best_fallback is None:
                    best_fallback = model

        if best_fallback:
            preview_url = best_fallback.get("preview_url")
            if preview_url:
                from ..config import config

                return config.get_preview_static_url(preview_url)

        return "/loras_static/images/no-preview.png"

    async def get_model_civitai_url(self, model_name: str) -> Dict[str, Optional[str]]:
        """Get the Civitai URL for a model file"""
        cache = await self.scanner.get_cached_data()

        name_normalized = model_name.replace("\\", "/")
        name_no_ext = name_normalized
        for ext in (".safetensors", ".ckpt", ".pt", ".bin"):
            if name_no_ext.lower().endswith(ext):
                name_no_ext = name_no_ext[: -len(ext)]
                break

        has_path = "/" in name_no_ext
        basename = os.path.basename(name_no_ext) if has_path else name_no_ext
        best_fallback = None

        for model in cache.raw_data:
            file_name = model.get("file_name", "")
            folder = model.get("folder", "")
            file_name_no_ext = file_name
            for ext in (".safetensors", ".ckpt", ".pt", ".bin"):
                if file_name_no_ext.lower().endswith(ext):
                    file_name_no_ext = file_name_no_ext[: -len(ext)]
                    break
            path_name = f"{folder}/{file_name_no_ext}".replace("\\", "/") if folder else file_name_no_ext

            if name_no_ext == file_name_no_ext or name_no_ext == path_name:
                civitai_data = model.get("civitai", {})
                model_id = civitai_data.get("modelId")
                version_id = civitai_data.get("id")

                if model_id:
                    civitai_host = self.settings.get("civitai_host", "civitai.com")
                    civitai_url = build_civitai_model_page_url(
                        model_id,
                        version_id,
                        host=civitai_host,
                    )

                    return {
                        "civitai_url": civitai_url,
                        "model_id": str(model_id),
                        "version_id": str(version_id) if version_id else None,
                    }

            if has_path and file_name_no_ext == basename:
                if folder and name_no_ext.startswith(folder.replace("\\", "/") + "/"):
                    best_fallback = model
                elif best_fallback is None:
                    best_fallback = model

        if best_fallback:
            civitai_data = best_fallback.get("civitai", {})
            model_id = civitai_data.get("modelId")
            if model_id:
                version_id = civitai_data.get("id")
                civitai_host = self.settings.get("civitai_host", "civitai.com")
                civitai_url = build_civitai_model_page_url(
                    model_id, version_id, host=civitai_host
                )
                return {
                    "civitai_url": civitai_url,
                    "model_id": str(model_id),
                    "version_id": str(version_id) if version_id else None,
                }

        return {"civitai_url": None, "model_id": None, "version_id": None}

    def _path_in_scanner_roots(self, file_path: str) -> Optional[bool]:
        """Return whether *file_path* sits under a known scanner root.

        Both live and configured roots count so cached models on temporarily
        offline drives remain readable. Returns ``None`` when the scanner is a
        lightweight stand-in that cannot supply concrete root lists.
        """
        if not file_path or not isinstance(file_path, str):
            return False
        roots: List[str] = []
        saw_root_list = False
        for attr in ("get_model_roots", "get_configured_model_roots"):
            getter = getattr(self.scanner, attr, None)
            if not callable(getter):
                continue
            try:
                value = getter()
            except Exception:
                continue
            if isinstance(value, (list, tuple, set)):
                saw_root_list = True
                roots.extend(r for r in value if isinstance(r, str) and r)
        if not saw_root_list:
            return None
        return find_containing_root(file_path, roots) is not None

    async def get_model_metadata(self, file_path: str) -> Optional[Dict[str, Any]]:
        """Load full metadata for a single model.

        Listing/search endpoints return lightweight cache entries; this method performs
        a lazy read of the on-disk metadata snapshot when callers need full detail.

        As a beneficial side effect, the in-memory and persistent caches are
        opportunistically synchronised with the on-disk metadata — this keeps the
        caches fresh even when a ``.metadata.json`` file was edited outside of the
        normal save path (e.g. manually or by an external script).
        """
        if self._path_in_scanner_roots(file_path) is False:
            logger.debug(
                "Refusing metadata load through %s service for path outside its roots: %s",
                self.model_type,
                file_path,
            )
            return None

        metadata, should_skip = await MetadataManager.load_metadata(
            file_path, self.metadata_class
        )
        if should_skip or metadata is None:
            return None

        # Prune stale example-image metadata entries whose files no longer
        # exist on disk (e.g. a user deleted the files manually).
        from ..utils.example_images_metadata import MetadataUpdater

        was_modified = await MetadataUpdater.prune_stale_example_images(metadata)
        if was_modified:
            asyncio.create_task(
                MetadataManager.save_metadata(file_path, metadata)
            )

        # Opportunistically sync the in-memory + persistent caches.
        # The .metadata.json disk read is already paid for; the sync only
        # performs work when the cache is actually stale, and uses targeted,
        # in-place operations to minimise overhead even with large model sets.
        #
        # Fire-and-forget by design: the task is intentionally untracked.
        # sync_cache_from_metadata handles its own errors internally.
        asyncio.create_task(
            self.scanner.sync_cache_from_metadata(
                file_path, metadata.to_dict()
            )
        )

        return self.filter_civitai_data(metadata.to_dict().get("civitai", {}))

    async def get_model_metadata_with_fallback(
        self, file_path: str
    ) -> tuple[Optional[Dict[str, Any]], bool, bool]:
        """Load model metadata, degrading to cached values when the disk is gone.

        Returns ``(metadata, partial, offline)``:

        * ``metadata`` — the on-disk CivitAI payload, or a payload rebuilt from
          the in-memory/SQLite cache when ``.metadata.json`` cannot be read.
        * ``partial`` — ``True`` when the payload came from the cache, i.e. it
          only carries what the lightweight cache entry retains.
        * ``offline`` — ``True`` when the file does not sit under a currently
          reachable model root (switched-off drive, unmounted share).

        A model whose drive is offline is deliberately *not* treated as deleted:
        the scanner keeps its cache entry, so the modal can still show the
        creator, version name, trigger words, license permissions and ids.
        """
        offline = self._is_model_path_offline(file_path)
        if offline and not is_centralized():
            # Alongside storage keeps the sidecar next to the model, so an
            # unreachable model path means an unreachable sidecar. Skip the
            # stat() that can block for seconds on a dead network share and go
            # straight to the cache: once the drive is reconnected the refresh
            # menu / a scan admits the root and this reads the sidecar again.
            metadata = None
        else:
            # Centralized storage can still serve the real payload while the
            # model drive is off — the sidecar lives on the app's own disk.
            metadata = await self.get_model_metadata(file_path)
        if metadata is not None:
            return metadata, False, offline

        entry = await self._find_cache_entry(file_path)
        if entry is None:
            return None, False, offline

        # Nothing CivitAI-shaped was ever cached for this model (e.g. a plain
        # HuggingFace download): reporting an empty partial payload would only
        # raise an "incomplete metadata" notice for a model that never had any,
        # so keep the 404 the modal already handles.
        cached_civitai = entry.get("civitai")
        if not isinstance(cached_civitai, dict) or not cached_civitai:
            return None, False, offline

        return self._cached_civitai_payload(entry), True, offline

    def _is_model_path_offline(self, file_path: str) -> bool:
        """Return ``True`` when *file_path* is outside every reachable root.

        In-memory check only: the live root list is what the scanner admitted,
        so a switched-off drive answers without a ``stat()`` that can block for
        seconds on a dead network share.
        """
        check = getattr(self.scanner, "is_file_path_available", None)
        if not callable(check):
            return False
        try:
            return not check(file_path)
        except Exception:  # pragma: no cover - defensive guard
            return False

    async def _find_cache_entry(self, file_path: str) -> Optional[Dict[str, Any]]:
        """Return the cached list entry for *file_path*, if there is one."""
        if not file_path:
            return None
        try:
            cache = await self.scanner.get_cached_data()
        except Exception:  # pragma: no cover - defensive guard
            return None

        candidate = str(file_path).replace("\\", "/")
        raw_data = getattr(cache, "raw_data", None) or []
        for entry in raw_data:
            if isinstance(entry, dict) and entry.get("file_path") == candidate:
                return entry

        # The cache stores forward-slashed business paths; fold spelling,
        # separators and (on Windows) case before giving up.
        target = normalize_root_identity(file_path)
        if not target:
            return None
        for entry in raw_data:
            if not isinstance(entry, dict):
                continue
            if normalize_root_identity(entry.get("file_path", "")) == target:
                return entry
        return None

    def _cached_civitai_payload(self, entry: Dict[str, Any]) -> Dict[str, Any]:
        """Rebuild a CivitAI payload from the lightweight cache entry.

        The cache keeps only the fields the grid needs, plus the license
        permissions as a bitfield. Decoding that bitfield restores the
        ``civitai.model`` section the modal renders its license icons from;
        everything the cache never stored (description, example images, creator
        avatar) stays absent rather than being invented.
        """
        civitai = entry.get("civitai")
        payload: Dict[str, Any] = civitai.copy() if isinstance(civitai, dict) else {}

        model_section = payload.get("model")
        if isinstance(model_section, dict):
            merged = dict(model_section)
            merged.update(decode_license_flags(entry.get("license_flags")))
            payload["model"] = merged

        base_model = entry.get("base_model")
        if base_model and not payload.get("baseModel"):
            payload["baseModel"] = base_model

        return self.filter_civitai_data(payload)

    async def get_model_description(self, file_path: str) -> Optional[str]:
        """Return the stored modelDescription field for a model."""
        metadata, should_skip = await MetadataManager.load_metadata(
            file_path, self.metadata_class
        )
        if should_skip or metadata is None:
            return None
        return metadata.modelDescription or ""

    @staticmethod
    def _parse_search_tokens(search_term: str) -> tuple[List[str], List[str]]:
        """Split a search string into include and exclude tokens.

        Tokens are extension-free: paths are compared without their extension,
        so a filename pasted from the file manager (``foo.safetensors``) must
        be normalized the same way before matching.
        """
        include_terms: List[str] = []
        exclude_terms: List[str] = []

        for raw_term in search_term.split():
            term = raw_term.strip()
            if not term:
                continue

            if term.startswith("-") and len(term) > 1:
                term = strip_model_file_extension(term[1:])
                if term:
                    exclude_terms.append(term.lower())
            else:
                term = strip_model_file_extension(term)
                if term:
                    include_terms.append(term.lower())

        return include_terms, exclude_terms

    @staticmethod
    def _remove_model_extension(path: str) -> str:
        """Remove model file extension (.safetensors, .ckpt, .pt, .bin) for cleaner matching."""
        return re.sub(r"\.(safetensors|ckpt|pt|bin)$", "", path, flags=re.IGNORECASE)

    @staticmethod
    def _relative_path_matches_tokens(
        path_lower: str, include_terms: List[str], exclude_terms: List[str]
    ) -> bool:
        """Determine whether a relative path string satisfies include/exclude tokens.

        Matches against the path without extension to avoid matching .safetensors
        when searching for 's'.
        """
        # Use path without extension for matching
        path_for_matching = BaseModelService._remove_model_extension(path_lower)

        if any(term and term in path_for_matching for term in exclude_terms):
            return False

        for term in include_terms:
            if term and term not in path_for_matching:
                return False

        return True

    @staticmethod
    def _relative_path_sort_key(relative_path: str, include_terms: List[str]) -> tuple[int, int, int, str]:
        """Sort paths by how well they satisfy the include tokens.

        Sorts based on path without extension for consistent ordering.
        """
        # Use path without extension for sorting
        path_for_sorting = BaseModelService._remove_model_extension(
            relative_path.lower()
        )
        prefix_hits = sum(
            1 for term in include_terms if term and path_for_sorting.startswith(term)
        )
        match_positions = [
            path_for_sorting.find(term)
            for term in include_terms
            if term and term in path_for_sorting
        ]
        first_match_index = min(match_positions) if match_positions else 0

        return (
            -prefix_hits,
            first_match_index,
            len(path_for_sorting),
            path_for_sorting,
        )

    @staticmethod
    def _relative_path_folder_group_sort_key(
        relative_path: str, include_terms: List[str]
    ) -> tuple:
        """Group paths by folder, then sort by relevance within each group.

        Folders are ordered alphabetically (case-insensitive) by their full
        folder path, with root-level files (empty folder) first. Within a
        folder, paths keep the relevance ordering of
        ``_relative_path_sort_key``. This keeps same-folder entries together
        in the autocomplete dropdown instead of interleaving them by filename.
        """
        path_for_sorting = BaseModelService._remove_model_extension(
            relative_path.lower()
        )
        folder = path_for_sorting.rpartition(os.sep)[0]

        return (folder,) + BaseModelService._relative_path_sort_key(
            relative_path, include_terms
        )

    async def _apply_model_filters(
        self,
        data: List[Dict[str, Any]],
        *,
        folder: Optional[str] = None,
        folder_include: Optional[list[str]] = None,
        folder_exclude: Optional[list[str]] = None,
        base_models: Optional[list[str]] = None,
        model_types: Optional[list[str]] = None,
        tags: Optional[dict[str, str]] = None,
        auto_tags: Optional[dict[str, str]] = None,
        tag_logic: str = "any",
        credit_required: Optional[bool] = None,
        allow_selling_generated_content: Optional[bool] = None,
        license_permissions: Optional[Dict[str, str]] = None,
        recursive: bool = True,
    ) -> List[Dict[str, Any]]:
        """Apply the list-endpoint filter pipeline to raw cache entries.

        Shared by the autocomplete search and the LoRA folder index so the
        ComfyUI side filters exactly like the manager page does.
        """
        # Auto-tags live in ModelCache's side table (or are computed on demand
        # by ModelFilterSet) so cache item dicts are never mutated in place.
        auto_tags_getter = await self._get_auto_tags_getter() if auto_tags else None

        criteria = FilterCriteria(
            folder=folder,
            folder_include=folder_include,
            folder_exclude=folder_exclude,
            base_models=base_models,
            model_types=model_types,
            tags=tags,
            auto_tags=auto_tags,
            search_options={"recursive": recursive},
            tag_logic=tag_logic,
            auto_tags_getter=auto_tags_getter,
        )
        filtered = self.filter_set.apply(data, criteria)
        if credit_required is not None:
            filtered = await self._apply_credit_required_filter(
                filtered, credit_required
            )
        if allow_selling_generated_content is not None:
            filtered = await self._apply_allow_selling_filter(
                filtered, allow_selling_generated_content
            )
        if license_permissions:
            filtered = await self._apply_license_permissions_filter(
                filtered, license_permissions
            )
        return filtered

    async def get_active_filtered_models(self) -> List[Dict[str, Any]]:
        """Return cache entries narrowed by the manager page's active filters.

        The manager page mirrors its filter state to the backend, so the
        folder index can be built from the same subset the page lists without
        trusting any client-side storage.
        """
        from .active_filters_store import (
            ActiveFiltersStore,
            active_filters_to_query_kwargs,
        )

        cache = await self.scanner.get_cached_data()
        stored = ActiveFiltersStore.get_instance().get_filters(self.model_type)
        return await self._apply_model_filters(
            cache.raw_data, **active_filters_to_query_kwargs(stored)
        )

    async def search_relative_paths(
        self,
        search_term: str,
        limit: int = 15,
        offset: int = 0,
        **kwargs: Any,
    ) -> List[str]:
        """Search relative paths for autocomplete (paths only).

        Thin wrapper over :meth:`search_relative_path_matches` that keeps the
        historical response shape: a list of relative path strings.
        """
        matches = await self.search_relative_path_matches(
            search_term, limit, offset, **kwargs
        )
        return [match["relative_path"] for match in matches]

    async def search_relative_path_matches(
        self,
        search_term: str,
        limit: int = 15,
        offset: int = 0,
        *,
        folder: Optional[str] = None,
        folder_include: Optional[list[str]] = None,
        folder_exclude: Optional[list[str]] = None,
        base_models: Optional[list[str]] = None,
        model_types: Optional[list[str]] = None,
        tags: Optional[dict[str, str]] = None,
        auto_tags: Optional[dict[str, str]] = None,
        tag_logic: str = "any",
        credit_required: Optional[bool] = None,
        allow_selling_generated_content: Optional[bool] = None,
        license_permissions: Optional[Dict[str, str]] = None,
        recursive: bool = True,
        apply_filters: bool = False,
        match_model_name: bool = False,
    ) -> List[Dict[str, str]]:
        """Search model entries for autocomplete, returning path and title.

        Optional filter kwargs mirror the filters used by the list endpoint
        (/api/lm/{prefix}/list). When no filter kwargs are provided the
        behavior is identical to plain token-based path matching.

        With ``match_model_name`` enabled, entries whose library title matches
        the same tokens are also returned. Title-only matches are appended
        after every path match, so the historical filename ordering (and the
        ability to find a file by name) is unchanged. Tokens must all hit the
        same field: a query is either a path query or a title query.
        """
        cache = await self.scanner.get_cached_data()
        include_terms, exclude_terms = self._parse_search_tokens(search_term)

        data = cache.raw_data
        has_filters = any(
            [
                apply_filters,
                folder is not None,
                folder_include,
                folder_exclude,
                base_models,
                model_types,
                tags,
                auto_tags,
                credit_required is not None,
                allow_selling_generated_content is not None,
                license_permissions,
            ]
        )
        if has_filters:
            data = await self._apply_model_filters(
                data,
                folder=folder,
                folder_include=folder_include,
                folder_exclude=folder_exclude,
                base_models=base_models,
                model_types=model_types,
                tags=tags,
                auto_tags=auto_tags,
                tag_logic=tag_logic,
                credit_required=credit_required,
                allow_selling_generated_content=allow_selling_generated_content,
                license_permissions=license_permissions,
                recursive=recursive,
            )

        path_matches: List[Dict[str, str]] = []
        title_only_matches: List[Dict[str, str]] = []

        # Get model roots for path calculation
        model_roots = self.scanner.get_model_roots()

        # Collect all matching entries first (needed for proper sorting and
        # offset). Path matches keep the historical ordering; title-only
        # matches are collected separately so they can never outrank them.
        for model in data:
            file_path = model.get("file_path", "")
            if not file_path:
                continue

            # Calculate relative path from model root
            relative_path = None
            for root in model_roots:
                # Normalize paths for comparison
                normalized_root = os.path.normpath(root)
                normalized_file = os.path.normpath(file_path)

                if normalized_file.startswith(normalized_root):
                    # Remove root and leading separator to get relative path
                    relative_path = normalized_file[len(normalized_root) :].lstrip(
                        os.sep
                    )
                    break

            if not relative_path:
                continue

            model_name = str(model.get("model_name") or "")
            relative_lower = relative_path.lower()
            if self._relative_path_matches_tokens(
                relative_lower, include_terms, exclude_terms
            ):
                path_matches.append(
                    {"relative_path": relative_path, "model_name": model_name}
                )
                continue

            if not match_model_name or not model_name:
                continue

            if self._relative_path_matches_tokens(
                model_name.lower(), include_terms, exclude_terms
            ):
                title_only_matches.append(
                    {"relative_path": relative_path, "model_name": model_name}
                )

        # Group path matches by folder (root first, then alphabetically) and
        # sort by relevance within each folder group. Title-only matches follow
        # in title order, so a title search adds rows without reordering the
        # filename results users already rely on.
        path_matches.sort(
            key=lambda match: self._relative_path_folder_group_sort_key(
                match["relative_path"], include_terms
            )
        )
        title_only_matches.sort(
            key=lambda match: (
                match["model_name"].lower(),
                match["relative_path"].lower(),
            )
        )

        matches = path_matches + title_only_matches

        # Apply offset and limit
        start = min(offset, len(matches))
        end = min(start + limit, len(matches))
        return matches[start:end]
