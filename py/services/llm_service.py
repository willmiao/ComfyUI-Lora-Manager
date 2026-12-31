"""Centralized LLM API client with BYOK (bring-your-own-key) provider support.

Reads provider configuration from :class:`SettingsManager` and makes
OpenAI-compatible ``/chat/completions`` calls.  Supports any provider that
implements the OpenAI Chat Completions API surface area (OpenAI, Ollama,
vLLM, LM Studio, etc.).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import time
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

import aiohttp

from ..utils.proxy import create_proxy_connector, get_proxy_for_url
from .errors import LLMNotConfiguredError, LLMRateLimitError, LLMResponseError

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Model catalog sourced from opencode's maintained model registry.
# maps provider_id -> list of model IDs.
# ---------------------------------------------------------------------------
_MODEL_CATALOG_URL = "https://models.dev/api.json"

# In-memory cache: maps provider slug -> list of model ID strings.
_catalog_cache: Optional[Dict[str, List[str]]] = None

# Per-model max output token limits parsed from the catalog.
# ``{provider_id: {model_id: max_output_tokens}}``.
_model_output_limits: Dict[str, Dict[str, int]] = {}

# Monotonic timestamp of the last failed catalog fetch (None = no failure
# yet).  Failed fetches are negatively cached: further calls return the
# empty fallback without hitting the network until the cooldown elapses,
# so users on broken networks don't stall on every settings-modal open.
_catalog_last_failure: Optional[float] = None
_CATALOG_FAILURE_COOLDOWN = 600.0  # seconds

# Serializes catalog fetches so concurrent callers don't duplicate requests.
_catalog_lock = asyncio.Lock()

_CATALOG_TIMEOUT = aiohttp.ClientTimeout(total=30)

# Cloudflare serves brotli when the client advertises it, and brotli is a
# required dependency here — a corrupted br stream can crash the native
# decoder with a Windows access violation (issue #1099).  Request gzip
# instead; zlib decompression is not affected and corrupt gzip data only
# raises ContentEncodingError (an aiohttp.ClientError subclass), which the
# exception handlers below already catch.
_NO_BROTLI_HEADERS = {"Accept-Encoding": "gzip, deflate"}


async def _load_model_catalog() -> Dict[str, List[str]]:
    """Fetch and parse the model catalog.

    Returns ``{provider_id: [model_id, ...]}`` and also populates
    :data:`_model_output_limits` with per-model ``limit.output`` values
    for use by :func:`_get_model_max_output`.

    The JSON at ``_MODEL_CATALOG_URL`` is a dict keyed by provider slug; each
    value has a ``models`` sub-dict keyed by model ID.  The result is cached
    in memory after the first successful fetch.
    Subsequent calls return the cached data immediately.

    Failed fetches are negatively cached: further calls return an empty
    dict without hitting the network until ``_CATALOG_FAILURE_COOLDOWN``
    has elapsed, so a broken network does not stall every settings-modal
    open.  Concurrent callers are serialized behind :data:`_catalog_lock`
    so only one request is ever in flight.
    """
    global _catalog_cache, _model_output_limits, _catalog_last_failure
    if _catalog_cache is not None:
        return _catalog_cache

    async with _catalog_lock:
        # Re-check under the lock: another caller may have fetched (or
        # failed) while we were waiting.
        if _catalog_cache is not None:
            return _catalog_cache
        if (
            _catalog_last_failure is not None
            and time.monotonic() - _catalog_last_failure < _CATALOG_FAILURE_COOLDOWN
        ):
            logger.debug(
                "Skipping model catalog fetch: last attempt failed %.0fs ago",
                time.monotonic() - _catalog_last_failure,
            )
            return {}

        try:
            async with aiohttp.ClientSession(timeout=_CATALOG_TIMEOUT) as session:
                async with session.get(_MODEL_CATALOG_URL, headers=_NO_BROTLI_HEADERS) as resp:
                    if resp.status != 200:
                        logger.warning("Model catalog returned HTTP %s", resp.status)
                        _catalog_last_failure = time.monotonic()
                        return {}
                    data = await resp.json()
        except (aiohttp.ClientError, asyncio.TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as exc:
            logger.warning("Failed to fetch model catalog: %s", exc)
            _catalog_last_failure = time.monotonic()
            return {}

        if not isinstance(data, dict):
            logger.warning("Model catalog is not a dict, got %s", type(data).__name__)
            _catalog_last_failure = time.monotonic()
            return {}

        result: Dict[str, List[str]] = {}
        output_limits: Dict[str, Dict[str, int]] = {}
        for provider_id, provider_info in data.items():
            if not isinstance(provider_info, dict):
                continue
            models_dict = provider_info.get("models")
            if not isinstance(models_dict, dict):
                continue
            model_ids: List[str] = []
            provider_limits: Dict[str, int] = {}
            for mid, model_info in models_dict.items():
                if not isinstance(mid, str):
                    continue
                model_ids.append(mid)
                if isinstance(model_info, dict):
                    limit = model_info.get("limit")
                    if isinstance(limit, dict):
                        output = limit.get("output")
                        if isinstance(output, (int, float)) and output > 0:
                            provider_limits[mid] = int(output)
            if model_ids:
                result[provider_id] = model_ids
            if provider_limits:
                output_limits[provider_id] = provider_limits

        _catalog_cache = result
        _model_output_limits = output_limits
        logger.debug(
            "Loaded model catalog: %d providers, %d total models "
            "(%d providers have output limits)",
            len(result),
            sum(len(m) for m in result.values()),
            len(output_limits),
        )
        return result


def _get_model_max_output(provider: str, model: str) -> Optional[int]:
    """Return the model's max output token limit from the catalog, or ``None``.

    Returns ``None`` when the provider or model is not found in the catalog
    (e.g. local Ollama models, custom models, or user-typed model names).
    Callers should fall back to a safe default.
    """
    return _model_output_limits.get(provider, {}).get(model)


# Short timeout for Ollama's local API
_OLLAMA_API_TIMEOUT = aiohttp.ClientTimeout(total=8)


async def fetch_ollama_models(api_base: str) -> List[str]:
    """Fetch locally available models from a running Ollama instance.

    Uses Ollama's OpenAI-compatible ``GET {api_base}/models`` endpoint.
    Returns an empty list if Ollama is not reachable (not running).
    """
    url = f"{api_base.rstrip('/')}/models"
    try:
        async with aiohttp.ClientSession(timeout=_OLLAMA_API_TIMEOUT) as session:
            async with session.get(url, headers=_NO_BROTLI_HEADERS) as resp:
                if resp.status != 200:
                    logger.debug("Ollama API returned HTTP %s from %s", resp.status, api_base)
                    return []
                data = await resp.json()
    except (aiohttp.ClientError, asyncio.TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        logger.debug("Ollama not reachable at %s: %s", api_base, exc)
        return []

    raw = data.get("data") if isinstance(data, dict) else None
    if not isinstance(raw, list):
        return []

    return [
        str(entry["id"]) for entry in raw
        if isinstance(entry, dict) and isinstance(entry.get("id"), str)
    ]


# User-defined provider profiles may point at an OpenAI-style ``/models``
# endpoint.  The resulting list is only used to suggest model names while the
# user configures a profile; typing any model name stays possible.

# In-memory cache of live model lists, keyed by URL (and a digest of the API
# key when the list needs one).
_live_models_cache: Dict[str, List[str]] = {}

# Monotonic timestamp of the last failed live fetch.  Like the catalog,
# failures for public lists are negatively cached for
# ``_CATALOG_FAILURE_COOLDOWN``.  Keyed lists are not negatively cached: a
# failure may just mean the saved key is wrong or missing.
_live_models_last_failure: Dict[str, float] = {}

# Serializes live-list fetches so concurrent callers don't duplicate requests.
_live_models_lock = asyncio.Lock()

# Shorter than the catalog timeout: the settings UI waits for this request.
_LIVE_MODELS_TIMEOUT = aiohttp.ClientTimeout(total=8)


def _live_list_cache_key(url: str, api_key: str) -> str:
    if not api_key:
        return url
    digest = hashlib.sha256(api_key.encode("utf-8")).hexdigest()[:16]
    return f"{url}#key={digest}"


async def fetch_profile_model_list(url: str, api_key: str = "") -> List[str]:
    """Fetch a profile's OpenAI-style model list; return ``[]`` on failure.

    The URL comes from the user's provider profile.  The API key is sent only
    when *api_key* is non-empty (profiles opt in to that separately).
    Successful lists are cached for the process lifetime and concurrent
    callers share one request.  Failures for public lists enter the same
    negative-cache cooldown as the catalog; a keyed failure is never cached so
    the next key is tried right away.
    """

    if not url or not _is_http_url(url):
        return []

    cache_key = _live_list_cache_key(url, api_key)
    if cache_key in _live_models_cache:
        return list(_live_models_cache[cache_key])

    async with _live_models_lock:
        if cache_key in _live_models_cache:
            return list(_live_models_cache[cache_key])
        if not api_key:
            last_failure = _live_models_last_failure.get(cache_key)
            if (
                last_failure is not None
                and time.monotonic() - last_failure < _CATALOG_FAILURE_COOLDOWN
            ):
                return []

        models = await _fetch_profile_model_list(url, api_key)
        if models:
            _live_models_cache[cache_key] = models
        elif not api_key:
            _live_models_last_failure[cache_key] = time.monotonic()
        return models


async def _fetch_profile_model_list(url: str, api_key: str) -> List[str]:
    headers = dict(_NO_BROTLI_HEADERS)
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    try:
        async with aiohttp.ClientSession(timeout=_LIVE_MODELS_TIMEOUT) as session:
            async with session.get(url, headers=headers) as resp:
                if resp.status != 200:
                    logger.warning("Model list for profile returned HTTP %s", resp.status)
                    return []
                data = await resp.json()
    except (aiohttp.ClientError, asyncio.TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        logger.warning("Failed to fetch profile model list: %s", exc)
        return []

    raw = data.get("data") if isinstance(data, dict) else None
    if not isinstance(raw, list):
        logger.warning("Profile model list has an unexpected format")
        return []

    models: List[str] = []
    seen: set[str] = set()
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        model_id = entry.get("id")
        if isinstance(model_id, str) and model_id and model_id not in seen:
            seen.add(model_id)
            models.append(model_id)
    return models


async def get_provider_model_ids(provider_id: str) -> List[str]:
    """Return the catalog model IDs for the built-in *provider_id*.

    The catalog is loaded on first call and cached thereafter.  If the
    provider is not found an empty list is returned (never raises).
    """

    catalog = await _load_model_catalog()
    return catalog.get(provider_id, [])


async def get_all_provider_models(
    provider_ids: List[str],
) -> Dict[str, List[str]]:
    """Return model lists for a subset of providers in one call.

    Loads the catalog (cached) and returns only the requested providers.
    Handy for embedding lightweight data into the template context.
    """
    catalog = await _load_model_catalog()
    return {
        pid: catalog.get(pid, [])
        for pid in provider_ids
    }


# Provider preset definitions.
# Each entry contains display metadata and defaults for the UI.
# The key is the internal provider id stored in ``llm_provider``.
# Models are NOT listed here — they come from the opencode model catalog at
# runtime (see :func:`get_provider_model_ids`).
PROVIDER_PRESETS: Dict[str, Dict[str, Any]] = {
    "openai": {
        "name": "OpenAI",
        "api_base": "https://api.openai.com/v1",
        "requires_key": True,
    },
    "ollama": {
        "name": "Ollama (local)",
        "api_base": "http://localhost:11434/v1",
        "requires_key": False,
    },
    "deepseek": {
        "name": "DeepSeek",
        "api_base": "https://api.deepseek.com/v1",
        "requires_key": True,
    },
    "groq": {
        "name": "Groq",
        "api_base": "https://api.groq.com/openai/v1",
        "requires_key": True,
    },
    "openrouter": {
        "name": "OpenRouter",
        "api_base": "https://openrouter.ai/api/v1",
        "requires_key": True,
    },
    "google": {
        "name": "Gemini",
        "api_base": "https://generativelanguage.googleapis.com/v1beta/openai",
        "requires_key": True,
    },
    "opencode-go": {
        "name": "OpenCode Go",
        "api_base": "https://opencode.ai/zen/go/v1",
        "requires_key": True,
    },
    "custom": {"name": "Custom", "api_base": "", "requires_key": False},
}

# Legacy lookup derived from PROVIDER_PRESETS for backward compat.
_PROVIDER_DEFAULTS: Dict[str, str] = {
    pid: info["api_base"]
    for pid, info in PROVIDER_PRESETS.items()
    if info.get("api_base")
}


# ---------------------------------------------------------------------------
# User-defined provider profiles
#
# Users can save any OpenAI-compatible endpoint as a named provider preset
# (stored in the ``llm_provider_profiles`` setting).  Profiles are selected
# with the id ``profile:<profile id>`` so their ids never collide with the
# built-in preset ids above.  The core keeps no vendor-specific code for them.
# ---------------------------------------------------------------------------

PROFILE_PROVIDER_PREFIX = "profile:"
_PROFILE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
_TRUSTEDROUTER_LEGACY_API_BASE = "https://api.trustedrouter.com/v1"
_TRUSTEDROUTER_LEGACY_PROFILE: Dict[str, Any] = {
    "id": "trustedrouter",
    "name": "TrustedRouter",
    "api_base": _TRUSTEDROUTER_LEGACY_API_BASE,
    "model_list_url": f"{_TRUSTEDROUTER_LEGACY_API_BASE}/models?output_modalities=text",
    "model_list_auth": False,
}


def _is_http_url(value: Any) -> bool:
    """Return ``True`` for an absolute http(s) URL with a host."""

    if not isinstance(value, str):
        return False
    raw = value.strip()
    if not raw:
        return False
    try:
        parts = urlsplit(raw)
    except ValueError:
        return False
    return parts.scheme.lower() in ("http", "https") and bool(parts.netloc)


def _slugify_profile_id(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    slug = slug[:40].strip("-")
    return slug or "provider"


def normalize_llm_provider_profiles(raw: Any) -> List[Dict[str, Any]]:
    """Validate and normalize the stored provider profile list.

    Invalid entries (no name, non-http base URL) are dropped; unknown fields
    are ignored.  Missing or duplicate ids get a slug derived from the name.
    """

    if not isinstance(raw, list):
        return []

    profiles: List[Dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[:60]
        api_base = str(item.get("api_base") or "").strip().rstrip("/")
        if not name or not _is_http_url(api_base):
            continue

        profile_id = str(item.get("id") or "").strip().lower()
        if not _PROFILE_ID_RE.match(profile_id):
            profile_id = _slugify_profile_id(name)
        candidate = profile_id
        suffix = 2
        while candidate in seen:
            candidate = f"{profile_id[:36]}-{suffix}"
            suffix += 1
        seen.add(candidate)

        model_list_url = str(item.get("model_list_url") or "").strip()
        if not _is_http_url(model_list_url):
            model_list_url = ""

        profiles.append(
            {
                "id": candidate,
                "name": name,
                "api_base": api_base,
                "model_list_url": model_list_url,
                "model_list_auth": bool(item.get("model_list_auth", False)),
            }
        )
    return profiles


def profile_provider_id(profile_id: str) -> str:
    return f"{PROFILE_PROVIDER_PREFIX}{profile_id}"


def is_profile_provider(provider: str) -> bool:
    return isinstance(provider, str) and provider.startswith(PROFILE_PROVIDER_PREFIX)


def profile_id_from_provider(provider: str) -> str:
    return provider[len(PROFILE_PROVIDER_PREFIX):] if is_profile_provider(provider) else ""


def get_provider_profiles(settings: Any) -> List[Dict[str, Any]]:
    getter = getattr(settings, "get", None)
    raw = getter("llm_provider_profiles", []) if callable(getter) else []
    return normalize_llm_provider_profiles(raw)


def get_profile_for_provider(settings: Any, provider: str) -> Optional[Dict[str, Any]]:
    profile_id = profile_id_from_provider(provider)
    if not profile_id:
        return None
    for profile in get_provider_profiles(settings):
        if profile["id"] == profile_id:
            return profile
    return None


def get_provider_presets(settings: Any = None) -> Dict[str, Dict[str, Any]]:
    """Return the built-in presets plus the user-defined profiles.

    The result has the same shape as :data:`PROVIDER_PRESETS`, keyed by the
    value stored in ``llm_provider``.  It is embedded in the settings page for
    the frontend and read by :class:`LLMService` for profile providers.
    """

    presets: Dict[str, Dict[str, Any]] = {
        provider_id: dict(info) for provider_id, info in PROVIDER_PRESETS.items()
    }
    for profile in get_provider_profiles(settings):
        presets[profile_provider_id(profile["id"])] = {
            "name": profile["name"],
            "api_base": profile["api_base"],
            "requires_key": False,
            "model_list_url": profile["model_list_url"],
            "model_list_auth": profile["model_list_auth"],
        }
    return presets


def migrate_legacy_llm_provider_settings(settings: Dict[str, Any]) -> bool:
    """Move the removed hardcoded ``trustedrouter`` preset to a profile.

    Users who saved ``llm_provider: "trustedrouter"`` keep working: an
    equivalent profile is created in ``llm_provider_profiles`` and the
    provider value is rewritten to its ``profile:`` id.  Returns ``True`` when
    *settings* was modified.
    """

    if not isinstance(settings, dict):
        return False
    if settings.get("llm_provider") != "trustedrouter":
        return False

    profiles = normalize_llm_provider_profiles(settings.get("llm_provider_profiles", []))
    if not any(p["id"] == _TRUSTEDROUTER_LEGACY_PROFILE["id"] for p in profiles):
        profiles.append(dict(_TRUSTEDROUTER_LEGACY_PROFILE))
    settings["llm_provider_profiles"] = profiles
    settings["llm_provider"] = profile_provider_id(_TRUSTEDROUTER_LEGACY_PROFILE["id"])
    if not str(settings.get("llm_api_base") or "").strip():
        settings["llm_api_base"] = _TRUSTEDROUTER_LEGACY_API_BASE
    return True

# Request timeout for LLM calls (seconds)
_LLM_TIMEOUT = aiohttp.ClientTimeout(total=120)

# Providers that do NOT implement ``response_format: {"type": "json_schema"}``
# and reject it with HTTP 400.  For these the weaker, widely supported
# ``json_object`` mode is used instead (the prompt already specifies the
# expected JSON shape, and ``_try_salvage_json`` repairs imperfect output).
# DeepSeek answers a json_schema request with
# ``{"error":{"message":"This response_format type is unavailable now"}}``.
# LM Studio and some other local OpenAI-compatible servers reject
# ``json_object`` but accept ``json_schema``, so they are not listed here.
_JSON_OBJECT_ONLY_PROVIDERS = frozenset({"deepseek"})


class LLMService:
    """Centralized LLM API client.

    All LLM-based enrichment features call through this service so
    that BYOK config, retry logic, and error handling live in one place.
    """

    _instance: Optional["LLMService"] = None
    _lock: asyncio.Lock = asyncio.Lock()

    def __init__(self, settings_service) -> None:
        self._settings = settings_service
        self._no_temperature_models: set[tuple[str, str]] = set()

    # ------------------------------------------------------------------
    # Singleton access
    # ------------------------------------------------------------------

    @classmethod
    async def get_instance(cls) -> "LLMService":
        """Return the lazily-initialised global ``LLMService`` instance."""

        if cls._instance is None:
            async with cls._lock:
                if cls._instance is None:
                    from .settings_manager import get_settings_manager

                    cls._instance = cls(get_settings_manager())
                    # Start preloading the model catalog in the background so
                    # the settings UI never blocks on it.  The catalog is
                    # cached after the first fetch (see _load_model_catalog).
                    asyncio.create_task(_load_model_catalog())
        return cls._instance

    @classmethod
    def reset_instance(cls) -> None:
        """Reset the cached singleton — primarily for tests."""

        cls._instance = None

    # ------------------------------------------------------------------
    # Configuration helpers
    # ------------------------------------------------------------------

    def _get_config(self) -> Dict[str, Any]:
        """Read the current LLM configuration from settings."""

        return {
            "provider": self._settings.get("llm_provider", "openai"),
            "api_key": self._settings.get("llm_api_key", ""),
            "api_base": self._settings.get("llm_api_base", ""),
            "model": self._settings.get("llm_model", ""),
        }

    def _profile_for(self, provider: str) -> Optional[Dict[str, Any]]:
        return get_profile_for_provider(self._settings, provider)

    def _provider_requires_key(self, provider: str) -> bool:
        """Return ``False`` when the given provider id does not need an API key."""
        if is_profile_provider(provider):
            return False
        preset = PROVIDER_PRESETS.get(provider, {})
        return bool(preset.get("requires_key", True))

    def is_configured(self) -> bool:
        """Return ``True`` when the LLM provider is minimally configured.

        A provider is considered configured when ``llm_model`` is set,
        an API key is configured for providers that require one (e.g.
        Ollama, ``custom`` and user-defined profiles do not), and an API
        base URL is available from the request, the profile or the preset
        defaults.
        """

        cfg = self._get_config()
        has_model = bool(cfg["model"])
        has_key = bool(cfg["api_key"]) or not self._provider_requires_key(cfg["provider"])
        has_base = bool(self._resolve_api_base(cfg["provider"], cfg["api_base"]))
        return has_model and has_key and has_base

    def _resolve_api_base(self, provider: str, api_base: str) -> str:
        """Resolve the API base URL for the given provider.

        If ``api_base`` is explicitly set (non-empty), it takes priority.
        Otherwise the profile's base URL or the preset default is used.
        """

        if api_base:
            return api_base.rstrip("/")
        profile = self._profile_for(provider)
        if profile:
            return profile["api_base"].rstrip("/")
        return _PROVIDER_DEFAULTS.get(provider, "").rstrip("/")

    def _build_headers(self, api_key: str, provider: str = "") -> Dict[str, str]:
        """Build HTTP headers for the LLM API request."""

        headers = {
            "Content-Type": "application/json",
            **PROVIDER_PRESETS.get(provider, {}).get("headers", {}),
        }
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        return headers

    def _ensure_configured(self) -> Dict[str, Any]:
        """Validate configuration and return it, or raise.

        A provider is considered configured when ``llm_model`` is set,
        an API key is configured for providers that require one, and an API
        base URL is available.
        """

        cfg = self._get_config()
        has_model = bool(cfg["model"])
        needs_key = self._provider_requires_key(cfg["provider"])
        has_key = bool(cfg["api_key"]) or not needs_key
        has_base = bool(self._resolve_api_base(cfg["provider"], cfg["api_base"]))
        if not (has_model and has_key and has_base):
            parts = []
            if not has_model:
                parts.append("No LLM model specified")
            if not has_key and needs_key:
                parts.append("No LLM API key configured")
            if not has_base:
                parts.append(
                    f"No API base URL for provider '{cfg['provider']}'"
                )
            detail = "; ".join(parts) if parts else "LLM provider is not configured"
            raise LLMNotConfiguredError(
                f"{detail}. Configure it in Settings → AI Provider."
            )
        return cfg

    # ------------------------------------------------------------------
    # Core API call
    # ------------------------------------------------------------------

    async def chat_completion(
        self,
        *,
        messages: List[Dict[str, str]],
        model: Optional[str] = None,
        temperature: Optional[float] = 0.3,
        response_format: Optional[Dict[str, Any]] = None,
        max_tokens: Optional[int] = None,
        retry_on_rate_limit: bool = True,
    ) -> Dict[str, Any]:
        """Call the configured LLM provider's ``/chat/completions`` endpoint.

        Args:
            messages: OpenAI-format message list
            model: Override the configured model name
            temperature: Sampling temperature (None to omit it)
            response_format: Optional ``{"type": "json_object"}`` for structured output
            max_tokens: Optional max output tokens
            retry_on_rate_limit: Retry once after a 429 with backoff

        Returns:
            Dict with ``content`` (str), ``usage`` (dict), ``model`` (str)

        Raises:
            LLMNotConfiguredError: Provider not enabled / missing config
            LLMRateLimitError: Rate limited and retry exhausted
            LLMResponseError: Non-200 response or parse failure
        """

        cfg = self._ensure_configured()
        api_base = self._resolve_api_base(cfg["provider"], cfg["api_base"])
        model_name = model or cfg["model"]

        is_ollama = cfg["provider"] == "ollama"

        if is_ollama:
            # Use Ollama's native /api/chat endpoint which does NOT expose
            # a separate reasoning/thinking field (the model's full output
            # lands directly in message.content).  The OpenAI-compatible
            # endpoint splits thinking into the "reasoning" field, making
            # content empty when thinking consumes all available tokens.
            base = api_base.rstrip("/")
            if base.endswith("/v1"):
                base = base[:-3]
            url = f"{base}/api/chat"
        else:
            url = f"{api_base}/chat/completions"

        proxy_url = None if is_ollama else get_proxy_for_url(url)
        request_proxy = (
            proxy_url if proxy_url and not proxy_url.lower().startswith("socks") else None
        )
        payload: Dict[str, Any]
        if is_ollama:
            payload = {
                "model": model_name,
                "messages": messages,
                "stream": False,
                # Suppress separate thinking trace — thinking still happens
                # internally (accuracy preserved) but output goes directly to
                # message.content instead of being split across content +
                # thinking.  Without this the model can exhaust num_predict
                # on thinking alone and leave content empty.
                "think": False,
                "options": {
                    # 8K context is sufficient for metadata enrichment
                    # (prompt ~2-5K, output ~0.2-1K tokens).  The old 32K
                    # value was excessive for this use case and increased
                    # Ollama VRAM usage unnecessarily.
                    "num_ctx": 8192,
                },
            }
            if temperature is not None:
                payload["options"]["temperature"] = temperature
            if response_format is not None:
                payload["format"] = "json"
            if max_tokens is not None:
                payload["options"]["num_predict"] = max_tokens
        else:
            model_key = (api_base, model_name)
            payload = {
                "model": model_name,
                "messages": messages,
            }
            if temperature is not None and model_key not in self._no_temperature_models:
                payload["temperature"] = temperature
            if response_format is not None:
                payload["response_format"] = response_format
            if max_tokens is not None:
                payload["max_tokens"] = max_tokens

        if is_ollama:
            logger.info(
                "Ollama request: model=%s num_ctx=%s num_predict=%s format=%s think=%s",
                payload.get("model"),
                payload.get("options", {}).get("num_ctx"),
                payload.get("options", {}).get("num_predict"),
                payload.get("format", "none"),
                payload.get("think"),
            )

        headers = self._build_headers(cfg["api_key"], cfg["provider"])

        attempt = 0
        max_attempts = 2 if retry_on_rate_limit else 1
        temperature_retried = False
        while attempt < max_attempts:
            attempt += 1
            try:
                connector = create_proxy_connector(proxy_url) if proxy_url else None
            except ValueError as exc:
                raise LLMResponseError(str(exc)) from exc
            try:
                async with aiohttp.ClientSession(
                    connector=connector,
                    timeout=_LLM_TIMEOUT,
                    trust_env=False,
                ) as session:
                    async with session.post(
                        url, json=payload, headers=headers, proxy=request_proxy
                    ) as resp:
                        if resp.status == 429:
                            if attempt < max_attempts:
                                retry_after = float(
                                    resp.headers.get("Retry-After", "5")
                                )
                                logger.warning(
                                    "LLM rate limited, retrying after %.1fs",
                                    retry_after,
                                )
                                await asyncio.sleep(retry_after)
                                continue
                            raise LLMRateLimitError(
                                f"LLM provider rate limited (HTTP 429)",
                                provider=cfg["provider"],
                            )

                        if resp.status != 200:
                            body = await resp.text()
                            if (
                                resp.status == 400
                                and not is_ollama
                                and not temperature_retried
                                and "temperature" in payload
                                and "temperature" in body.lower()
                            ):
                                temperature_retried = True
                                payload = {
                                    k: v
                                    for k, v in payload.items()
                                    if k != "temperature"
                                }
                                attempt -= 1
                                logger.info(
                                    "Provider rejected temperature for %s; retrying without it. Error: %s",
                                    model_name,
                                    body[:300],
                                )
                                continue
                            raise LLMResponseError(
                                f"LLM API returned HTTP {resp.status}: "
                                f"{body[:500]}"
                            )

                        data = await resp.json()
                        if temperature_retried:
                            # Only remember the preference once omitting the
                            # parameter has actually produced a valid response.
                            self._no_temperature_models.add((api_base, model_name))

            except aiohttp.ClientError as exc:
                raise LLMResponseError(f"Network error calling LLM API: {exc}") from exc

            # Parse response
            try:
                if is_ollama:
                    content = (data.get("message") or {}).get("content") or ""
                    usage = {"completion_tokens": data.get("eval_count", 0)}
                    finish_reason = data.get("done_reason", "")
                    if not content:
                        logger.warning(
                            "LLM returned empty content. Provider=ollama, "
                            "done_reason=%s, eval_count=%s",
                            finish_reason,
                            data.get("eval_count", 0),
                        )
                else:
                    content = data["choices"][0]["message"].get("content") or ""
                    usage = data.get("usage", {})
                    if not content:
                        logger.warning(
                            "LLM returned empty content. Full response truncated: %s",
                            json.dumps(data, ensure_ascii=False)[:1000],
                        )
                return {
                    "content": content,
                    "usage": usage,
                    "model": data.get("model", model_name),
                }
            except (KeyError, IndexError) as exc:
                raise LLMResponseError(
                    f"Unexpected LLM response structure: {json.dumps(data)[:500]}"
                ) from exc

        # Should not reach here, but satisfy type checker
        raise LLMRateLimitError("Rate limit retry exhausted", provider=cfg["provider"])

    # ------------------------------------------------------------------
    # Structured output convenience
    # ------------------------------------------------------------------

    async def chat_completion_json(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: Optional[str] = None,
        temperature: Optional[float] = 0.3,
        max_tokens: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Call the LLM with ``response_format=json_object`` and return parsed JSON.

        ``max_tokens`` is resolved in this order:
        1. Explicit caller-supplied ``max_tokens``
        2. Per-model ``limit.output`` from the model catalog
        3. A safe default of 4096 (sufficient for metadata enrichment)

        If the response content is empty or not valid JSON, attempts
        :func:`_try_salvage_json` before raising.

        Args:
            system_prompt: System-level instructions
            user_prompt: User-level query
            model: Override the configured model name
            temperature: Sampling temperature (None to omit it)
            max_tokens: Optional max output tokens

        Returns:
            Parsed JSON dict from the LLM response

        Raises:
            LLMNotConfiguredError: Provider not configured
            LLMRateLimitError: Rate limited
            LLMResponseError: Empty response or JSON parse failure
        """

        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        # Resolve max_tokens: caller override → catalog lookup → safe default
        if max_tokens is None:
            cfg = self._get_config()
            effective_max = _get_model_max_output(cfg["provider"], cfg["model"])
        else:
            effective_max = max_tokens
        if effective_max is None:
            effective_max = 4096

        # Structured-output format.  ``json_schema`` is preferred because LM
        # Studio and other local OpenAI-compatible servers reject
        # ``json_object`` but accept ``json_schema``; ``{"type": "object"}``
        # accepts any JSON object without constraining specific fields, so the
        # two modes are functionally equivalent here.  Providers known to
        # reject json_schema (see _JSON_OBJECT_ONLY_PROVIDERS) get
        # ``json_object`` instead.
        schema_format: Dict[str, Any] = {
            "type": "json_schema",
            "json_schema": {
                "name": "metadata",
                "schema": {"type": "object"},
            },
        }
        json_object_format: Dict[str, Any] = {"type": "json_object"}

        if self._get_config()["provider"] in _JSON_OBJECT_ONLY_PROVIDERS:
            format_chain: List[Optional[Dict[str, Any]]] = [
                json_object_format,
                None,
            ]
        else:
            format_chain = [schema_format, json_object_format, None]

        result: Optional[Dict[str, Any]] = None
        for index, fmt in enumerate(format_chain):
            try:
                result = await self.chat_completion(
                    messages=messages,
                    model=model,
                    temperature=temperature,
                    response_format=fmt,
                    max_tokens=effective_max,
                )
                break
            except LLMResponseError as e:
                message = str(e).lower()
                if index + 1 >= len(format_chain):
                    raise
                # Only downgrade when the failure is about ``response_format``.
                # Everything else (auth, unknown model, rate limits) must
                # surface unchanged.  Matching on the bare parameter name also
                # covers variants such as DeepSeek's "This response_format
                # type is unavailable now" without swallowing unrelated 400s.
                if "response_format" not in message:
                    raise
                logger.info(
                    "Provider rejected response_format=%s, retrying with %s. "
                    "Error: %s",
                    (fmt or {}).get("type", "none"),
                    (format_chain[index + 1] or {}).get("type", "none"),
                    e,
                )

        assert result is not None  # non-empty chain always sets or raises

        content = result.get("content", "") or ""
        if not content:
            raise LLMResponseError(
                "LLM returned empty content. "
                f"Raw response: {json.dumps(result)[:500]}"
            )

        try:
            parsed = json.loads(content)
            logger.debug(
                "LLM raw content: %s",
                json.dumps(parsed, ensure_ascii=False)[:2000],
            )
            return parsed
        except (json.JSONDecodeError, TypeError) as exc:
            logger.info(
                "LLM raw response (first 800 chars): %s",
                content[:800],
            )

        # Last resort: attempt to salvage partial/truncated JSON
        salvaged = _try_salvage_json(content)
        if salvaged is not None:
            logger.warning(
                "LLM JSON salvaged from partial content (%d chars raw)",
                len(content),
            )
            return salvaged

        raise LLMResponseError(
            f"LLM response could not be parsed as JSON: {content[:200]}"
        )


