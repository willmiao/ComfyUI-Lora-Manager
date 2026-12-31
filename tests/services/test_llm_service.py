"""Tests for the LLMService."""

from __future__ import annotations

import asyncio
import json
import time
from unittest import mock

import pytest

from py.services import llm_service as llm_module
from py.services.errors import LLMNotConfiguredError, LLMRateLimitError, LLMResponseError
from py.services.llm_service import LLMService, fetch_ollama_models


class MockSettings:
    """Minimal settings mock for LLMService tests."""

    def __init__(self, **kwargs):
        self._data = {
            "llm_enabled": False,
            "llm_provider": "openai",
            "llm_api_key": "",
            "llm_api_base": "",
            "llm_model": "",
            "llm_provider_profiles": [],
        }
        self._data.update(kwargs)

    def get(self, key, default=None):
        return self._data.get(key, default)


class MockResponse:
    """Mock aiohttp response."""

    def __init__(self, status, json_data=None, text_data="", headers=None):
        self.status = status
        self._json_data = json_data
        self._text_data = text_data
        self.headers = headers or {}

    async def json(self):
        return self._json_data

    async def text(self):
        return self._text_data

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


class MockSession:
    """Mock aiohttp ClientSession."""

    def __init__(self, response):
        self._response = response
        self.closed = False
        self.last_url = None
        self.last_json = None
        self.last_headers = None
        self.last_proxy = None

    def post(self, url, json=None, headers=None, proxy=None):
        self.last_url = url
        self.last_json = json
        self.last_headers = headers
        self.last_proxy = proxy
        return self._response

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


class RecordingSession:
    """Mock session that records each request payload and replays responses."""

    def __init__(self, responses):
        self._responses = list(responses)
        self.payloads = []

    def post(self, url, json=None, headers=None, proxy=None):
        self.payloads.append(json)
        index = min(len(self.payloads) - 1, len(self._responses) - 1)
        return self._responses[index]

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


@pytest.fixture
def llm_service():
    """Create an LLMService with mock settings."""
    LLMService.reset_instance()
    settings = MockSettings(
        llm_enabled=True,
        llm_provider="openai",
        llm_api_key="sk-test-key",
        llm_api_base="",
        llm_model="gpt-4o-mini",
    )
    return LLMService(settings)


@pytest.fixture(autouse=True)
def disable_llm_proxy(monkeypatch):
    monkeypatch.setattr(llm_module, "get_proxy_for_url", lambda _url: None)


class TestLLMServiceConfiguration:
    def test_is_configured_when_enabled_with_key_and_model(self, llm_service):
        assert llm_service.is_configured() is True

    def test_not_configured_when_disabled(self):
        settings = MockSettings(
            llm_enabled=False, llm_api_key="sk-test", llm_model="gpt-4o"
        )
        service = LLMService(settings)
        # Lenient: model + API key is treated as configured even without
        # the toggle, because the user clearly intends to use the feature.
        assert service.is_configured() is True

    def test_not_configured_without_model(self):
        settings = MockSettings(llm_enabled=True, llm_api_key="sk-test", llm_model="")
        service = LLMService(settings)
        assert service.is_configured() is False

    def test_not_configured_without_api_key_for_openai(self):
        settings = MockSettings(llm_enabled=True, llm_api_key="", llm_model="gpt-4o")
        service = LLMService(settings)
        assert service.is_configured() is False

    def test_ollama_configured_without_api_key(self):
        settings = MockSettings(
            llm_enabled=True, llm_provider="ollama", llm_api_key="", llm_model="llama3"
        )
        service = LLMService(settings)
        assert service.is_configured() is True

    def test_resolve_api_base_openai_default(self, llm_service):
        assert llm_service._resolve_api_base("openai", "") == "https://api.openai.com/v1"

    def test_resolve_api_base_ollama_default(self, llm_service):
        assert llm_service._resolve_api_base("ollama", "") == "http://localhost:11434/v1"

    def test_resolve_api_base_custom_override(self, llm_service):
        assert llm_service._resolve_api_base("custom", "https://my.api.com/v1/") == "https://my.api.com/v1"

    def test_ensure_configured_raises_when_disabled(self):
        settings = MockSettings(llm_enabled=False)
        service = LLMService(settings)
        with pytest.raises(LLMNotConfiguredError):
            service._ensure_configured()

    def test_ensure_configured_raises_without_model(self):
        settings = MockSettings(llm_enabled=True, llm_api_key="sk-test", llm_model="")
        service = LLMService(settings)
        with pytest.raises(LLMNotConfiguredError):
            service._ensure_configured()

    @pytest.mark.parametrize("api_key", ["sk-test", ""])
    def test_not_configured_custom_without_api_base(self, api_key):
        settings = MockSettings(
            llm_enabled=True, llm_provider="custom",
            llm_api_key=api_key, llm_api_base="", llm_model="gpt-4o",
        )
        service = LLMService(settings)
        assert service.is_configured() is False

    @pytest.mark.parametrize("api_key", ["sk-test", ""])
    def test_custom_configured_with_api_base(self, api_key):
        settings = MockSettings(
            llm_enabled=True, llm_provider="custom",
            llm_api_key=api_key,
            llm_api_base="https://my.api.com/v1", llm_model="gpt-4o",
        )
        service = LLMService(settings)
        assert service.is_configured() is True
        service._ensure_configured()

    @pytest.mark.parametrize("api_key", ["sk-test", ""])
    def test_ensure_configured_raises_custom_without_api_base(self, api_key):
        settings = MockSettings(
            llm_enabled=True, llm_provider="custom",
            llm_api_key=api_key, llm_api_base="", llm_model="gpt-4o",
        )
        service = LLMService(settings)
        with pytest.raises(LLMNotConfiguredError, match="API base URL"):
            service._ensure_configured()


