import json
import sqlite3
from unittest.mock import AsyncMock

import pytest

from py.services import model_metadata_provider as provider_module
from py.services.errors import RateLimitError
from py.services.model_metadata_provider import (
    FallbackMetadataProvider,
    ModelMetadataProvider,
    RateLimitRetryingProvider,
)


class RateLimitThenSuccessProvider(ModelMetadataProvider):
    def __init__(self) -> None:
        self.calls = 0

    async def get_model_by_hash(self, model_hash: str):
        self.calls += 1
        if self.calls == 1:
            raise RateLimitError("limited", retry_after=1.0)
        return {"id": "ok"}, None

    async def get_model_versions(self, model_id: str):
        return None

    async def get_model_version(self, model_id=None, version_id=None):
        return None

    async def get_model_version_info(self, version_id: str):
        return None, None

    async def get_user_models(self, username: str, cursor=None):
        return None


class AlwaysRateLimitedProvider(ModelMetadataProvider):
    def __init__(self) -> None:
        self.calls = 0

    async def get_model_by_hash(self, model_hash: str):
        self.calls += 1
        raise RateLimitError("limited")

    async def get_model_versions(self, model_id: str):
        return None

    async def get_model_version(self, model_id=None, version_id=None):
        return None

    async def get_model_version_info(self, version_id: str):
        return None, None

    async def get_user_models(self, username: str, cursor=None):
        return None


class TrackingProvider(ModelMetadataProvider):
    def __init__(self) -> None:
        self.calls = 0

    async def get_model_by_hash(self, model_hash: str):
        self.calls += 1
        return {"id": "secondary"}, None

    async def get_model_versions(self, model_id: str):
        return None

    async def get_model_version(self, model_id=None, version_id=None):
        return None

    async def get_model_version_info(self, version_id: str):
        return None, None

    async def get_user_models(self, username: str, cursor=None):
        return None


@pytest.mark.asyncio
async def test_fallback_retries_same_provider_on_rate_limit(monkeypatch):
    sleep_mock = AsyncMock()
    monkeypatch.setattr(provider_module.asyncio, "sleep", sleep_mock)
    monkeypatch.setattr(provider_module.random, "uniform", lambda *_: 0.0)

    primary = RateLimitThenSuccessProvider()
    secondary = TrackingProvider()

    fallback = FallbackMetadataProvider(
        [("primary", primary), ("secondary", secondary)],
    )

    result, error = await fallback.get_model_by_hash("abc")

    assert error is None
    assert result == {"id": "ok"}
    assert primary.calls == 2
    assert secondary.calls == 0
    sleep_mock.assert_awaited_once()
    assert sleep_mock.await_args_list[0].args[0] == pytest.approx(1.0, rel=0.0, abs=1e-6)


@pytest.mark.asyncio
async def test_fallback_continues_to_next_provider_on_rate_limit(monkeypatch):
    """#1085: a rate-limited network provider no longer fails over to another
    network provider (that just spreads the flood); local providers such as
    sqlite remain as a last resort."""
    sleep_mock = AsyncMock()
    monkeypatch.setattr(provider_module.asyncio, "sleep", sleep_mock)
    monkeypatch.setattr(provider_module.random, "uniform", lambda *_: 0.0)

    primary = AlwaysRateLimitedProvider()
    secondary = TrackingProvider()

    fallback = FallbackMetadataProvider(
        [("primary", primary), ("secondary", secondary)],
        rate_limit_retry_limit=2,
    )

    result, error = await fallback.get_model_by_hash("abc")

    # Secondary is a network provider: it must NOT be consulted after the 429.
    assert result is None
    assert "Rate limited" in error
    assert "primary" in error
    assert primary.calls == 2          # retry_limit exhausted on primary
    assert secondary.calls == 0        # no network failover

    # A local sqlite provider behind the rate-limited one is still allowed.
    sqlite = TrackingProvider()
    fallback = FallbackMetadataProvider(
        [("primary", AlwaysRateLimitedProvider()), ("sqlite", sqlite)],
        rate_limit_retry_limit=2,
    )

    result, error = await fallback.get_model_by_hash("abc")

    assert error is None
    assert result == {"id": "secondary"}
    assert sqlite.calls == 1


