from __future__ import annotations

from unittest.mock import AsyncMock

import aiohttp
import pytest

import py.services.trigger_gloss_service as gloss_module
from py.services.errors import LLMResponseError
from py.services.trigger_gloss_service import (
    TriggerGlossService,
    _RateLimitError,
    normalize_source_text,
    normalize_target_language,
)


class _StubLLMService:
    def __init__(self, payload=None, *, configured=True, error=None):
        self.payload = payload
        self.configured = configured
        self.error = error
        self.calls = []

    def is_configured(self):
        return self.configured

    async def chat_completion_json(self, **kwargs):
        self.calls.append(kwargs)
        if self.error is not None:
            raise self.error
        return self.payload


class _StubGlossService(TriggerGlossService):
    def __init__(self, outcomes, **kwargs):
        super().__init__(**kwargs)
        self.outcomes = outcomes
        self.calls = []
        self.request_proxies = []

    async def _translate_with_google(self, session, text, target, *, request_proxy=None):
        self.calls.append((text, target))
        self.request_proxies.append(request_proxy)
        outcome = self.outcomes[text]
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("zh", "zh-CN"),
        ("zh-Hant", "zh-TW"),
        ("en-US", "en"),
        ("ja", "ja"),
        ("ar", "ar"),
        ("he", "he"),
    ],
)
def test_normalize_target_language(value, expected):
    assert normalize_target_language(value) == expected


def test_normalize_target_language_rejects_unknown_values():
    with pytest.raises(ValueError, match="Unsupported target language"):
        normalize_target_language("not-a-language")


def test_normalize_source_text():
    assert normalize_source_text("  long\u3000hair\n") == "long hair"


@pytest.mark.asyncio
async def test_resolve_many_keeps_successes_when_another_item_fails():
    service = _StubGlossService({
        "long hair": "长发",
        "private_token": aiohttp.ClientError("offline"),
    })

    results = await service.resolve_many(["long hair", "private_token"], "zh-CN")

    assert results["long hair"] == {
        "status": "translated",
        "text": "长发",
        "source": "google",
    }
    assert results["private_token"]["status"] == "error"
    assert results["private_token"]["reason"] == "network"


@pytest.mark.asyncio
async def test_successful_results_use_the_session_cache():
    service = _StubGlossService({"long hair": "长发"})

    first = await service.resolve_many(["long hair"], "zh-CN")
    second = await service.resolve_many(["  Long\u3000Hair "], "zh-CN")

    assert first["long hair"]["text"] == "长发"
    assert second["Long Hair"]["text"] == "长发"
    assert service.calls == [("long hair", "zh-CN")]


@pytest.mark.asyncio
async def test_english_source_does_not_call_google_for_english_target():
    service = _StubGlossService({"long hair": "unused"})

    results = await service.resolve_many(["long hair"], "en")

    assert results["long hair"]["status"] == "unchanged"
    assert service.calls == []


@pytest.mark.asyncio
async def test_network_failure_enters_a_shared_cooldown():
    now = [100.0]
    service = _StubGlossService(
        {
            "first": aiohttp.ClientError("offline"),
            "second": "should not be requested yet",
        },
        clock=lambda: now[0],
    )

    first = await service.resolve_many(["first"], "zh-CN")
    now[0] += 1
    second = await service.resolve_many(["second"], "zh-CN")
    now[0] += 61
    third = await service.resolve_many(["second"], "zh-CN")

    assert first["first"]["status"] == "error"
    assert first["first"]["reason"] == "network"
    assert second["second"]["status"] == "error"
    assert second["second"]["reason"] == "network"
    assert third["second"]["text"] == "should not be requested yet"
    assert service.calls == [("first", "zh-CN"), ("second", "zh-CN")]


@pytest.mark.asyncio
async def test_manual_retry_clears_network_cooldown():
    service = _StubGlossService({
        "first": aiohttp.ClientError("offline"),
        "second": "翻译",
    })

    first = await service.resolve_many(["first"], "zh-CN")
    second = await service.resolve_many(["second"], "zh-CN", retry=True)

    assert first["first"]["status"] == "error"
    assert second["second"]["text"] == "翻译"
    assert service.calls == [("first", "zh-CN"), ("second", "zh-CN")]


@pytest.mark.asyncio
async def test_manual_retry_does_not_bypass_rate_limit_cooldown():
    service = _StubGlossService({
        "first": _RateLimitError(300),
        "second": "should wait",
    })

    first = await service.resolve_many(["first"], "zh-CN")
    second = await service.resolve_many(["second"], "zh-CN", retry=True)

    assert first["first"]["reason"] == "rate_limited"
    assert second["second"]["reason"] == "rate_limited"
    assert service.calls == [("first", "zh-CN")]


