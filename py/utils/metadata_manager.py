import asyncio
from datetime import datetime
import os
import json
import logging
import threading
import time
import uuid
from typing import Any, Dict, Optional, Type, Union, cast

from .models import BaseModelMetadata, CheckpointMetadata, EmbeddingMetadata, LoraMetadata
from .file_utils import normalize_path, find_preview_file, calculate_sha256, calculate_autov3
from .gguf_utils import detect_quantization
from .lora_metadata import extract_lora_metadata, extract_checkpoint_metadata
from .sidecar_paths import (
    get_legacy_metadata_path,
    get_metadata_path,
    get_preview_dir,
    get_sidecar_base_name,
    is_centralized,
    is_configured_model_path,
    resolve_metadata_path,
)

logger = logging.getLogger(__name__)

_METADATA_SAVE_LOCK_STRIPES = tuple(threading.Lock() for _ in range(64))
_REPLACE_RETRY_ATTEMPTS = 6
_REPLACE_RETRY_BASE_DELAY = 0.02
_REPLACE_RETRY_MAX_DELAY = 0.25


def _metadata_save_lock(metadata_path: str) -> threading.Lock:
    """Return the write lock for *metadata_path*.

    A fixed stripe table keeps the lock registry bounded while serializing all
    writes to the same sidecar. Different paths sharing a stripe merely wait on
    each other; correctness only depends on identical paths mapping to the same
    lock.
    """

    key = os.path.normcase(os.path.abspath(metadata_path))
    return _METADATA_SAVE_LOCK_STRIPES[hash(key) % len(_METADATA_SAVE_LOCK_STRIPES)]


def _is_transient_replace_error(exc: OSError) -> bool:
    """Return True for Windows sharing/access errors worth retrying."""

    if isinstance(exc, PermissionError):
        return True
    return getattr(exc, "winerror", None) in (5, 32, 33)


