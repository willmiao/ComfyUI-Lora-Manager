"""Utilities for selecting preview media from Civitai image metadata."""

from __future__ import annotations

from typing import Any, Dict, Mapping, Optional, Sequence, Tuple

from .civitai_utils import rewrite_preview_url
from .constants import NSFW_LEVELS

PreviewMedia = Mapping[str, object]
VALID_MATURE_BLUR_LEVELS = ("PG13", "R", "X", "XXX")


def _extract_nsfw_level(entry: Mapping[str, object]) -> int:
    """Return a normalized NSFW level value for the supplied media entry."""

    value = entry.get("nsfwLevel", 0)
    try:
        return int(value)  # pyright: ignore[reportArgumentType, reportReturnType]
    except (TypeError, ValueError):
        return 0


def resolve_mature_threshold(settings: Mapping[str, Any] | None) -> int:
    """Resolve the configured mature blur threshold from settings.

    Allowed values are ``PG13``, ``R``, ``X``, and ``XXX``. Any invalid or
    missing value falls back to ``R``.
    """

    if not isinstance(settings, Mapping):
        return NSFW_LEVELS.get("R", 4)

    raw_level = settings.get("mature_blur_level", "R")
    normalized = str(raw_level).strip().upper()
    if normalized not in VALID_MATURE_BLUR_LEVELS:
        normalized = "R"
    return NSFW_LEVELS.get(normalized, NSFW_LEVELS.get("R", 4))


def select_preview_media(
    images: Sequence[Mapping[str, object]] | None,
    *,
    blur_mature_content: bool,
    mature_threshold: int | None = None,
) -> Tuple[Optional[PreviewMedia], int]:
    """Select the most appropriate preview media entry.

    When ``blur_mature_content`` is enabled we first try to return the first media
    item with an ``nsfwLevel`` lower than the configured mature threshold
    (defaults to :pydata:`NSFW_LEVELS["R"]`). If none are available we return
    the media entry with the lowest NSFW level. When the setting is disabled we
    simply return the first entry.
    """

    selected, level, _ = select_preview_media_with_index(
        images,
        blur_mature_content=blur_mature_content,
        mature_threshold=mature_threshold,
    )
    return selected, level


def select_preview_media_with_index(
    images: Sequence[Mapping[str, object]] | None,
    *,
    blur_mature_content: bool,
    mature_threshold: int | None = None,
) -> Tuple[Optional[PreviewMedia], int, Optional[int]]:
    """Select preview media and also return its original index in ``images``.

    The selection rule is identical to :func:`select_preview_media`. The third
    element of the returned tuple is ``None`` when no media was selected.
    """

    if not images:
        return None, 0, None

    candidates = [
        (index, item)
        for index, item in enumerate(images)
        if isinstance(item, Mapping)
    ]
    if not candidates:
        return None, 0, None

    selected_index, selected = candidates[0]
    selected_level = _extract_nsfw_level(selected)

    if not blur_mature_content:
        return selected, selected_level, selected_index

    safe_threshold = (
        mature_threshold if isinstance(mature_threshold, int) else NSFW_LEVELS.get("R", 4)
    )
    for candidate_index, candidate in candidates:
        level = _extract_nsfw_level(candidate)
        if level < safe_threshold:
            return candidate, level, candidate_index

    for candidate_index, candidate in candidates[1:]:
        level = _extract_nsfw_level(candidate)
        if level < selected_level:
            selected_index = candidate_index
            selected = candidate
            selected_level = level

    return selected, selected_level, selected_index


def normalize_preview_source(raw: object) -> Optional[Dict[str, object]]:
    """Validate and clean a persisted ``preview_source`` mapping."""

    if not isinstance(raw, Mapping):
        return None

    source_type = raw.get("type")
    if not isinstance(source_type, str):
        return None

    url_value = raw.get("url")
    clean_url = url_value if isinstance(url_value, str) and url_value else None

    if source_type == "civitai":
        index = raw.get("index")
        if isinstance(index, bool) or not isinstance(index, int) or index < 0:
            return None
        result: Dict[str, object] = {"type": "civitai", "index": index}
    elif source_type == "custom":
        custom_id = raw.get("id")
        if not isinstance(custom_id, str) or not custom_id:
            return None
        result = {"type": "custom", "id": custom_id}
    elif source_type == "upload":
        result = {"type": "upload"}
    elif source_type == "external":
        result = {"type": "external"}
    else:
        return None

    if clean_url is not None and source_type != "upload":
        result["url"] = clean_url
    return result


def _url_matches(entry_url: object, image_url: str) -> bool:
    if not isinstance(entry_url, str) or not entry_url:
        return False
    if entry_url == image_url:
        return True
    rewritten_entry, _ = rewrite_preview_url(entry_url, media_type="image")
    if rewritten_entry and rewritten_entry == image_url:
        return True
    rewritten_target, _ = rewrite_preview_url(image_url, media_type="image")
    return bool(
        rewritten_target
        and (entry_url == rewritten_target or rewritten_entry == rewritten_target)
    )


def preview_source_for_url(civitai: object, image_url: str) -> Dict[str, object]:
    """Resolve ``image_url`` to a ``preview_source`` using sidecar Civitai data."""

    if isinstance(civitai, Mapping):
        images = civitai.get("images")
        if isinstance(images, list):
            for index, entry in enumerate(images):
                if not isinstance(entry, Mapping):
                    continue
                entry_url = entry.get("url")
                if _url_matches(entry_url, image_url):
                    return {
                        "type": "civitai",
                        "index": index,
                        "url": str(entry_url),
                    }

        custom_images = civitai.get("customImages")
        if isinstance(custom_images, list):
            for entry in custom_images:
                if not isinstance(entry, Mapping):
                    continue
                custom_id = entry.get("id")
                entry_url = entry.get("url")
                if (
                    isinstance(custom_id, str)
                    and custom_id
                    and _url_matches(entry_url, image_url)
                ):
                    result: Dict[str, object] = {
                        "type": "custom",
                        "id": custom_id,
                    }
                    if isinstance(entry_url, str) and entry_url:
                        result["url"] = entry_url
                    return result

    return {"type": "external", "url": image_url}


__all__ = [
    "normalize_preview_source",
    "preview_source_for_url",
    "resolve_mature_threshold",
    "select_preview_media",
    "select_preview_media_with_index",
    "VALID_MATURE_BLUR_LEVELS",
]