@pytest.mark.asyncio
async def test_http_proxy_is_passed_to_google_requests(monkeypatch):
    monkeypatch.setattr(
        gloss_module, "get_proxy_for_url", lambda _url: "http://proxy.local:7890"
    )
    monkeypatch.setattr(gloss_module, "create_proxy_connector", lambda _url: None)
    service = _StubGlossService({"long hair": "长发"})

    await service.resolve_many(["long hair"], "zh-CN")

    assert service.request_proxies == ["http://proxy.local:7890"]


@pytest.mark.asyncio
async def test_proxy_change_clears_network_cooldown(monkeypatch):
    proxies = iter(["http://first.proxy:7890", "http://second.proxy:7890"])
    monkeypatch.setattr(gloss_module, "get_proxy_for_url", lambda _url: next(proxies))
    monkeypatch.setattr(gloss_module, "create_proxy_connector", lambda _url: None)
    service = _StubGlossService({
        "first": aiohttp.ClientError("offline"),
        "second": "翻译",
    })

    await service.resolve_many(["first"], "zh-CN")
    second = await service.resolve_many(["second"], "zh-CN")

    assert second["second"]["text"] == "翻译"
    assert service.request_proxies == [
        "http://first.proxy:7890",
        "http://second.proxy:7890",
    ]


@pytest.mark.asyncio
async def test_ai_provider_uses_llm_and_a_separate_cache(monkeypatch):
    llm = _StubLLMService({
        "results": [{"key": "long hair", "status": "translated", "text": "长发"}],
    })
    monkeypatch.setattr(gloss_module.LLMService, "get_instance", AsyncMock(return_value=llm))
    service = _StubGlossService({"long hair": "谷歌"})

    ai = await service.resolve_many(["long hair"], "zh-CN", provider="ai")
    google = await service.resolve_many(["long hair"], "zh-CN")
    ai_cached = await service.resolve_many(["long hair"], "zh-CN", provider="ai")

    assert ai["long hair"] == {"status": "translated", "text": "长发", "source": "llm"}
    assert google["long hair"]["text"] == "谷歌"
    assert ai_cached["long hair"]["text"] == "长发"
    assert len(llm.calls) == 1
    assert service.calls == [("long hair", "zh-CN")]


@pytest.mark.asyncio
async def test_unconfigured_ai_provider_does_not_fall_back_to_google(monkeypatch):
    llm = _StubLLMService(configured=False)
    monkeypatch.setattr(gloss_module.LLMService, "get_instance", AsyncMock(return_value=llm))
    service = _StubGlossService({"long hair": "谷歌"})

    results = await service.resolve_many(["long hair"], "zh-CN", provider="ai")

    assert results["long hair"]["reason"] == "llm_not_configured"
    assert service.calls == []
    assert llm.calls == []


@pytest.mark.asyncio
async def test_ai_response_preserves_valid_items_and_flags_missing_keys(monkeypatch):
    llm = _StubLLMService({
        "results": [{"key": "cat", "status": "translated", "text": "猫"}],
    })
    monkeypatch.setattr(gloss_module.LLMService, "get_instance", AsyncMock(return_value=llm))
    service = _StubGlossService({})

    results = await service.resolve_many(["cat", "dog"], "zh-CN", provider="ai")

    assert results["cat"]["text"] == "猫"
    assert results["dog"]["reason"] == "invalid_response"
    assert service.calls == []


@pytest.mark.asyncio
async def test_ai_failure_does_not_fall_back_to_google(monkeypatch):
    llm = _StubLLMService(error=LLMResponseError("invalid response"))
    monkeypatch.setattr(gloss_module.LLMService, "get_instance", AsyncMock(return_value=llm))
    service = _StubGlossService({"long hair": "谷歌"})

    results = await service.resolve_many(["long hair"], "zh-CN", provider="ai")

    assert results["long hair"]["reason"] == "llm_unavailable"
    assert service.calls == []


@pytest.mark.asyncio
async def test_google_response_segments_are_joined():
    class Response:
        status = 200

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def json(self, content_type=None):
            return [[["长", "long", None, None], ["发", "hair", None, None]]]

    class Session:
        def get(self, _url, params, proxy=None):
            assert params["q"] == "long hair"
            assert proxy is None
            return Response()

    service = TriggerGlossService()

    assert await service._translate_with_google(Session(), "long hair", "zh-CN") == "长发"
