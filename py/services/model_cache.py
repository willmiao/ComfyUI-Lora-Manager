import asyncio
import time
import logging
import random
from collections import OrderedDict

logger = logging.getLogger(__name__)
from typing import Any, Callable, ClassVar, Dict, List, Optional, Tuple
from dataclasses import dataclass, field
from natsort import natsort_keygen

from ..utils.paid_access import parse_civitai_timestamp
from .auto_tag_service import extract_auto_tags
from .compact_civitai import compact_civitai_payload

# Supported sort modes: (sort_key, order)
# order: 'asc' for ascending, 'desc' for descending
SUPPORTED_SORT_MODES = [
    ('name', 'asc'),
    ('name', 'desc'),
    ('date', 'asc'),
    ('date', 'desc'),
    ('published', 'asc'),
    ('published', 'desc'),
    ('size', 'asc'),
    ('size', 'desc'),
    ('usage', 'asc'),
    ('usage', 'desc'),
    ('versions_count', 'asc'),
    ('versions_count', 'desc'),
    ('tag_order', 'asc'),
    ('tag_order', 'desc'),
]
# Is this in use?

DISPLAY_NAME_MODES = {"model_name", "file_name"}

# Memoized natural-sort key computation. natsorted() re-runs regex tokenization
# on every string on every sort (tens of milliseconds per 20k items). Caching the
# exact natsort_keygen output by the raw string/pair is a pure-function memo:
# the sort keys are identical to natsorted() by construction, with zero invalidation
# needed beyond a bounded size cap.
_NAT_ID_KEYGEN = natsort_keygen(key=lambda x: x)
_NAT_KEY_MEMO: Dict[Any, Any] = {}
_NAT_KEY_MEMO_MAX = 131072


def _memo_nat_key(raw_key: Any) -> Any:
    k = _NAT_KEY_MEMO.get(raw_key)
    if k is None:
        if len(_NAT_KEY_MEMO) >= _NAT_KEY_MEMO_MAX:
            _NAT_KEY_MEMO.clear()
        k = _NAT_ID_KEYGEN(raw_key)
        _NAT_KEY_MEMO[raw_key] = k
    return k


def _natsorted_memo(
    data: List[Dict[str, Any]],
    key: Callable[[Dict[str, Any]], Any],
    reverse: bool = False,
) -> List[Dict[str, Any]]:
    """Drop-in natsorted() with memoized natural keys (identical sort order)."""
    return sorted(data, reverse=reverse, key=lambda item: _memo_nat_key(key(item)))


def sort_by_published_at(
    data: List[Dict[str, Any]],
    order: str,
    display_name: Callable[[Dict[str, Any]], str],
) -> List[Dict[str, Any]]:
    reverse = order == "desc"
    dated = []
    undated = []
    for item in data:
        civitai = item.get("civitai")
        published_at = civitai.get("publishedAt") if isinstance(civitai, dict) else None
        parsed = parse_civitai_timestamp(published_at)
        if parsed is None:
            undated.append(item)
        else:
            dated.append((parsed, item))

    def tie_key(item: Dict[str, Any]) -> Tuple[str, str]:
        return (
            display_name(item).lower(),
            str(item.get("file_path") or "").lower(),
        )

    dated.sort(
        key=lambda entry: (entry[0], *tie_key(entry[1])),
        reverse=reverse,
    )
    undated.sort(key=tie_key, reverse=reverse)
    return [item for _, item in dated] + undated