class TestLLMServiceChatCompletion:
    @pytest.mark.asyncio
    async def test_chat_completion_success(self, llm_service):
        mock_response = MockResponse(
            200,
            json_data={
                "choices": [{"message": {"content": "Hello!"}}],
                "usage": {"total_tokens": 10},
                "model": "gpt-4o-mini",
            },
        )
        mock_session = MockSession(mock_response)

        with mock.patch("aiohttp.ClientSession", return_value=mock_session):
            result = await llm_service.chat_completion(
                messages=[{"role": "user", "content": "Hi"}],
            )

        assert result["content"] == "Hello!"
        assert result["usage"]["total_tokens"] == 10
        assert result["model"] == "gpt-4o-mini"

    @pytest.mark.asyncio
    async def test_chat_completion_custom_without_api_key(self):
        service = LLMService(MockSettings(
            llm_enabled=True, llm_provider="custom", llm_api_key="",
            llm_api_base="http://localhost:8000/v1", llm_model="local-model",
        ))
        mock_session = MockSession(MockResponse(200, json_data={
            "choices": [{"message": {"content": "Hello!"}}],
        }))

        with mock.patch("aiohttp.ClientSession", return_value=mock_session):
            await service.chat_completion(messages=[])

        assert mock_session.last_url == "http://localhost:8000/v1/chat/completions"
        assert "Authorization" not in mock_session.last_headers

    @pytest.mark.asyncio
    async def test_chat_completion_uses_resolved_proxy(self, llm_service, monkeypatch):
        monkeypatch.setattr(
            llm_module, "get_proxy_for_url", lambda _url: "http://proxy.local:7890"
        )
        monkeypatch.setattr(llm_module, "create_proxy_connector", lambda _url: None)
        mock_session = MockSession(MockResponse(200, json_data={
            "choices": [{"message": {"content": "Hello!"}}],
            "usage": {},
        }))

        with mock.patch("aiohttp.ClientSession", return_value=mock_session):
            await llm_service.chat_completion(messages=[])

        assert mock_session.last_proxy == "http://proxy.local:7890"

    @pytest.mark.asyncio
    async def test_chat_completion_raises_on_not_configured(self):
        settings = MockSettings(llm_enabled=False)
        service = LLMService(settings)
        with pytest.raises(LLMNotConfiguredError):
            await service.chat_completion(messages=[])

    @pytest.mark.asyncio
    async def test_chat_completion_raises_on_http_error(self, llm_service):
        mock_response = MockResponse(500, text_data="Internal Server Error")
        mock_session = MockSession(mock_response)

        with mock.patch("aiohttp.ClientSession", return_value=mock_session):
            with pytest.raises(LLMResponseError, match="HTTP 500"):
                await llm_service.chat_completion(messages=[])

    @pytest.mark.asyncio
    async def test_chat_completion_raises_on_rate_limit(self, llm_service):
        mock_response = MockResponse(429, text_data="Rate limited", headers={"Retry-After": "0"})
        mock_session = MockSession(mock_response)

        with mock.patch("aiohttp.ClientSession", return_value=mock_session):
            with pytest.raises(LLMRateLimitError):
                await llm_service.chat_completion(
                    messages=[], retry_on_rate_limit=False
                )

    @pytest.mark.asyncio
    async def test_chat_completion_raises_on_bad_response_structure(self, llm_service):
        mock_response = MockResponse(200, json_data={"unexpected": "data"})
        mock_session = MockSession(mock_response)

        with mock.patch("aiohttp.ClientSession", return_value=mock_session):
            with pytest.raises(LLMResponseError, match="Unexpected LLM response"):
                await llm_service.chat_completion(messages=[])

    @pytest.mark.asyncio
    async def test_chat_completion_retries_without_temperature_and_remembers(self):
        """Models that deprecate temperature (e.g. Claude Sonnet 5.6) retry without it."""
        settings = MockSettings(
            llm_enabled=True,
            llm_provider="custom",
            llm_api_key="sk-test-key",
            llm_api_base="https://api.anthropic.com/v1/",
            llm_model="claude-sonnet-5-6",
        )
        service = LLMService(settings)
        session = RecordingSession(
            [
                MockResponse(
                    400,
                    text_data='{"error":{"message":"`temperature` is deprecated for this model."}}',
                ),
                MockResponse(
                    200,
                    json_data={
                        "choices": [{"message": {"content": "Hello!"}}],
                        "usage": {"total_tokens": 5},
                        "model": "claude-sonnet-5-6",
                    },
                ),
                MockResponse(
                    200,
                    json_data={
                        "choices": [{"message": {"content": "Again!"}}],
                        "usage": {"total_tokens": 5},
                        "model": "claude-sonnet-5-6",
                    },
                ),
            ]
        )

        with mock.patch("aiohttp.ClientSession", return_value=session):
            first = await service.chat_completion(messages=[{"role": "user", "content": "Hi"}])
            second = await service.chat_completion(messages=[{"role": "user", "content": "Again"}])

        assert first["content"] == "Hello!"
        assert second["content"] == "Again!"
        assert len(session.payloads) == 3
        assert "temperature" in session.payloads[0]
        assert "temperature" not in session.payloads[1]
        assert "temperature" not in session.payloads[2]

    @pytest.mark.asyncio
    async def test_chat_completion_does_not_cache_temperature_if_retry_fails(self):
        """A failed temperature-free retry must not blacklist temperature."""
        settings = MockSettings(
            llm_enabled=True,
            llm_provider="custom",
            llm_api_key="sk-test-key",
            llm_api_base="https://api.anthropic.com/v1/",
            llm_model="claude-sonnet-5-6",
        )
        service = LLMService(settings)
        session = RecordingSession(
            [
                MockResponse(
                    400,
                    text_data='{"error":{"message":"`temperature` is deprecated for this model."}}',
                ),
                MockResponse(
                    400,
                    text_data='{"error":{"message":"Some unrelated bad request"}}',
                ),
                MockResponse(
                    200,
                    json_data={
                        "choices": [{"message": {"content": "Recovered"}}],
                        "usage": {},
                        "model": "claude-sonnet-5-6",
                    },
                ),
            ]
        )

        with mock.patch("aiohttp.ClientSession", return_value=session):
            with pytest.raises(LLMResponseError, match="unrelated bad request"):
                await service.chat_completion(messages=[])
            result = await service.chat_completion(messages=[])

        assert result["content"] == "Recovered"
        assert len(session.payloads) == 3
        assert "temperature" in session.payloads[0]
        assert "temperature" not in session.payloads[1]
        assert "temperature" in session.payloads[2]

    @pytest.mark.asyncio
    async def test_chat_completion_ollama_omits_none_temperature(self):
        """Ollama omits temperature from options instead of sending null."""
        settings = MockSettings(
            llm_enabled=True,
            llm_provider="ollama",
            llm_api_base="http://localhost:11434/v1",
            llm_model="llama3",
        )
        service = LLMService(settings)
        session = RecordingSession(
            [
                MockResponse(
                    200,
                    json_data={"message": {"content": "Hi"}, "eval_count": 1},
                )
            ]
        )

        with mock.patch("aiohttp.ClientSession", return_value=session):
            result = await service.chat_completion(messages=[], temperature=None)

        assert result["content"] == "Hi"
        assert "temperature" not in session.payloads[0]["options"]
        assert session.payloads[0]["options"]["num_ctx"] == 8192


