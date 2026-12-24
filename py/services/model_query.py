from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import (
    Any,
    Dict,
    Iterable,
    List,
    Mapping,
    Optional,
    Sequence,
    Tuple,
    Protocol,
    Callable,
    cast,
)

from ..utils.constants import MODEL_FILE_EXTENSIONS, NSFW_LEVELS
from ..utils.trigger_words import iter_trigger_words
from ..utils.utils import fuzzy_match as default_fuzzy_match
from .wildcard_parser import SUPPORTED_ARTIFACT_EXTENSIONS
from .auto_tag_service import extract_auto_tags
import time
import logging

logger = logging.getLogger(__name__)


DEFAULT_CIVITAI_MODEL_TYPE = "LORA"
SEARCH_FILE_EXTENSIONS = MODEL_FILE_EXTENSIONS | set(SUPPORTED_ARTIFACT_EXTENSIONS)


def _coerce_to_str(value: Any) -> Optional[str]:
    if value is None:
        return None

    candidate = str(value).strip()
    return candidate if candidate else None


def normalize_sub_type(value: Any) -> Optional[str]:
    """Return a lowercase string suitable for sub_type comparisons."""
    candidate = _coerce_to_str(value)
    return candidate.lower() if candidate else None


def resolve_sub_type(entry: Mapping[str, Any]) -> str:
    """Extract the sub-type from metadata, checking multiple sources.
    
    Priority:
    1. entry['sub_type'] - new canonical field
    2. entry['model_type'] - backward compatibility
    3. civitai.model.type - CivitAI API data
    4. DEFAULT_CIVITAI_MODEL_TYPE - fallback
    """
    if not isinstance(entry, Mapping):
        return DEFAULT_CIVITAI_MODEL_TYPE

    # Priority 1: Check new canonical field 'sub_type'
    sub_type = _coerce_to_str(entry.get("sub_type"))
    if sub_type:
        return sub_type

    # Priority 2: Backward compatibility - check 'model_type' field
    model_type = _coerce_to_str(entry.get("model_type"))
    if model_type:
        return model_type

    # Priority 3: Extract from CivitAI metadata
    civitai = entry.get("civitai")
    if isinstance(civitai, Mapping):
        civitai_model = civitai.get("model")
        if isinstance(civitai_model, Mapping):
            civitai_type = _coerce_to_str(civitai_model.get("type"))
            if civitai_type:
                return civitai_type

    return DEFAULT_CIVITAI_MODEL_TYPE


class SettingsProvider(Protocol):
    """Protocol describing the SettingsManager contract used by query helpers."""

    def get(self, key: str, default: Any = None) -> Any: ...


@dataclass(frozen=True)
class SortParams:
    """Normalized representation of sorting instructions."""

    key: str
    order: str
    seed: Optional[str] = None


@dataclass(frozen=True)
class FilterCriteria:
    """Container for model list filtering options."""

    folder: Optional[str] = None
    folder_include: Optional[Sequence[str]] = None
    folder_exclude: Optional[Sequence[str]] = None
    base_models: Optional[Sequence[str]] = None
    tags: Optional[Dict[str, str]] = None
    auto_tags: Optional[Dict[str, str]] = None
    favorites_only: bool = False
    search_options: Optional[Dict[str, Any]] = None
    model_types: Optional[Sequence[str]] = None
    tag_logic: str = "any"  # "any" (OR) or "all" (AND)
    # Optional precomputed auto_tags lookup supplied by ModelCache (excluded
    # from equality so FilterCriteria comparisons stay value-only).
    auto_tags_getter: Optional[Callable[[Dict[str, Any]], List[str]]] = field(
        default=None, compare=False, repr=False
    )


class ModelCacheRepository:
    """Adapter around scanner cache access and sort normalisation."""

    def __init__(self, scanner) -> None:
        self._scanner = scanner

    async def get_cache(self):
        """Return the underlying cache instance from the scanner."""
        return await self._scanner.get_cached_data()

    async def fetch_sorted(self, params: SortParams) -> List[Dict[str, Any]]:
        """Fetch cached data pre-sorted according to ``params``."""
        cache = await self.get_cache()
        return await cache.get_sorted_data(params.key, params.order, params.seed)

    @staticmethod
    def parse_sort(sort_by: str) -> SortParams:
        """Parse an incoming sort string into key/order primitives."""
        if not sort_by:
            return SortParams(key="name", order="asc")

        if ":" in sort_by:
            raw_key, raw_order = sort_by.split(":", 1)
            sort_key = raw_key.strip().lower() or "name"
            order = raw_order.strip().lower()
        else:
            sort_key = sort_by.strip().lower() or "name"
            order = "asc"

        seed = None
        if sort_key == "random":
            # Random sort: the portion after ':' is the shuffle seed.
            # A stable seed keeps paginated requests consistent; order is
            # meaningless for a random shuffle.
            seed = order if order and order not in ("asc", "desc") else None
            order = "asc"
        elif order not in ("asc", "desc"):
            order = "asc"

        return SortParams(key=sort_key, order=order, seed=seed)


