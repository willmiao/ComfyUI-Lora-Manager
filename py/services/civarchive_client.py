# pyright: reportImportCycles=false
# Lazy (function-local) imports still count as static edges in basedpyright's
# reportImportCycles, so the ServiceRegistry singleton pattern necessarily forms
# import cycles. Breaking them would require an architectural refactor.
import json
import logging
import asyncio
import re
from copy import deepcopy
from typing import Any, Optional, Dict, Tuple, List, cast
from ..utils.civarchive_page import parse_hash_page
from ..utils.constants import is_empty_placeholder_hash
from .civitai_base_model_service import get_known_base_models
from .connectivity_guard import is_expected_offline_error
from .model_metadata_provider import CivArchiveModelMetadataProvider, ModelMetadataProviderManager
from .downloader import get_downloader
from .errors import RateLimitError

logger = logging.getLogger(__name__)

#: ``source`` values on CivArchive file entries that belong to a foreign
#: ecosystem with its own model/version ID space (e.g. "civision" indexes
#: ModelScope-hosted files). Feeding those IDs into the CivitAI-ID-based
#: /models/{id} endpoint resolves to an unrelated CivitAI model, so entries
#: carrying one of these sources are skipped before any lookup happens.
#: Entries with no ``source`` stay eligible — the post-resolution hash check
#: in ``_resolve_version_from_files`` is the real correctness guard.
_FOREIGN_ECOSYSTEM_SOURCES = frozenset({"civision"})

# CivitAI / CivArchive numeric model IDs are small integers (typically at most
# 7 digits); anything this large is a malformed value.
_MAX_VALID_CIVITAI_ID = 100_000_000

_SHA256_RE = re.compile(r"[0-9a-fA-F]{64}")
# Non-numeric IDs used by some platforms that CivArchive indexes.
_TEXT_ID_RE = re.compile(r"[A-Za-z0-9_.-]{1,128}")
_HASH_SHAPED_RE = re.compile(r"[0-9a-fA-F]{32,}")

