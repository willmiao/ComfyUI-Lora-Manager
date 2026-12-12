from __future__ import annotations

import aiohttp
import pytest

from py.services.trigger_gloss_service import (
    TriggerGlossService,
    normalize_source_text,
    normalize_target_language,
)


class _StubGlossService(TriggerGlossService):
    def __init__(self, outcomes, **kwargs):
        super().__init__(**kwargs)
        self.outcomes = outcomes
        self.calls = []

    async def _translate_with_google(self, session, text, target):
        self.calls.append((text, target))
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
    assert results["private_token"]["status"] == "unavailable"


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

    assert first["first"]["status"] == "unavailable"
    assert second["second"]["status"] == "unavailable"
    assert third["second"]["text"] == "should not be requested yet"
    assert service.calls == [("first", "zh-CN"), ("second", "zh-CN")]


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
        def get(self, _url, params):
            assert params["q"] == "long hair"
            return Response()

    service = TriggerGlossService()

    assert await service._translate_with_google(Session(), "long hair", "zh-CN") == "长发"
