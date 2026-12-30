"""Services for synchronising metadata with remote providers."""

from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import datetime
from typing import Any, Awaitable, Callable, Dict, Iterable, Optional, Protocol, Tuple

from ..services.settings_manager import SettingsManager
from ..utils.civitai_utils import resolve_license_payload
from ..utils.constants import is_empty_placeholder_hash
from ..utils.example_images_paths import get_model_folder, is_hash_folder
from ..utils.example_local_files import (
    ExampleLocalIndex,
    merge_images_with_retention,
)
from ..utils.file_utils import calculate_sha256, find_preview_file, normalize_path
from ..utils.metadata_manager import MetadataManager
from ..utils.model_utils import determine_base_model
from ..utils.models import (
    autov3_from_civitai_files,
    infer_quantization_source,
    resolve_quantization,
    QUANTIZATION_SOURCE_CONTENT,
    QUANTIZATION_SOURCE_MANUAL,
)
from ..utils.sidecar_paths import get_metadata_path, get_preview_dir, get_sidecar_base_name
from .connectivity_guard import OFFLINE_FRIENDLY_MESSAGE, is_expected_offline_error
from .errors import MetadataPersistError, RateLimitError
from .model_metadata_provider import _LOCAL_PROVIDER_LABELS
from .rate_limit_coordinator import RateLimitCoordinator
from .model_sources import get_source, get_source_platform, has_external_source, hydrate_from_source
from .model_sources.hydration import shared_source_cache

logger = logging.getLogger(__name__)

# Prefix of the result error used when a provider was skipped because its
# 429 cooldown is active. Bulk callers treat these models as deferred (they
# stay fetch candidates and are retried on the next run) instead of failed.
PROVIDER_COOLDOWN_ERROR_PREFIX = "Provider cooling down"

_RATE_LIMITED_MARKER = "Rate limited by "

# Providers whose throttle is recoverable within the run (skip and retry on
# the next run) rather than a reason to abort the whole bulk refresh.
_NON_CIVITAI_RATE_LIMIT_LABELS = frozenset(
    {
        "civarchive",
        "civarchive_api",
        "sqlite",
        "archive_db",
        "openmodeldb",
        "openmodeldb_api",
    }
)

# Provider label -> rate-limit destination host. Only providers whose cooldown
# should make the fetch skip them are listed: a CivitAI cooldown must still
# abort a bulk run, so it is deliberately absent.
_COOLDOWN_PROVIDER_DESTINATIONS: Dict[str, str] = {
    "civarchive_api": "civarchive.com",
}


def is_provider_cooldown_error(message: Optional[str]) -> bool:
    """True when *message* reports a provider skipped because it is cooling."""
    return bool(message) and message.startswith(PROVIDER_COOLDOWN_ERROR_PREFIX)


def rate_limited_provider_from_message(message: Optional[str]) -> Optional[str]:
    """Extract the provider label from a "Rate limited by X" message.

    Returns ``None`` when the message is not a rate-limit message, and an
    empty string when it is rate-limited but the provider is unknown.
    """
    if not message or "Rate limited" not in message:
        return None
    index = message.find(_RATE_LIMITED_MARKER)
    if index < 0:
        return ""
    tail = message[index + len(_RATE_LIMITED_MARKER) :]
    label = tail.split(";")[0].split("(")[0].strip()
    return label


def is_civitai_rate_limit_error(message: Optional[str]) -> bool:
    """True when the rate limit came from CivitAI (or is unattributed).

    CivArchive throttling must not abort a bulk refresh: it only means the
    misses have to wait for the cooldown, while CivitAI results still land.
    An unknown provider is treated as CivitAI (abort), which is the safe
    default for a throttle we cannot attribute.
    """
    label = rate_limited_provider_from_message(message)
    if label is None:
        return False
    if not label:
        return True
    return label.lower() not in _NON_CIVITAI_RATE_LIMIT_LABELS


class _KnownMissProvider:
    """Provider stub for a hash the batch already proved CivitAI has no record.

    Used when every other provider in the default chain is excluded (disabled
    or cooling down): there is no request left to make, but the caller still
    needs the "Model not found" result to run its not-found handling.
    """

    async def get_model_by_hash(self, _model_hash: str):
        return None, "Model not found"


async def _provider_in_cooldown(label: str) -> bool:
    """True when *label*'s vendor is inside a registered 429 cooldown."""
    destination = _COOLDOWN_PROVIDER_DESTINATIONS.get(label)
    if not destination:
        return False
    try:
        coordinator = await RateLimitCoordinator.get_instance()
        return coordinator.in_cooldown(destination)
    except Exception:  # pragma: no cover - defensive: never block a fetch
        return False


# Providers restricted to specific model sub_types, keyed by their
# registration label. Providers not listed apply to every model type.
# OpenModelDB only indexes upscalers, so it is never consulted for other model
# types — that keeps its one-time bulk-catalogue download from being paid by
# users who manage no upscalers at all.
_PROVIDER_SUB_TYPE_RESTRICTIONS: Dict[str, frozenset] = {
    "openmodeldb_api": frozenset({"upscaler"}),
}

#: External-source platforms that have their own hash-lookup metadata
#: provider. A model downloaded from one of these is refreshed against the
#: source's own catalogue first (upgrading the download-time card to the full
#: payload) before CivitAI is consulted at all.
_EXTERNAL_SOURCE_METADATA_PROVIDERS: Dict[str, str] = {
    "openmodeldb": "openmodeldb_api",
}


def _restricted_providers_for_sub_type(sub_type: Optional[str]) -> list:
    """Return the restricted provider labels that apply to ``sub_type``."""
    return [
        name
        for name, allowed in _PROVIDER_SUB_TYPE_RESTRICTIONS.items()
        if sub_type in allowed
    ]


def _inapplicable_providers_for_sub_type(sub_type: Optional[str]) -> set:
    """Return the restricted provider labels that do NOT apply to ``sub_type``."""
    return {
        name
        for name, allowed in _PROVIDER_SUB_TYPE_RESTRICTIONS.items()
        if sub_type not in allowed
    }


CREATOR_USERNAME_MAX_LENGTH = 64


