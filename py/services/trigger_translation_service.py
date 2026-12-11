"""Translate trigger words for the canvas tag widget."""

from __future__ import annotations

import asyncio
import json
from typing import Any, Dict

import aiohttp

from .errors import LLMNotConfiguredError, LLMRateLimitError, LLMResponseError
from .llm_service import LLMService


_GOOGLE_TRANSLATE_URL = "https://translate.googleapis.com/translate_a/single"
_GOOGLE_TIMEOUT = aiohttp.ClientTimeout(total=4)

_LANGUAGE_NAMES = {
    "zh-CN": "Simplified Chinese",
    "zh-TW": "Traditional Chinese",
    "en": "English",
    "ja": "Japanese",
    "ko": "Korean",
    "fr": "French",
    "de": "German",
    "es": "Spanish",
    "ru": "Russian",
    "pt": "Portuguese",
    "it": "Italian",
}


class TriggerTranslationError(RuntimeError):
    """Raised when both translation providers fail."""


def _normalize_language(language: str) -> str:
    value = (language or "").strip().replace("_", "-")
    if value.lower().startswith("zh-tw") or value.lower().startswith("zh-hk"):
        return "zh-TW"
    if value.lower().startswith("zh"):
        return "zh-CN"
    base = value.split("-")[0].lower()
    return base if base in _LANGUAGE_NAMES else "zh-CN"


class TriggerTranslationService:
    """Use Google first and the configured OpenAI-compatible provider as fallback."""

    async def translate(self, text: str, target_language: str) -> Dict[str, Any]:
        result = await self.translate_many([text], target_language)
        return {
            "translation": result["translations"][0],
            "provider": result["provider"],
            "target_language": result["target_language"],
        }

    async def translate_many(
        self,
        texts: list[str],
        target_language: str,
    ) -> Dict[str, Any]:
        sources = [
            text.strip() if isinstance(text, str) else ""
            for text in texts
        ]
        if not any(sources):
            raise TriggerTranslationError("There are no trigger words to translate.")
        target = _normalize_language(target_language)
        try:
            return {
                "translations": await self._translate_many_with_google(sources, target),
                "provider": "google",
                "target_language": target,
            }
        except (
            aiohttp.ClientError,
            asyncio.TimeoutError,
            json.JSONDecodeError,
            UnicodeDecodeError,
            ValueError,
            RuntimeError,
        ) as google_error:
            try:
                return {
                    "translations": await self._translate_many_with_llm(sources, target),
                    "provider": "llm",
                    "target_language": target,
                }
            except (
                aiohttp.ClientError,
                asyncio.TimeoutError,
                LLMNotConfiguredError,
                LLMRateLimitError,
                LLMResponseError,
                ValueError,
            ) as openai_error:
                raise TriggerTranslationError(
                    f"Google translation failed "
                    f"({str(google_error) or type(google_error).__name__}); "
                    f"AI fallback failed "
                    f"({str(openai_error) or type(openai_error).__name__})."
                ) from openai_error

    async def _translate_many_with_google(
        self,
        texts: list[str],
        target: str,
    ) -> list[str]:
        results = ["" for _ in texts]
        first_index = next(index for index, text in enumerate(texts) if text)
        results[first_index] = await self._translate_with_google(texts[first_index], target)

        remaining_indexes = [
            index for index, text in enumerate(texts)
            if text and index != first_index
        ]
        semaphore = asyncio.Semaphore(6)

        async def translate_remaining(index: int) -> str:
            async with semaphore:
                return await self._translate_with_google(texts[index], target)

        remaining = await asyncio.gather(
            *(translate_remaining(index) for index in remaining_indexes)
        )
        for index, translation in zip(remaining_indexes, remaining):
            results[index] = translation
        return results

    async def _translate_with_google(self, text: str, target: str) -> str:
        params = {
            "client": "gtx",
            "sl": "auto",
            "tl": target,
            "dt": "t",
            "q": text,
        }
        async with aiohttp.ClientSession(timeout=_GOOGLE_TIMEOUT) as session:
            async with session.get(_GOOGLE_TRANSLATE_URL, params=params) as response:
                if response.status != 200:
                    raise RuntimeError(f"Google returned HTTP {response.status}")
                data = await response.json(content_type=None)

        segments = data[0] if isinstance(data, list) and data else None
        if not isinstance(segments, list):
            raise ValueError("Google returned an unexpected response")
        translation = "".join(
            segment[0]
            for segment in segments
            if isinstance(segment, list) and segment and isinstance(segment[0], str)
        ).strip()
        if not translation:
            raise ValueError("Google returned an empty translation")
        return translation

    async def _translate_many_with_llm(
        self,
        texts: list[str],
        target: str,
    ) -> list[str]:
        llm = await LLMService.get_instance()
        language_name = _LANGUAGE_NAMES[target]
        async def request_translation(max_tokens: int) -> dict:
            return await llm.chat_completion_json(
                system_prompt=(
                    "Translate image-generation trigger words. Return JSON with a "
                    "'translations' array in the same order and with the same length "
                    "as the input. Preserve commas, parenthesized weights such as "
                    "(word:1.20), wildcard syntax, line breaks, and proper names. "
                    "Translate every non-empty input string; use an empty string for "
                    "an empty input."
                ),
                user_prompt=(
                    f"Translate to {language_name}:\n"
                    f"{json.dumps(texts, ensure_ascii=False)}"
                ),
                temperature=0.1,
                max_tokens=max_tokens,
            )

        try:
            result = await request_translation(
                max(4096, min(8192, len(texts) * 128))
            )
        except LLMResponseError as exc:
            if "empty content" not in str(exc).lower():
                raise
            result = await request_translation(8192)
        translations = result.get("translations")
        if not isinstance(translations, list) or len(translations) != len(texts):
            raise ValueError("OpenAI returned translations that do not match the input")
        normalized = [
            str(translation).strip() if translation is not None else ""
            for translation in translations
        ]
        if not any(normalized):
            raise ValueError("OpenAI returned empty translations")
        return normalized
