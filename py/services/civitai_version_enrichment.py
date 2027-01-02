from __future__ import annotations

import logging
import os
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Sequence

from ..utils.constants import MODEL_WEIGHT_FILE_TYPES
from ..utils.legacy_checkpoint import get_source_sha256

logger = logging.getLogger(__name__)

# CivitAI's batch by-hash endpoint accepts at most 100 hashes per request.
_BATCH_SIZE = 100


def _extract_primary_sha256(version: Mapping[str, Any]) -> Optional[str]:
    """Return the SHA256 of the version's primary model file, if present."""
    files = version.get("files")
    if not isinstance(files, list):
        return None

    fallback: Optional[str] = None
    for file_info in files:
        if not isinstance(file_info, Mapping):
            continue
        if file_info.get("type") != "Model":
            continue
        hashes = file_info.get("hashes")
        if not isinstance(hashes, Mapping):
            continue
        sha256 = hashes.get("SHA256")
        if not isinstance(sha256, str) or not sha256.strip():
            continue
        sha256 = sha256.strip()
        primary = file_info.get("primary")
        if primary is True or str(primary).strip().lower() == "true":
            return sha256
        if fallback is None:
            fallback = sha256
    return fallback


def _normalize_string(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    normalized = value.strip()
    return normalized or None


def _apply_enrichment(version: Dict[str, Any], extra: Mapping[str, Any]) -> None:
    usage_control = _normalize_string(extra.get("usageControl"))
    if usage_control and not version.get("usageControl"):
        version["usageControl"] = usage_control

    if "canDownload" in extra and "canDownload" not in version:
        can_download = extra.get("canDownload")
        if isinstance(can_download, bool):
            version["canDownload"] = can_download

    early_access_ends_at = _normalize_string(extra.get("earlyAccessEndsAt"))
    if early_access_ends_at and not version.get("earlyAccessEndsAt"):
        version["earlyAccessEndsAt"] = early_access_ends_at

    if extra.get("paidAccess") and not version.get("paidAccess"):
        version["paidAccess"] = extra["paidAccess"]


async def enrich_versions_with_usage_control(
    metadata_provider: Any, versions: Sequence[Dict[str, Any]]
) -> None:
    """Backfill per-version fields missing from CivitAI's model-level API.

    The model-level ``/models/{id}`` response omits ``usageControl``, so the
    download review UI cannot tell a Generation-Only version from a
    downloadable one until the download actually starts. This fetches the
    authoritative fields through the batch by-hash endpoint and updates the
    version dicts in place. Failures are logged and ignored so the listing
    still works when enrichment is unavailable.
    """
    fetch_by_hashes = getattr(metadata_provider, "get_model_versions_by_hashes", None)
    if not callable(fetch_by_hashes) or not versions:
        return

    versions_by_hash: Dict[str, List[int]] = {}
    versions_by_id: Dict[Any, int] = {}
    for index, version in enumerate(versions):
        if not isinstance(version, dict):
            continue
        version_id = version.get("id")
        if version_id is not None:
            versions_by_id[version_id] = index
        if version.get("usageControl"):
            continue
        sha256 = _extract_primary_sha256(version)
        if not sha256:
            continue
        versions_by_hash.setdefault(sha256, []).append(index)

    if not versions_by_hash:
        return

    all_hashes = list(versions_by_hash.keys())
    for start in range(0, len(all_hashes), _BATCH_SIZE):
        batch = all_hashes[start : start + _BATCH_SIZE]
        try:
            enriched = await fetch_by_hashes(batch)
        except NotImplementedError:
            return
        except Exception as exc:
            logger.debug(
                "Failed to enrich CivitAI version usageControl via by-hash: %s",
                exc,
            )
            continue

        if not enriched:
            continue

        for entry in enriched:
            if not isinstance(entry, Mapping):
                continue
            target_index = versions_by_id.get(entry.get("id"))
            if target_index is None:
                # Fall back to matching the entry's file hashes.
                for file_info in entry.get("files") or []:
                    if not isinstance(file_info, Mapping):
                        continue
                    hashes = file_info.get("hashes")
                    if not isinstance(hashes, Mapping):
                        continue
                    sha256 = hashes.get("SHA256")
                    if not isinstance(sha256, str):
                        continue
                    matched_indices = versions_by_hash.get(sha256.strip())
                    if matched_indices:
                        for index in matched_indices:
                            target = versions[index]
                            if isinstance(target, dict):
                                _apply_enrichment(target, entry)
                        break
                continue
            target = versions[target_index]
            if isinstance(target, dict):
                _apply_enrichment(target, entry)


def default_model_weight_file(
    files: Iterable[Mapping[str, object]],
) -> Optional[Mapping[str, object]]:
    """Default primary weight-file picker matching BaseModelRoutes._find_model_file."""
    return next(
        (
            file
            for file in files
            if file.get("type") in MODEL_WEIGHT_FILE_TYPES and file.get("primary") is True
        ),
        None,
    )


def match_downloaded_files(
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
        sha = str((file_info.get("hashes") or {}).get("SHA256") or "").strip().lower()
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
            matched = by_hash.get(local_hash) or by_hash.get(get_source_sha256(entry))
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


async def enrich_versions_with_local_library_state(
    metadata_provider: Any,
    versions: Sequence[Dict[str, Any]],
    *,
    model_id: Any,
    model_type: str,
    model_tags: List[Any],
    model_name: str,
    model_creator: Any = None,
    scanner: Any,
    internal_model_type: str,
    find_model_file: Optional[Callable[..., Any]] = None,
    logger_override: Optional[logging.Logger] = None,
) -> None:
    """Enrich CivitAI versions in place with usageControl, local library state and size.

    Shared by the per-page version endpoint and the library-agnostic download
    resolver so both compute local-existence and size fields identically.
    """
    log = logger_override or logger
    await enrich_versions_with_usage_control(metadata_provider, versions)

    cache = await scanner.get_cached_data()
    version_index = cache.version_index
    downloaded_version_ids: set[int] = set()
    try:
        from .service_registry import ServiceRegistry

        history_service = await ServiceRegistry.get_downloaded_version_history_service()
        downloaded_version_ids = set(
            await history_service.get_downloaded_version_ids(
                internal_model_type,
                int(model_id),
            )
        )
    except Exception as exc:  # pragma: no cover - defensive logging
        log.debug("Failed to load download history for CivitAI versions: %s", exc)

    pick_file = find_model_file or default_model_weight_file
    for version in versions:
        version["modelTags"] = model_tags
        version["modelName"] = model_name
        version["modelType"] = model_type
        existing_model = version.get("model") if isinstance(version.get("model"), dict) else {}
        version["model"] = {
            **existing_model,
            "name": model_name or existing_model.get("name", ""),
            "type": model_type or existing_model.get("type", ""),
            "tags": model_tags,
        }
        if model_creator and not version.get("creator"):
            version["creator"] = model_creator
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

        local_entries: List[Any] = []
        if version_id is not None and cache:
            files_getter = getattr(cache, "get_files_by_version_id", None)
            if files_getter is not None:
                local_entries = files_getter(version_id)
            elif cache_entry is not None:
                local_entries = [cache_entry]
        version["downloadedFiles"] = match_downloaded_files(version, local_entries)

        model_file = (
            pick_file(version.get("files", []))
            if isinstance(version.get("files"), Iterable)
            else None
        )
        if model_file and isinstance(model_file, Mapping):
            version["modelSizeKB"] = model_file.get("sizeKB")