class MetadataManager:
    """
    Centralized manager for all metadata operations.
    
    This class is responsible for:
    1. Loading metadata safely with fallback mechanisms
    2. Saving metadata with atomic operations
    3. Creating default metadata for models
    4. Handling unknown fields gracefully
    """
    
    @staticmethod
    def _load_metadata_sync(
        file_path: str, model_class: Type[BaseModelMetadata]
    ) -> tuple[Optional[BaseModelMetadata], bool]:
        metadata_path = get_metadata_path(file_path)

        if not os.path.exists(metadata_path):
            legacy_path = get_legacy_metadata_path(file_path)
            if legacy_path != metadata_path and os.path.exists(legacy_path):
                metadata_path = legacy_path
            else:
                return None, False

        try:
            with open(metadata_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return model_class.from_dict(data), False
        except (json.JSONDecodeError, Exception) as e:
            error_type = "Invalid JSON" if isinstance(e, json.JSONDecodeError) else "Parse error"
            logger.error(f"{error_type} in metadata file: {metadata_path}. Error: {str(e)}. Skipping model to preserve existing data.")
            return None, True

    @staticmethod
    async def load_metadata(file_path: str, model_class: Type[BaseModelMetadata] = LoraMetadata) -> tuple[Optional[BaseModelMetadata], bool]:
        """
        Load metadata safely.

        Returns:
            tuple: (metadata, should_skip)
            - metadata: BaseModelMetadata instance or None
            - should_skip: True if corrupted metadata file exists and model should be skipped
        """
        metadata, should_skip = await asyncio.to_thread(
            MetadataManager._load_metadata_sync, file_path, model_class
        )
        if metadata is not None:
            await MetadataManager._normalize_metadata_paths(metadata, file_path)
        return metadata, should_skip

    @staticmethod
    def _fill_local_file_facts(payload: Dict[str, Any], file_path: str) -> None:
        """Fill missing local file facts (``file_name``/``size``/``modified``) from disk.

        These three fields are part of the required metadata schema but describe
        the local file, not remote metadata. Payloads rebuilt by the self-heal
        refresh flow (sidecar deleted, then recreated from remote data) lack
        them, which makes the recreated sidecar unparseable by
        ``BaseModelMetadata.from_dict`` and causes the scanner to skip the model.
        Fill them from the actual file whenever absent.
        """
        if not file_path:
            return
        if payload.get("file_name") and "size" in payload and "modified" in payload:
            return
        try:
            stat_result = os.stat(file_path)
        except OSError:
            return
        if not payload.get("file_name"):
            payload["file_name"] = os.path.splitext(os.path.basename(file_path))[0]
        if "size" not in payload:
            payload["size"] = stat_result.st_size
        if "modified" not in payload:
            payload["modified"] = stat_result.st_mtime

    @staticmethod
    async def load_metadata_payload(file_path: str) -> Dict[str, Any]:
        """
        Load metadata and return it as a dictionary, including any unknown fields.
        Falls back to reading the raw JSON file if parsing into a model class fails.
        """

        payload: Dict[str, Any] = {}
        metadata_obj, should_skip = await MetadataManager.load_metadata(file_path)

        if metadata_obj:
            payload = metadata_obj.to_dict()
            unknown_fields = getattr(metadata_obj, "_unknown_fields", None)
            if isinstance(unknown_fields, dict):
                payload.update(unknown_fields)
        else:
            if not should_skip:
                metadata_path = resolve_metadata_path(file_path)
                if os.path.exists(metadata_path):
                    try:
                        with open(metadata_path, "r", encoding="utf-8") as handle:
                            raw = json.load(handle)
                        if isinstance(raw, dict):
                            payload = raw
                    except json.JSONDecodeError:
                        logger.warning(
                            "Failed to parse metadata file %s while loading payload",
                            metadata_path,
                        )
                    except Exception as exc:  # pragma: no cover - defensive logging
                        logger.warning("Failed to read metadata file %s: %s", metadata_path, exc)

        if not isinstance(payload, dict):
            payload = {}

        if file_path:
            payload.setdefault("file_path", normalize_path(file_path))
            # Required schema fields that are local filesystem facts. When the
            # sidecar is missing (e.g. deleted and being recreated by the
            # self-heal refresh flow), restore them so the recreated sidecar
            # and cache entries stay parseable.
            MetadataManager._fill_local_file_facts(payload, file_path)

        return payload

    @staticmethod
    async def hydrate_model_data(model_data: Dict[str, Any]) -> Dict[str, Any]:
        """
        Replace the provided model data with the authoritative payload from disk.
        Preserves the cached folder entry if present.

        When the sidecar is missing entirely (self-heal after manual deletion),
        the disk payload is nearly empty and the cache snapshot is the only
        source for the schema fields required by ``BaseModelMetadata.from_dict``
        (file_name/model_name/size/modified/sha256/base_model/preview_url), so
        every missing key is restored from it to keep any recreated sidecar
        parseable and avoid data loss on failed refreshes. When the sidecar
        exists, disk data stays authoritative and no cache key is resurrected.
        """

        file_path = model_data.get("file_path")
        if not file_path:
            return model_data

        folder = model_data.get("folder")
        metadata_path = get_metadata_path(file_path)
        sidecar_exists = os.path.exists(metadata_path)
        cached = model_data.copy()
        payload = await MetadataManager.load_metadata_payload(file_path)
        if folder is not None:
            payload["folder"] = folder

        model_data.clear()
        model_data.update(payload)

        if not sidecar_exists:
            for key, value in cached.items():
                if key not in model_data and key != "folder":
                    model_data[key] = value
            # The schema defines `modified` as the import timestamp; keep the
            # cache's value over the stat-derived fallback from
            # load_metadata_payload.
            if "modified" in cached:
                model_data["modified"] = cached["modified"]

        # file_name/size are local file facts; prefer fresh stat values over
        # the possibly stale cache snapshot.
        MetadataManager._fill_local_file_facts(model_data, file_path)
        return model_data
    
    @staticmethod
    def _replace_metadata_file(temp_path: str, metadata_path: str) -> None:
        """Atomically replace a sidecar, retrying transient Windows locks.

        Windows refuses ``os.replace`` while another process or thread holds
        the destination open (antivirus scans, a concurrent metadata read).
        Those locks are short-lived, so retry with a small backoff before
        surfacing the failure.
        """

        for attempt in range(_REPLACE_RETRY_ATTEMPTS):
            try:
                os.replace(temp_path, metadata_path)
                return
            except OSError as exc:
                is_last_attempt = attempt >= _REPLACE_RETRY_ATTEMPTS - 1
                if is_last_attempt or not _is_transient_replace_error(exc):
                    raise
                delay = min(
                    _REPLACE_RETRY_BASE_DELAY * (2 ** attempt),
                    _REPLACE_RETRY_MAX_DELAY,
                )
                logger.debug(
                    "Retrying metadata replace for %s after transient error "
                    "(attempt %d/%d): %s",
                    metadata_path,
                    attempt + 1,
                    _REPLACE_RETRY_ATTEMPTS,
                    exc,
                )
                time.sleep(delay)

    @staticmethod
    def _save_metadata_sync(
        path: str, metadata: Union[BaseModelMetadata, Dict[str, Any]]
    ) -> bool:
        metadata_path = resolve_metadata_path(path)
        temp_path = f"{metadata_path}.{os.getpid()}.{uuid.uuid4().hex}.tmp"
        save_lock = _metadata_save_lock(metadata_path)

        try:
            with save_lock:
                # Centralized sidecar mirrors may not exist yet (unlike the model's
                # own directory in alongside mode, which always does).
                os.makedirs(os.path.dirname(metadata_path), exist_ok=True)

                metadata_dict = MetadataManager._metadata_payload(metadata)

                with open(temp_path, "w", encoding="utf-8") as f:
                    json.dump(metadata_dict, f, indent=2, ensure_ascii=False)
                MetadataManager._replace_metadata_file(temp_path, metadata_path)
            return True
        except Exception as e:
            logger.error(f"Error saving metadata to {metadata_path}: {str(e)}")
            if os.path.exists(temp_path):
                try:
                    os.remove(temp_path)
                except OSError:
                    pass
            return False

    @staticmethod
    async def save_metadata(path: str, metadata: Union[BaseModelMetadata, Dict[str, Any]]) -> bool:
        """
        Save metadata with atomic write operations.

        Args:
          path: Path to the model file or directly to the metadata file
          metadata: Metadata to save (either BaseModelMetadata object or dict)

        Returns:
          bool: Success or failure
        """
        return await asyncio.to_thread(
            MetadataManager._save_metadata_sync, path, metadata
        )
    
    @staticmethod
    def _metadata_payload(metadata: Union[BaseModelMetadata, Dict[str, Any]]) -> Dict[str, Any]:
        """Build the dict that gets written to disk for *metadata*.

        Kept in one place so an exclusive create and a normal save cannot
        disagree about path normalization or the required local file facts.
        """

        if isinstance(metadata, BaseModelMetadata):
            metadata_dict = metadata.to_dict()
            # Preserve unknown fields if present
            if hasattr(metadata, '_unknown_fields'):
                metadata_dict.update(metadata._unknown_fields)
        else:
            metadata_dict = metadata.copy()

        # Normalize paths
        if 'file_path' in metadata_dict:
            metadata_dict['file_path'] = normalize_path(metadata_dict['file_path'])
        if 'preview_url' in metadata_dict:
            metadata_dict['preview_url'] = normalize_path(metadata_dict['preview_url'])

        # Local file facts are required schema fields; fill them when a
        # payload rebuilt without them (e.g. self-heal) is being persisted.
        if metadata_dict.get("file_path"):
            MetadataManager._fill_local_file_facts(metadata_dict, metadata_dict["file_path"])

        return metadata_dict

    @staticmethod
    async def save_metadata_exclusive(
        path: str, metadata: Union[BaseModelMetadata, Dict[str, Any]]
    ) -> bool:
        """Create a sidecar, refusing to replace one that already exists.

        Creation paths decide "no sidecar exists" from a load that happened
        earlier; by the time they write, another writer (a background scan, the
        sidecar migration, a metadata fetch) may have put the real sidecar in
        place. A plain :meth:`save_metadata` would then replace it with the
        freshly generated stub, losing favourites, notes, tags and CivitAI
        data. This helper links the temp file into place instead of renaming
        it, so the existence check and the write are a single atomic step.

        Returns ``True`` when the sidecar was created, ``False`` when one was
        already there (or the write failed).
        """

        metadata_path = resolve_metadata_path(path)
        directory = os.path.dirname(metadata_path) or "."
        temp_path = f"{metadata_path}.{os.getpid()}.{os.urandom(4).hex()}.tmp"

        try:
            os.makedirs(directory, exist_ok=True)
            metadata_dict = MetadataManager._metadata_payload(metadata)

            with open(temp_path, 'x', encoding='utf-8') as f:
                json.dump(metadata_dict, f, indent=2, ensure_ascii=False)

            try:
                os.link(temp_path, metadata_path)
            except FileExistsError:
                logger.warning(
                    "Sidecar already exists, keeping it instead of overwriting: %s",
                    metadata_path,
                )
                return False
            except (AttributeError, OSError) as exc:
                # Hard links are unavailable on some filesystems (FAT/exFAT
                # shares, some Windows setups). Exclusive target creation keeps
                # the no-overwrite guarantee without a check-then-replace race.
                logger.debug(
                    "Hard link unavailable for %s (%s); using exclusive create",
                    metadata_path,
                    exc,
                )
                try:
                    fallback_file = open(metadata_path, 'x', encoding='utf-8')
                except FileExistsError:
                    logger.warning(
                        "Sidecar already exists, keeping it instead of overwriting: %s",
                        metadata_path,
                    )
                    return False
                try:
                    with fallback_file:
                        json.dump(metadata_dict, fallback_file, indent=2, ensure_ascii=False)
                except Exception:
                    # This path created the target, so a partial fallback write
                    # must not be mistaken for an existing valid sidecar later.
                    try:
                        os.remove(metadata_path)
                    except OSError:
                        pass
                    raise
                return True

            return True

        except Exception as e:
            logger.error(f"Error creating metadata at {metadata_path}: {str(e)}")
            return False

        finally:
            try:
                os.remove(temp_path)
            except OSError:
                pass

    @staticmethod
    async def create_default_metadata(
        file_path: str,
        model_class: Type[BaseModelMetadata] = LoraMetadata,
        *,
        precomputed_sha256: Optional[str] = None,
    ) -> Optional[BaseModelMetadata]:
        """
        Create basic metadata structure for a model file.
        This replaces the old get_file_info function with a more appropriately named method.
        
        Args:
            file_path: Path to the model file
            model_class: Class to instantiate
            precomputed_sha256: Hash already calculated by the caller
            
        Returns:
            BaseModelMetadata instance or None if file doesn't exist or lies
            outside the current model roots in centralized storage mode
        """
        if is_centralized() and not is_configured_model_path(file_path):
            logger.info(
                "Skipping default metadata creation for model outside configured roots: %s",
                file_path,
            )
            return None

        # First check if file actually exists and resolve symlinks
        try:
            real_path = os.path.realpath(file_path)
            if not os.path.exists(real_path):
                return None
        except Exception as e:
            logger.error(f"Error checking file existence for {file_path}: {e}")
            return None
            
        try:
            base_name = os.path.splitext(os.path.basename(file_path))[0]

            # Find preview image
            preview_url = find_preview_file(base_name, get_preview_dir(file_path))
            
            # Calculate file hash unless move reconciliation already did it.
            start_hash_time = time.perf_counter()
            if precomputed_sha256:
                sha256 = precomputed_sha256.lower()
            else:
                logger.debug(f"Calculating SHA256 hash for {real_path}...")
                sha256 = await calculate_sha256(real_path)
            if not sha256:
                # An empty file has no model identity: writing a sidecar for it
                # would persist the empty-string SHA256 placeholder and pull the
                # file into the library as a bogus duplicate of every other
                # unread file (issue #1162). Leave it unmanaged instead.
                logger.warning(
                    f"Skipping metadata creation for empty model file: {file_path}"
                )
                return None
            hash_duration = time.perf_counter() - start_hash_time
            if precomputed_sha256:
                logger.debug(f"Reusing SHA256 hash calculated during reconcile for {real_path}")
            else:
                logger.info(f"SHA256 hash calculated for {real_path} in {hash_duration:.3f}s")
            
            # AutoV3 reads only the safetensors header, so it is cheap even for
            # large files. At creation time we always know the checked state:
            # store "" when no recognized hash is embedded (checked-unavailable).
            autov3 = calculate_autov3(real_path)

            # Quantization detection is likewise header-only (GGUF file_type /
            # safetensors dtypes). "" = checked, no quantization detected.
            quantization = detect_quantization(real_path)
            
            # Create instance based on model type
            if model_class.__name__ == "CheckpointMetadata":
                metadata = cast(Type[CheckpointMetadata], model_class)(
                    file_name=base_name,
                    model_name=base_name,
                    file_path=normalize_path(file_path),
                    size=os.path.getsize(real_path),
                    modified=datetime.now().timestamp(),
                    sha256=sha256,
                    base_model="Unknown",
                    preview_url=normalize_path(preview_url),
                    tags=[],
                    modelDescription="",
                    sub_type="checkpoint",
                    from_civitai=True
                )
            elif model_class.__name__ == "EmbeddingMetadata":
                metadata = cast(Type[EmbeddingMetadata], model_class)(
                    file_name=base_name,
                    model_name=base_name,
                    file_path=normalize_path(file_path),
                    size=os.path.getsize(real_path),
                    modified=datetime.now().timestamp(),
                    sha256=sha256,
                    base_model="Unknown",
                    preview_url=normalize_path(preview_url),
                    tags=[],
                    modelDescription="",
                    sub_type="embedding",
                    from_civitai=True
                )
            else:  # Default to LoraMetadata
                metadata = cast(Type[LoraMetadata], model_class)(
                    file_name=base_name,
                    model_name=base_name,
                    file_path=normalize_path(file_path),
                    size=os.path.getsize(real_path),
                    modified=datetime.now().timestamp(),
                    sha256=sha256,
                    base_model="Unknown",
                    preview_url=normalize_path(preview_url),
                    tags=[],
                    modelDescription="",
                    from_civitai=True,
                    usage_tips="{}"
                )
            
            # Record the AutoV3 state explicitly ("" = checked, no value).
            metadata.autov3 = autov3 or ""
            metadata.quantization = quantization or ""
            metadata.quantization_source = "content" if quantization else None

            # Try to extract model-specific metadata
            # await MetadataManager._enrich_metadata(metadata, real_path)
            
            # Save the created metadata. Another writer may have materialised
            # the real sidecar since this path decided none existed, so the
            # create is exclusive: an existing file always wins.
            logger.info(f"Creating new .metadata.json for {file_path} (Reason: No existing metadata found)")
            if await MetadataManager.save_metadata_exclusive(file_path, metadata):
                return metadata

            existing, _ = await MetadataManager.load_metadata(file_path, model_class)
            if existing is not None:
                logger.warning(
                    "Kept the sidecar that appeared for %s while default metadata was being created",
                    file_path,
                )
                return existing

            logger.error(
                "A sidecar for %s exists but cannot be read; leaving it untouched",
                file_path,
            )
            return None
            
        except Exception as e:
            logger.error(f"Error creating default metadata for {file_path}: {e}")
            return None
    
    @staticmethod
    async def _enrich_metadata(metadata: BaseModelMetadata, file_path: str) -> None:
        """
        Enrich metadata with model-specific information
        
        Args:
            metadata: Metadata to enrich
            file_path: Path to the model file
        """
        try:
            if metadata.__class__.__name__ == "LoraMetadata":
                model_info = await extract_lora_metadata(file_path)
                metadata.base_model = model_info['base_model']
            
            # elif metadata.__class__.__name__ == "CheckpointMetadata":
            #     model_info = await extract_checkpoint_metadata(file_path)
            #     metadata.base_model = model_info['base_model']
            #     if 'model_type' in model_info:
            #         metadata.model_type = model_info['model_type']
        except Exception as e:
            logger.error(f"Error enriching metadata: {str(e)}")
    
    @staticmethod
    async def _normalize_metadata_paths(metadata: BaseModelMetadata, file_path: str) -> None:
        """
        Normalize paths in metadata object
        
        Args:
            metadata: Metadata object to update
            file_path: Current file path for the model
        """
        need_update = False
        
        # Check if file_name matches the actual file name
        base_name = os.path.splitext(os.path.basename(file_path))[0]
        if metadata.file_name != base_name:
            metadata.file_name = base_name
            need_update = True
        
        # Check if file path is different from what's in metadata
        if normalize_path(file_path) != metadata.file_path:
            metadata.file_path = normalize_path(file_path)
            need_update = True
        
        # Check if preview exists at the current location
        preview_url = metadata.preview_url
        if preview_url:
            # Get directory parts of both paths; the preview directory is the
            # sidecar/preview dir (the model's own dir in alongside mode, the
            # centralized mirror otherwise).
            file_dir = get_preview_dir(file_path)
            preview_dir = os.path.dirname(preview_url)
            
            # Update preview if it doesn't exist OR if model and preview are in different directories
            if not os.path.exists(preview_url) or file_dir != preview_dir:
                base_name = get_sidecar_base_name(file_path)
                new_preview_url = find_preview_file(base_name, file_dir)
                if new_preview_url:
                    metadata.preview_url = normalize_path(new_preview_url)
                    need_update = True
        
        # If path attributes were changed, save the metadata back to disk
        if need_update:
            saved = await MetadataManager.save_metadata(file_path, metadata)
            if not saved:
                logger.warning(
                    "Failed to persist normalized metadata paths for %s; "
                    "the sidecar remains stale until the next save",
                    file_path,
                )
