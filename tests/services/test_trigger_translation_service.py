from __future__ import annotations

import pytest

from py.services.errors import LLMNotConfiguredError, LLMResponseError
from py.services.llm_service import LLMService
from py.services.trigger_translation_service import (
    TriggerTranslationError,
    TriggerTranslationService,
)


class _StubTranslationService(TriggerTranslationService):
    def __init__(self, google_result=None, llm_result=None):
        self.google_result = google_result
        self.llm_result = llm_result

    async def _translate_with_google(self, text, target):
        if isinstance(self.google_result, Exception):
            raise self.google_result
        return self.google_result

    async def _translate_many_with_llm(self, texts, target):
        if isinstance(self.llm_result, Exception):
            raise self.llm_result
        return self.llm_result


@pytest.mark.asyncio
async def test_uses_google_before_openai():
    service = _StubTranslationService("猫", "unused")

    result = await service.translate("cat", "zh-CN")

    assert result == {
        "translation": "猫",
        "provider": "google",
        "target_language": "zh-CN",
    }


@pytest.mark.asyncio
async def test_falls_back_to_openai_when_google_fails():
    service = _StubTranslationService(
        RuntimeError("Google unavailable"),
        ["a red fox"],
    )

    result = await service.translate("赤い狐", "en")

    assert result["translation"] == "a red fox"
    assert result["provider"] == "llm"


@pytest.mark.asyncio
async def test_reports_both_provider_failures():
    service = _StubTranslationService(
        RuntimeError("Google unavailable"),
        LLMNotConfiguredError("OpenAI unavailable"),
    )

    with pytest.raises(TriggerTranslationError, match="Google translation failed"):
        await service.translate("cat", "zh-CN")


@pytest.mark.asyncio
async def test_translate_many_preserves_input_order():
    service = _StubTranslationService(
        RuntimeError("Google unavailable"),
        ["猫", "红眼睛", "", "白毛"],
    )

    result = await service.translate_many(["cat", "red eyes", "", "white fur"], "zh-CN")

    assert result["translations"] == ["猫", "红眼睛", "", "白毛"]


@pytest.mark.asyncio
async def test_retries_with_larger_budget_when_reasoning_consumes_output(monkeypatch):
    calls = []

    class ReasoningBudgetLLM:
        async def chat_completion_json(self, *, max_tokens, **_kwargs):
            calls.append(max_tokens)
            if max_tokens < 8192:
                raise LLMResponseError("LLM returned empty content")
            return {"translations": ["猫"]}

    async def get_instance():
        return ReasoningBudgetLLM()

    monkeypatch.setattr(LLMService, "get_instance", staticmethod(get_instance))

    result = await TriggerTranslationService()._translate_many_with_llm(
        ["cat"],
        "zh-CN",
    )

    assert result == ["猫"]
    assert calls == [4096, 8192]