def _try_salvage_json(raw: str) -> Dict[str, Any] | None:
    """Attempt to repair and parse a truncated JSON string.

    Handles common truncation patterns:

    * Incomplete string value at the end (``"foo`` → ``"foo"``)
    * Missing closing ``}`` or ``]`` (respecting nesting order)
    * Trailing comma before closing bracket
    * Extra text after the JSON object (e.g. markdown fences)

    Returns the parsed dict on success, ``None`` if repair is impossible.
    """
    if not raw:
        return None

    text = raw.strip()

    # Strip markdown fences if the LLM wrapped the JSON
    if text.startswith("```"):
        end = text.find("\n")
        text = text[end + 1:] if end != -1 else text[3:]
    if text.endswith("```"):
        text = text[:-3].rstrip()

    # Find the first '{' and strip everything before it
    start = text.find("{")
    if start == -1:
        return None
    text = text[start:]

    # Try to close an incomplete string at the end (e.g. ``"https://huggingf``)
    # Pattern: ends mid-string (last quote is open)
    if text.count('"') % 2 == 1:
        text += '"'

    # Ensure trailing commas before closing braces work
    text = _strip_trailing_commas(text)

    # Walk through the text character by character to find unclosed
    # brackets and close them in the correct (LIFO) order.
    # We ignore brackets inside quoted strings.
    stack: list[str] = []
    in_string = False
    escape = False
    for ch in text:
        if escape:
            escape = False
            continue
        if ch == "\\":
            escape = True
            continue
        if ch == '"':
            in_string = not in_string
            continue
        if in_string:
            continue
        if ch in ("{", "["):
            stack.append(ch)
        elif ch == "}":
            if stack and stack[-1] == "{":
                stack.pop()
            else:
                return None  # Unmatched closer — unrecoverable
        elif ch == "]":
            if stack and stack[-1] == "[":
                stack.pop()
            else:
                return None

    # Close remaining open brackets in reverse order
    for opener in reversed(stack):
        text += "}" if opener == "{" else "]"

    try:
        return json.loads(text)
    except (json.JSONDecodeError, ValueError):
        return None


def _strip_trailing_commas(text: str) -> str:
    """Remove commas that appear before a closing brace/bracket."""
    import re as _re
    text = _re.sub(r",\s*}", "}", text)
    text = _re.sub(r",\s*]", "]", text)
    return text