def _normalize_manual_quantization_update(
    value: Any, *, file_path: str, metadata: Dict[str, Any]
) -> tuple[Optional[str], Optional[str]]:
    """Normalize a user-submitted quantization override.

    A non-empty string becomes a manual override: trimmed, upper-cased, and
    tagged ``"manual"`` so automatic flows (scans, relinks, refreshes) never
    touch it. ``None`` or a blank string clears the override: the value is
    recomputed from the file content and the linked CivitAI metadata, so the
    badge immediately reflects detection again.
    """
    if isinstance(value, str):
        value = value.strip()
    if value:
        return str(value).upper(), QUANTIZATION_SOURCE_MANUAL
    return resolve_quantization(
        file_path,
        metadata.get("civitai"),
        (metadata.get("sha256") or "").lower(),
    )


def normalize_creator_updates(updates: Dict[str, Any]) -> Dict[str, Any]:
    """Validate and normalize a user-submitted creator update.

    Creator writes through ``save-metadata`` are always user actions, so the
    resulting object is tagged ``source: "manual"``. Metadata refreshes go
    through :meth:`MetadataSyncService.update_model_metadata` instead and must
    preserve this tag. ``creator: None`` is passed through for the save path to
    delete the key.

    Raises:
        ValueError: if the creator payload is malformed or the name is invalid.
    """

    if not isinstance(updates, dict):
        raise ValueError("Metadata updates must be an object")

    civitai = updates.get("civitai")
    if civitai is None:
        return updates
    if not isinstance(civitai, dict):
        raise ValueError("civitai must be an object")
    if "creator" not in civitai:
        return updates

    creator = civitai.get("creator")
    if creator is None:
        return updates
    if not isinstance(creator, dict):
        raise ValueError("Creator must be an object or null")

    username = creator.get("username")
    if not isinstance(username, str):
        raise ValueError("Creator name is required")

    username = username.strip()
    if username.startswith("@"):
        username = username.lstrip("@")
    username = " ".join(username.split())
    if not username:
        raise ValueError("Creator name is required")
    if len(username) > CREATOR_USERNAME_MAX_LENGTH:
        raise ValueError(
            f"Creator name is too long (max {CREATOR_USERNAME_MAX_LENGTH} characters)"
        )
    if any(ord(character) < 32 or ord(character) == 127 for character in username):
        raise ValueError("Creator name contains invalid characters")

    image = creator.get("image")
    if image is not None and not isinstance(image, str):
        image = None
    if isinstance(image, str):
        image = image.strip() or None

    normalized_civitai = civitai.copy()
    normalized_civitai["creator"] = {
        "username": username,
        "image": image,
        "source": "manual",
    }
    normalized_updates = dict(updates)
    normalized_updates["civitai"] = normalized_civitai
    return normalized_updates


def _merge_ordered_unique(existing: Iterable[str], new: Iterable[str]) -> list[str]:
    """Concatenate two word lists, dropping duplicates without reordering.

    Trigger word order is meaningful: the sequence stored in
    ``civitai.trainedWords`` is the order used when building prompts, and users
    can reorder it in the UI. A plain ``set`` union used to shuffle that order on
    every metadata refresh, so existing words are kept first (in their saved
    order) and newly discovered ones are appended.
    """

    merged: list[str] = []
    seen: set[str] = set()

    for word in list(existing) + list(new):
        if word in seen:
            continue
        seen.add(word)
        merged.append(word)

    return merged


class MetadataProviderProtocol(Protocol):
    """Subset of metadata provider interface consumed by the sync service."""

    async def get_model_by_hash(self, model_hash: str) -> tuple[Optional[Dict[str, Any]], Optional[str]]:
        ...

    async def get_enriched_versions_by_hashes(
        self, hashes: list[str]
    ) -> Tuple[Dict[str, Dict[str, Any]], set[str], bool]:
        ...

    async def get_model_version(
        self, model_id: Any = None, version_id: Any = None
    ) -> Optional[Dict[str, Any]]:
        ...


