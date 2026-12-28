# pyright: reportImportCycles=false
# Lazy (function-local) imports still count as static edges in basedpyright's
# reportImportCycles, so the ServiceRegistry singleton pattern necessarily forms
# import cycles. Breaking them would require an architectural refactor.
import asyncio
import copy
import logging
import os
import re
import time
from collections import OrderedDict
from typing import Any, Optional, Dict, Tuple, List, Sequence, cast
from .connectivity_guard import (
    OFFLINE_FRIENDLY_MESSAGE,
    is_expected_offline_error,
    is_offline_cooldown_error,
)
from .model_metadata_provider import (
    CivitaiModelMetadataProvider,
    ModelMetadataProviderManager,
)
from .downloader import get_downloader
from .errors import RateLimitError, ResourceNotFoundError
from ..utils.civitai_utils import (
    build_civitai_model_page_url,
    civitai_page_host_candidates,
    resolve_license_payload,
)
from ..utils.civitai_page_prices import parse_model_page_prices
from ..utils.constants import MODEL_WEIGHT_FILE_TYPES, is_empty_placeholder_hash

logger = logging.getLogger(__name__)

# Best-effort cache for creator model counts, keyed by lowercase username.
# Values are (monotonic timestamp, count or None); None results are cached
# too so repeated failures don't hammer the API.
_CREATOR_COUNT_CACHE_TTL_SECONDS = 600
_creator_model_count_cache: Dict[str, Tuple[float, Optional[int]]] = {}

# How long a page host stays on the skip list after refusing a request outright
# (Cloudflare's challenge, surfaced as 403 "Access forbidden"). Long enough to
# cover a whole update refresh, short enough to recover within a session.
_PAGE_HOST_BLOCK_TTL = 15 * 60


def _is_host_level_refusal(message: str) -> bool:
    """Whether a failed request means "this host refuses us" rather than "this
    model is unavailable".

    ``downloader.make_request`` collapses statuses into prose, and 403 ("Access
    forbidden") is the one a Cloudflare challenge produces. A 404 ("Resource not
    found") is model-specific — mature pages are hidden from anonymous visitors —
    so it must not put the whole host on the skip list.
    """

    return "forbidden" in message.lower()