@pytest.mark.asyncio
async def test_fallback_get_model_version_reraises_rate_limit_after_local_fallback():
    primary = TrackingProvider()
    primary.get_model_version = AsyncMock(
        side_effect=RateLimitError("limited", retry_after=1.0)
    )
    secondary = TrackingProvider()
    secondary.get_model_version = AsyncMock(return_value=None)
    sqlite = TrackingProvider()
    sqlite.get_model_version = AsyncMock(return_value=None)
    fallback = FallbackMetadataProvider(
        [("primary", primary), ("secondary", secondary), ("sqlite", sqlite)],
        rate_limit_retry_limit=1,
    )

    with pytest.raises(RateLimitError) as exc_info:
        await fallback.get_model_version(model_id=1)

    assert exc_info.value.retry_after == 1.0
    assert exc_info.value.provider == "primary"
    secondary.get_model_version.assert_not_awaited()
    sqlite.get_model_version.assert_awaited_once_with(1, None)


@pytest.mark.asyncio
async def test_fallback_get_model_version_uses_local_result_during_rate_limit():
    primary = TrackingProvider()
    primary.get_model_version = AsyncMock(side_effect=RateLimitError("limited"))
    sqlite = TrackingProvider()
    sqlite.get_model_version = AsyncMock(return_value={"id": "cached"})
    fallback = FallbackMetadataProvider(
        [("primary", primary), ("sqlite", sqlite)],
        rate_limit_retry_limit=1,
    )

    result = await fallback.get_model_version(model_id=1)

    assert result == {"id": "cached"}


@pytest.mark.asyncio
async def test_rate_limit_retrying_provider_retries(monkeypatch):
    sleep_mock = AsyncMock()
    monkeypatch.setattr(provider_module.asyncio, "sleep", sleep_mock)
    monkeypatch.setattr(provider_module.random, "uniform", lambda *_: 0.0)

    inner = RateLimitThenSuccessProvider()
    wrapper = RateLimitRetryingProvider(inner, label="inner", rate_limit_base_delay=0.1)

    result, error = await wrapper.get_model_by_hash("abc")

    assert error is None
    assert result == {"id": "ok"}
    assert inner.calls == 2
    sleep_mock.assert_awaited_once()


@pytest.mark.asyncio
async def test_rate_limit_retrying_provider_respects_limit(monkeypatch):
    sleep_mock = AsyncMock()
    monkeypatch.setattr(provider_module.asyncio, "sleep", sleep_mock)
    monkeypatch.setattr(provider_module.random, "uniform", lambda *_: 0.0)

    inner = AlwaysRateLimitedProvider()
    wrapper = RateLimitRetryingProvider(inner, label="inner", rate_limit_retry_limit=2)

    with pytest.raises(RateLimitError) as exc_info:
        await wrapper.get_model_by_hash("abc")

    assert exc_info.value.provider == "inner"
    assert inner.calls == 2
    sleep_mock.assert_awaited_once()


@pytest.mark.asyncio
async def test_retry_helper_limits_retries_for_large_retry_after():
    """With retry_after >= 120s, _RateLimitRetryHelper should only attempt once (no retries)."""
    calls = 0

    async def failing():
        nonlocal calls
        calls += 1
        raise RateLimitError("limited", retry_after=1500.0)

    helper = provider_module._RateLimitRetryHelper(retry_limit=3)
    with pytest.raises(RateLimitError):
        await helper.run("test", failing)
    assert calls == 1  # No retries for large retry_after


@pytest.mark.asyncio
async def test_retry_helper_retries_normally_for_small_retry_after(monkeypatch):
    """With retry_after < 120s, _RateLimitRetryHelper should retry normally (up to limit)."""
    sleep_mock = AsyncMock()
    monkeypatch.setattr(provider_module.asyncio, "sleep", sleep_mock)

    calls = 0

    async def succeeding():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RateLimitError("limited", retry_after=30.0)
        return {"ok": True}, None

    helper = provider_module._RateLimitRetryHelper(retry_limit=3)
    result, _ = await helper.run("test", succeeding)
    assert result == {"ok": True}
    assert calls == 2  # Retried once (small retry_after)


