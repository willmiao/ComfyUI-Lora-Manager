"""Stable local-file bindings and retention merge for example images.

Remote ``civitai.images`` entries pair with local media files through an
explicit ``localFile`` basename recorded on the entry. Entries that predate
the field fall back to their stable URL-derived filename (for downloads that
already use it) or their legacy ``image_<index>`` filename, never crossing
into a file explicitly claimed by another entry.

On metadata refresh, entries that disappear from the incoming remote ``images``
list are retained at the end of ``images`` with ``archivedFromCivitai=True`` as
long as their local media file still exists on disk. Nothing on disk is renamed
or deleted by this merge.
"""

from __future__ import annotations

import hashlib
import os
from typing import Any, Dict, Iterable, Mapping, Optional

from .constants import SUPPORTED_MEDIA_EXTENSIONS

ARCHIVED_FLAG = "archivedFromCivitai"
LOCAL_FILE_KEY = "localFile"
STABLE_STEM_PREFIX = "img_"

_MEDIA_EXTENSIONS: tuple[str, ...] = tuple(
    dict.fromkeys(
        [
            *(ext.lower() for ext in SUPPORTED_MEDIA_EXTENSIONS["images"]),
            *(ext.lower() for ext in SUPPORTED_MEDIA_EXTENSIONS["videos"]),
        ]
    )
)
_MEDIA_EXT_SET = frozenset(_MEDIA_EXTENSIONS)


def is_safe_local_filename(value: Any) -> bool:
    """Return True for a plain media basename inside a model's example folder."""

    if not isinstance(value, str) or not value or value in (".", ".."):
        return False
    if "/" in value or "\\" in value:
        return False
    if os.path.basename(value) != value:
        return False
    return os.path.splitext(value)[1].lower() in _MEDIA_EXT_SET


def stable_example_stem(url: str) -> str:
    """Return a deterministic filename stem derived from the canonical URL."""

    digest = hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]
    return f"{STABLE_STEM_PREFIX}{digest}"


def stable_example_filename(url: str, ext: str) -> str:
    """Return the stable local filename for ``url`` with a normalized extension."""

    clean_ext = ext.lower() if ext.startswith(".") else f".{ext.lower()}"
    return f"{stable_example_stem(url)}{clean_ext}"


class ExampleLocalIndex:
    """Single-listing index of one model's example folder for local pairing."""

    def __init__(
        self,
        dir_entries: Iterable[str],
        entries: Optional[Iterable[Mapping[str, Any]]] = None,
    ) -> None:
        self.names = frozenset(name for name in dir_entries if name)
        # Deterministic fallback if a case-insensitive lookup matches one name.
        self.names_lower: Dict[str, str] = {}
        for name in sorted(self.names):
            self.names_lower.setdefault(name.lower(), name)
        self.claimed_lower = {
            entry[LOCAL_FILE_KEY].lower()
            for entry in (entries or [])
            if isinstance(entry, Mapping) and is_safe_local_filename(entry.get(LOCAL_FILE_KEY))
        }

    @classmethod
    def from_dir(
        cls,
        model_dir: str,
        entries: Optional[Iterable[Mapping[str, Any]]] = None,
    ) -> "ExampleLocalIndex":
        try:
            listed = os.listdir(model_dir) if model_dir else []
        except OSError:
            listed = []
        return cls(listed, entries)

    def _lookup(self, filename: str) -> Optional[str]:
        if filename in self.names:
            return filename
        return self.names_lower.get(filename.lower())

    def resolve_filename(self, filename: Any) -> Optional[str]:
        if not is_safe_local_filename(filename):
            return None
        return self._lookup(filename)

    def has(self, filename: Any) -> bool:
        return self.resolve_filename(filename) is not None

    def find_stable_for_url(self, url: str) -> Optional[str]:
        stem = stable_example_stem(url)
        for ext in _MEDIA_EXTENSIONS:
            hit = self._lookup(f"{stem}{ext}")
            if hit:
                return hit
        return None

    def find(self, entry: Mapping[str, Any], index: int) -> Optional[str]:
        """Resolve the local filename belonging to ``entry`` at ``index``."""

        explicit = entry.get(LOCAL_FILE_KEY)
        if isinstance(explicit, str) and explicit:
            # An explicit binding never falls back to a positional filename.
            return self.resolve_filename(explicit)

        url = entry.get("url")
        if isinstance(url, str) and url:
            stable_hit = self.find_stable_for_url(url)
            if stable_hit:
                return stable_hit

        # Legacy index-named files are only paired when not archived and not
        # already claimed by another entry's explicit localFile.
        if not entry.get(ARCHIVED_FLAG):
            for ext in _MEDIA_EXTENSIONS:
                candidate = f"image_{index}{ext}"
                if candidate.lower() in self.claimed_lower:
                    continue
                hit = self._lookup(candidate)
                if hit:
                    return hit
        return None