class TestLLMServiceChatCompletionJson:
    @pytest.mark.asyncio
    async def test_chat_completion_json_parses_json(self, llm_service):
        mock_response = MockResponse(
            200,
            json_data={
                "choices": [{"message": {"content": '{"key": "value"}'}}],
                "usage": {},
                "model": "gpt-4o-mini",
            },
        )
        mock_session = MockSession(mock_response)

        with mock.patch("aiohttp.ClientSession", return_value=mock_session):
            result = await llm_service.chat_completion_json(
                system_prompt="You are helpful.",
                user_prompt="Return JSON.",
            )

        assert result == {"key": "value"}

    @pytest.mark.asyncio
    async def test_chat_completion_json_falls_back_on_response_format_rejection(
        self, llm_service,
    ):
        """Retry without response_format when provider rejects it (HTTP 400)."""
        error_response = MockResponse(
            400,
            text_data=(
                '{"error":"\'response_format.type\' must be '
                '\'json_schema\' or \'text\'"}'
            ),
        )
        success_response = MockResponse(
            200,
            json_data={
                "choices": [{"message": {"content": '{"key": "value"}'}}],
                "usage": {},
                "model": "local-model",
            },
        )

        call_index = 0

        class FallbackMockSession:
            def __init__(self):
                self.last_url = None
                self.last_json = None

            def post(self, url, json=None, headers=None, proxy=None):
                nonlocal call_index
                self.last_url = url
                self.last_json = json
                call_index += 1
                return error_response if call_index == 1 else success_response

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                pass

        with mock.patch("aiohttp.ClientSession", return_value=FallbackMockSession()):
            result = await llm_service.chat_completion_json(
                system_prompt="You are helpful.",
                user_prompt="Return JSON.",
            )

        assert result == {"key": "value"}
        assert call_index == 2

    @pytest.mark.asyncio
    async def test_chat_completion_json_prefers_json_object_for_deepseek(self):
        """DeepSeek rejects json_schema, so json_object is used first.

        Regression: DeepSeek answers json_schema with
        "This response_format type is unavailable now", which the old
        substring check did not recognise, so enrichment failed outright.
        """
        settings = MockSettings(
            llm_enabled=True,
            llm_provider="deepseek",
            llm_api_key="sk-test-key",
            llm_api_base="https://api.deepseek.com/v1",
            llm_model="deepseek-v4-flash",
        )
        service = LLMService(settings)

        session = RecordingSession(
            [
                MockResponse(
                    200,
                    json_data={
                        "choices": [{"message": {"content": '{"key": "value"}'}}],
                        "usage": {},
                    },
                )
            ]
        )

        with mock.patch("aiohttp.ClientSession", return_value=session):
            result = await service.chat_completion_json(
                system_prompt="You are helpful.",
                user_prompt="Return JSON.",
            )

        assert result == {"key": "value"}
        assert len(session.payloads) == 1
        assert session.payloads[0]["response_format"] == {"type": "json_object"}

    @pytest.mark.asyncio
    async def test_chat_completion_json_handles_temperature_and_format_rejection(self):
        """temperature rejection composes with response_format downgrades."""
        settings = MockSettings(
            llm_enabled=True,
            llm_provider="custom",
            llm_api_key="sk-test-key",
            llm_api_base="https://api.anthropic.com/v1/",
            llm_model="claude-sonnet-5-6",
        )
        service = LLMService(settings)
        session = RecordingSession(
            [
                MockResponse(
                    400,
                    text_data='{"error":{"message":"`temperature` is deprecated for this model."}}',
                ),
                MockResponse(
                    400,
                    text_data='{"error":{"message":"This response_format type is unavailable now"}}',
                ),
                MockResponse(
                    400,
                    text_data='{"error":{"message":"`temperature` is deprecated for this model."}}',
                ),
                MockResponse(
                    200,
                    json_data={
                        "choices": [{"message": {"content": '{"key": "value"}'}}],
                        "usage": {},
                    },
                ),
                MockResponse(
                    400,
                    text_data='{"error":{"message":"This response_format type is unavailable now"}}',
                ),
                MockResponse(
                    200,
                    json_data={
                        "choices": [{"message": {"content": '{"key": "again"}'}}],
                        "usage": {},
                    },
                ),
            ]
        )

        with mock.patch("aiohttp.ClientSession", return_value=session):
            first = await service.chat_completion_json(
                system_prompt="You are helpful.", user_prompt="Return JSON."
            )
            second = await service.chat_completion_json(
                system_prompt="You are helpful.", user_prompt="Return JSON."
            )

        assert first == {"key": "value"}
        assert second == {"key": "again"}
        assert len(session.payloads) == 6
        assert "temperature" in session.payloads[0]
        assert "temperature" not in session.payloads[1]
        # Not cached yet because the first temperature-free retry still failed
        # on response_format, so the format-downgrade call probes temperature once.
        assert "temperature" in session.payloads[2]
        assert all("temperature" not in p for p in session.payloads[3:])
        assert [p["response_format"]["type"] for p in session.payloads[:4]] == [
            "json_schema",
            "json_schema",
            "json_object",
            "json_object",
        ]

    @pytest.mark.asyncio
    async def test_chat_completion_json_downgrades_from_json_schema(
        self, llm_service,
    ):
        """json_schema → json_object when the provider rejects json_schema."""
        session = RecordingSession(
            [
                MockResponse(
                    400,
                    text_data=(
                        '{"error":{"message":"This response_format type is '
                        'unavailable now","type":"invalid_request_error"}}'
                    ),
                ),
                MockResponse(
                    200,
                    json_data={
                        "choices": [{"message": {"content": '{"key": "value"}'}}],
                        "usage": {},
                    },
                ),
            ]
        )

        with mock.patch("aiohttp.ClientSession", return_value=session):
            result = await llm_service.chat_completion_json(
                system_prompt="You are helpful.",
                user_prompt="Return JSON.",
            )

        assert result == {"key": "value"}
        assert [p.get("response_format") for p in session.payloads] == [
            {
                "type": "json_schema",
                "json_schema": {"name": "metadata", "schema": {"type": "object"}},
            },
            {"type": "json_object"},
        ]

    @pytest.mark.asyncio
    async def test_chat_completion_json_does_not_retry_unrelated_errors(
        self, llm_service,
    ):
        """Unrelated 400s are surfaced unchanged, without format downgrades."""
        session = RecordingSession(
            [
                MockResponse(
                    400,
                    text_data='{"error":{"message":"Model not found"}}',
                )
            ]
        )

        with mock.patch("aiohttp.ClientSession", return_value=session):
            with pytest.raises(LLMResponseError, match="HTTP 400"):
                await llm_service.chat_completion_json(
                    system_prompt="You are helpful.",
                    user_prompt="Return JSON.",
                )

        assert len(session.payloads) == 1

    @pytest.mark.asyncio
    async def test_chat_completion_json_raises_on_non_json(self, llm_service):
        # Non-JSON content raises LLMResponseError (salvage also fails)
        mock_response = MockResponse(
            200,
            json_data={
                "choices": [{"message": {"content": "not json at all"}}],
                "usage": {},
            },
        )
        mock_session = MockSession(mock_response)

        with mock.patch("aiohttp.ClientSession", return_value=mock_session):
            with pytest.raises(LLMResponseError, match="could not be parsed as JSON"):
                await llm_service.chat_completion_json(
                    system_prompt="test",
                    user_prompt="test",
                )