class CivitaiClient:
    _instance = None
    _lock = asyncio.Lock()

    @classmethod
    async def get_instance(cls):
        """Get singleton instance of CivitaiClient"""
        async with cls._lock:
            if cls._instance is None:
                cls._instance = cls()

                # Register this client as a metadata provider
                provider_manager = await ModelMetadataProviderManager.get_instance()
                provider_manager.register_provider(
                    "civitai", CivitaiModelMetadataProvider(cls._instance), True
                )

            return cls._instance

    def __init__(self):
        # Check if already initialized for singleton pattern
        if hasattr(self, "_initialized"):
            return
        self._initialized = True

        self.base_url = "https://civitai.red/api/v1"
        # In-memory cache to avoid redundant get_model_version_info calls
        # within the same import/scan flow. Only successful results are cached.
        # Uses OrderedDict with LRU eviction at MAX_CACHE_ENTRIES to prevent
        # unbounded growth in long-running server processes.
        self._version_info_cache: OrderedDict[
            str, Tuple[Optional[Dict[str, Any]], Optional[str]]
        ] = OrderedDict()
        self._MAX_CACHE_ENTRIES = 500
        # Model-page host bookkeeping: which host last worked, and which ones are
        # currently refusing us (see get_model_prices).
        self._page_host_preference: Optional[str] = None
        self._page_host_blocked: Dict[str, float] = {}

    def _build_image_info_url(self, image_id: str) -> str:
        return f"{self.base_url}/images?imageId={image_id}&nsfw=X&withMeta=true"

    async def _make_request(
        self,
        method: str,
        url: str,
        *,
        use_auth: bool = False,
        **kwargs,
    ) -> Tuple[bool, Dict[str, Any] | str]:
        """Wrapper around downloader.make_request that surfaces rate limits,
        with retry for transient server errors (5xx, Cloudflare 524, network flakiness)."""

        max_retries = 3
        for attempt in range(max_retries):
            downloader = await get_downloader()
            success, result = await downloader.make_request(
                method,
                url,
                use_auth=use_auth,
                **kwargs,
            )
            if success:
                # RateLimitError is raised below; a successful result is dict or str.
                return True, cast(Dict[str, Any] | str, result)

            if isinstance(result, RateLimitError):
                if result.provider is None:
                    result.provider = "civitai_api"
                raise result

            if is_offline_cooldown_error(result):
                return False, OFFLINE_FRIENDLY_MESSAGE

            # Transient server error — retry with exponential backoff
            if self._is_transient_server_error(str(result)):
                if attempt < max_retries - 1:
                    wait = 2**attempt  # 1s, 2s, 4s
                    logger.info(
                        "Transient error on %s %s, retrying in %ds "
                        "(attempt %d/%d): %s",
                        method,
                        url,
                        wait,
                        attempt + 1,
                        max_retries,
                        result,
                    )
                    await asyncio.sleep(wait)
                    continue
                logger.warning(
                    "All %d retries exhausted for %s %s: %s",
                    max_retries,
                    method,
                    url,
                    result,
                )
                return False, result

            return False, result

        return False, "Unexpected error in _make_request"

    @staticmethod
    def _remove_comfy_metadata(model_version: Optional[Dict[str, Any]]) -> None:
        """Remove Comfy-specific metadata from model version images."""
        if not isinstance(model_version, dict):
            return

        images = model_version.get("images")
        if not isinstance(images, list):
            return

        for image in images:
            if not isinstance(image, dict):
                continue

            meta = image.get("meta")
            if isinstance(meta, dict) and "comfy" in meta:
                meta.pop("comfy", None)

    async def download_file(
        self, url: str, save_dir: str, default_filename: str, progress_callback=None
    ) -> Tuple[bool, str]:
        """Download file with resumable downloads and retry mechanism

        Args:
            url: Download URL
            save_dir: Directory to save the file
            default_filename: Fallback filename if none provided in headers
            progress_callback: Optional async callback function for progress updates (0-100)

        Returns:
            Tuple[bool, str]: (success, save_path or error message)
        """
        downloader = await get_downloader()
        save_path = os.path.join(save_dir, default_filename)

        # Use unified downloader with CivitAI authentication
        success, result = await downloader.download_file(
            url=url,
            save_path=save_path,
            progress_callback=progress_callback,
            use_auth=True,  # Enable CivitAI authentication
            allow_resume=True,
        )

        return success, result

    async def get_model_by_hash(
        self, model_hash: str
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        if is_empty_placeholder_hash(model_hash):
            # The empty-hash placeholder (SHA256 of an empty byte string)
            # matches no real file; CivitAI's by-hash index can contain
            # polluted entries for it, so never resolve it.
            return None, "Model not found"
        try:
            success, version = await self._make_request(
                "GET",
                f"{self.base_url}/model-versions/by-hash/{model_hash}",
                use_auth=True,
            )
            if not success:
                message = str(version)
                if is_expected_offline_error(message):
                    return None, OFFLINE_FRIENDLY_MESSAGE
                if "not found" in message.lower():
                    return None, "Model not found"

                logger.error(
                    "Failed to fetch model info for %s: %s", model_hash[:10], message
                )
                return None, message

            if isinstance(version, dict):
                model_id = version.get("modelId")
                if model_id:
                    model_data = await self._fetch_model_data(model_id)
                    if model_data:
                        await self._enrich_version_with_model_and_images(version, model_data)

                self._remove_comfy_metadata(version)
                return version, None
            else:
                return None, "Invalid response format"
        except RateLimitError:
            raise
        except Exception as exc:
            logger.error("API Error: %s", exc)
            return None, str(exc)

    async def download_preview_image(self, image_url: str, save_path: str):
        try:
            downloader = await get_downloader()
            success, content, headers = await downloader.download_to_memory(
                image_url,
                use_auth=False,  # Preview images don't need auth
            )
            if success:
                # Ensure directory exists
                os.makedirs(os.path.dirname(save_path), exist_ok=True)
                with open(save_path, "wb") as f:
                    f.write(content if isinstance(content, bytes) else content.encode("utf-8"))
                return True
            return False
        except Exception as e:
            if is_expected_offline_error(str(e)):
                logger.debug("Preview download skipped due to offline state.")
                return False
            logger.error(f"Download Error: {str(e)}")
            return False

    @staticmethod
    def _extract_error_message(payload: Any) -> str:
        """Return a human-readable error message from an API payload."""

        def _from_value(value: Any) -> str:
            if isinstance(value, str):
                return value
            if isinstance(value, dict):
                for key in ("message", "error", "detail", "details"):
                    if key in value:
                        candidate = _from_value(value[key])
                        if candidate:
                            return candidate
            if isinstance(value, list):
                for item in value:
                    candidate = _from_value(item)
                    if candidate:
                        return candidate
            return ""

        return _from_value(payload)

    @staticmethod
    def _is_transient_server_error(message: str) -> bool:
        """Return True when the message indicates a transient upstream failure.

        Recognises Cloudflare 524, generic 5xx, and connectivity-level flakiness
        that should not be treated as a permanent failure.
        """
        normalized = message.lower()
        if "status 5" in normalized or "status 524" in normalized:
            return True
        if any(
            keyword in normalized
            for keyword in (
                "connection refused",
                "connection reset",
                "temporary failure",
                "name resolution",
                "connection closed",
            )
        ):
            return True
        return False

    async def get_model_versions(self, model_id: str) -> Optional[Dict[str, Any]]:
        """Get all versions of a model with local availability info"""
        try:
            success, result = await self._make_request(
                "GET",
                f"{self.base_url}/models/{model_id}",
                use_auth=True,
            )
            if success and isinstance(result, dict):
                # Also return model type along with versions
                return {
                    "modelVersions": result.get("modelVersions", []),
                    "type": result.get("type", ""),
                    "name": result.get("name", ""),
                }
            message = self._extract_error_message(result)
            if message and (
                "not found" in message.lower()
                or message.lower().startswith("no model with id ")
            ):
                raise ResourceNotFoundError(
                    f"Civitai model {model_id} was not found. Check the original "
                    "Civitai link: use the model ID from /models/<id>, not a "
                    "version ID from ?modelVersionId=<id> or "
                    "/api/download/models/<id>. If the model ID is correct, "
                    "the model may have been removed or made inaccessible. "
                    "If the page opens only when logged in, check the Civitai "
                    "API key in LoRA Manager settings."
                )
            if is_expected_offline_error(message):
                logger.info("Civitai request skipped: %s", OFFLINE_FRIENDLY_MESSAGE)
                return None
            if message:
                if self._is_transient_server_error(message):
                    logger.info(
                        "Transient server error for model %s: %s",
                        model_id,
                        message,
                    )
                    return None
                raise RuntimeError(message)
            return None
        except RateLimitError:
            raise
        except ResourceNotFoundError as exc:
            logger.info("Civitai model lookup failed: %s", exc)
            raise
        except Exception as e:
            logger.error("Error fetching model versions: %s", e, exc_info=True)
            raise

    async def get_model_versions_bulk(
        self, model_ids: Sequence[int]
    ) -> Optional[Dict[int, Dict[str, Any]]]:
        """Fetch model metadata for multiple ids using the batch API."""

        deduped: Dict[int, None] = {}
        for raw_id in model_ids:
            try:
                normalized = int(raw_id)
            except (TypeError, ValueError):
                continue
            deduped.setdefault(normalized, None)

        normalized_ids = [str(model_id) for model_id in deduped.keys()]
        if not normalized_ids:
            return {}

        try:
            query = ",".join(normalized_ids)
            success, result = await self._make_request(
                "GET",
                f"{self.base_url}/models",
                use_auth=True,
                params={"ids": query, "nsfw": "true"},
            )
            if not success:
                return None

            items = result.get("items") if isinstance(result, dict) else None
            if not isinstance(items, list):
                return {}

            payload: Dict[int, Dict[str, Any]] = {}
            for item in items:
                if not isinstance(item, dict):
                    continue
                model_id = item.get("id")
                try:
                    normalized_id = int(cast(Any, model_id))
                except (TypeError, ValueError):
                    continue
                payload[normalized_id] = {
                    "modelVersions": item.get("modelVersions", []),
                    "type": item.get("type", ""),
                    "name": item.get("name", ""),
                    "allowNoCredit": item.get("allowNoCredit"),
                    "allowCommercialUse": item.get("allowCommercialUse"),
                    "allowDerivatives": item.get("allowDerivatives"),
                    "allowDifferentLicense": item.get("allowDifferentLicense"),
                }
            return payload
        except RateLimitError:
            raise
        except Exception as exc:
            logger.error(f"Error fetching model versions in bulk: {exc}")
            return None

    async def get_model_prices(
        self, model_id: int
    ) -> Optional[Dict[int, Dict[str, Any]]]:
        """Fetch per-version buzz prices for one model from its public page.

        CivitAI's public REST API deliberately omits prices, but the model page
        embeds the site's own ``model.getById`` result (including
        ``paidAccess.terms``) in its server-rendered payload. One request covers
        every version of the model. Returns ``{version_id: price fields}``, an
        empty dict when the page loads but lists no gated version, or None when
        the page could not be read or understood — callers keep any stored price.

        Several hosts are tried in order, because the hosts are not equivalent:

        * ``civitai.red`` serves mature model pages that ``civitai.com`` hides from
          anonymous visitors, but it is behind a Cloudflare challenge that refuses
          non-browser clients outright (403 for any User-Agent).
        * ``civitai.com`` / ``civitai.green`` answer normally for anonymously
          visible models, and 404 for the mature ones.

        So the user's ``civitai_host`` preference is a starting point, not the only
        option. Mature models whose page cannot be read from any host stay
        priceless — see the known limitation in
        ``docs/plans/paid-model-price-tracking.md``.

        This is a public anonymous page fetch: no API key and no internal
        endpoint, so a failure here must never fail the update check itself.
        """

        try:
            normalized_id = int(model_id)
        except (TypeError, ValueError):
            return None

        candidates = self._page_host_candidates()
        failures: List[str] = []

        for host in candidates:
            url = build_civitai_model_page_url(normalized_id, host=host)
            if not url:
                continue

            try:
                success, result = await self._make_request(
                    "GET",
                    url,
                    use_auth=False,
                    custom_headers={"Accept": "text/html"},
                )
            except RateLimitError:
                # The shared rate-limit gate already recorded it; skip this model.
                raise
            except Exception as exc:  # pragma: no cover - defensive
                failures.append(f"{host}: {exc}")
                continue

            if not success or not isinstance(result, str):
                message = result if isinstance(result, str) else type(result).__name__
                failures.append(f"{host}: {message}")
                if isinstance(result, str) and _is_host_level_refusal(result):
                    # A refusal like Cloudflare's "Access forbidden" applies to the
                    # host, not to this model, so stop paying for it for a while.
                    self._block_page_host(host)
                continue

            prices = parse_model_page_prices(result)
            if prices is None:
                failures.append(f"{host}: no usable price payload")
                continue

            self._remember_page_host(host)
            return prices

        logger.warning(
            "No price source for model %s; tried %s. Mature models are only served "
            "by civitai.red, which challenges non-browser clients.",
            model_id,
            "; ".join(failures) or "no candidate hosts",
        )
        return None

    def _page_host_candidates(self) -> List[str]:
        """Ordered hosts to try: the last one that worked, then the preference."""

        preferred = self._page_host()
        ordered = list(civitai_page_host_candidates(preferred))
        if self._page_host_preference and self._page_host_preference in ordered:
            ordered.remove(self._page_host_preference)
            ordered.insert(0, self._page_host_preference)

        now = time.time()
        usable = [
            host
            for host in ordered
            if now - self._page_host_blocked.get(host, 0.0) >= _PAGE_HOST_BLOCK_TTL
        ]
        # Never return an empty list: a blocked host is still better than no attempt
        # once the preference and the memo disagree.
        return usable or ordered

    def _remember_page_host(self, host: str) -> None:
        if self._page_host_preference != host:
            logger.info("CivitAI model pages are being read from %s", host)
        self._page_host_preference = host
        self._page_host_blocked.pop(host, None)

    def _block_page_host(self, host: str) -> None:
        if host in self._page_host_blocked:
            return
        # Log once per host per TTL: the failure is host-wide, so repeating it for
        # every mature model in the library would be pure noise.
        logger.warning(
            "CivitAI model pages on %s refused the request (likely a Cloudflare "
            "challenge); skipping that host for %d minutes",
            host,
            _PAGE_HOST_BLOCK_TTL // 60,
        )
        self._page_host_blocked[host] = time.time()
        if self._page_host_preference == host:
            self._page_host_preference = None

    def _page_host(self) -> Optional[str]:
        """Resolve the page host from the ``civitai_host`` setting."""

        try:
            from .settings_manager import get_settings_manager

            settings = get_settings_manager()
            return settings.get("civitai_host") if settings else None
        except Exception:
            return None

    async def get_model_version(
        self, model_id: int | None = None, version_id: int | None = None
    ) -> Optional[Dict[str, Any]]:
        """Get specific model version with additional metadata."""
        try:
            if model_id is None and version_id is not None:
                return await self._get_version_by_id_only(version_id)

            if model_id is not None:
                return await self._get_version_with_model_id(model_id, version_id)

            logger.error("Either model_id or version_id must be provided")
            return None

        except RateLimitError:
            raise
        except Exception as e:
            logger.error(f"Error fetching model version: {e}")
            return None

    async def _get_version_by_id_only(self, version_id: int) -> Optional[Dict[str, Any]]:
        version = await self._fetch_version_by_id(version_id)
        if version is None:
            return None

        model_id = version.get("modelId")
        if not model_id:
            logger.error(f"No modelId found in version {version_id}")
            return None

        model_data = await self._fetch_model_data(model_id)
        if model_data:
            await self._enrich_version_with_model_and_images(version, model_data)

        self._remove_comfy_metadata(version)
        return version

    async def _get_version_with_model_id(
        self, model_id: int, version_id: Optional[int]
    ) -> Optional[Dict[str, Any]]:
        model_data = await self._fetch_model_data(model_id)
        if not model_data:
            return None

        target_version = self._select_target_version(model_data, model_id, version_id)

        # If modelVersions is empty (e.g. CivitAI cache lag for newly published
        # models) but a specific version_id is known, fall back to fetching the
        # version directly via the individual model-versions endpoint, then
        # enrich it with the model-level data we already have.
        if target_version is None and version_id is not None:
            logger.info(
                "modelVersions empty for model %s; falling back to direct "
                "version lookup for %s",
                model_id,
                version_id,
            )
            version = await self._fetch_version_by_id(version_id)
            if version:
                await self._enrich_version_with_model_and_images(version, model_data)
                self._remove_comfy_metadata(version)
                return version
            return None

        if target_version is None:
            return None

        target_version_id = target_version.get("id")
        version = (
            await self._fetch_version_by_id(target_version_id)
            if target_version_id
            else None
        )

        if version is None:
            model_hash = self._extract_primary_model_hash(target_version)
            if model_hash:
                version = await self._fetch_version_by_hash(model_hash)
            else:
                logger.warning(
                    f"No primary model hash found for model {model_id} version {target_version_id}"
                )

        if version is None:
            version = self._build_version_from_model_data(
                target_version, model_id, model_data
            )

        await self._enrich_version_with_model_and_images(version, model_data)
        self._remove_comfy_metadata(version)
        return version

    async def _fetch_model_data(self, model_id: int) -> Optional[Dict[str, Any]]:
        success, data = await self._make_request(
            "GET",
            f"{self.base_url}/models/{model_id}",
            use_auth=True,
        )
        if success and isinstance(data, dict):
            return data
        if is_expected_offline_error(data):
            return None
        logger.warning(f"Failed to fetch model data for model {model_id}")
        return None

    async def _fetch_version_by_id(self, version_id: Optional[int]) -> Optional[Dict[str, Any]]:
        if version_id is None:
            return None

        success, version = await self._make_request(
            "GET",
            f"{self.base_url}/model-versions/{version_id}",
            use_auth=True,
        )
        if success and isinstance(version, dict):
            return version
        if is_expected_offline_error(version):
            return None

        logger.warning(f"Failed to fetch version by id {version_id}")
        return None

    async def get_version_file_mini(
        self, version_id: int, file_id: int
    ) -> Optional[Dict[str, Any]]:
        """Fetch raw stored file info via the model-versions/mini endpoint.

        The public REST API rewrites ``files[].name`` to
        ``"{model}_{version}"`` for non-LoRA model types, so every
        precision variant of a multi-file version shares one name (#1100).
        The mini endpoint returns the raw ``ModelFile.name`` in
        ``fileName``. ``file_id`` is mandatory: without it mini picks a
        file via its own primary-file logic, which can disagree with the
        REST ``primary`` flag.

        Returns the mini payload dict on success, None on any failure.
        """
        try:
            success, data = await self._make_request(
                "GET",
                f"{self.base_url}/model-versions/mini/{version_id}",
                params={"modelFileId": file_id},
                use_auth=True,
            )
            if success and isinstance(data, dict):
                return data
            if is_expected_offline_error(data):
                return None
            logger.debug(
                "Mini endpoint lookup failed for version %s file %s: %s",
                version_id,
                file_id,
                data,
            )
            return None
        except RateLimitError:
            raise
        except Exception as exc:
            logger.debug(
                "Error fetching mini info for version %s file %s: %s",
                version_id,
                file_id,
                exc,
            )
            return None

    async def _fetch_version_by_hash(self, model_hash: Optional[str]) -> Optional[Dict[str, Any]]:
        if not model_hash:
            return None
        if is_empty_placeholder_hash(model_hash):
            return None

        success, version = await self._make_request(
            "GET",
            f"{self.base_url}/model-versions/by-hash/{model_hash}",
            use_auth=True,
        )
        if success and isinstance(version, dict):
            return version
        if is_expected_offline_error(version):
            return None

        logger.warning(f"Failed to fetch version by hash {model_hash}")
        return None

    def _select_target_version(
        self, model_data: Dict[str, Any], model_id: int, version_id: Optional[int]
    ) -> Optional[Dict[str, Any]]:
        model_versions = model_data.get("modelVersions", [])
        if not model_versions:
            logger.warning(f"No model versions found for model {model_id}")
            return None

        if version_id is not None:
            target_version = next(
                (item for item in model_versions if item.get("id") == version_id), None
            )
            if target_version is None:
                logger.warning(
                    f"Version {version_id} not found for model {model_id}, defaulting to first version"
                )
                return model_versions[0]
            return target_version

        return model_versions[0]

    def _extract_primary_model_hash(self, version_entry: Dict[str, Any]) -> Optional[str]:
        # Prefer the generic "Model" file (most reliable version identity);
        # fall back to any other weights-type primary.
        for file_info in version_entry.get("files", []):
            if file_info.get("type") == "Model" and file_info.get("primary"):
                model_hash = (file_info.get("hashes", {}) or {}).get("SHA256")
                if model_hash:
                    return model_hash
        for file_info in version_entry.get("files", []):
            if file_info.get("type") in MODEL_WEIGHT_FILE_TYPES and file_info.get("primary"):
                model_hash = (file_info.get("hashes", {}) or {}).get("SHA256")
                if model_hash:
                    return model_hash
        return None

    def _build_version_from_model_data(
        self, version_entry: Dict[str, Any], model_id: int, model_data: Dict[str, Any]
    ) -> Dict[str, Any]:
        version = copy.deepcopy(version_entry)
        version.pop("index", None)
        version["modelId"] = model_id
        version["model"] = {
            "name": model_data.get("name"),
            "type": model_data.get("type"),
            "nsfw": model_data.get("nsfw"),
            "poi": model_data.get("poi"),
        }
        return version

    def _enrich_version_with_model_data(
        self, version: Dict[str, Any], model_data: Dict[str, Any]
    ) -> None:
        model_info = version.get("model")
        if not isinstance(model_info, dict):
            model_info = {}
            version["model"] = model_info

        model_info["description"] = model_data.get("description")
        model_info["tags"] = model_data.get("tags", [])
        version["creator"] = model_data.get("creator")

        license_payload = resolve_license_payload(model_data)
        for field, value in license_payload.items():
            model_info[field] = value

    @staticmethod
    def _image_id_from_entry(entry: Dict[str, Any]) -> Optional[int]:
        raw_image_id = entry.get("id")
        try:
            if raw_image_id is not None:
                return int(cast(Any, raw_image_id))
        except (TypeError, ValueError):
            pass

        url = entry.get("url")
        if isinstance(url, str):
            filename = url.rsplit("/", 1)[-1]
            image_id_match = re.match(r"^(\d+)(?:\.|$)", filename)
            if image_id_match:
                return int(image_id_match.group(1))
        return None

    def _append_missing_version_images(
        self, version: Dict[str, Any], model_data: Dict[str, Any]
    ) -> List[Tuple[Dict[str, Any], int]]:
        """Append model-endpoint gallery images missing from the version payload.

        The model-versions endpoint only returns the first 10 showcase images,
        while the models endpoint returns up to 20 per version without meta.
        Missing entries are appended in order; those carrying an image ID are
        returned so the caller can fetch their metadata in bulk.
        """
        model_versions = model_data.get("modelVersions")
        if not isinstance(model_versions, list):
            return []

        version_id = version.get("id")
        if version_id is None:
            return []

        target_version = next(
            (
                item
                for item in model_versions
                if isinstance(item, dict) and item.get("id") == version_id
            ),
            None,
        )
        if target_version is None:
            return []

        target_entries = target_version.get("images")
        if not isinstance(target_entries, list):
            return []

        # Image entries provided from the version endpoint already contain metadata
        rich_entries = version.get("images")
        rich_entries = rich_entries if isinstance(rich_entries, list) else []
        existing_hashes = {
            entry.get("hash")
            for entry in rich_entries
            if isinstance(entry, dict) and isinstance(entry.get("hash"), str)
        }

        if len(target_entries) > len(existing_hashes):
            logger.debug(
                "Civitai model-data image list has %d entries but the version endpoint provided %d for version %s",
                len(target_entries),
                len(existing_hashes),
                version_id,
            )

        pending: List[Tuple[Dict[str, Any], int]] = []
        for entry in target_entries:
            if not isinstance(entry, dict):
                continue

            # Skip images that are already present in the version endpoint's image list
            image_hash = entry.get("hash")
            if isinstance(image_hash, str) and image_hash in existing_hashes:
                continue

            enriched_entry = copy.deepcopy(entry)
            if isinstance(image_hash, str):
                existing_hashes.add(image_hash)

            image_id = self._image_id_from_entry(entry)
            if image_id is not None:
                pending.append((enriched_entry, image_id))
            rich_entries.append(enriched_entry)

        version["images"] = rich_entries
        return pending

    async def _apply_image_metadata(
        self, pending: Sequence[Tuple[Dict[str, Any], int]]
    ) -> None:
        if not pending:
            return

        image_ids = list(dict.fromkeys(image_id for _, image_id in pending))
        image_info_by_id = await self.get_images_info(image_ids)
        for enriched_entry, image_id in pending:
            image_info = image_info_by_id.get(image_id)
            if not isinstance(image_info, dict):
                continue

            for key in (
                "metadata",
                "availability",
                "hasMeta",
                "hasPositivePrompt",
                "onSite",
                "remixOfId",
            ):
                if key in image_info:
                    enriched_entry[key] = copy.deepcopy(image_info[key])

            meta_wrapper = image_info.get("meta")
            if isinstance(meta_wrapper, dict):
                # Nested ["meta"]["meta"] unlike the version endpoint response.
                generation_meta = meta_wrapper.get("meta")
                if isinstance(generation_meta, dict):
                    enriched_entry["meta"] = copy.deepcopy(generation_meta)
                else:
                    enriched_entry["meta"] = copy.deepcopy(meta_wrapper)

    async def _enrich_version_with_model_and_images(
        self, version: Dict[str, Any], model_data: Dict[str, Any]
    ) -> None:
        self._enrich_version_with_model_data(version, model_data)
        pending = self._append_missing_version_images(version, model_data)
        await self._apply_image_metadata(pending)

    async def get_model_version_info(
        self, version_id: str
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Fetch model version metadata from Civitai

        Args:
            version_id: The Civitai model version ID

        Returns:
            Tuple[Optional[Dict], Optional[str]]: A tuple containing:
                - The model version data or None if not found
                - An error message if there was an error, or None on success
        """
        # In-memory cache avoids redundant API calls within the same
        # import/scan flow (e.g. _resolve_base_model_from_checkpoint
        # followed by _resolve_and_populate_checkpoint with the same id).
        if version_id in self._version_info_cache:
            logger.debug("Cache hit for model version info: %s", version_id)
            self._version_info_cache.move_to_end(version_id)  # LRU bump
            return self._version_info_cache[version_id]

        try:
            url = f"{self.base_url}/model-versions/{version_id}"

            logger.debug("Resolving Civitai model version info: %s", url)
            success, result = await self._make_request("GET", url, use_auth=True)

            if success and isinstance(result, dict):
                logger.debug("Successfully fetched model version info for: %s", version_id)
                self._remove_comfy_metadata(result)
                self._version_info_cache[version_id] = (result, None)
                self._version_info_cache.move_to_end(version_id)
                # Evict oldest entry when over capacity
                if len(self._version_info_cache) > self._MAX_CACHE_ENTRIES:
                    self._version_info_cache.popitem(last=False)
                return result, None

            # Handle specific error cases
            if is_expected_offline_error(result):
                return None, OFFLINE_FRIENDLY_MESSAGE
            if "not found" in str(result):
                error_msg = f"Model not found"
                logger.warning(f"Model version not found: {version_id} - {error_msg}")
                return None, error_msg

            # Other error cases
            logger.error(f"Failed to fetch model info for {version_id}: {result}")
            return None, str(result)
        except RateLimitError:
            raise
        except Exception as e:
            error_msg = f"Error fetching model version info: {e}"
            logger.error(error_msg)
            return None, error_msg

    async def get_images_info(
        self, image_ids: Sequence[int | str]
    ) -> Dict[int, Dict[str, Any]]:
        """Fetch image metadata in batches of up to 100 Civitai image IDs."""
        normalized_ids: Dict[int, None] = {}
        for raw_id in image_ids:
            try:
                image_id = int(raw_id)
            except (TypeError, ValueError):
                continue
            if image_id > 0:
                normalized_ids.setdefault(image_id, None)

        if not normalized_ids:
            return {}

        image_info_by_id: Dict[int, Dict[str, Any]] = {}
        ids = list(normalized_ids)
        for start in range(0, len(ids), 100):
            batch = ids[start : start + 100]
            success, result = await self._make_request(
                "GET",
                f"{self.base_url}/images",
                use_auth=True,
                params={
                    "ids": ",".join(str(image_id) for image_id in batch),
                    "nsfw": "X",
                    "withMeta": "true",
                    "limit": 100,
                },
            )

            if not success:
                logger.warning(
                    "Failed to fetch metadata for Civitai image batch starting at ID %s: %s",
                    batch[0],
                    result,
                )
                continue

            items = result.get("items") if isinstance(result, dict) else None
            if not isinstance(items, list):
                continue

            for item in items:
                if not isinstance(item, dict):
                    continue
                item_id = item.get("id")
                try:
                    normalized_item_id = int(cast(Any, item_id))
                except (TypeError, ValueError):
                    continue
                image_info_by_id[normalized_item_id] = item

        return image_info_by_id

    async def get_image_info(
        self, image_id: str, source_url: str | None = None
    ) -> Optional[Dict[str, Any]]:
        """Fetch image information from Civitai API

        Args:
            image_id: The Civitai image ID
            source_url: Original image page URL. Accepted for caller compatibility;
                API requests always target ``civitai.red``.

        Returns:
            Optional[Dict]: The image data or None if not found
        """
        try:
            requested_id = int(image_id)
            url = self._build_image_info_url(image_id)
            success, result = await self._make_request("GET", url, use_auth=True)

            if not success:
                if is_expected_offline_error(result):
                    return None
                if self._is_transient_server_error(str(result)):
                    logger.info(
                        "Transient server error fetching image info for ID %s: %s",
                        image_id,
                        result,
                    )
                    return None
                logger.error(
                    "Failed to fetch image info for ID %s from civitai.red: %s",
                    image_id,
                    result,
                )
                return None

            if isinstance(result, dict) and "items" in result and isinstance(result["items"], list):
                items = result["items"]

                for item in items:
                    if isinstance(item, dict) and item.get("id") == requested_id:
                        logger.debug(
                            "Successfully fetched image info for ID %s from civitai.red",
                            image_id,
                        )
                        return item

                returned_ids = [
                    item.get("id")
                    for item in items
                    if isinstance(item, dict) and "id" in item
                ]

                logger.warning(
                    "CivitAI API returned no matching image for requested ID %s from civitai.red. Returned %d item(s) with IDs: %s. This may indicate the image was deleted, hidden, or there is a database lag.",
                    image_id,
                    len(items),
                    returned_ids,
                )
                return None

            logger.warning("No image found with ID: %s", image_id)
            return None
        except RateLimitError:
            raise
        except ValueError as e:
            error_msg = f"Invalid image ID format: {image_id}"
            logger.error(error_msg)
            return None
        except Exception as e:
            error_msg = f"Error fetching image info: {e}"
            logger.error(error_msg)
            return None

    async def get_model_versions_by_hashes(
        self, hashes: List[str]
    ) -> Optional[List[Dict[str, Any]]]:
        """Fetch full version details for up to 100 SHA256 hashes via the batch endpoint.

        Uses POST /api/v1/model-versions/by-hash which returns full version
        details including ``usageControl`` and ``earlyAccessEndsAt`` that are
        not available from the model-level API.

        Args:
            hashes: List of SHA256 hashes (max 100 per batch; auto-split).

        Returns:
            List of version dicts or None on failure.
        """
        versions, _complete = await self.get_model_versions_by_hashes_ex(hashes)
        if not versions:
            return None if hashes else []
        return versions

    async def get_model_versions_by_hashes_ex(
        self, hashes: List[str]
    ) -> Tuple[List[Dict[str, Any]], bool]:
        """Batch by-hash lookup that also reports whether every request landed.

        ``complete`` is ``False`` when any batch request failed, so callers
        cannot treat a missing hash as a confirmed miss (the request may simply
        not have been answered). ``RateLimitError`` still propagates.
        """
        if not hashes:
            return [], True

        BATCH_SIZE = 100
        all_versions: List[Dict[str, Any]] = []
        complete = True

        for start in range(0, len(hashes), BATCH_SIZE):
            batch = hashes[start : start + BATCH_SIZE]
            try:
                success, result = await self._make_request(
                    "POST",
                    f"{self.base_url}/model-versions/by-hash",
                    use_auth=True,
                    json=batch,
                )
                if not success:
                    complete = False
                    logger.warning(
                        "Batch by-hash request failed for %d hashes: %s",
                        len(batch),
                        result,
                    )
                    continue

                if isinstance(result, list):
                    all_versions.extend(cast(Any, result))
                else:
                    complete = False
                    logger.debug(
                        "Unexpected by-hash response type: %s", type(result)
                    )
            except RateLimitError:
                raise
            except Exception as exc:  # pragma: no cover - defensive logging
                complete = False
                logger.error(
                    "Error fetching model versions by hashes: %s", exc
                )

        return all_versions, complete

    async def get_enriched_versions_by_hashes(
        self, hashes: List[str]
    ) -> Tuple[Dict[str, Dict[str, Any]], set[str], bool]:
        """Return enriched CivitAI versions keyed by lowercase SHA256.

        Returns ``(versions, resolved_hashes, complete)``. ``resolved_hashes``
        are the hashes the by-hash endpoint returned a version for (even when
        the follow-up model-data call dropped them), so callers can tell a
        confirmed miss from a failed request. ``complete`` is ``False`` when a
        batch request failed and misses cannot be trusted.
        """
        wanted = {
            value.lower()
            for value in hashes
            if isinstance(value, str)
            and len(value) == 64
            and all(char in "0123456789abcdefABCDEF" for char in value)
            and not is_empty_placeholder_hash(value)
        }
        if not wanted:
            return {}, set(), True

        versions, complete = await self.get_model_versions_by_hashes_ex(
            sorted(wanted)
        )
        if not versions:
            return {}, set(), complete

        by_hash: Dict[str, Dict[str, Any]] = {}
        for version in versions:
            if not isinstance(version, dict):
                continue
            for file_info in version.get("files") or []:
                if not isinstance(file_info, dict):
                    continue
                hashes_payload = file_info.get("hashes")
                if not isinstance(hashes_payload, dict):
                    continue
                sha = hashes_payload.get("SHA256")
                if isinstance(sha, str) and sha.lower() in wanted:
                    by_hash.setdefault(sha.lower(), version)
        resolved = set(by_hash)
        if not by_hash:
            return {}, resolved, complete

        model_id_set: set[int] = set()
        for version in by_hash.values():
            model_id = version.get("modelId")
            if isinstance(model_id, int):
                model_id_set.add(model_id)
        model_ids = sorted(model_id_set)
        models: Dict[int, Dict[str, Any]] = {}
        batch_size = 50
        for start in range(0, len(model_ids), batch_size):
            chunk = model_ids[start : start + batch_size]
            success, result = await self._make_request(
                "GET",
                f"{self.base_url}/models",
                use_auth=True,
                params={"ids": ",".join(str(item) for item in chunk), "nsfw": "true"},
            )
            if not success:
                continue
            items = result.get("items") if isinstance(result, dict) else None
            for item in items or []:
                if isinstance(item, dict) and isinstance(item.get("id"), int):
                    models[item["id"]] = item

        enriched: Dict[str, Dict[str, Any]] = {}
        pending_image_entries: List[Tuple[Dict[str, Any], int]] = []
        for sha, version in by_hash.items():
            model_id = version.get("modelId")
            if not isinstance(model_id, int):
                continue
            model_data = models.get(model_id)
            if model_data is None:
                continue
            self._enrich_version_with_model_data(version, model_data)
            pending_image_entries.extend(
                self._append_missing_version_images(version, model_data)
            )
            enriched[sha] = version

        # Batched across all versions in the response so a 100-hash prefetch
        # window shares /images requests instead of issuing one per version.
        await self._apply_image_metadata(pending_image_entries)
        for version in enriched.values():
            self._remove_comfy_metadata(version)
        return enriched, resolved, complete

    async def get_user_models(
        self, username: str, cursor: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        """Fetch one page (up to 100 models) for a specific Civitai user.

        Returns ``{"items": [...], "nextCursor": <str|None>}`` on success,
        or None on failure. Pass ``cursor`` (from a previous response's
        ``nextCursor``) to fetch subsequent pages.
        """
        if not username:
            return None

        params: Dict[str, Any] = {
            "username": username,
            "nsfw": "true",
            "limit": 100,
            "sort": "Newest",
            "period": "AllTime",
        }
        if cursor:
            params["cursor"] = cursor

        try:
            success, result = await self._make_request(
                "GET",
                f"{self.base_url}/models",
                use_auth=True,
                params=params,
            )

            if not success:
                if is_expected_offline_error(result):
                    logger.info("User model fetch skipped: %s", OFFLINE_FRIENDLY_MESSAGE)
                    return None
                logger.error("Failed to fetch models for %s: %s", username, result)
                return None

            items = result.get("items") if isinstance(result, dict) else None
            if not isinstance(items, list):
                items = []

            for model in items:
                versions = model.get("modelVersions")
                if not isinstance(versions, list):
                    continue
                for version in versions:
                    self._remove_comfy_metadata(version)

            next_cursor: Optional[str] = None
            metadata = result.get("metadata") if isinstance(result, dict) else None
            if isinstance(metadata, dict):
                raw_cursor = metadata.get("nextCursor")
                if raw_cursor is not None:
                    next_cursor = str(raw_cursor)

            return {"items": items, "nextCursor": next_cursor}
        except RateLimitError:
            raise
        except Exception as exc:  # pragma: no cover - defensive logging
            logger.error("Error fetching models for %s: %s", username, exc)
            return None

    async def get_creator_model_count(self, username: str) -> Optional[int]:
        """Best-effort lookup of a creator's published model count.

        Uses the ``/creators`` endpoint (a contains-match query), picking the
        entry whose username matches exactly (case-insensitive). Returns None
        on any failure; never raises. Results (including None) are cached
        for ``_CREATOR_COUNT_CACHE_TTL_SECONDS``.
        """
        if not username:
            return None

        cache_key = username.lower()
        cached = _creator_model_count_cache.get(cache_key)
        if cached is not None:
            cached_at, cached_count = cached
            if time.monotonic() - cached_at < _CREATOR_COUNT_CACHE_TTL_SECONDS:
                return cached_count

        count: Optional[int] = None
        try:
            success, result = await self._make_request(
                "GET",
                f"{self.base_url}/creators",
                use_auth=True,
                params={"query": username, "limit": 10},
            )

            if success and isinstance(result, dict):
                creators = result.get("items")
                if isinstance(creators, list):
                    for creator in creators:
                        if not isinstance(creator, dict):
                            continue
                        creator_name = creator.get("username")
                        if not isinstance(creator_name, str):
                            continue
                        if creator_name.lower() != cache_key:
                            continue
                        model_count = creator.get("modelCount")
                        if isinstance(model_count, (int, float)) and not isinstance(
                            model_count, bool
                        ):
                            count = int(model_count)
                        break
        except Exception as exc:  # best-effort only, never propagate
            logger.debug(
                "Failed to fetch creator model count for %s: %s", username, exc
            )

        _creator_model_count_cache[cache_key] = (time.monotonic(), count)
        return count