def sort_by_tag_order(
    data: List[Dict[str, Any]],
    order: str,
    configured_tags: Any,
    display_name: Callable[[Dict[str, Any]], str],
) -> List[Dict[str, Any]]:
    if isinstance(configured_tags, str):
        candidates = configured_tags.replace("\n", ",").split(",")
    elif isinstance(configured_tags, (list, tuple)):
        candidates = configured_tags
    else:
        candidates = []

    ordered_tags = []
    seen = set()
    for candidate in candidates:
        if not isinstance(candidate, str):
            continue
        tag = candidate.strip()
        normalized = tag.lower()
        if tag and normalized not in seen:
            seen.add(normalized)
            ordered_tags.append(tag)

    ranks = {tag.lower(): index for index, tag in enumerate(ordered_tags)}
    buckets: List[List[Dict[str, Any]]] = [[] for _ in ordered_tags]
    unmatched = []
    for item in data:
        raw_tags = item.get("tags")
        if not isinstance(raw_tags, (list, tuple, set)):
            raw_tags = []
        item_tags = {
            tag.strip().lower()
            for tag in raw_tags
            if isinstance(tag, str) and tag.strip()
        }
        matching_ranks = [ranks[tag] for tag in item_tags if tag in ranks]
        if matching_ranks:
            buckets[min(matching_ranks)].append(item)
        else:
            unmatched.append(item)

    if order == "desc":
        buckets.reverse()

    def tie_key(item: Dict[str, Any]) -> Tuple[str, str]:
        return (
            display_name(item).lower(),
            str(item.get("file_path") or "").lower(),
        )

    result = []
    for bucket in buckets:
        result.extend(_natsorted_memo(bucket, key=tie_key))
    result.extend(_natsorted_memo(unmatched, key=tie_key))
    return result