class MiniCapableProvider(ModelMetadataProvider):
    """Provider that serves raw file names via the mini endpoint (#1100)."""

    def __init__(self, payload=None) -> None:
        self.payload = payload
        self.calls = []

    async def get_model_by_hash(self, model_hash: str):
        return None, None

    async def get_model_versions(self, model_id: str):
        return None

    async def get_model_version(self, model_id=None, version_id=None):
        return None

    async def get_model_version_info(self, version_id: str):
        return None, None

    async def get_user_models(self, username: str, cursor=None):
        return None

    async def get_version_file_mini(self, version_id: int, file_id: int):
        self.calls.append((version_id, file_id))
        return self.payload


@pytest.mark.asyncio
async def test_base_provider_get_version_file_mini_defaults_to_none():
    provider = TrackingProvider()
    assert await provider.get_version_file_mini(1, 2) is None


@pytest.mark.asyncio
async def test_fallback_get_version_file_mini_returns_first_hit():
    primary = TrackingProvider()  # base default: None
    secondary = MiniCapableProvider({"fileName": "raw.safetensors"})

    fallback = FallbackMetadataProvider(
        [("primary", primary), ("secondary", secondary)],
    )

    result = await fallback.get_version_file_mini(10, 20)

    assert result == {"fileName": "raw.safetensors"}
    assert secondary.calls == [(10, 20)]


@pytest.mark.asyncio
async def test_rate_limit_retrying_provider_delegates_get_version_file_mini():
    inner = MiniCapableProvider({"fileName": "raw.safetensors"})
    wrapper = RateLimitRetryingProvider(inner, label="inner")

    result = await wrapper.get_version_file_mini(10, 20)

    assert result == {"fileName": "raw.safetensors"}
    assert inner.calls == [(10, 20)]


@pytest.mark.asyncio
async def test_sqlite_provider_ignores_the_empty_hash_placeholder(tmp_path):
    """The archive DB must not resolve the zero-byte digest (#1162)."""
    from py.services.model_metadata_provider import SQLiteModelMetadataProvider
    from py.utils.constants import EMPTY_HASH_SHA256

    db_path = tmp_path / "civitai.db"
    provider = SQLiteModelMetadataProvider(str(db_path))

    result, error = await provider.get_model_by_hash(EMPTY_HASH_SHA256)

    assert result is None
    assert error == "Model not found"
    # The guard runs before the connection is opened.
    assert not db_path.exists()


@pytest.mark.asyncio
async def test_sqlite_provider_returns_version_publication_date(tmp_path):
    from py.services.model_metadata_provider import SQLiteModelMetadataProvider

    db_path = tmp_path / "civitai.db"
    with sqlite3.connect(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE models (id INTEGER, name TEXT, type TEXT, data TEXT, username TEXT);
            CREATE TABLE model_versions (
                id INTEGER, model_id INTEGER, name TEXT, base_model TEXT,
                data TEXT, position INTEGER, published_at TEXT
            );
            CREATE TABLE model_files (id INTEGER, version_id INTEGER, type TEXT, data TEXT);
            """
        )
        conn.execute(
            "INSERT INTO models VALUES (?, ?, ?, ?, ?)",
            (10, "Model", "LORA", json.dumps({"tags": []}), "creator"),
        )
        conn.execute(
            "INSERT INTO model_versions VALUES (?, ?, ?, ?, ?, ?, ?)",
            (20, 10, "v1", "SDXL", "{}", 1, "2024-01-02T03:04:05Z"),
        )

    provider = SQLiteModelMetadataProvider(str(db_path))
    result, error = await provider.get_model_version_info("20")

    assert error is None
    assert result is not None
    assert result["publishedAt"] == "2024-01-02T03:04:05Z"

    versions = await provider.get_model_versions("10")
    assert versions is not None
    assert versions["modelVersions"][0]["publishedAt"] == "2024-01-02T03:04:05Z"