def merge_images_with_retention(
    existing_images: Any,
    incoming_images: Any,
    local_index: Optional[ExampleLocalIndex],
) -> list[Any]:
    """Merge refreshed remote ``images`` while preserving local pairings and history.

    - Active entries come from ``incoming_images`` in their new remote order.
    - Active entries inherit ``localFile`` from a matching old URL (or an existing
      stable-name file on disk) when they do not already carry one.
    - Old entries whose URL is absent from the new remote list (and local-only
      ``url == ""`` entries) are appended as archived entries when their local
      file still exists.
    """

    if not isinstance(incoming_images, list):
        return incoming_images if isinstance(incoming_images, list) else []
    old_list = existing_images if isinstance(existing_images, list) else []

    old_by_url: Dict[str, Optional[str]] = {}
    old_bound: list[tuple[Any, Optional[str]]] = []
    for old_index, old_entry in enumerate(old_list):
        if not isinstance(old_entry, Mapping):
            old_bound.append((old_entry, None))
            continue
        bound: Optional[str] = None
        if local_index is not None:
            explicit = old_entry.get(LOCAL_FILE_KEY)
            if is_safe_local_filename(explicit):
                bound = local_index.resolve_filename(explicit)
            else:
                bound = local_index.find(old_entry, old_index)
        old_bound.append((old_entry, bound))
        url = old_entry.get("url")
        if isinstance(url, str) and url and url not in old_by_url:
            old_by_url[url] = bound

    merged_new: list[Any] = []
    active_urls: set[str] = set()
    for entry in incoming_images:
        if not isinstance(entry, dict):
            merged_new.append(entry)
            continue
        item = entry
        needs_local = not is_safe_local_filename(item.get(LOCAL_FILE_KEY))
        has_archived_flag = ARCHIVED_FLAG in item
        if needs_local or has_archived_flag:
            item = dict(item)
            if has_archived_flag:
                item.pop(ARCHIVED_FLAG, None)
            if needs_local:
                url = item.get("url")
                inherited = (
                    old_by_url.get(url) if isinstance(url, str) and url else None
                )
                if inherited and local_index is not None and local_index.has(inherited):
                    item[LOCAL_FILE_KEY] = local_index.resolve_filename(inherited)
                elif isinstance(url, str) and url and local_index is not None:
                    stable_name = local_index.find_stable_for_url(url)
                    if stable_name:
                        item[LOCAL_FILE_KEY] = stable_name
        merged_new.append(item)
        url = entry.get("url")
        if isinstance(url, str) and url:
            active_urls.add(url)

    archived: list[Dict[str, Any]] = []
    seen_archived_keys: set[str] = set()
    for old_entry, bound in old_bound:
        if not isinstance(old_entry, Mapping) or not bound or local_index is None:
            continue
        local_name = local_index.resolve_filename(bound)
        if not local_name:
            continue
        url = old_entry.get("url")
        has_url = isinstance(url, str) and bool(url)
        if has_url and url in active_urls:
            continue
        dedup_key = f"url:{url}" if has_url else f"file:{local_name}"
        if dedup_key in seen_archived_keys:
            continue
        seen_archived_keys.add(dedup_key)
        item = dict(old_entry)
        item[LOCAL_FILE_KEY] = local_name
        item[ARCHIVED_FLAG] = True
        archived.append(item)

    return [*merged_new, *archived]