class MetadataSyncService:
    """High level orchestration for metadata synchronisation flows."""

    def __init__(
        self,
        *,
        metadata_manager,
        preview_service,
        settings: SettingsManager,
        default_metadata_provider_factory: Callable[..., Awaitable[MetadataProviderProtocol]],
        metadata_provider_selector: Callable[..., Awaitable[MetadataProviderProtocol]],
    ) -> None:
        self._metadata_manager = metadata_manager
        self._preview_service = preview_service
        self._settings = settings
        self._get_default_provider = default_metadata_provider_factory
        self._get_provider = metadata_provider_selector

    async def load_local_metadata(self, metadata_path: str) -> Dict[str, Any]:
        """Load metadata JSON from disk, returning an empty structure when missing."""

        if not os.path.exists(metadata_path):
            return {}

        try:
            with open(metadata_path, "r", encoding="utf-8") as handle:
                return json.load(handle)
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error loading metadata from %s: %s", metadata_path, exc)
            return {}

    async def mark_not_found_on_civitai(
        self, metadata_path: str, local_metadata: Dict[str, Any]
    ) -> None:
        """Persist the not-found flag for a metadata payload."""

        local_metadata["from_civitai"] = False
        await self._metadata_manager.save_metadata(metadata_path, local_metadata)

    @staticmethod
    def is_civitai_api_metadata(meta: Dict[str, Any]) -> bool:
        """Determine if the metadata originated from the CivitAI public API."""

        if not isinstance(meta, dict):
            return False
        files = meta.get("files")
        images = meta.get("images")
        source = meta.get("source")
        return bool(files) and bool(images) and source not in ("archive_db", "civarchive")

    async def update_model_metadata(
        self,
        metadata_path: str,
        local_metadata: Dict[str, Any],
        civitai_metadata: Dict[str, Any],
        metadata_provider: Optional[MetadataProviderProtocol] = None,
    ) -> Dict[str, Any]:
        """Merge remote metadata into the local record and persist the result."""

        existing_civitai = local_metadata.get("civitai") or {}
        existing_creator = (
            existing_civitai.get("creator")
            if isinstance(existing_civitai, dict)
            else None
        )
        manual_creator = (
            isinstance(existing_creator, dict)
            and existing_creator.get("source") == "manual"
        )

        if (
            not self.is_civitai_api_metadata(civitai_metadata)
            and self.is_civitai_api_metadata(existing_civitai)
        ):
            logger.info(
                "Skip civitai update for %s (%s) - existing metadata is higher quality",
                local_metadata.get("model_name", ""),
                existing_civitai.get("name", ""),
            )
        else:
            merged_civitai = existing_civitai.copy()
            merged_civitai.update(civitai_metadata)

            if civitai_metadata.get("source") == "archive_db":
                model_name = civitai_metadata.get("model", {}).get("name", "")
                version_name = civitai_metadata.get("name", "")
                logger.info(
                    "Recovered metadata from archive_db for deleted model: %s (%s)",
                    model_name,
                    version_name,
                )

            if "trainedWords" in existing_civitai:
                existing_trained = existing_civitai.get("trainedWords", []) or []
                new_trained = civitai_metadata.get("trainedWords", []) or []
                # Order preserving merge: the saved order drives prompt order.
                merged_trained = _merge_ordered_unique(existing_trained, new_trained)
                merged_civitai["trainedWords"] = merged_trained

            # A creator entered by the user is authoritative until they remove
            # it (the explicit escape hatch) or change it again. A provider
            # refresh must not silently replace it.
            if manual_creator:
                merged_civitai["creator"] = existing_creator

            if isinstance(civitai_metadata.get("images"), list):
                existing_images = existing_civitai.get("images")
                incoming_images = civitai_metadata.get("images")
                model_hash = local_metadata.get("sha256")
                model_dir = get_model_folder(model_hash) if model_hash else ""

                def _merge_example_images() -> list[Any]:
                    local_index = (
                        ExampleLocalIndex.from_dir(model_dir, existing_images)
                        if model_dir and os.path.isdir(model_dir)
                        else ExampleLocalIndex([], existing_images)
                    )
                    return merge_images_with_retention(
                        existing_images, incoming_images, local_index
                    )

                merged_civitai["images"] = await asyncio.to_thread(
                    _merge_example_images
                )

            local_metadata["civitai"] = merged_civitai

        if "model" in civitai_metadata and civitai_metadata["model"]:
            model_data = civitai_metadata["model"]

            if model_data.get("name"):
                local_metadata["model_name"] = model_data["name"]

            if not local_metadata.get("modelDescription") and model_data.get("description"):
                local_metadata["modelDescription"] = model_data["description"]

            if not local_metadata.get("tags") and model_data.get("tags"):
                local_metadata["tags"] = model_data["tags"]

            if model_data.get("creator") and not local_metadata.get("civitai", {}).get(
                "creator"
            ):
                local_metadata.setdefault("civitai", {})["creator"] = model_data["creator"]

            merged_civitai = local_metadata.get("civitai") or {}
            civitai_model = merged_civitai.get("model")
            if not isinstance(civitai_model, dict):
                civitai_model = {}

            license_payload = resolve_license_payload(model_data)
            civitai_model.update(license_payload)

            merged_civitai["model"] = civitai_model
            local_metadata["civitai"] = merged_civitai

        local_metadata["base_model"] = determine_base_model(
            civitai_metadata.get("baseModel")
        )

        # Civitai-first AutoV3 propagation: the freshly fetched version
        # metadata may report an AutoV3 for the file whose SHA256 matches the
        # local model. Persist it now so recipe matching sees it immediately —
        # no full rescan or restart required (the header is never re-read to
        # upgrade the checked-unavailable '' state).
        sha256_value = (local_metadata.get("sha256") or "").lower()
        civitai_autov3 = autov3_from_civitai_files(
            local_metadata.get("civitai"), sha256_value
        )
        if civitai_autov3:
            local_metadata["autov3"] = civitai_autov3

        # Quantization refresh: a value sourced from CivitAI's fp flag — or an
        # untagged legacy value that is not provably content-detected — follows
        # the linked version, so a relink to another precision corrects a stale
        # badge (e.g. an uploader's fp8 mislabel on a bf16 file). Content
        # detection is re-run as part of the resolve, so a genuinely quantized
        # file is re-confirmed and its source upgraded to "content".
        # Content-detected and user-set ("manual") values are authoritative
        # and never recomputed here.
        current_quantization = local_metadata.get("quantization")
        current_source = infer_quantization_source(
            current_quantization, local_metadata.get("quantization_source")
        )
        if current_source not in (
            QUANTIZATION_SOURCE_CONTENT,
            QUANTIZATION_SOURCE_MANUAL,
        ):
            new_quantization, new_source = resolve_quantization(
                local_metadata.get("file_path"),
                local_metadata.get("civitai"),
                sha256_value,
            )
            if (new_quantization or "") != (current_quantization or "") or (
                new_source != current_source
            ):
                # Sidecar convention: JSON null encodes checked-unavailable;
                # the key stays absent only while never checked.
                local_metadata["quantization"] = new_quantization or None
                if new_source:
                    local_metadata["quantization_source"] = new_source
                else:
                    local_metadata.pop("quantization_source", None)

        await self._preview_service.ensure_preview_for_metadata(
            metadata_path, local_metadata, civitai_metadata.get("images", [])
        )

        saved = await self._metadata_manager.save_metadata(metadata_path, local_metadata)
        if not saved:
            # A swallowed write failure would update the cache while the
            # durable sidecar never lands (e.g. the drive went offline), and
            # the model would be skipped by every later fetch as "already
            # fetched". Fail loudly instead so the caller reports the item
            # and it stays eligible for the next run.
            raise MetadataPersistError(
                f"Failed to write metadata sidecar: {metadata_path}"
            )
        await asyncio.to_thread(
            self._unblock_example_image_failures, local_metadata
        )
        return local_metadata

    @staticmethod
    def _unblock_example_image_failures(local_metadata: Dict[str, Any]) -> None:
        """Drop the model from the example-images failed list, if present.

        Fresh provider metadata invalidates any earlier "no example images"
        verdict, so the next example-image run should retry the model. The
        unblock only edits the local progress file — no provider API calls —
        and must never break the metadata update itself.
        """

        sha256 = (local_metadata.get("sha256") or "").lower()
        if not sha256:
            return

        try:
            # Lazy import: example_images_download_manager (via
            # example_images_metadata) imports this service at module level.
            from ..utils.example_images_download_manager import (
                unblock_failed_example_image_models,
            )

            removed = unblock_failed_example_image_models([sha256])
            if removed:
                logger.info(
                    "Re-enabled example image downloads for %s after metadata update",
                    local_metadata.get("model_name", sha256),
                )
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.debug(
                "Failed to unblock example image failures for %s: %s", sha256, exc
            )

    async def _repair_placeholder_hash(
        self,
        *,
        file_path: str,
        model_data: Dict[str, Any],
        update_cache_func: Callable[[str, str, Dict[str, Any]], Awaitable[bool]],
    ) -> tuple[Optional[str], Optional[str]]:
        """Re-hash a model whose stored SHA256 is the empty-file placeholder.

        The digest of zero bytes identifies no file, and both CivitAI and
        CivArchive indexes carry polluted entries for it (issue #1162). Only a
        real hash of the model's current content may reach the provider chain,
        so the file is read once here and the repaired value is written to the
        sidecar and the cache before the lookup.

        Returns ``(new_hash, None)`` when the hash was repaired, or
        ``(None, error)`` when there is nothing to hash yet. The caller must
        not run a lookup in the latter case.
        """

        if not file_path:
            return None, "Model file path is missing; metadata fetch skipped"
        try:
            if os.path.getsize(file_path) == 0:
                return None, "Model file is empty (0 bytes); metadata fetch skipped"
        except OSError:
            return None, "Model file not found; metadata fetch skipped"

        try:
            new_hash = await calculate_sha256(file_path)
        except Exception as exc:
            logger.error("Failed to recompute SHA256 for %s: %s", file_path, exc)
            return None, "Failed to compute SHA256 hash for model"

        if not new_hash or is_empty_placeholder_hash(new_hash):
            return None, "Failed to compute SHA256 hash for model"

        new_hash = new_hash.lower()
        logger.info(
            "Recomputed SHA256 for %s: the stored hash was the empty-file placeholder",
            file_path,
        )
        model_data["sha256"] = new_hash
        model_data["hash_status"] = "completed"
        data_to_save = model_data.copy()
        data_to_save.pop("folder", None)
        if not await self._metadata_manager.save_metadata(file_path, data_to_save):
            # The cache still carries the repaired hash for this session; the
            # next fetch retries the sidecar write.
            logger.warning("Failed to persist repaired SHA256 for %s", file_path)
        try:
            await update_cache_func(file_path, file_path, data_to_save)
        except Exception as exc:  # pragma: no cover - a cache fault must not block the repair
            logger.warning(
                "Failed to update cache after repairing SHA256 for %s: %s",
                file_path,
                exc,
            )
        return new_hash, None

    async def prefetch_civitai_versions(
        self, hashes: Iterable[str]
    ) -> Tuple[Dict[str, Dict[str, Any]], set[str], bool]:
        """Best-effort batch lookup; unresolved hashes use the normal path.

        Returns ``(versions, resolved_hashes, complete)``. ``resolved_hashes``
        contains every hash the batch endpoint answered (even those whose
        model-level enrichment failed), so the caller can skip the redundant
        per-model CivitAI lookup for confirmed misses. ``complete`` is ``False``
        whenever the batch could not be trusted (rate limit, request failure,
        unsupported provider), and then no hash is treated as a miss.
        """
        unique = [value for value in dict.fromkeys(value for value in hashes if value)]
        if not unique:
            return {}, set(), True
        try:
            provider = await self._get_provider("civitai_api")
            result = await provider.get_enriched_versions_by_hashes(unique)
        except RateLimitError as exc:
            logger.warning(
                "Batch prefetch rate-limited (retry_after=%.0fs); falling back to per-model lookups",
                exc.retry_after or 0,
            )
            return {}, set(), False
        except NotImplementedError:
            return {}, set(), False
        except Exception as exc:
            logger.warning(
                "Batch prefetch failed (%s); falling back to per-model lookups", exc
            )
            return {}, set(), False

        if isinstance(result, tuple) and len(result) == 3:
            versions, resolved, complete = result
            return (
                dict(versions or {}),
                {str(value).lower() for value in (resolved or ())},
                bool(complete),
            )
        if isinstance(result, dict):
            # Providers that only return the mapping cannot report misses.
            return dict(result), set(), False
        return {}, set(), False

    async def fetch_and_update_model(
        self,
        *,
        sha256: str,
        file_path: str,
        model_data: Dict[str, Any],
        update_cache_func: Callable[[str, str, Dict[str, Any]], Awaitable[bool]],
        prefetched_metadata: Optional[Dict[str, Any]] = None,
        known_civitai_miss: bool = False,
    ) -> tuple[bool, Optional[str]]:
        """Fetch metadata for a model and update both disk and cache state.

        Callers should hydrate ``model_data`` via ``MetadataManager.hydrate_model_data``
        before invoking this method so that the persisted payload retains all known
        metadata fields.

        ``known_civitai_miss`` says the batch prefetch already confirmed CivitAI
        has no record for this hash, so the per-model by-hash request can be
        skipped (it would only spend another gated request on the same 404).
        """

        if not isinstance(model_data, dict):
            error = f"Invalid model_data type: {type(model_data)}"
            logger.error(error)
            return False, error

        metadata_path = get_metadata_path(file_path)
        enable_archive = self._settings.get("enable_metadata_archive_db", False)
        previous_source = model_data.get("metadata_source") or (model_data.get("civitai") or {}).get("source")
        # Providers skipped because their vendor is in a 429 cooldown. The
        # model is deferred (no sidecar/cache write, still a fetch candidate)
        # instead of being marked deleted or counted as a failed lookup.
        skipped_for_cooldown: set[str] = set()

        if is_empty_placeholder_hash(sha256):
            # A stored hash of zero bytes (issue #1162) is not an identity: the
            # provider chain would resolve it against polluted remote entries.
            # Re-read the file once; refuse to look anything up when there is
            # nothing to hash yet.
            repaired, repair_error = await self._repair_placeholder_hash(
                file_path=file_path,
                model_data=model_data,
                update_cache_func=update_cache_func,
            )
            if not repaired:
                error_msg = repair_error or "Model file is empty; metadata fetch skipped"
                logger.warning(
                    "%s (file=%s)", error_msg, os.path.basename(file_path or "")
                )
                return False, error_msg
            sha256 = repaired

        # A model converted from the legacy torch format is published under the
        # hash of the original file, so that is the one to look up. Any batch
        # prefetch asked for the converted file's hash and proves nothing.
        source_sha256 = model_data.get("source_sha256")
        if isinstance(source_sha256, str) and is_hash_folder(source_sha256):
            sha256 = source_sha256
            known_civitai_miss = False

        try:
            provider_attempts: list[tuple[Optional[str], MetadataProviderProtocol]] = []
            sqlite_attempted = False

            if model_data.get("civitai_deleted") is True:
                # Sub_type-restricted providers (e.g. OpenModelDB for
                # upscalers) stay reachable for deleted models: their
                # catalogues grow independently of CivitAI, so a model deleted
                # from CivitAI may still gain metadata there later.
                for restricted_name in _restricted_providers_for_sub_type(
                    model_data.get("sub_type")
                ):
                    try:
                        provider_attempts.append((restricted_name, await self._get_provider(restricted_name)))
                    except Exception as exc:  # pragma: no cover - provider resolution fault
                        logger.debug("Unable to resolve %s provider: %s", restricted_name, exc)

                if previous_source in (None, "civarchive"):
                    if await _provider_in_cooldown("civarchive_api"):
                        skipped_for_cooldown.add("civarchive_api")
                        logger.debug(
                            "Skipping civarchive_api for %s: provider cooling down",
                            os.path.basename(file_path or ""),
                        )
                    else:
                        try:
                            provider_attempts.append(("civarchive_api", await self._get_provider("civarchive_api")))
                        except Exception as exc:  # pragma: no cover - provider resolution fault
                            logger.debug("Unable to resolve civarchive provider: %s", exc)

                if enable_archive and model_data.get("db_checked") is not True:
                    try:
                        provider_attempts.append(("sqlite", await self._get_provider("sqlite")))
                    except Exception as exc:  # pragma: no cover - provider resolution fault
                        logger.debug("Unable to resolve sqlite provider: %s", exc)

                if not provider_attempts:
                    if skipped_for_cooldown:
                        logger.info(
                            "Deferring %s: CivArchive is cooling down",
                            os.path.basename(file_path or ""),
                        )
                        return False, f"{PROVIDER_COOLDOWN_ERROR_PREFIX}: civarchive_api"
                    if not enable_archive:
                        error_msg = "CivitAI model is deleted and metadata archive DB is not enabled"
                    elif model_data.get("db_checked") is True:
                        error_msg = "CivitAI model is deleted and not found in metadata archive DB"
                    else:
                        error_msg = "CivitAI model is deleted and no archive provider is available"
                    return False, error_msg
            else:
                is_hf_source = has_external_source(model_data)
                if is_hf_source:
                    # External-source model (Hugging Face / ModelScope /
                    # TensorArt / OpenModelDB): a source with its own
                    # hash-lookup provider (OpenModelDB) is consulted first,
                    # then CivitAI API directly. CivArchive is almost
                    # guaranteed to have no record, and hitting it wastes
                    # rate-limit budget.
                    # Use a distinct provider name ("civitai_api" not None) so
                    # downstream code does NOT interpret a "Model not found"
                    # response as civitai_api_not_found — which would mark the
                    # model civitai_deleted=True when it was never on CivitAI.
                    source_provider = _EXTERNAL_SOURCE_METADATA_PROVIDERS.get(
                        get_source_platform(model_data)
                    )
                    provider_names = (
                        [source_provider, "civitai_api"]
                        if source_provider
                        else ["civitai_api"]
                    )
                    for provider_name in provider_names:
                        try:
                            provider_attempts.append(
                                (provider_name, await self._get_provider(provider_name))
                            )
                        except Exception as exc:  # pragma: no cover - provider resolution fault
                            logger.debug(
                                "Unable to resolve %s provider: %s", provider_name, exc
                            )
                if not provider_attempts:
                    default_provider = await self._get_default_provider()
                    # Drop sub_type-restricted providers that cannot apply to
                    # this model (e.g. OpenModelDB only indexes upscalers), so
                    # their cold-start cost is never paid pointlessly.
                    exclusions = set(
                        _inapplicable_providers_for_sub_type(
                            model_data.get("sub_type")
                        )
                    )
                    if known_civitai_miss:
                        # The batch lookup just proved CivitAI has no record,
                        # so the per-model by-hash request would only repeat
                        # the same 404 (and spend a gated request on it).
                        exclusions.update({"civitai_api", "civitai"})
                    if await _provider_in_cooldown("civarchive_api"):
                        # CivArchive is inside its 429 window: skip it instead
                        # of turning every miss into a failed lookup.
                        skipped_for_cooldown.add("civarchive_api")
                        exclusions.update({"civarchive_api", "civarchive"})
                    excluding = getattr(default_provider, "excluding", None)
                    if exclusions and callable(excluding):
                        labels = getattr(
                            default_provider, "_provider_labels", None
                        )
                        remaining = (
                            [label for label in labels if label not in exclusions]
                            if isinstance(labels, (list, tuple, set, frozenset))
                            else None
                        )
                        if remaining == []:
                            # Nothing left to ask (CivitAI already missed and
                            # the other providers are excluded): skip the
                            # lookup instead of falling back to the full chain.
                            default_provider = _KnownMissProvider()
                        else:
                            default_provider = excluding(frozenset(exclusions))
                    provider_attempts.append((None, default_provider))

            civitai_metadata: Optional[Dict[str, Any]] = None
            metadata_provider: Optional[MetadataProviderProtocol] = None
            provider_used: Optional[str] = None
            last_error: Optional[str] = None
            civitai_api_not_found = False
            any_rate_limited = False
            rate_limited_provider: Optional[str] = None

            if (
                prefetched_metadata
                and provider_attempts
                and provider_attempts[0][0] is None
            ):
                civitai_metadata = prefetched_metadata
                metadata_provider = provider_attempts[0][1]
                provider_used = None
                provider_attempts = []

            skip_network_providers = False
            for provider_name, provider in provider_attempts:
                if skip_network_providers and provider_name not in _LOCAL_PROVIDER_LABELS:
                    # A network provider was already rate-limited; failing
                    # over to another network provider just spreads the flood
                    # (#1085). Local lookups (sqlite archive, the cached
                    # OpenModelDB index) stay available as a last resort.
                    continue
                try:
                    civitai_metadata_candidate, error = await provider.get_model_by_hash(sha256)
                except RateLimitError as exc:
                    provider_label = (
                        exc.provider
                        or provider_name
                        or provider.__class__.__name__
                    )
                    logger.warning(
                        "Provider %s is rate-limited (retry_after=%.0fs); not failing over to other network providers",
                        provider_label,
                        exc.retry_after or 0,
                    )
                    any_rate_limited = True
                    rate_limited_provider = rate_limited_provider or provider_label
                    skip_network_providers = True
                    continue
                except Exception as exc:  # pragma: no cover - defensive logging
                    logger.error("Provider %s failed for hash %s: %s", provider_name, sha256, exc)
                    civitai_metadata_candidate, error = None, str(exc)

                if provider_name == "sqlite":
                    sqlite_attempted = True

                is_default_provider = provider_name is None

                if civitai_metadata_candidate:
                    civitai_metadata = civitai_metadata_candidate
                    metadata_provider = provider
                    provider_used = provider_name
                    break

                if is_default_provider and error == "Model not found":
                    civitai_api_not_found = True

                if not civitai_metadata_candidate and isinstance(error, str):
                    provider_from_message = rate_limited_provider_from_message(error)
                    if provider_from_message is not None:
                        rate_limited_provider = (
                            rate_limited_provider or provider_from_message
                        )

                last_error = error or last_error

            if civitai_metadata is None or metadata_provider is None:
                # A rate-limited run consults no further providers (#1085);
                # the foreign-source link also involves network fetches, so it
                # waits for the next unrated run.
                if not any_rate_limited and await self._try_link_foreign_source(
                    sha256=sha256,
                    file_path=file_path,
                    model_data=model_data,
                    update_cache_func=update_cache_func,
                ):
                    return True, None

                if rate_limited_provider:
                    civitai_rate_limited = (
                        rate_limited_provider.lower()
                        not in _NON_CIVITAI_RATE_LIMIT_LABELS
                    )
                else:
                    civitai_rate_limited = any_rate_limited
                deferred_for_cooldown = (
                    not civitai_rate_limited
                    and (
                        "civarchive_api" in skipped_for_cooldown
                        or rate_limited_provider in ("civarchive_api", "civarchive")
                    )
                )
                if deferred_for_cooldown:
                    # No sidecar/cache write: the model stays a fetch candidate
                    # and is retried once CivArchive's cooldown expires.
                    logger.info(
                        "Deferring %s: CivArchive is cooling down",
                        os.path.basename(file_path or ""),
                    )
                    return False, f"{PROVIDER_COOLDOWN_ERROR_PREFIX}: civarchive_api"

                # Track if we need to save metadata
                needs_save = False

                if sqlite_attempted:
                    model_data["db_checked"] = True
                    needs_save = True

                if civitai_api_not_found:
                    model_data["from_civitai"] = False
                    model_data["civitai_deleted"] = True
                    model_data["db_checked"] = sqlite_attempted or (enable_archive and model_data.get("db_checked", False))
                    model_data["last_checked_at"] = datetime.now().timestamp()
                    needs_save = True

                # When the model was already classified as "not on CivitAI" via
                # .metadata.json (civitai_deleted=True) but the SQLite cache is
                # stale (because the pre-fix code never persisted these flags),
                # ensure the flags are written to the scanner cache + SQLite.
                if not needs_save and model_data.get("civitai_deleted") is True:
                    model_data["last_checked_at"] = datetime.now().timestamp()
                    needs_save = True

                # Save metadata if any state was updated
                if needs_save:
                    data_to_save = model_data.copy()
                    data_to_save.pop("folder", None)
                    # Update last_checked_at for sqlite-only attempts if not already set
                    if "last_checked_at" not in data_to_save:
                        data_to_save["last_checked_at"] = datetime.now().timestamp()
                    await self._metadata_manager.save_metadata(file_path, data_to_save)
                    await update_cache_func(file_path, file_path, data_to_save)

                default_error = (
                    "CivitAI model is deleted and metadata archive DB is not enabled"
                    if model_data.get("civitai_deleted") and not enable_archive
                    else "CivitAI model is deleted and not found in metadata archive DB"
                    if model_data.get("civitai_deleted") and (model_data.get("db_checked") is True or sqlite_attempted)
                    else "No provider returned metadata"
                )

                resolved_error = last_error or default_error
                if any_rate_limited and "Rate limited" not in resolved_error:
                    resolved_error = (
                        f"Rate limited by {rate_limited_provider}"
                        if rate_limited_provider
                        else "Rate limited"
                    )
                if is_expected_offline_error(resolved_error):
                    resolved_error = OFFLINE_FRIENDLY_MESSAGE

                error_msg = (
                    f"Error fetching metadata: {resolved_error} "
                    f"(file={os.path.basename(file_path)}, sha256={sha256})"
                )
                # Use case layer (BulkMetadataRefreshUseCase) logs failed models at WARNING level,
                # so this level is demoted to DEBUG to avoid duplicate user-visible logging.
                logger.debug(error_msg)
                return False, error_msg

            model_data["from_civitai"] = True
            if provider_used is None:
                model_data["civitai_deleted"] = False
            elif civitai_api_not_found:
                model_data["civitai_deleted"] = True
            model_data["db_checked"] = enable_archive and (
                civitai_metadata.get("source") == "archive_db" or sqlite_attempted
            )
            source = civitai_metadata.get("source") or "civitai_api"
            if source == "api":
                source = "civitai_api"
            elif provider_used == "civarchive_api" and source != "civarchive":
                source = "civarchive"
            elif provider_used == "sqlite":
                source = "archive_db"
            model_data["metadata_source"] = source
            model_data["last_checked_at"] = datetime.now().timestamp()

            readable_source = {
                "civitai_api": "CivitAI API",
                "civarchive": "CivArchive API",
                "openmodeldb": "OpenModelDB",
                "archive_db": "Archive Database",
            }.get(source, source)

            logger.info(
                "Fetched metadata for %s via %s",
                model_data.get("model_name", ""),
                readable_source,
            )

            local_metadata = model_data.copy()
            local_metadata.pop("folder", None)

            await self.update_model_metadata(
                metadata_path,
                local_metadata,
                civitai_metadata,
                metadata_provider,
            )

            update_payload = {
                "model_name": local_metadata.get("model_name"),
                "preview_url": local_metadata.get("preview_url"),
                "civitai": local_metadata.get("civitai"),
            }

            model_data.update(update_payload)

            await update_cache_func(file_path, file_path, local_metadata)
            return True, None
        except KeyError as exc:
            error_msg = f"Error fetching metadata - Missing key: {exc} in model_data={model_data}"
            logger.error(error_msg)
            return False, error_msg
        except RateLimitError as exc:
            provider_label = exc.provider or "metadata provider"
            wait_hint = (
                f"; retry after approximately {int(exc.retry_after)}s"
                if exc.retry_after and exc.retry_after > 0
                else ""
            )
            error_msg = f"Rate limited by {provider_label}{wait_hint}"
            logger.warning(error_msg)
            return False, error_msg
        except Exception as exc:  # pragma: no cover - error path
            error_msg = f"Error fetching metadata: {exc}"
            if is_expected_offline_error(str(exc)):
                logger.info(OFFLINE_FRIENDLY_MESSAGE)
                return False, OFFLINE_FRIENDLY_MESSAGE
            logger.error(error_msg, exc_info=True)
            return False, error_msg

    async def fetch_metadata_by_sha(
        self, sha256: str, metadata_provider: Optional[MetadataProviderProtocol] = None
    ) -> tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Fetch metadata for a SHA256 hash from the configured provider."""

        provider = metadata_provider or await self._get_default_provider()
        return await provider.get_model_by_hash(sha256)

    async def relink_metadata(
        self,
        *,
        file_path: str,
        metadata: Dict[str, Any],
        model_id: int,
        model_version_id: Optional[int],
        provider_name: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Relink a local metadata record to a specific CivitAI model version.

        When ``provider_name`` is given, the named provider is resolved via the
        metadata provider selector instead of the default fallback chain. A
        missing/disabled provider surfaces a user-friendly error instead of the
        raw selector exception.
        """

        if provider_name:
            try:
                provider = await self._get_provider(provider_name)
            except ValueError as exc:
                logger.warning(
                    "Unable to resolve metadata provider %s: %s", provider_name, exc
                )
                raise ValueError(
                    "CivitArchive is not available or not enabled. "
                    "Enable the CivitArchive API in settings to relink via CivArchive."
                ) from exc
        else:
            provider = await self._get_default_provider()

        civitai_metadata = await provider.get_model_version(model_id, model_version_id)
        if not civitai_metadata:
            provider_label = (
                "CivitArchive" if provider_name == "civarchive_api" else "CivitAI"
            )
            raise ValueError(
                f"Model version not found on {provider_label} for ID: {model_id}"
                + (f" with version: {model_version_id}" if model_version_id else "")
            )

        metadata_path = get_metadata_path(file_path)
        metadata = await self._rebuild_relink_payload(file_path, metadata)
        await self.update_model_metadata(
            metadata_path,
            metadata,
            civitai_metadata,
            provider,
        )

        return metadata

    @staticmethod
    async def _rebuild_relink_payload(
        file_path: str, metadata: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Return a relink payload that still carries every required local fact.

        Relinking is the documented remedy after deleting a broken
        ``.metadata.json``, so callers frequently start from ``{}`` (or from a
        half-written sidecar). Persisting the merged remote data alone would
        produce a sidecar that ``BaseModelMetadata.from_dict`` cannot parse
        (``file_name``/``file_path``/``size``/``modified``/``sha256`` are
        required), and the scanner would then skip the model forever
        (issue #1162).

        Disk facts are restored first, the caller's payload is layered on top,
        and the fields a relink cannot obtain from the provider (a SHA256 for a
        model whose hash was lost, a display name, a preview path) are filled
        from the local file.
        """

        payload = await MetadataManager.load_metadata_payload(file_path)
        if isinstance(metadata, dict):
            payload.update(metadata)
        payload.setdefault("file_path", normalize_path(file_path))

        base_name = os.path.splitext(os.path.basename(file_path))[0]
        if not payload.get("model_name"):
            payload["model_name"] = base_name
        if not payload.get("preview_url"):
            payload["preview_url"] = normalize_path(
                find_preview_file(get_sidecar_base_name(file_path), get_preview_dir(file_path))
            )

        if not payload.get("sha256"):
            try:
                if os.path.isfile(file_path) and os.path.getsize(file_path) > 0:
                    sha256 = await calculate_sha256(file_path)
                    if sha256 and not is_empty_placeholder_hash(sha256):
                        payload["sha256"] = sha256.lower()
                        payload["hash_status"] = "completed"
                        await MetadataSyncService._persist_recovered_hash(
                            file_path, payload
                        )
            except OSError as exc:  # pragma: no cover - defensive
                logger.debug("Unable to hash %s while relinking: %s", file_path, exc)

        return payload

    @staticmethod
    async def _persist_recovered_hash(
        file_path: str, payload: Dict[str, Any]
    ) -> None:
        """Write a freshly calculated hash to the sidecar immediately.

        Hashing a multi-GB checkpoint takes minutes, and the relink that
        follows can still fail (model not published, provider rate limited).
        Keeping the value only in the caller's payload would discard it and
        re-read the whole file on the next attempt, so it is persisted as soon
        as it exists. Only an already-readable sidecar is updated: a payload
        without ``file_path`` cannot be written back as valid metadata
        (issue #1162).
        """

        try:
            existing, should_skip = await MetadataManager.load_metadata(file_path)
        except Exception as exc:  # pragma: no cover - defensive
            logger.debug("Unable to load sidecar for %s: %s", file_path, exc)
            return

        if existing is None or should_skip:
            return

        persisted = existing.to_dict()
        unknown_fields = getattr(existing, "_unknown_fields", None)
        if isinstance(unknown_fields, dict):
            persisted.update(unknown_fields)
        persisted["sha256"] = str(payload.get("sha256") or "")
        persisted["hash_status"] = "completed"
        try:
            await MetadataManager.save_metadata(file_path, persisted)
        except Exception as exc:  # pragma: no cover - defensive
            logger.debug("Unable to persist recovered hash for %s: %s", file_path, exc)

    async def _try_link_foreign_source(
        self,
        *,
        sha256: str,
        file_path: str,
        model_data: Dict[str, Any],
        update_cache_func: Callable[[str, str, Dict[str, Any]], Awaitable[bool]],
    ) -> bool:
        """Link the model to its real source when CivArchive only knows a
        foreign-ecosystem file entry (e.g. a civision entry mirroring a
        ModelScope file).

        The source's strict hash gate must confirm the repository publishes
        this exact file before any link is written.  Returns True when the
        model was linked and hydrated; False leaves the caller's not-found
        handling in charge.
        """
        if is_empty_placeholder_hash(sha256):
            # The zero-byte digest identifies no file. A repository that
            # publishes a 0-byte upload "matches" it, so linking would attach
            # that repository's card to an unrelated model (issue #1162).
            return False
        if has_external_source(model_data):
            return False
        try:
            provider = await self._get_provider("civarchive_api")
        except Exception as exc:  # pragma: no cover - provider resolution fault
            logger.debug("Unable to resolve civarchive provider for foreign source lookup: %s", exc)
            return False
        pop_ref = getattr(provider, "pop_foreign_source_ref", None)
        if pop_ref is None:
            return False
        ref = pop_ref(sha256)
        if ref is None:
            return False

        source = get_source(ref.platform)
        strict_context = getattr(source, "fetch_card_context_by_hash", None) if source else None
        if strict_context is None:
            return False

        memo = shared_source_cache(ref.platform, ref.source_id)
        try:
            context = await strict_context(ref.source_id, sha256, cache=memo)
        except Exception as exc:
            logger.debug("Foreign source context fetch failed for %s: %s", ref.url, exc)
            return False
        if context is None:
            logger.debug(
                "Not linking %s to %s: repository does not publish sha256 %s",
                os.path.basename(file_path),
                ref.url,
                sha256[:10],
            )
            return False

        # Hydration refuses to touch a sidecar that is not already linked to
        # this exact source, so persist the link (and the cache) first.
        model_data["source_url"] = ref.url
        model_data["source_platform"] = ref.platform
        model_data["from_civitai"] = False
        model_data["last_checked_at"] = datetime.now().timestamp()
        data_to_save = model_data.copy()
        data_to_save.pop("folder", None)
        await self._metadata_manager.save_metadata(file_path, data_to_save)
        await update_cache_func(file_path, file_path, data_to_save)

        updated = await hydrate_from_source(file_path, ref=ref, cache=memo)
        logger.info(
            "Linked %s to %s model %s (hydrated: %s)",
            os.path.basename(file_path),
            ref.platform,
            ref.source_id,
            ", ".join(updated) or "nothing",
        )
        return True

    async def save_metadata_updates(
        self,
        *,
        file_path: str,
        updates: Dict[str, Any],
        metadata_loader: Callable[[str], Awaitable[Dict[str, Any]]],
        update_cache: Callable[[str, str, Dict[str, Any]], Awaitable[bool]],
    ) -> Dict[str, Any]:
        """Apply metadata updates and persist to disk and cache."""

        metadata_path = get_metadata_path(file_path)
        metadata = await metadata_loader(metadata_path)

        for key, value in updates.items():
            if key == "quantization":
                # Manual override (or its removal): normalize and tag the
                # provenance so relinks/refreshes respect the user's choice.
                value, source = _normalize_manual_quantization_update(
                    value, file_path=file_path, metadata=metadata
                )
                # Sidecar convention: JSON null encodes checked-unavailable.
                metadata["quantization"] = value
                if source:
                    metadata["quantization_source"] = source
                else:
                    metadata.pop("quantization_source", None)
            elif key == "tags" and isinstance(value, list):
                # Normalize tags: trim, lowercase, deduplicate
                normalized = []
                seen = set()
                for tag in value:
                    if isinstance(tag, str):
                        t = tag.strip().lower()
                        if t and t not in seen:
                            normalized.append(t)
                            seen.add(t)
                metadata[key] = normalized
            elif isinstance(value, dict) and isinstance(metadata.get(key), dict):
                metadata[key].update(value)
            else:
                metadata[key] = value

        # `creator: null` means "remove the creator". Do not persist a null
        # member: the picker and the metadata schema treat a missing creator as
        # empty, and a literal null would leak into other readers.
        civitai_payload = metadata.get("civitai")
        if isinstance(civitai_payload, dict) and civitai_payload.get("creator") is None:
            civitai_payload.pop("creator", None)

        await self._metadata_manager.save_metadata(file_path, metadata)
        await update_cache(file_path, file_path, metadata)

        if "model_name" in updates:
            logger.debug("Metadata update touched model_name; cache resort required")

        return metadata

    async def verify_duplicate_hashes(
        self,
        *,
        file_paths: Iterable[str],
        metadata_loader: Callable[[str], Awaitable[Dict[str, Any]]],
        hash_calculator: Callable[[str], Awaitable[str]],
        update_cache: Callable[[str, str, Dict[str, Any]], Awaitable[bool]],
    ) -> Dict[str, Any]:
        """Verify a collection of files share the same SHA256 hash."""

        file_paths = list(file_paths)
        if not file_paths:
            raise ValueError("No file paths provided for verification")

        results: Dict[str, Any] = {
            "verified_as_duplicates": True,
            "mismatched_files": [],
            "new_hash_map": {},
        }

        expected_hash: Optional[str] = None
        first_metadata_path = get_metadata_path(file_paths[0])
        first_metadata = await metadata_loader(first_metadata_path)
        if first_metadata and "sha256" in first_metadata:
            expected_hash = first_metadata["sha256"].lower()

        for path in file_paths:
            if not os.path.exists(path):
                continue

            try:
                actual_hash = await hash_calculator(path)
                metadata_path = get_metadata_path(path)
                metadata = await metadata_loader(metadata_path)
                stored_hash = metadata.get("sha256", "").lower()

                if not expected_hash:
                    expected_hash = stored_hash

                if actual_hash != expected_hash:
                    results["verified_as_duplicates"] = False
                    results["mismatched_files"].append(path)
                    results["new_hash_map"][path] = actual_hash

                if actual_hash != stored_hash:
                    metadata["sha256"] = actual_hash
                    await self._metadata_manager.save_metadata(path, metadata)
                    await update_cache(path, path, metadata)
            except Exception as exc:  # pragma: no cover - defensive path
                logger.error("Error verifying hash for %s: %s", path, exc)
                results["mismatched_files"].append(path)
                results["new_hash_map"][path] = "error_calculating_hash"
                results["verified_as_duplicates"] = False

        return results
