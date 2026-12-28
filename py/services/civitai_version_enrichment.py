from __future__ import annotations

import logging
from typing import Any, Dict, List, Mapping, Optional, Sequence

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