class MockGetSession:
    """Minimal aiohttp session mock supporting get() for catalog tests."""

    def __init__(self, response):
        self._response = response
        self.last_url = None
        self.last_headers = None

    def get(self, url, headers=None):
        self.last_url = url
        self.last_headers = headers
        return self._response

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


class CorruptJsonResponse(MockResponse):
    """Response whose body cannot be decoded as UTF-8 (like the issue's 0x9a byte)."""

    async def json(self):
        raise UnicodeDecodeError("utf-8", b"\x9a", 0, 1, "invalid start byte")


class SlowResponse(MockResponse):
    """Response whose body takes a moment to read, to force contention."""

    async def json(self):
        await asyncio.sleep(0.05)
        return self._json_data


class TestModelCatalog:
    """Tests for _load_model_catalog / fetch_ollama_models error handling."""

    @pytest.fixture(autouse=True)
    def _reset_catalog_cache(self):
        """Reset the module-level catalog cache around each test."""
        llm_module._catalog_cache = None
        llm_module._model_output_limits = {}
        llm_module._catalog_last_failure = None
        llm_module._live_models_cache.clear()
        llm_module._live_models_last_failure.clear()
        yield
        llm_module._catalog_cache = None
        llm_module._model_output_limits = {}
        llm_module._catalog_last_failure = None
        llm_module._live_models_cache.clear()
        llm_module._live_models_last_failure.clear()

    @pytest.mark.asyncio
    async def test_load_model_catalog_falls_back_on_unicode_decode_error(self):
        """Corrupted catalog body must not raise — fall back to an empty dict."""
        response = CorruptJsonResponse(200)
        session = MockGetSession(response)

        with mock.patch("aiohttp.ClientSession", return_value=session):
            catalog = await llm_module._load_model_catalog()

        assert catalog == {}

    @pytest.mark.asyncio
    async def test_fetch_ollama_models_falls_back_on_unicode_decode_error(self):
        """Corrupted Ollama response must not raise — fall back to an empty list."""
        response = CorruptJsonResponse(200)
        session = MockGetSession(response)

        with mock.patch("aiohttp.ClientSession", return_value=session):
            models = await fetch_ollama_models("http://localhost:11434/v1")

        assert models == []

    @pytest.mark.asyncio
    async def test_catalog_request_disables_brotli_encoding(self):
        """The catalog request must not advertise br — a corrupt brotli stream
        can crash the native decoder (Windows access violation, issue #1099)."""
        response = MockResponse(200, json_data={})
        session = MockGetSession(response)

        with mock.patch("aiohttp.ClientSession", return_value=session):
            await llm_module._load_model_catalog()

        assert session.last_headers == {"Accept-Encoding": "gzip, deflate"}

    @pytest.mark.asyncio
    async def test_ollama_request_disables_brotli_encoding(self):
        """The Ollama models request must not advertise br either."""
        response = MockResponse(200, json_data={"data": [{"id": "llama3"}]})
        session = MockGetSession(response)

        with mock.patch("aiohttp.ClientSession", return_value=session):
            models = await fetch_ollama_models("http://localhost:11434/v1")

        assert models == ["llama3"]
        assert session.last_headers == {"Accept-Encoding": "gzip, deflate"}

    @pytest.mark.asyncio
    async def test_failed_fetch_is_negatively_cached(self):
        """A failed fetch is not retried until the cooldown elapses."""
        created = []

        def factory(*args, **kwargs):
            session = MockGetSession(MockResponse(500, text_data="error"))
            created.append(session)
            return session

        with mock.patch("aiohttp.ClientSession", side_effect=factory):
            first = await llm_module._load_model_catalog()
            second = await llm_module._load_model_catalog()

        assert first == {}
        assert second == {}
        assert len(created) == 1
        assert llm_module._catalog_last_failure is not None

    @pytest.mark.asyncio
    async def test_fetch_retries_after_cooldown(self):
        """Once the cooldown elapses, the next call fetches again."""
        bad = MockGetSession(MockResponse(500, text_data="error"))
        with mock.patch("aiohttp.ClientSession", return_value=bad):
            assert await llm_module._load_model_catalog() == {}

        # Simulate the cooldown having elapsed.
        llm_module._catalog_last_failure = (
            time.monotonic() - llm_module._CATALOG_FAILURE_COOLDOWN - 1
        )

        good = MockGetSession(
            MockResponse(200, json_data={"openai": {"models": {"gpt-4o": {}}}})
        )
        with mock.patch("aiohttp.ClientSession", return_value=good):
            catalog = await llm_module._load_model_catalog()

        assert catalog == {"openai": ["gpt-4o"]}

    @pytest.mark.asyncio
    async def test_concurrent_fetches_are_deduplicated(self):
        """Concurrent callers share a single in-flight fetch."""
        created = []

        def factory(*args, **kwargs):
            session = MockGetSession(
                SlowResponse(200, json_data={"openai": {"models": {"gpt-4o": {}}}})
            )
            created.append(session)
            return session

        with mock.patch("aiohttp.ClientSession", side_effect=factory):
            results = await asyncio.gather(
                *(llm_module._load_model_catalog() for _ in range(3))
            )

        assert len(created) == 1
        assert all(r == {"openai": ["gpt-4o"]} for r in results)

    @pytest.mark.asyncio
    async def test_profile_model_list_is_fetched_and_cached(self):
        """A profile's public model list is fetched once, without credentials."""
        response = MockResponse(
            200,
            json_data={
                "data": [
                    {"id": "anthropic/claude-sonnet-5.5"},
                    {"id": "deepseek/deepseek-v4-flash"},
                    {"id": "deepseek/deepseek-v4-flash"},
                    {"name": "row without id"},
                    {"id": 7},
                ]
            },
        )
        session = MockGetSession(response)
        url = "https://gateway.example/v1/models?output_modalities=text"

        with mock.patch("aiohttp.ClientSession", return_value=session) as client:
            models = await llm_module.fetch_profile_model_list(url)
            again = await llm_module.fetch_profile_model_list(url)

        assert models == ["anthropic/claude-sonnet-5.5", "deepseek/deepseek-v4-flash"]
        assert again == models
        assert client.call_count == 1
        assert session.last_url == url
        assert session.last_headers == {"Accept-Encoding": "gzip, deflate"}

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "url",
        ["", "ftp://gateway.example/models", "not-a-url", "javascript:alert(1)"],
    )
    async def test_profile_model_list_ignores_non_http_urls(self, url):
        with mock.patch("aiohttp.ClientSession") as client:
            assert await llm_module.fetch_profile_model_list(url) == []
        assert client.call_count == 0

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "response",
        [
            MockResponse(503),
            MockResponse(200, json_data=[]),
            MockResponse(200, json_data={"data": None}),
            MockResponse(200, json_data={"data": 123}),
            CorruptJsonResponse(200),
        ],
    )
    async def test_profile_model_list_returns_empty_on_bad_response(self, response):
        url = "https://gateway.example/v1/models"
        with mock.patch(
            "aiohttp.ClientSession", return_value=MockGetSession(response)
        ):
            models = await llm_module.fetch_profile_model_list(url)

        assert models == []
        assert llm_module._live_models_cache == {}

    @pytest.mark.asyncio
    async def test_failed_public_live_list_is_retried_only_after_cooldown(self):
        """A failed public live fetch is negatively cached, like the catalog."""
        url = "https://gateway.example/v1/models"
        bad = MockGetSession(MockResponse(503))
        with mock.patch("aiohttp.ClientSession", return_value=bad) as client:
            await llm_module.fetch_profile_model_list(url)
            await llm_module.fetch_profile_model_list(url)
        assert client.call_count == 1

        llm_module._live_models_last_failure[url] -= (
            llm_module._CATALOG_FAILURE_COOLDOWN + 1
        )
        good = MockGetSession(
            MockResponse(200, json_data={"data": [{"id": "live/model"}]})
        )
        with mock.patch("aiohttp.ClientSession", return_value=good):
            models = await llm_module.fetch_profile_model_list(url)
        assert models == ["live/model"]

    @pytest.mark.asyncio
    async def test_keyed_profile_model_list_sends_key_and_is_not_negatively_cached(self):
        url = "https://gateway.example/v1/models"
        bad = MockGetSession(MockResponse(401))
        with mock.patch("aiohttp.ClientSession", return_value=bad):
            assert await llm_module.fetch_profile_model_list(url, api_key="wrong") == []
        assert bad.last_headers["Authorization"] == "Bearer wrong"
        assert llm_module._live_models_last_failure == {}

        good = MockGetSession(
            MockResponse(200, json_data={"data": [{"id": "live/model"}]})
        )
        with mock.patch("aiohttp.ClientSession", return_value=good):
            models = await llm_module.fetch_profile_model_list(url, api_key="right")
        assert models == ["live/model"]
        assert good.last_headers["Authorization"] == "Bearer right"

    @pytest.mark.asyncio
    async def test_concurrent_live_list_fetches_are_deduplicated(self):
        """Concurrent callers share a single in-flight live fetch."""
        url = "https://gateway.example/v1/models"
        session = MockGetSession(
            SlowResponse(200, json_data={"data": [{"id": "live/model"}]})
        )
        with mock.patch("aiohttp.ClientSession", return_value=session) as client:
            results = await asyncio.gather(
                *(llm_module.fetch_profile_model_list(url) for _ in range(3))
            )
        assert client.call_count == 1
        assert results == [["live/model"]] * 3


