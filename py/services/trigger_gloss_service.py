"""Resolve short trigger-word descriptions without changing the source text."""

from __future__ import annotations

import asyncio
import json
import time
import unicodedata
from collections import OrderedDict
from typing import Callable

import aiohttp


_GOOGLE_TRANSLATE_URL = "https://translate.googleapis.com/translate_a/single"
_REQUEST_TIMEOUT = aiohttp.ClientTimeout(total=8)
_MAX_CONCURRENCY = 4
_MAX_CACHE_ENTRIES = 512
_NETWORK_COOLDOWN_SECONDS = 60.0
_DEFAULT_RATE_LIMIT_COOLDOWN_SECONDS = 300.0
_NO_BROTLI_HEADERS = {"Accept-Encoding": "gzip, deflate"}

_TARGET_LANGUAGES = {
    "ar",
    "de",
    "en",
    "es",
    "fr",
    "he",
    "it",
    "ja",
    "ko",
    "pt",
    "ru",
    "zh-CN",
    "zh-TW",
}


def normalize_target_language(value: str) -> str:
    normalized = str(value or "").strip().replace("_", "-")
    lowered = normalized.lower()
    if lowered.startswith("zh"):
        if lowered in {"zh-tw", "zh-hk", "zh-mo", "zh-hant"} or lowered.startswith("zh-hant-"):
            return "zh-TW"
        return "zh-CN"
    base = lowered.split("-", 1)[0]
    if base not in _TARGET_LANGUAGES:
        raise ValueError(f"Unsupported target language: {value}")
    return base


def normalize_source_text(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).strip().split())


def _cache_key(text: str, target: str) -> tuple[str, str]:
    return target, normalize_source_text(text).casefold()


class _RateLimitError(RuntimeError):
    def __init__(self, retry_after: float) -> None:
        super().__init__("Translation provider rate limited the request")
        self.retry_after = retry_after


class TriggerGlossService:
    """Translate independent items and retain only successful session results."""

    def __init__(self, *, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._cache: OrderedDict[tuple[str, str], dict[str, str]] = OrderedDict()
        self._cache_lock = asyncio.Lock()
        self._cooldown_lock = asyncio.Lock()
        self._cooldown_until = 0.0

    async def resolve_many(self, texts: list[str], target_language: str) -> dict[str, dict[str, str]]:
        target = normalize_target_language(target_language)
        unique_texts = list(dict.fromkeys(
            normalized
            for text in texts
            if (normalized := normalize_source_text(text))
        ))
        results: dict[str, dict[str, str]] = {}
        missing: list[str] = []

        async with self._cache_lock:
            for text in unique_texts:
                key = _cache_key(text, target)
                cached = self._cache.get(key)
                if cached is None:
                    missing.append(text)
                    continue
                self._cache.move_to_end(key)
                results[text] = dict(cached)

        if missing:
            async with aiohttp.ClientSession(
                timeout=_REQUEST_TIMEOUT,
                headers=_NO_BROTLI_HEADERS,
            ) as session:
                semaphore = asyncio.Semaphore(_MAX_CONCURRENCY)

                async def resolve(text: str) -> tuple[str, dict[str, str]]:
                    async with semaphore:
                        return text, await self._resolve_one(session, text, target)

                resolved = await asyncio.gather(
                    *(resolve(text) for text in missing),
                    return_exceptions=True,
                )

            successful: list[tuple[str, dict[str, str]]] = []
            for item in resolved:
                if isinstance(item, Exception):
                    continue
                text, result = item
                results[text] = result
                if result["status"] in {"translated", "unchanged"}:
                    successful.append((text, result))

            if successful:
                async with self._cache_lock:
                    for text, result in successful:
                        key = _cache_key(text, target)
                        self._cache[key] = dict(result)
                        self._cache.move_to_end(key)
                    while len(self._cache) > _MAX_CACHE_ENTRIES:
                        self._cache.popitem(last=False)

        return results

    async def _resolve_one(
        self,
        session: aiohttp.ClientSession,
        text: str,
        target: str,
    ) -> dict[str, str]:
        if target == "en" and text.isascii():
            return self._unchanged()
        if await self._in_cooldown():
            return self._unavailable()
        try:
            translated = await self._translate_with_google(session, text, target)
        except _RateLimitError as exc:
            await self._enter_cooldown(exc.retry_after)
            return self._unavailable()
        except (aiohttp.ClientError, asyncio.TimeoutError, UnicodeDecodeError, json.JSONDecodeError):
            await self._enter_cooldown(_NETWORK_COOLDOWN_SECONDS)
            return self._unavailable()
        except (TypeError, ValueError, KeyError, IndexError):
            return self._unavailable()

        translated = normalize_source_text(translated)
        if not translated:
            return self._unavailable()
        if translated.casefold() == text.casefold():
            return self._unchanged()
        return {
            "status": "translated",
            "text": translated,
            "source": "google",
        }

    async def _translate_with_google(
        self,
        session: aiohttp.ClientSession,
        text: str,
        target: str,
    ) -> str:
        params = {
            "client": "gtx",
            "sl": "auto",
            "tl": target,
            "dt": "t",
            "q": text,
        }
        async with session.get(_GOOGLE_TRANSLATE_URL, params=params) as response:
            if response.status == 429:
                retry_after = response.headers.get("Retry-After")
                try:
                    cooldown = max(float(retry_after), 1.0) if retry_after else _DEFAULT_RATE_LIMIT_COOLDOWN_SECONDS
                except ValueError:
                    cooldown = _DEFAULT_RATE_LIMIT_COOLDOWN_SECONDS
                raise _RateLimitError(cooldown)
            if response.status != 200:
                raise aiohttp.ClientError(f"Google Translate returned HTTP {response.status}")
            payload = await response.json(content_type=None)

        segments = payload[0] if isinstance(payload, list) and payload else None
        if not isinstance(segments, list):
            raise ValueError("Unexpected translation response")
        return "".join(
            segment[0]
            for segment in segments
            if isinstance(segment, list) and segment and isinstance(segment[0], str)
        )

    @staticmethod
    def _unchanged() -> dict[str, str]:
        return {"status": "unchanged", "text": "", "source": "source"}

    @staticmethod
    def _unavailable() -> dict[str, str]:
        return {"status": "unavailable", "text": "", "source": "none"}

    async def _in_cooldown(self) -> bool:
        async with self._cooldown_lock:
            return self._clock() < self._cooldown_until

    async def _enter_cooldown(self, seconds: float) -> None:
        async with self._cooldown_lock:
            self._cooldown_until = max(self._cooldown_until, self._clock() + seconds)


__all__ = [
    "TriggerGlossService",
    "normalize_source_text",
    "normalize_target_language",
]