class ModelFilterSet:
    """Applies common filtering rules to the model collection."""

    def __init__(
        self, settings: SettingsProvider, nsfw_levels: Optional[Dict[str, int]] = None
    ) -> None:
        self._settings = settings
        self._nsfw_levels = nsfw_levels or NSFW_LEVELS

    def apply(
        self, data: Iterable[Dict[str, Any]], criteria: FilterCriteria
    ) -> List[Dict[str, Any]]:
        """Return items that satisfy the provided criteria."""
        overall_start = time.perf_counter()
        options = criteria.search_options or {}
        recursive = bool(options.get("recursive", True))
        folder = criteria.folder
        folder_inactive = folder is None or (recursive and not folder)

        # Fast path: no filter branch can change membership or order.
        # Return the input list as-is to avoid an O(N) pointer copy per request.
        if (
            not self._settings.get("show_only_sfw", False)
            and not criteria.favorites_only
            and not any(criteria.folder_exclude or ())
            and folder_inactive
            and not criteria.folder_include
            and not criteria.base_models
            and not criteria.tags
            and not criteria.model_types
            and not criteria.auto_tags
        ):
            return data if isinstance(data, list) else list(data)

        items = list(data)
        initial_count = len(items)

        if self._settings.get("show_only_sfw", False):
            t0 = time.perf_counter()
            threshold = self._nsfw_levels.get("R", 0)
            items = [
                item
                for item in items
                if not item.get("preview_nsfw_level")
                or item.get("preview_nsfw_level") < threshold
            ]
            sfw_duration = time.perf_counter() - t0
        else:
            sfw_duration = 0

        favorites_duration = 0
        if criteria.favorites_only:
            t0 = time.perf_counter()
            items = [item for item in items if item.get("favorite", False)]
            favorites_duration = time.perf_counter() - t0

        folder_duration = 0
        folder_include = criteria.folder_include or []
        folder_exclude = criteria.folder_exclude or []

        # Apply folder exclude filters first
        if folder_exclude:
            t0 = time.perf_counter()
            for exclude_folder in folder_exclude:
                if exclude_folder:
                    # Check exact match OR prefix match (for subfolders)
                    # Normalize exclude_folder for prefix matching
                    if not exclude_folder.endswith("/"):
                        exclude_prefix = f"{exclude_folder}/"
                    else:
                        exclude_prefix = exclude_folder
                    items = [
                        item
                        for item in items
                        if item.get("folder") != exclude_folder
                        and not item.get("folder", "").startswith(exclude_prefix)
                    ]
            folder_duration = time.perf_counter() - t0

        # Apply folder include filters
        if folder is not None:
            t0 = time.perf_counter()
            if recursive:
                if folder:
                    folder_with_sep = f"{folder}/"
                    items = [
                        item
                        for item in items
                        if item.get("folder") == folder
                        or item.get("folder", "").startswith(folder_with_sep)
                    ]
            else:
                items = [item for item in items if item.get("folder") == folder]
            folder_duration = time.perf_counter() - t0 + folder_duration

        # Apply folder include filters
        if folder_include:
            t0 = time.perf_counter()
            # Normalize non-empty include folders once and match each item in a
            # single pass, assigning it to its earliest matching include slot so
            # output order matches the historical grouped-then-deduped order.
            include_specs: List[Tuple[str, str]] = []
            for include_folder in folder_include:
                if include_folder:
                    if recursive and not include_folder.endswith("/"):
                        folder_prefix = f"{include_folder}/"
                    else:
                        folder_prefix = include_folder
                    include_specs.append((include_folder, folder_prefix))

            buckets: List[List[Dict[str, Any]]] = [[] for _ in include_specs]
            if recursive:
                for item in items:
                    item_folder = item.get("folder", "")
                    for idx, (inc_folder, inc_prefix) in enumerate(include_specs):
                        if item_folder == inc_folder or item_folder.startswith(inc_prefix):
                            buckets[idx].append(item)
                            break
            else:
                for item in items:
                    item_folder = item.get("folder")
                    for idx, (inc_folder, _) in enumerate(include_specs):
                        if item_folder == inc_folder:
                            buckets[idx].append(item)
                            break

            # Remove duplicates while preserving order
            seen = set()
            deduped_items: List[Dict[str, Any]] = []
            for bucket in buckets:
                for item in bucket:
                    file_path = item.get("file_path")
                    identifier = file_path if file_path else ("__id__", id(item))
                    if identifier not in seen:
                        seen.add(identifier)
                        deduped_items.append(item)
            items = deduped_items
            folder_duration = time.perf_counter() - t0 + folder_duration
        # Apply folder include filters (legacy single folder)
        elif folder is not None:
            t0 = time.perf_counter()
            if recursive:
                if folder:
                    # Normalize folder for prefix matching
                    if not folder.endswith("/"):
                        folder_prefix = f"{folder}/"
                    else:
                        folder_prefix = folder
                    items = [
                        item
                        for item in items
                        if item.get("folder") == folder
                        or item.get("folder", "").startswith(folder_prefix)
                    ]
            else:
                items = [item for item in items if item.get("folder") == folder]
            folder_duration = time.perf_counter() - t0 + folder_duration

        base_models_duration = 0
        base_models = criteria.base_models or []
        if base_models:
            t0 = time.perf_counter()
            base_model_set = set(base_models)
            items = [item for item in items if item.get("base_model") in base_model_set]
            base_models_duration = time.perf_counter() - t0

        tags_duration = 0
        tag_filters = criteria.tags or {}
        if tag_filters:
            t0 = time.perf_counter()
            include_tags = set()
            exclude_tags = set()
            if isinstance(tag_filters, dict):
                for tag, state in tag_filters.items():
                    if not tag:
                        continue
                    # Normalize to lowercase for case-insensitive matching
                    normalized = tag.strip().lower()
                    if state == "exclude":
                        exclude_tags.add(normalized)
                    else:
                        include_tags.add(normalized)
            else:
                include_tags = {tag.strip().lower() for tag in cast(Iterable[Any], tag_filters) if tag}

            if include_tags:
                tag_logic = criteria.tag_logic.lower() if criteria.tag_logic else "any"

                def matches_include(item_tags):
                    if not item_tags and "__no_tags__" in include_tags:
                        return True
                    if tag_logic == "all":
                        # AND logic: item must have ALL include tags
                        # Special case: __no_tags__ is handled separately
                        non_special_tags = include_tags - {"__no_tags__"}
                        if "__no_tags__" in include_tags:
                            # If __no_tags__ is selected along with other tags,
                            # treat it as "no tags OR (all other tags)"
                            if not item_tags:
                                return True
                            # Otherwise, check if all non-special tags match
                            if non_special_tags:
                                # Case-insensitive: normalize item tags too
                                normalized_item_tags = {t.strip().lower() for t in (item_tags or []) if isinstance(t, str)}
                                return all(tag in normalized_item_tags for tag in non_special_tags)
                            return True
                        # Normal case: all tags must match (case-insensitive)
                        normalized_item_tags = {t.strip().lower() for t in (item_tags or []) if isinstance(t, str)}
                        return all(tag in normalized_item_tags for tag in non_special_tags)
                    else:
                        # OR logic (default): item must have ANY include tag (case-insensitive)
                        normalized_item_tags = {t.strip().lower() for t in (item_tags or []) if isinstance(t, str)}
                        return bool(normalized_item_tags & include_tags)

                items = [item for item in items if matches_include(item.get("tags"))]

            if exclude_tags:

                def matches_exclude(item_tags):
                    if not item_tags and "__no_tags__" in exclude_tags:
                        return True
                    # Case-insensitive: normalize item tags
                    normalized_item_tags = {t.strip().lower() for t in (item_tags or []) if isinstance(t, str)}
                    return bool(normalized_item_tags & exclude_tags)

                items = [
                    item for item in items if not matches_exclude(item.get("tags"))
                ]
            tags_duration = time.perf_counter() - t0

        model_types_duration = 0
        model_types = criteria.model_types or []
        if model_types:
            t0 = time.perf_counter()
            normalized_model_types = {
                model_type
                for model_type in (
                    normalize_sub_type(value) for value in model_types
                )
                if model_type
            }
            if normalized_model_types:
                items = [
                    item
                    for item in items
                    if normalize_sub_type(resolve_sub_type(item))
                    in normalized_model_types
                ]
            model_types_duration = time.perf_counter() - t0

        auto_tags_duration = 0
        auto_tag_filters = criteria.auto_tags or {}
        if auto_tag_filters:
            t0 = time.perf_counter()
            include_at = set()
            exclude_at = set()
            for tag, state in auto_tag_filters.items():
                if not tag:
                    continue
                if state == "exclude":
                    exclude_at.add(tag)
                else:
                    include_at.add(tag)

            auto_tags_getter = criteria.auto_tags_getter

            def item_auto_tags(item: Dict[str, Any]) -> List[str]:
                if auto_tags_getter is not None:
                    return auto_tags_getter(item) or []
                cached_tags = item.get("auto_tags")
                if cached_tags is not None:
                    return cached_tags
                return extract_auto_tags(item)

            if include_at:
                items = [
                    item for item in items
                    if not include_at.isdisjoint(item_auto_tags(item))
                ]

            if exclude_at:
                items = [
                    item for item in items
                    if not exclude_at.isdisjoint(item_auto_tags(item))
                ]
            auto_tags_duration = time.perf_counter() - t0

        duration = time.perf_counter() - overall_start
        if duration > 0.1:  # Only log if it's potentially slow
            logger.debug(
                "ModelFilterSet.apply took %.3fs (sfw: %.3fs, fav: %.3fs, folder: %.3fs, base: %.3fs, tags: %.3fs, types: %.3fs, auto_tags: %.3fs). "
                "Count: %d -> %d",
                duration,
                sfw_duration,
                favorites_duration,
                folder_duration,
                base_models_duration,
                tags_duration,
                model_types_duration,
                auto_tags_duration,
                initial_count,
                len(items),
            )
        return items