class CivArchiveClient:
    _instance = None
    _lock = asyncio.Lock()
    
    @classmethod
    async def get_instance(cls):
        """Get singleton instance of CivArchiveClient"""
        async with cls._lock:
            if cls._instance is None:
                cls._instance = cls()
                
                # Register this client as a metadata provider
                provider_manager = await ModelMetadataProviderManager.get_instance()
                provider_manager.register_provider('civarchive', CivArchiveModelMetadataProvider(cls._instance), False)
                
            return cls._instance

    def __init__(self):
        # Check if already initialized for singleton pattern
        if hasattr(self, '_initialized'):
            return
        self._initialized = True

        self.site_url = "https://civarchive.com"
        self.base_url = f"{self.site_url}/api"
        # hash (lowercased) -> SourceRef for foreign-ecosystem file entries seen
        # during hash lookups (e.g. civision entries carrying a ModelScope URL).
        # Recorded while resolving, consumed by the sync service to link the
        # model to its real source instead of leaving it "not found".
        self._foreign_source_refs: Dict[str, Any] = {}

    def _remember_foreign_source_ref(
        self,
        expected_hash: Optional[str],
        file_data: Dict[str, Any],
    ) -> None:
        """Record a resolvable source URL from a foreign-ecosystem file entry"""
        if not expected_hash or is_empty_placeholder_hash(expected_hash):
            # The placeholder identifies no file, so any repo "sharing" it
            # (e.g. a repository that publishes a zero-byte upload) must not
            # become the link target for a local model (issue #1162).
            return
        url = file_data.get("url")
        if not isinstance(url, str) or not url.strip():
            return
        try:
            from .model_sources.registry import detect_source
        except Exception:  # pragma: no cover - defensive import guard
            return
        ref = detect_source(url.strip())
        if ref is None:
            return
        key = expected_hash.strip().lower()
        self._foreign_source_refs[key] = ref
        # Bound the map; entries are consumed via pop_foreign_source_ref but a
        # caller that never asks must not grow it without limit.
        while len(self._foreign_source_refs) > 64:
            self._foreign_source_refs.pop(next(iter(self._foreign_source_refs)))

    def pop_foreign_source_ref(self, model_hash: str) -> Any:
        """Return (and forget) the foreign source ref recorded for *model_hash*"""
        if not model_hash:
            return None
        return self._foreign_source_refs.pop(model_hash.strip().lower(), None)

    async def _request_json(
        self,
        path: str,
        params: Optional[Dict[str, Any]] = None
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Call CivArchive API and return JSON payload"""
        success, payload = await self._make_request(path, params=params)
        if not success:
            # Normalize empty-string failure payloads (e.g. a throttled
            # connection dropped without a message) so callers never see a
            # falsy error alongside a None payload — that combination used to
            # crash downstream None.get() calls.
            error = payload if isinstance(payload, str) and payload else "Request failed"
            return None, error
        if not isinstance(payload, dict):
            return None, "Invalid response structure"
        return payload, None

    async def _make_request(
        self,
        path: str,
        *,
        params: Optional[Dict[str, Any]] = None,
    ) -> Tuple[bool, Dict[str, Any] | str]:
        """Call a CivArchive API endpoint."""

        kwargs: Dict[str, Dict[str, Any]] = {}
        if params:
            safe_params = {str(key): str(value) for key, value in params.items() if value is not None}
            if safe_params:
                kwargs["params"] = safe_params

        return await self._send_request(f"{self.base_url}{path}", **kwargs)

    async def _send_request(
        self,
        url: str,
        **kwargs: Any,
    ) -> Tuple[bool, Dict[str, Any] | str]:
        """Wrapper around downloader.make_request that surfaces rate limits."""

        downloader = await get_downloader()
        success, payload = await downloader.make_request(
            "GET",
            url,
            use_auth=False,
            **kwargs,
        )
        if not success and isinstance(payload, RateLimitError):
            if payload.provider is None:
                payload.provider = "civarchive_api"
            raise payload
        # RateLimitError is always raised above, so the returned payload is a dict or str.
        return success, cast(Dict[str, Any] | str, payload)

    @staticmethod
    def _normalize_payload(payload: Dict[str, Any]) -> Dict[str, Any]:
        """Unwrap CivArchive responses that wrap content under a data key"""
        if not isinstance(payload, dict):
            return {}
        data = payload.get("data")
        if isinstance(data, dict):
            return data
        return payload

    @staticmethod
    def _split_context(payload: Dict[str, Any]) -> Tuple[Dict[str, Any], Dict[str, Any], List[Dict[str, Any]]]:
        """Separate version payload from surrounding model context"""
        data = CivArchiveClient._normalize_payload(payload)
        context: Dict[str, Any] = {}
        fallback_files: List[Dict[str, Any]] = []
        version: Dict[str, Any] = {}

        for key, value in data.items():
            if key in {"version", "model"}:
                continue
            context[key] = value

        if isinstance(data.get("version"), dict):
            version = data["version"]

        model_block = data.get("model")
        if isinstance(model_block, dict):
            for key, value in model_block.items():
                if key == "version":
                    if not version and isinstance(value, dict):
                        version = value
                    continue
                context.setdefault(key, value)
            fallback_files = fallback_files or model_block.get("files") or []

        fallback_files = fallback_files or data.get("files") or []
        return context, version, fallback_files

    @staticmethod
    def _ensure_list(value: Any) -> List[Any]:
        if isinstance(value, list):
            return value
        if value is None:
            return []
        return [value]

    @staticmethod
    def _build_model_info(context: Dict[str, Any]) -> Dict[str, Any]:
        tags = context.get("tags")
        if not isinstance(tags, list):
            tags = list(tags) if isinstance(tags, (set, tuple)) else ([] if tags is None else [tags])
        return {
            "name": context.get("name"),
            "type": context.get("type"),
            "nsfw": bool(context.get("is_nsfw", context.get("nsfw", False))),
            "description": context.get("description"),
            "tags": tags,
        }

    @staticmethod
    def _build_creator_info(context: Dict[str, Any]) -> Dict[str, Any]:
        username = context.get("creator_username") or context.get("username") or ""
        image = context.get("creator_image") or context.get("creator_avatar") or ""
        creator: Dict[str, Optional[str]] = {
            "username": username,
            "image": image,
        }
        if context.get("creator_name"):
            creator["name"] = context["creator_name"]
        if context.get("creator_url"):
            creator["url"] = context["creator_url"]
        return creator

    @staticmethod
    def _transform_file_entry(file_data: Dict[str, Any]) -> Dict[str, Any]:
        mirrors = file_data.get("mirrors") or []
        if not isinstance(mirrors, list):
            mirrors = [mirrors]
        available_mirror = next(
            (mirror for mirror in mirrors if isinstance(mirror, dict) and mirror.get("deletedAt") is None),
            None
        )
        download_url = file_data.get("downloadUrl")
        if not download_url and available_mirror:
            download_url = available_mirror.get("url")
        name = file_data.get("name")
        if not name and available_mirror:
            name = available_mirror.get("filename")

        transformed: Dict[str, Any] = {
            "id": file_data.get("id"),
            "sizeKB": file_data.get("sizeKB"),
            "name": name,
            "type": file_data.get("type"),
            "downloadUrl": download_url,
            "primary": True,
            # TODO: for some reason is_primary is false in CivArchive response, need to figure this out, 
            # "primary": bool(file_data.get("is_primary", file_data.get("primary", False))),
            "mirrors": mirrors,
        }

        sha256 = file_data.get("sha256")
        if sha256:
            transformed["hashes"] = {"SHA256": str(sha256).upper()}
        elif isinstance(file_data.get("hashes"), dict):
            transformed["hashes"] = file_data["hashes"]

        if "metadata" in file_data:
            transformed["metadata"] = file_data["metadata"]

        # Infer metadata.format from filename extension
        name = transformed.get("name")
        if name and isinstance(name, str):
            lower_name = name.lower()
            if lower_name.endswith(".safetensors"):
                inferred_format = "SafeTensor"
            elif lower_name.endswith(".ckpt"):
                inferred_format = "PickleTensor"
            else:
                inferred_format = None
            if inferred_format:
                if "metadata" not in transformed:
                    transformed["metadata"] = {}
                if isinstance(transformed["metadata"], dict):
                    transformed["metadata"].setdefault("format", inferred_format)

        if file_data.get("modelVersionId") is not None:
            transformed["modelVersionId"] = file_data.get("modelVersionId")
        elif file_data.get("model_version_id") is not None:
            transformed["modelVersionId"] = file_data.get("model_version_id")

        if file_data.get("modelId") is not None:
            transformed["modelId"] = file_data.get("modelId")
        elif file_data.get("model_id") is not None:
            transformed["modelId"] = file_data.get("model_id")

        return transformed

    def _transform_files(
        self,
        files: Optional[List[Dict[str, Any]]],
        fallback_files: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        candidates: List[Dict[str, Any]] = []
        if isinstance(files, list) and files:
            candidates = files
        elif isinstance(fallback_files, list):
            candidates = fallback_files

        transformed_files: List[Dict[str, Any]] = []
        for file_data in candidates:
            if isinstance(file_data, dict):
                transformed_files.append(self._transform_file_entry(file_data))

        # Sort: .safetensors first, .ckpt second, others last
        # so the backend fallback (no file_params) prefers safetensors
        def _sort_key(f: Dict[str, Any]) -> int:
            fname = f.get("name") or ""
            if isinstance(fname, str):
                lower = fname.lower()
                if lower.endswith(".safetensors"):
                    return 0
                elif lower.endswith(".ckpt"):
                    return 1
            return 2

        transformed_files.sort(key=_sort_key)
        return transformed_files

    def _transform_version(
        self,
        context: Dict[str, Any],
        version: Dict[str, Any],
        fallback_files: Optional[List[Dict[str, Any]]] = None
    ) -> Optional[Dict[str, Any]]:
        if not version:
            return None

        version_copy = deepcopy(version)
        version_copy.pop("model", None)
        version_copy.pop("creator", None)

        if "trigger" in version_copy:
            triggers = version_copy.pop("trigger")
            if isinstance(triggers, list):
                version_copy["trainedWords"] = triggers
            elif triggers is None:
                version_copy["trainedWords"] = []
            else:
                version_copy["trainedWords"] = [triggers]

        if "trainedWords" in version_copy and isinstance(version_copy["trainedWords"], str):
            version_copy["trainedWords"] = [version_copy["trainedWords"]]

        if "nsfw_level" in version_copy:
            version_copy["nsfwLevel"] = version_copy.pop("nsfw_level")
        elif "nsfwLevel" not in version_copy and context.get("nsfw_level") is not None:
            version_copy["nsfwLevel"] = context.get("nsfw_level")

        stats_keys = ["downloadCount", "ratingCount", "rating"]
        stats = {key: version_copy.pop(key) for key in stats_keys if key in version_copy}
        if stats:
            version_copy["stats"] = stats

        version_copy["files"] = self._transform_files(version_copy.get("files"), fallback_files)
        version_copy["images"] = self._ensure_list(version_copy.get("images"))

        version_copy["model"] = self._build_model_info(context)
        version_copy["creator"] = self._build_creator_info(context)

        version_copy["source"] = "civarchive"
        version_copy["is_deleted"] = bool(context.get("deletedAt")) or bool(version.get("deletedAt"))

        return version_copy

    @staticmethod
    def _version_contains_hash(version: Dict[str, Any], expected_hash: str) -> bool:
        """Check whether any file of the resolved version matches the queried hash"""
        expected = expected_hash.strip().upper()
        if not expected:
            return False
        files = version.get("files")
        if not isinstance(files, list):
            return False
        for file_data in files:
            if not isinstance(file_data, dict):
                continue
            hashes = file_data.get("hashes")
            if isinstance(hashes, dict):
                sha256 = hashes.get("SHA256") or hashes.get("sha256")
                if isinstance(sha256, str) and sha256.strip().upper() == expected:
                    return True
        return False

    async def _resolve_version_from_files(
        self,
        payload: Dict[str, Any],
        expected_hash: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """Fallback to fetch version data when only file metadata is available"""
        if not isinstance(payload, dict):
            return None
        if expected_hash and is_empty_placeholder_hash(expected_hash):
            # A file-entry list returned for the zero-byte digest describes no
            # real file; resolving (or remembering) any of its entries would
            # attribute an unrelated model to the caller (issue #1162).
            return None
        data = self._normalize_payload(payload)
        files = data.get("files") or payload.get("files") or []
        if not isinstance(files, list):
            files = [files]
        for file_data in files:
            if not isinstance(file_data, dict):
                continue
            source = file_data.get("source")
            if isinstance(source, str) and source.strip().lower() in _FOREIGN_ECOSYSTEM_SOURCES:
                self._remember_foreign_source_ref(expected_hash, file_data)
                logger.debug(
                    "Skipping CivArchive file entry from foreign ecosystem source=%s",
                    source,
                )
                continue
            model_id = file_data.get("model_id") or file_data.get("modelId")
            version_id = file_data.get("model_version_id") or file_data.get("modelVersionId")
            if model_id is None or version_id is None:
                continue
            # CivitAI / CivArchive model IDs are small integers (typically ≤ 7
            # digits).  Reject suspiciously large values that indicate the API
            # returned a malformed payload (e.g. a hash reinterpreted as an ID)
            # to avoid pointless HTTP 500 errors from CivArchive.  Non-numeric
            # IDs cannot be used with the API either; see
            # _fetch_version_from_hash_page.
            try:
                if int(model_id) >= _MAX_VALID_CIVITAI_ID or int(version_id) >= _MAX_VALID_CIVITAI_ID:
                    logger.debug(
                        "Skipping implausible CivArchive model_id=%s / version_id=%s",
                        model_id, version_id,
                    )
                    continue
            except (TypeError, ValueError):
                continue
            resolved = await self.get_model_version(model_id, version_id)
            if resolved:
                if expected_hash and not self._version_contains_hash(resolved, expected_hash):
                    # The version endpoint resolves modelVersionId globally,
                    # ignoring the model id in the path, so foreign-ecosystem
                    # IDs can resolve to an unrelated CivitAI version. Only a
                    # hash match proves the resolved version is the right one.
                    logger.debug(
                        "Discarding CivArchive version %s/%s: resolved files do not match hash %s",
                        model_id,
                        version_id,
                        expected_hash[:10],
                    )
                    continue
                return resolved
        return None

    @classmethod
    def _has_text_id_entry(cls, payload: Dict[str, Any]) -> bool:
        """Whether a file entry identifies its model by a non-numeric ID"""
        data = cls._normalize_payload(payload)
        files = data.get("files") or payload.get("files") or []
        if not isinstance(files, list):
            files = [files]
        for file_data in files:
            if not isinstance(file_data, dict):
                continue
            source = file_data.get("source")
            if isinstance(source, str) and source.strip().lower() in _FOREIGN_ECOSYSTEM_SOURCES:
                continue
            ids = (
                file_data.get("model_id") or file_data.get("modelId"),
                file_data.get("model_version_id") or file_data.get("modelVersionId"),
            )
            if all(cls._is_plausible_id(value) for value in ids) and any(
                isinstance(value, str) and not value.isdigit() for value in ids
            ):
                return True
        return False

    @staticmethod
    def _is_plausible_id(value: Any) -> bool:
        text = str(value) if isinstance(value, (int, str)) else ""
        if text.isdigit():
            return int(text) < _MAX_VALID_CIVITAI_ID
        return bool(_TEXT_ID_RE.fullmatch(text)) and not _HASH_SHAPED_RE.fullmatch(text)

    async def _fetch_version_from_hash_page(self, model_hash: str) -> Optional[Dict[str, Any]]:
        """Read version data from the public hash page.

        Used for models with non-numeric IDs, which the API cannot resolve. The
        result carries no ``id`` / ``modelId``.
        """
        if not _SHA256_RE.fullmatch(model_hash):
            return None
        success, html = await self._send_request(
            f"{self.site_url}/sha256/{model_hash.lower()}",
            custom_headers={"Accept": "text/html"},
        )
        if not success:
            return None
        page = parse_hash_page(
            html, model_hash, excluded_platforms=_FOREIGN_ECOSYSTEM_SOURCES
        )
        if page is None:
            return None

        version = page["version"]
        version["baseModel"] = self._canonical_base_model(version.get("baseModel"))
        transformed = self._transform_version(page["model"], version)
        if transformed is None:
            return None
        for file_data in transformed["files"]:
            file_data.pop("id", None)
        return transformed

    @staticmethod
    def _canonical_base_model(value: Any) -> str:
        """Map a differently punctuated base model name onto the known spelling"""
        if not isinstance(value, str):
            return ""

        def squash(name: str) -> str:
            return re.sub(r"[^a-z0-9]", "", name.lower())

        known = get_known_base_models()
        if value in known:
            return value
        matches = [name for name in known if squash(name) == squash(value)]
        return matches[0] if len(matches) == 1 else value

    async def get_model_by_hash(self, model_hash: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Find model by SHA256 hash value using CivArchive API"""
        if is_empty_placeholder_hash(model_hash):
            # CivArchive's by-hash index carries a large pile of unrelated
            # foreign files under the zero-byte digest (and records one of them
            # as a foreign source ref), so the placeholder must never be
            # resolved — it once linked seven unrelated LoRAs to one ModelScope
            # repository (issue #1162).
            return None, "Model not found"
        try:
            payload, error = await self._request_json(f"/sha256/{model_hash.lower()}")
            # Treat a missing payload as an error even when the error string is
            # falsy; passing None into the split/transform helpers below used to
            # crash with "'NoneType' object has no attribute 'get'".
            if error is not None or payload is None:
                if error and "not found" in error.lower():
                    return None, "Model not found"
                return None, error or "Request failed"

            context, version_data, fallback_files = self._split_context(cast(Dict[str, Any], payload))
            transformed = self._transform_version(context, version_data, fallback_files)
            if transformed:
                return transformed, None

            resolved = await self._resolve_version_from_files(
                cast(Dict[str, Any], payload),
                expected_hash=model_hash,
            )
            if resolved:
                return resolved, None

            if self._has_text_id_entry(cast(Dict[str, Any], payload)):
                from_page = await self._fetch_version_from_hash_page(model_hash)
                if from_page:
                    return from_page, None

            logger.debug("Error fetching version of CivArchive model by hash %s", model_hash[:10])
            return None, "No version data found"

        except RateLimitError:
            raise
        except Exception as e:
            if is_expected_offline_error(str(e)):
                logger.debug(
                    "Skipping CivArchive model by hash %s while offline: %s",
                    model_hash[:10],
                    e,
                )
            else:
                logger.error(f"Error fetching CivArchive model by hash {model_hash[:10]}: {e}")
            return None, str(e)

    async def get_model_versions(self, model_id: str) -> Optional[Dict[str, Any]]:
        """Get all versions of a model using CivArchive API"""
        try:
            payload, error = await self._request_json(f"/models/{model_id}")
            if error or payload is None:
                if error and "not found" in error.lower():
                    return None
                if is_expected_offline_error(error):
                    logger.debug(
                        "Skipping CivArchive model versions fetch for %s while offline: %s",
                        model_id,
                        error,
                    )
                else:
                    logger.error(f"Error fetching CivArchive model versions for {model_id}: {error}")
                return None

            data = self._normalize_payload(payload)
            context, version_data, fallback_files = self._split_context(payload)

            versions_meta = data.get("versions") or []
            transformed_versions: List[Dict[str, Any]] = []
            for meta in versions_meta:
                if not isinstance(meta, dict):
                    continue
                version_id = meta.get("id")
                if version_id is None:
                    continue
                target_model_id = meta.get("modelId") or model_id
                version = await self.get_model_version(target_model_id, version_id)
                if version:
                    transformed_versions.append(version)

            # Ensure the primary version is included even if versions list was empty
            primary_version = self._transform_version(context, version_data, fallback_files)
            if primary_version:
                transformed_versions.insert(0, primary_version)

            ordered_versions: List[Dict[str, Any]] = []
            seen_ids = set()
            for version in transformed_versions:
                version_id = version.get("id")
                if version_id in seen_ids:
                    continue
                seen_ids.add(version_id)
                ordered_versions.append(version)

            return {
                "modelVersions": ordered_versions,
                "type": context.get("type", ""),
                "name": context.get("name", ""),
            }

        except RateLimitError:
            raise
        except Exception as e:
            logger.error(f"Error fetching CivArchive model versions for {model_id}: {e}")
            return None

    async def get_model_version(self, model_id: int | str | None = None, version_id: int | str | None = None) -> Optional[Dict[str, Any]]:
        """Get specific model version using CivArchive API
        
        Args:
            model_id: The model ID (required)
            version_id: Optional specific version ID to filter to
            
        Returns:
            Optional[Dict]: The model version data or None if not found
        """
        if model_id is None:
            return None

        try:
            params = {"modelVersionId": version_id} if version_id is not None else None
            payload, error = await self._request_json(f"/models/{model_id}", params=params)
            if error or payload is None:
                if error and "not found" in error.lower():
                    return None
                # The connectivity guard short-circuits requests during its
                # offline cooldown; that is an expected, transient state, so
                # log it as DEBUG instead of spamming one ERROR per request
                # (batch imports can hit this thousands of times).
                if is_expected_offline_error(error):
                    logger.debug(
                        "Skipping CivArchive model version fetch %s/%s while offline: %s",
                        model_id,
                        version_id,
                        error,
                    )
                else:
                    logger.error(f"Error fetching CivArchive model version via API {model_id}/{version_id}: {error}")
                return None

            context, version_data, fallback_files = self._split_context(payload)

            if not version_data:
                return await self._resolve_version_from_files(payload)

            if version_id is not None:
                raw_id = version_data.get("id")
                if raw_id is not None and str(raw_id) != str(version_id):
                    logger.warning(
                        "Requested version %s doesn't match default version %s for model %s",
                        version_id,
                        raw_id,
                        model_id,
                    )
                    return None
                actual_model_id = version_data.get("modelId")
                context_model_id = context.get("id")
                # CivArchive can respond with data for a different model id while already
                # returning the fully resolved model context. Only follow the redirect when
                # the context itself still points to the original (wrong) model.
                if (
                    actual_model_id is not None
                    and str(actual_model_id) != str(model_id)
                    and (context_model_id is None or str(context_model_id) != str(actual_model_id))
                ):
                    return await self.get_model_version(actual_model_id, version_id)

            return self._transform_version(context, version_data, fallback_files)

        except RateLimitError:
            raise
        except Exception as e:
            logger.error(f"Error fetching CivArchive model version via API {model_id}/{version_id}: {e}")
            return None

    async def get_model_version_info(self, version_id: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """ Fetch model version metadata using a known bogus model lookup        
        CivArchive lacks a direct version lookup API, this uses a workaround (which we handle in the main model request now)
        
        Args:
            version_id: The model version ID
            
        Returns:
            Tuple[Optional[Dict], Optional[str]]: (version_data, error_message)
        """
        version = await self.get_model_version(1, version_id)
        if version is None:
            return None, "Model not found"
        return version, None