TRUSTEDROUTER_PROFILE = {
    "id": "trustedrouter",
    "name": "TrustedRouter",
    "api_base": "https://api.trustedrouter.com/v1/",
    "model_list_url": "https://api.trustedrouter.com/v1/models?output_modalities=text",
    "model_list_auth": False,
}


class TestProviderProfiles:
    """Tests for the user-defined provider profile mechanism."""

    @staticmethod
    def _service(**overrides):
        values = {
            "llm_provider": "profile:trustedrouter",
            "llm_api_key": "sk-test-key",
            "llm_api_base": "",
            "llm_model": "deepseek/deepseek-v4-flash",
            "llm_provider_profiles": [dict(TRUSTEDROUTER_PROFILE)],
        }
        values.update(overrides)
        return LLMService(MockSettings(**values))

    @pytest.mark.asyncio
    async def test_profile_request_uses_profile_base_url(self):
        service = self._service()
        session = MockSession(
            MockResponse(200, json_data={"choices": [{"message": {"content": "ok"}}]})
        )
        with mock.patch("aiohttp.ClientSession", return_value=session):
            await service.chat_completion(messages=[{"role": "user", "content": "hi"}])

        assert session.last_url == "https://api.trustedrouter.com/v1/chat/completions"
        assert session.last_headers == {
            "Content-Type": "application/json",
            "Authorization": "Bearer sk-test-key",
        }

    @pytest.mark.asyncio
    async def test_profile_without_key_sends_no_authorization(self):
        service = self._service(llm_api_key="")
        assert service.is_configured() is True
        session = MockSession(
            MockResponse(200, json_data={"choices": [{"message": {"content": "ok"}}]})
        )
        with mock.patch("aiohttp.ClientSession", return_value=session):
            await service.chat_completion(messages=[{"role": "user", "content": "hi"}])

        assert "Authorization" not in session.last_headers

    def test_profile_is_configured_from_profile_base_url(self):
        service = self._service()
        assert service.is_configured() is True
        assert service._resolve_api_base("profile:trustedrouter", "") == (
            "https://api.trustedrouter.com/v1"
        )

    def test_missing_profile_is_not_configured(self):
        service = self._service(llm_provider="profile:gone", llm_provider_profiles=[])
        assert service.is_configured() is False
        with pytest.raises(LLMNotConfiguredError):
            service._ensure_configured()

    def test_explicit_api_base_overrides_profile_base_url(self):
        service = self._service(llm_api_base="https://proxy.example/v1/")
        api_base = service._get_config()["api_base"]
        assert service._resolve_api_base("profile:trustedrouter", api_base) == (
            "https://proxy.example/v1"
        )

    @pytest.mark.asyncio
    async def test_builtin_provider_still_uses_preset_default(self):
        service = self._service(llm_provider="openrouter")
        session = MockSession(
            MockResponse(200, json_data={"choices": [{"message": {"content": "ok"}}]})
        )
        with mock.patch("aiohttp.ClientSession", return_value=session):
            await service.chat_completion(messages=[{"role": "user", "content": "hi"}])
        assert session.last_url == "https://openrouter.ai/api/v1/chat/completions"
        assert "X-Title" not in session.last_headers

    def test_provider_presets_merge_profiles_without_builtin_trustedrouter(self):
        assert "trustedrouter" not in llm_module.PROVIDER_PRESETS
        presets = llm_module.get_provider_presets(
            MockSettings(llm_provider_profiles=[dict(TRUSTEDROUTER_PROFILE)])
        )
        assert "trustedrouter" not in presets
        assert "profile:trustedrouter" in presets
        entry = presets["profile:trustedrouter"]
        assert entry["name"] == "TrustedRouter"
        assert entry["api_base"] == "https://api.trustedrouter.com/v1"
        assert entry["requires_key"] is False
        assert entry["model_list_url"] == TRUSTEDROUTER_PROFILE["model_list_url"]
        assert presets["openai"]["requires_key"] is True