def strip_model_file_extension(value: str) -> str:
    """Drop a trailing model or wildcard-artifact extension from a search term.

    Cached ``file_name`` values and relative-path search both store names
    without their extension, so a filename copied from a file manager
    (``"my_lora_v1.safetensors"``) would never match unless the query is
    normalized the same way. Only recognized extensions are stripped, leaving
    names that merely contain a dot (``"v1.5"``) untouched.
    """
    if not isinstance(value, str) or not value:
        return value

    stem, extension = os.path.splitext(value)
    if stem and extension.lower() in SEARCH_FILE_EXTENSIONS:
        return stem
    return value


class SearchStrategy:
    """Encapsulates text and fuzzy matching behaviour for model queries."""

    DEFAULT_OPTIONS: Dict[str, Any] = {
        "filename": True,
        "modelname": True,
        "tags": False,
        "recursive": True,
        "creator": False,
        "trigger_words": False,
        "wildcard_keys": False,
    }

    def __init__(
        self, fuzzy_matcher: Optional[Callable[[str, str], bool]] = None
    ) -> None:
        self._fuzzy_match = fuzzy_matcher or default_fuzzy_match

    def normalize_options(self, options: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        """Merge provided options with defaults without mutating input."""
        normalized = dict(self.DEFAULT_OPTIONS)
        if options:
            normalized.update(options)
        return normalized

    def apply(
        self,
        data: Iterable[Dict[str, Any]],
        search_term: str,
        options: Dict[str, Any],
        fuzzy: bool = False,
    ) -> List[Dict[str, Any]]:
        """Return items matching the search term using the configured strategy."""
        if not search_term:
            return list(data)

        # Users often paste a filename straight from the file manager, complete
        # with its extension. Normalize once so every match branch (file name,
        # title, tags, creator, trigger words, wildcard keys) sees the same
        # extension-free query the cache stores.
        if isinstance(search_term, str):
            search_term = strip_model_file_extension(search_term.strip())
        if not search_term:
            return list(data)

        search_lower = search_term.lower()
        wildcard_key_search = (
            self._normalize_wildcard_key_search(search_term)
            if options.get("wildcard_keys", False)
            else ""
        )
        results: List[Dict[str, Any]] = []

        for item in data:
            if options.get("filename", True):
                candidate = item.get("file_name", "")
                if self._matches(candidate, search_term, search_lower, fuzzy):
                    results.append(item)
                    continue

            if options.get("modelname", True):
                candidate = item.get("model_name", "")
                if self._matches(candidate, search_term, search_lower, fuzzy):
                    results.append(item)
                    continue

            if options.get("tags", False):
                tags = item.get("tags", []) or []
                if any(
                    self._matches(tag, search_term, search_lower, fuzzy) for tag in tags
                ):
                    results.append(item)
                    continue

            if options.get("creator", False):
                creator_username = ""
                civitai = item.get("civitai")
                if isinstance(civitai, dict):
                    creator = civitai.get("creator")
                    if isinstance(creator, dict):
                        creator_username = creator.get("username", "")
                if creator_username and self._matches(
                    creator_username, search_term, search_lower, fuzzy
                ):
                    results.append(item)
                    continue

            if wildcard_key_search and any(
                self._matches_wildcard_key(entry, wildcard_key_search)
                for entry in item.get("entries", []) or []
            ):
                results.append(item)
                continue

            # Trigger words are deliberately substring-only (never fuzzy): one
            # library entry can declare dozens of them, so fuzzy matching would
            # run the sequence matcher over every word of every entry and take
            # seconds on large libraries. Users paste trigger words from a
            # prompt, so substring semantics also matches how they search.
            # Provenance does not matter: CivitAI/CivArchive sync, a
            # HuggingFace/ModelScope model card, AI enrichment and manual edits
            # all land in the same ``civitai.trainedWords`` field.
            if options.get("trigger_words", False):
                civitai = item.get("civitai")
                if isinstance(civitai, dict) and any(
                    self._matches(word, search_term, search_lower, fuzzy=False)
                    for word in iter_trigger_words(civitai)
                ):
                    results.append(item)
                    continue

            # Hash/id search is always exact (never fuzzy) and always on: it
            # matches the full sha256, its autov2 prefix (first 10 chars),
            # the autov3 hash, or the Civitai model/version ids. Exact-match
            # semantics mean it adds no noise to ordinary keyword searches.
            hash_query = search_lower.strip()
            if hash_query and self._matches_hash(item, hash_query):
                results.append(item)
                continue

        return results

    @staticmethod
    def _normalize_wildcard_key_search(search_term: str) -> str:
        normalized = search_term.strip()
        if (
            len(normalized) > 4
            and normalized.startswith("__")
            and normalized.endswith("__")
        ):
            normalized = normalized[2:-2]
        return normalized.replace("\\", "/").strip("/").lower()

    @staticmethod
    def _matches_wildcard_key(entry: Any, normalized_search: str) -> bool:
        if not isinstance(entry, dict):
            return False
        for field in ("key", "effective_key"):
            candidate = entry.get(field)
            if not isinstance(candidate, str):
                continue
            normalized_candidate = candidate.replace("\\", "/").strip("/").lower()
            if normalized_search in normalized_candidate:
                return True
        return False

    def _matches_hash(self, item: Dict[str, Any], hash_query: str) -> bool:
        """Exact-match the normalized query against the item's known hashes."""
        sha256 = item.get("sha256")
        sha256_lower = sha256.lower() if isinstance(sha256, str) else ""
        if sha256_lower and hash_query in (sha256_lower, sha256_lower[:10]):
            return True
        # autov3 is None when unchecked and "" when checked but unavailable
        autov3 = item.get("autov3")
        if isinstance(autov3, str) and autov3 and hash_query == autov3.lower():
            return True
        civitai = item.get("civitai")
        if isinstance(civitai, dict):
            # A model card corresponds to one Civitai version: `modelId` is
            # the model id (may match several cards when the library holds
            # multiple versions), `id` is the version id (unique per card).
            for key in ("modelId", "model_id", "id"):
                value = civitai.get(key)
                if value is None:
                    continue
                value_str = str(value).strip()
                if value_str and value_str != "0" and hash_query == value_str:
                    return True
        return False

    def _matches(
        self, candidate: str, search_term: str, search_lower: str, fuzzy: bool
    ) -> bool:
        if not isinstance(candidate, str):
            candidate = "" if candidate is None else str(candidate)

        if not candidate:
            return False

        candidate_lower = candidate.lower()
        if fuzzy:
            return self._fuzzy_match(candidate, search_term)
        return search_lower in candidate_lower