@dataclass
class ModelCache:
    """Cache structure for model data with extensible sorting."""

    raw_data: List[Dict[str, Any]]
    folders: List[str]
    # Every directory under the model roots (including empty ones), as
    # recorded by the last scan/hydration. ``None`` means "never recorded"
    # (e.g. a persisted snapshot predating this field) and triggers a
    # background filesystem backfill in the scanner.
    all_folders: Optional[List[str]] = None
    version_index: Dict[int, Dict[str, Any]] = field(default_factory=dict)
    model_id_index: Dict[int, List[Dict[str, Any]]] = field(default_factory=dict)
    path_index: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    _path_index_source: Optional[List[Dict[str, Any]]] = field(
        init=False, repr=False, default=None
    )
    _path_index_size: int = field(init=False, repr=False, default=0)
    # Multi-valued companion to version_index: every local file entry of a
    # CivitAI model version, so versions with several downloaded files stay
    # consistent (#1058).
    version_files_index: Dict[int, List[Dict[str, Any]]] = field(default_factory=dict)
    name_display_mode: str = "model_name"
    # Precomputed auto-tag results keyed by file_path (kept in a side table so
    # raw_data item dicts are not mutated with extra keys, which would confuse
    # scanner diff comparisons and persist into metadata sidecars).
    auto_tags_map: Dict[str, List[str]] = field(default_factory=dict, repr=False)
    _auto_tag_sigs: Dict[str, Tuple[Any, ...]] = field(
        init=False, repr=False, default_factory=dict
    )
    lower_tags_map: Dict[str, frozenset] = field(default_factory=dict, repr=False)
    _lower_tag_sigs: Dict[str, Tuple[Any, ...]] = field(
        init=False, repr=False, default_factory=dict
    )
    _lock: Any = field(init=False, repr=False, default=None)
    # Cache for last sort: (sort_key, order, seed) -> sorted list
    _last_sort: Tuple[Optional[str], str, Optional[str]] = field(
        init=False, repr=False, default=(None, "asc", None)
    )
    _last_sorted_data: List[Dict[str, Any]] = field(
        init=False, repr=False, default_factory=list
    )
    # Bounded LRU of recent sorts: cache_key -> (sorted_list, raw_data_id, raw_len).
    # Mirrors _last_sort / _last_sorted_data to the most recently used entry.
    SORT_CACHE_SIZE: ClassVar[int] = 4
    _sort_cache: OrderedDict = field(
        init=False, repr=False, default_factory=OrderedDict
    )
    _data_revision: int = field(init=False, repr=False, default=0)

    @property
    def cache_revision(self) -> int:
        """Monotonic counter bumped on in-place item mutations and sort resets."""
        return self._data_revision

    def __post_init__(self):
        self._lock = asyncio.Lock()
        self._normalize_raw_data()
        self.name_display_mode = self._normalize_display_mode(self.name_display_mode)
        # Default sort on init
        asyncio.create_task(self.resort())
        self.rebuild_version_index()

    @staticmethod
    def _normalize_display_mode(value: Optional[str]) -> str:
        if isinstance(value, str) and value in DISPLAY_NAME_MODES:
            return value
        return "model_name"

    @staticmethod
    def _ensure_string(value: Any) -> str:
        """Return a safe string representation for metadata fields."""

        if isinstance(value, str):
            return value
        if value is None:
            return ""
        return str(value)

    def _normalize_item(self, item: Dict[str, Any]) -> None:
        """Ensure core metadata fields are present and string typed."""

        if not isinstance(item, dict):
            return

        for field in ("model_name", "file_name", "folder"):
            if field in item:
                item[field] = self._ensure_string(item.get(field))
        if "civitai" in item:
            item["civitai"] = compact_civitai_payload(item.get("civitai"))

    def _normalize_raw_data(self) -> None:
        """Normalize every cached entry before it is consumed."""

        for item in self.raw_data:
            self._normalize_item(item)
            self._ensure_item_auto_tags(item)

    @staticmethod
    def _auto_tag_signature(item: Dict[str, Any]) -> Tuple[Any, ...]:
        """Return a cheap hashable signature of all extract_auto_tags inputs."""
        tags = item.get("tags")
        if isinstance(tags, (list, tuple)):
            tags_sig: Any = tuple(tags)
        else:
            tags_sig = (str(tags),) if tags else ()
        civitai = item.get("civitai")
        version_name = (
            dict.get(civitai, "name") if isinstance(civitai, dict) else None
        )
        return (tags_sig, item.get("file_name"), item.get("base_model"), version_name)

    def _ensure_item_auto_tags(self, item: Dict[str, Any]) -> List[str]:
        """Compute (or refresh when inputs changed) one item's cached auto_tags."""
        if not isinstance(item, dict):
            return []
        file_path = item.get("file_path")
        if not file_path or not isinstance(file_path, str):
            return extract_auto_tags(item)
        sig = self._auto_tag_signature(item)
        if self._auto_tag_sigs.get(file_path) != sig or file_path not in self.auto_tags_map:
            result = extract_auto_tags(item)
            self.auto_tags_map[file_path] = result
            self._auto_tag_sigs[file_path] = sig
        return self.auto_tags_map[file_path]

    def get_auto_tags_for_item(self, item: Dict[str, Any]) -> List[str]:
        """O(1) amortized lookup of precomputed auto_tags with staleness check."""
        return self._ensure_item_auto_tags(item)

    @staticmethod
    def _lower_tags_signature(item: Dict[str, Any]) -> Tuple[Any, ...]:
        """Hash-free comparison signature of raw tags for staleness checks."""
        tags = item.get("tags")
        if isinstance(tags, (list, tuple)):
            return tuple(tags)
        if tags:
            return (tags,) if not isinstance(tags, (dict, list, set)) else (str(tags),)
        return ()

    def _ensure_item_lower_tags(self, item: Dict[str, Any]) -> frozenset:
        file_path = item.get("file_path")
        sig = self._lower_tags_signature(item)
        has_fp = bool(file_path) and isinstance(file_path, str)
        if has_fp:
            cached = self.lower_tags_map.get(file_path)
            if cached is not None and self._lower_tag_sigs.get(file_path) == sig:
                return cached
        raw_tags = item.get("tags")
        result = frozenset(t.strip().lower() for t in (raw_tags or []) if isinstance(t, str))
        if has_fp:
            self.lower_tags_map[file_path] = result
            self._lower_tag_sigs[file_path] = sig
        return result

    def get_lower_tags_for_item(self, item: Dict[str, Any]) -> frozenset:
        """Amortized O(1) lowercased tag-set lookup for tag filtering (never mutates items)."""
        return self._ensure_item_lower_tags(item)

    def refresh_auto_tags(self, item: Dict[str, Any]) -> List[str]:
        """Unconditionally recompute and store precomputed auto_tags for item."""
        if not isinstance(item, dict):
            return []
        result = extract_auto_tags(item)
        file_path = item.get("file_path")
        if file_path and isinstance(file_path, str):
            self.auto_tags_map[file_path] = result
            self._auto_tag_sigs[file_path] = self._auto_tag_signature(item)
            self._data_revision += 1
        return result

    def _get_display_name(self, item: Dict[str, Any]) -> str:
        """Return the value used for name-based sorting based on display settings."""

        if self.name_display_mode == "file_name":
            primary = self._ensure_string(item.get("file_name"))
            fallback = self._ensure_string(item.get("model_name"))
        else:
            primary = self._ensure_string(item.get("model_name"))
            fallback = self._ensure_string(item.get("file_name"))

        candidate = primary or fallback
        return candidate or ""

    @staticmethod
    def _normalize_version_id(value: Any) -> Optional[int]:
        """Normalize a potential version identifier into an integer."""

        if isinstance(value, int):
            return value
        if isinstance(value, str):
            try:
                return int(value)
            except ValueError:
                return None
        return None

    def rebuild_path_index(self) -> None:
        self.path_index = {}
        for item in self.raw_data:
            if isinstance(item, dict) and item.get("file_path"):
                self.path_index.setdefault(item["file_path"], item)
        self._path_index_source = self.raw_data
        self._path_index_size = len(self.raw_data)

    def _ensure_path_index(self) -> None:
        if self._path_index_source is not self.raw_data or self._path_index_size != len(self.raw_data):
            self.rebuild_path_index()

    def get_entry_by_path(self, file_path: str) -> Optional[Dict[str, Any]]:
        self._ensure_path_index()
        return self.path_index.get(file_path)

    def add_to_path_index(self, item: Dict[str, Any]) -> None:
        self._ensure_path_index()
        file_path = item.get("file_path")
        if file_path:
            self.path_index.setdefault(file_path, item)

    def remove_from_path_index(self, file_path: str, item: Dict[str, Any]) -> None:
        self._ensure_path_index()
        if self.path_index.get(file_path) is item:
            self.path_index.pop(file_path, None)

    def rebuild_version_index(self) -> None:
        """Rebuild path, version and model indexes from the current raw data."""

        self.version_index = {}
        self.model_id_index = {}
        self.version_files_index = {}
        self.rebuild_path_index()
        for item in self.raw_data:
            self.add_to_version_index(item)

    def add_to_version_index(self, item: Dict[str, Any]) -> None:
        """Register a cache item in the path/version/model indexes."""

        self.add_to_path_index(item)
        self._normalize_item(item)
        self._ensure_item_auto_tags(item)
        civitai_data = item.get('civitai') if isinstance(item, dict) else None
        if not isinstance(civitai_data, dict):
            return

        version_id = self._normalize_version_id(civitai_data.get('id'))
        if version_id is None:
            return

        self.version_index[version_id] = item

        # Register in the multi-valued index, deduplicated by file_path (#1058)
        files = self.version_files_index.setdefault(version_id, [])
        for entry in files:
            if entry is item or (
                isinstance(entry, dict)
                and entry.get('file_path') == item.get('file_path')
            ):
                break
        else:
            files.append(item)

        model_id = self._normalize_version_id(civitai_data.get('modelId'))
        if model_id is None:
            return

        descriptor = self._build_version_descriptor(item, civitai_data, version_id)
        if descriptor is None:
            return

        versions = self.model_id_index.setdefault(model_id, [])
        for index, existing in enumerate(versions):
            if existing.get('versionId') == descriptor['versionId']:
                versions[index] = descriptor
                break
        else:
            versions.append(descriptor)

    def remove_from_version_index(self, item: Dict[str, Any]) -> None:
        """Remove a cache item from the path/version/model indexes."""

        file_path = item.get("file_path")
        if file_path:
            self.remove_from_path_index(file_path, item)
        self._normalize_item(item)
        civitai_data = item.get('civitai') if isinstance(item, dict) else None
        if not isinstance(civitai_data, dict):
            return

        version_id = self._normalize_version_id(civitai_data.get('id'))
        if version_id is None:
            return

        # Drop only this file's entry from the multi-valued index (#1058)
        files = self.version_files_index.get(version_id)
        if files:
            remaining = [
                entry
                for entry in files
                if not (
                    entry is item
                    or (
                        isinstance(entry, dict)
                        and entry.get('file_path') == item.get('file_path')
                    )
                )
            ]
            if remaining:
                self.version_files_index[version_id] = remaining
            else:
                self.version_files_index.pop(version_id, None)

        # A surviving sibling file keeps the version present in the indexes
        sibling = (self.version_files_index.get(version_id) or [None])[0]

        existing = self.version_index.get(version_id)
        if existing is item or (
            isinstance(existing, dict)
            and existing.get('file_path') == item.get('file_path')
        ):
            if sibling is not None:
                self.version_index[version_id] = sibling
            else:
                self.version_index.pop(version_id, None)

        model_id = self._normalize_version_id(civitai_data.get('modelId'))
        if model_id is None:
            return

        versions = self.model_id_index.get(model_id)
        if not versions:
            return

        if sibling is not None:
            # Update the descriptor to reflect the surviving sibling file
            descriptor = self._build_version_descriptor(
                sibling,
                sibling.get('civitai') if isinstance(sibling, dict) else {},
                version_id,
            )
            for index, existing_desc in enumerate(versions):
                if existing_desc.get('versionId') == version_id:
                    if descriptor is not None:
                        versions[index] = descriptor
                    break
            return

        filtered = [v for v in versions if v.get('versionId') != version_id]
        if filtered:
            self.model_id_index[model_id] = filtered
        else:
            self.model_id_index.pop(model_id, None)

    def _build_version_descriptor(
        self,
        item: Dict[str, Any],
        civitai_data: Dict[str, Any],
        version_id: int,
    ) -> Optional[Dict[str, Any]]:
        """Create a lightweight descriptor for a version entry."""

        model_name = self._ensure_string(civitai_data.get('name'))
        file_name = self._ensure_string(item.get('file_name'))
        return {
            'versionId': version_id,
            'name': model_name,
            'fileName': file_name,
        }

    def get_versions_by_model_id(self, model_id: Any) -> List[Dict[str, Any]]:
        """Return cached version descriptors for a given model ID."""

        normalized_id = self._normalize_version_id(model_id)
        if normalized_id is None:
            return []

        versions = self.model_id_index.get(normalized_id, [])
        return [dict(version) for version in versions]

    def get_files_by_version_id(self, version_id: Any) -> List[Dict[str, Any]]:
        """Return every local file entry for a CivitAI model version (#1058)."""

        normalized_id = self._normalize_version_id(version_id)
        if normalized_id is None:
            return []

        return list(self.version_files_index.get(normalized_id, []))

    async def resort(self):
        """Resort cached data according to last sort mode if set"""
        async with self._lock:
            sort_key, order, seed = self._last_sort
            # Raw data may have been added, removed, or replaced in place:
            # every previously cached sort order is potentially stale.
            self._sort_cache.clear()
            self._data_revision += 1
            if sort_key is not None:
                sorted_data = self._sort_data(self.raw_data, sort_key, order, seed)
                self._last_sorted_data = sorted_data
                self._remember_sort((sort_key, order, seed), sorted_data)
                # Update folder list
            # else: do nothing

            all_folders = {
                self._ensure_string(item.get('folder'))
                for item in self.raw_data
                if isinstance(item, dict)
            }
            self.folders = sorted(list(all_folders), key=lambda x: x.lower())
            self.rebuild_version_index()
            if len(self.auto_tags_map) > len(self.raw_data):
                live_paths = {
                    item.get("file_path")
                    for item in self.raw_data
                    if isinstance(item, dict)
                }
                for stale_path in list(self.auto_tags_map.keys()):
                    if stale_path not in live_paths:
                        self.auto_tags_map.pop(stale_path, None)
                        self._auto_tag_sigs.pop(stale_path, None)
            if len(self.lower_tags_map) > len(self.raw_data):
                live_paths = {
                    item.get("file_path")
                    for item in self.raw_data
                    if isinstance(item, dict)
                }
                for stale_path in list(self.lower_tags_map.keys()):
                    if stale_path not in live_paths:
                        self.lower_tags_map.pop(stale_path, None)
                        self._lower_tag_sigs.pop(stale_path, None)

    def _sort_data(self, data: List[Dict[str, Any]], sort_key: str, order: str, seed: Optional[str] = None) -> List[Dict[str, Any]]:
        """Sort data by sort_key and order"""
        start_time = time.perf_counter()
        reverse = (order == 'desc')
        if sort_key == 'name':
            # Natural sort by configured display name, case-insensitive, with file_path as tie-breaker
            result = _natsorted_memo(
                data,
                key=lambda x: (
                    self._get_display_name(x).lower(),
                    x.get('file_path', '').lower()
                ),
                reverse=reverse
            )
        elif sort_key == 'date':
            # Sort by modified timestamp, fallback to name and path for stability
            result = sorted(
                data,
                key=lambda x: (
                    x.get('modified', 0.0),
                    self._get_display_name(x).lower(),
                    x.get('file_path', '').lower()
                ),
                reverse=reverse
            )
        elif sort_key == 'published':
            result = sort_by_published_at(data, order, self._get_display_name)
        elif sort_key == 'size':
            # Sort by file size, fallback to name and path for stability
            result = sorted(
                data,
                key=lambda x: (
                    x.get('size', 0),
                    self._get_display_name(x).lower(),
                    x.get('file_path', '').lower()
                ),
                reverse=reverse
            )
        elif sort_key == 'usage':
            # Sort by usage count, fallback to 0, then name and path for stability
            return sorted(
                data,
                key=lambda x: (
                    x.get('usage_count', 0),
                    self._get_display_name(x).lower(),
                    x.get('file_path', '').lower()
                ),
                reverse=reverse
            )
        elif sort_key == 'random':
            # Random shuffle seeded for stable pagination: the same seed
            # always yields the same order, so successive page requests
            # stay consistent while browsing.
            rng = random.Random(seed or 'random')
            result = list(data)
            rng.shuffle(result)
        elif sort_key == 'versions_count':
            # Pre-dedup sort: fall back to name sort.
            # Actual re-sort by version_count happens in get_paginated_data after dedup.
            result = _natsorted_memo(
                data,
                key=lambda x: (
                    self._get_display_name(x).lower(),
                    x.get('file_path', '').lower()
                ),
                reverse=reverse
            )
        else:
            # Fallback: no sort
            result = list(data)
        
        duration = time.perf_counter() - start_time
        if duration > 0.05:
            logger.debug("ModelCache._sort_data(%s, %s) for %d items took %.3fs", sort_key, order, len(data), duration)
        return result

    async def get_sorted_data(self, sort_key: str = 'name', order: str = 'asc', seed: Optional[str] = None) -> List[Dict[str, Any]]:
        """Get sorted data by sort_key and order, using cache if possible"""
        async with self._lock:
            cache_key = (sort_key, order, seed)
            entry = self._sort_cache.get(cache_key)
            if entry is not None:
                sorted_data, raw_id, raw_len = entry
                if raw_id == id(self.raw_data) and raw_len == len(self.raw_data):
                    self._sort_cache.move_to_end(cache_key)
                    self._last_sort = cache_key
                    self._last_sorted_data = sorted_data
                    # Return a shallow list copy so callers sorting or mutating
                    # the list in place never corrupt the cached sort order.
                    return list(sorted_data)
                self._sort_cache.pop(cache_key, None)
            
            start_time = time.perf_counter()
            sorted_data = self._sort_data(self.raw_data, sort_key, order, seed)
            self._remember_sort(cache_key, sorted_data)
            self._last_sort = cache_key
            self._last_sorted_data = sorted_data
            
            duration = time.perf_counter() - start_time
            if duration > 0.1:
                logger.debug("ModelCache.get_sorted_data(%s, %s) took %.3fs", sort_key, order, duration)
            
            return list(sorted_data)

    def _remember_sort(
        self,
        cache_key: Tuple[Optional[str], str, Optional[str]],
        sorted_data: List[Dict[str, Any]],
    ) -> None:
        """Store a sorted list in the bounded LRU cache (caller holds lock)."""
        self._sort_cache[cache_key] = (
            sorted_data,
            id(self.raw_data),
            len(self.raw_data),
        )
        self._sort_cache.move_to_end(cache_key)
        while len(self._sort_cache) > self.SORT_CACHE_SIZE:
            self._sort_cache.popitem(last=False)

    def invalidate_non_mru_sorts(self, keep_mru: bool = True) -> None:
        """Drop non-current sort LRU slots after in-place entry field mutations.

        Used by targeted metadata cache sync which mutates raw_data dicts without
        running resort() when the MRU sort key's own fields did not change. The MRU
        slot is only kept when the caller proved its sort fields are unchanged.
        """
        keep_key = self._last_sort if (keep_mru and self._last_sort[0] is not None) else None
        keep_entry = self._sort_cache.get(keep_key) if keep_key is not None else None
        self._sort_cache.clear()
        self._data_revision += 1
        if keep_key is not None and keep_entry is not None:
            self._sort_cache[keep_key] = keep_entry

    async def update_name_display_mode(self, display_mode: str) -> None:
        """Update the display mode used for name sorting and refresh cached results."""

        normalized = self._normalize_display_mode(display_mode)
        async with self._lock:
            if self.name_display_mode == normalized:
                return

            self.name_display_mode = normalized
            # Name-based orders depend on the display mode; drop all cached
            # sorts and refresh the MRU entry if one is active.
            self._sort_cache.clear()
            self._data_revision += 1

            sort_key, order, seed = self._last_sort
            if sort_key is not None:
                self._last_sorted_data = self._sort_data(self.raw_data, sort_key, order, seed)
                self._remember_sort(self._last_sort, self._last_sorted_data)

    async def update_preview_url(self, file_path: str, preview_url: str, preview_nsfw_level: int) -> bool:
        """Update preview_url for a specific model in all cached data
        
        Args:
            file_path: The file path of the model to update
            preview_url: The new preview URL
            preview_nsfw_level: The NSFW level of the preview
            
        Returns:
            bool: True if the update was successful, False if the model wasn't found
        """
        async with self._lock:
            # Update in raw_data
            for item in self.raw_data:
                if item['file_path'] == file_path:
                    item['preview_url'] = preview_url
                    item['preview_nsfw_level'] = preview_nsfw_level
                    self._data_revision += 1
                    break
            else:
                return False  # Model not found
                    
            return True

    async def clear_preview_by_path(self, preview_file_path: str) -> int:
        """Clear ``preview_url`` for every cached entry referencing a file path.

        When a preview file has been deleted from disk, this removes its
        reference from all matching cache entries so the next list-API
        response returns an empty ``preview_url`` instead of a stale URL
        that produces 404s.

        Returns the number of entries that were updated.
        """
        normalized = preview_file_path.replace("\\", "/")
        cleared = 0
        async with self._lock:
            for item in self.raw_data:
                cached_url = item.get("preview_url", "")
                if cached_url.replace("\\", "/") == normalized:
                    item["preview_url"] = ""
                    item["preview_nsfw_level"] = 0
                    cleared += 1
            if cleared:
                self._data_revision += 1
        return cleared