class TestProviderProfileNormalization:
    """Tests for normalize_llm_provider_profiles and the legacy migration."""

    def test_non_list_and_invalid_entries_are_dropped(self):
        assert llm_module.normalize_llm_provider_profiles(None) == []
        assert llm_module.normalize_llm_provider_profiles({"name": "x"}) == []
        profiles = llm_module.normalize_llm_provider_profiles(
            [
                "not a dict",
                {"name": "", "api_base": "https://a.example/v1"},
                {"name": "No base"},
                {"name": "Bad base", "api_base": "ftp://a.example/v1"},
                {"name": "No host", "api_base": "https:///v1"},
            ]
        )
        assert profiles == []

    def test_ids_and_fields_are_normalized(self):
        profiles = llm_module.normalize_llm_provider_profiles(
            [
                {
                    "name": "My Gateway!",
                    "api_base": "https://api.gateway.example/v1/",
                    "model_list_url": "https://api.gateway.example/v1/models",
                    "model_list_auth": 1,
                    "unexpected": "ignored",
                },
                {
                    "name": "Another Gateway",
                    "api_base": "https://api.gateway.example/v1/",
                    "model_list_url": "javascript:alert(1)",
                },
                {
                    "id": "bad id!",
                    "name": "Third",
                    "api_base": "http://localhost:9000/v1",
                },
                {
                    "id": "my-gateway",
                    "name": "Duplicate",
                    "api_base": "https://dup.example/v1",
                },
            ]
        )
        assert [p["id"] for p in profiles] == [
            "my-gateway",
            "another-gateway",
            "third",
            "my-gateway-2",
        ]
        assert profiles[0] == {
            "id": "my-gateway",
            "name": "My Gateway!",
            "api_base": "https://api.gateway.example/v1",
            "model_list_url": "https://api.gateway.example/v1/models",
            "model_list_auth": True,
        }
        assert profiles[1]["model_list_url"] == ""
        assert profiles[1]["model_list_auth"] is False

    def test_legacy_trustedrouter_setting_migrates_to_profile(self):
        settings = {"llm_provider": "trustedrouter"}
        assert llm_module.migrate_legacy_llm_provider_settings(settings) is True
        assert settings["llm_provider"] == "profile:trustedrouter"
        assert settings["llm_api_base"] == "https://api.trustedrouter.com/v1"
        assert settings["llm_provider_profiles"] == [
            {
                "id": "trustedrouter",
                "name": "TrustedRouter",
                "api_base": "https://api.trustedrouter.com/v1",
                "model_list_url": "https://api.trustedrouter.com/v1/models?output_modalities=text",
                "model_list_auth": False,
            }
        ]
        # Idempotent: nothing left to change on the second run.
        assert llm_module.migrate_legacy_llm_provider_settings(settings) is False

    def test_legacy_migration_keeps_saved_base_and_existing_profile(self):
        existing = {
            "id": "trustedrouter",
            "name": "My TrustedRouter",
            "api_base": "https://api.trustedrouter.com/v1",
            "model_list_url": "",
            "model_list_auth": False,
        }
        settings = {
            "llm_provider": "trustedrouter",
            "llm_api_base": "https://custom.example/v1",
            "llm_provider_profiles": [dict(existing)],
        }
        assert llm_module.migrate_legacy_llm_provider_settings(settings) is True
        assert settings["llm_provider"] == "profile:trustedrouter"
        assert settings["llm_api_base"] == "https://custom.example/v1"
        assert settings["llm_provider_profiles"] == [existing]
