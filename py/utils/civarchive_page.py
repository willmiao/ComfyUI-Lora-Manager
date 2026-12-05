"""Extract model metadata from a public CivArchive hash page.

For files that CivArchive indexes under non-numeric model / version IDs,
``/api/sha256/<hash>`` only returns a file list and the ``/api/models``
endpoint cannot resolve those IDs. The page ``/sha256/<hash>`` carries the full
record in its server-rendered Next.js payload
(``props.pageProps.models[]``, each with a nested ``version``).

It is page data rather than a contract, so nothing in this module may raise: an
unrecognized shape degrades to ``None``.

Only fields the client consumes are copied. The page's model, version and file
IDs are deliberately left out: they are not CivitAI IDs, and the rest of the
application expects ``id`` / ``modelId`` to be integers when present.
"""

from __future__ import annotations

import json
import re
from typing import Any, Collection, Dict, List, Optional

__all__ = ["parse_hash_page", "MAX_PAGE_BYTES"]

# Bound the payload before parsing, as civitai_page_prices does.
MAX_PAGE_BYTES = 8 * 1024 * 1024

_NEXT_DATA_RE = re.compile(
    r'<script[^>]*id="__NEXT_DATA__"[^>]*>(.*?)</script>',
    re.DOTALL,
)

_WEIGHT_EXTENSIONS = (".safetensors", ".sft", ".ckpt", ".pt", ".pth", ".bin", ".gguf")


def parse_hash_page(
    html: Any,
    sha256: str,
    *,
    excluded_platforms: Collection[str] = (),
) -> Optional[Dict[str, Any]]:
    """Return ``{"model": ..., "version": ...}`` for the file ``sha256``, or None.

    A page can list several models; only one whose version contains a file with
    exactly this hash is accepted. The matching file is listed first.
    """

    if not isinstance(html, str) or len(html) > MAX_PAGE_BYTES:
        return None
    match = _NEXT_DATA_RE.search(html)
    if not match:
        return None
    try:
        models = json.loads(match.group(1))["props"]["pageProps"]["models"]
    except (ValueError, KeyError, TypeError, RecursionError):
        return None

    expected = sha256.lower()
    for model in _dicts(models):
        platform = model.get("platform")
        if isinstance(platform, str) and platform.strip().lower() in excluded_platforms:
            continue
        version = model.get("version")
        if not isinstance(version, dict):
            continue
        files = _dicts(version.get("files"))
        files.sort(key=lambda item: not _has_hash(item, expected))
        if not files or not _has_hash(files[0], expected):
            continue
        return {
            "model": _model_fields(model),
            "version": _version_fields(version, files),
        }
    return None


def _dicts(value: Any) -> List[Dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict)]


def _has_hash(file_data: Dict[str, Any], expected: str) -> bool:
    value = file_data.get("sha256")
    return isinstance(value, str) and value.lower() == expected


def _model_fields(model: Dict[str, Any]) -> Dict[str, Any]:
    keys = (
        "name",
        "type",
        "description",
        "tags",
        "is_nsfw",
        "creator_username",
        "creator_name",
        "creator_url",
    )
    fields = {key: model.get(key) for key in keys}
    fields["deletedAt"] = model.get("deleted_at")
    return fields


def _version_fields(
    version: Dict[str, Any], files: List[Dict[str, Any]]
) -> Dict[str, Any]:
    return {
        "name": version.get("name"),
        "baseModel": version.get("base_model"),
        "baseModelType": version.get("base_model_type"),
        "description": version.get("description"),
        "downloadUrl": version.get("download_url"),
        "downloadCount": version.get("download_count"),
        "rating": version.get("rating"),
        "createdAt": version.get("created_at"),
        "updatedAt": version.get("updated_at"),
        "deletedAt": version.get("deleted_at"),
        "trigger": version.get("trigger"),
        "files": [_file_fields(item) for item in files],
        "images": [
            {"url": image["url"], "type": image.get("type")}
            for image in _dicts(version.get("images"))
            if isinstance(image.get("url"), str)
        ],
    }


def _file_fields(file_data: Dict[str, Any]) -> Dict[str, Any]:
    mirrors = [
        {
            "url": mirror.get("url"),
            "filename": mirror.get("filename"),
            "source": mirror.get("source"),
            "deletedAt": mirror.get("deleted_at"),
        }
        for mirror in _dicts(file_data.get("mirrors"))
    ]
    name = file_data.get("name")
    fields: Dict[str, Any] = {
        "name": name,
        "sizeKB": file_data.get("size_kb") or 0,
        "sha256": file_data.get("sha256"),
        "mirrors": mirrors,
    }
    if isinstance(name, str) and name.lower().endswith(_WEIGHT_EXTENSIONS):
        fields["type"] = "Model"
    return fields
