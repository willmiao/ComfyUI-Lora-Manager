"""Tests for persistent webui_ui_mode settings and preview cookie sync."""

from __future__ import annotations

import copy
from http.cookies import SimpleCookie
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from py.routes.handlers.misc_handlers import SettingsHandler
from py.routes.webui_next import (
    UI_COOKIE_MAX_AGE,
    UI_COOKIE_NAME,
    apply_preview_cookie_for_mode,
)
from py.services.settings_manager import DEFAULT_SETTINGS


class InMemorySettings:
    """Minimal settings service seeded from DEFAULT_SETTINGS."""

    def __init__(self, overrides: dict[str, Any] | None = None) -> None:
        self._values = copy.deepcopy(DEFAULT_SETTINGS)
        if overrides:
            self._values.update(overrides)
        self.set_calls: list[tuple[str, Any]] = []
        self.settings_file = "/tmp/settings.json"

    def keys(self):
        return self._values.keys()

    def get(self, key: str, default: Any = None) -> Any:
        return self._values.get(key, default)

    def set(self, key: str, value: Any) -> None:
        self.set_calls.append((key, value))
        self._values[key] = value

    def delete(self, key: str) -> None:
        self._values.pop(key, None)

    def get_startup_messages(self) -> list[Any]:
        return []


async def _noop_async(*_args: Any, **_kwargs: Any) -> None:
    return None


def _make_cookie_header(response: Any) -> str:
    cookies = response.headers.getall("Set-Cookie", [])
    matching = [c for c in cookies if c.startswith(f"{UI_COOKIE_NAME}=")]
    assert matching, f"Expected Set-Cookie for {UI_COOKIE_NAME}, got {cookies}"
    return matching[-1]


@pytest.fixture
async def client(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "py.routes.handlers.misc_handlers.config.get_other_models_availability",
        lambda: {"available": False},
    )
    settings = InMemorySettings()
    handler = SettingsHandler(
        settings_service=settings,
        metadata_provider_updater=_noop_async,
        downloader_factory=lambda: _noop_async(),
    )
    app = web.Application()
    app.router.add_get("/api/lm/settings", handler.get_settings)
    app.router.add_post("/api/lm/settings", handler.update_settings)
    test_client = TestClient(TestServer(app))
    await test_client.start_server()
    try:
        yield test_client, settings
    finally:
        await test_client.close()


def test_default_settings_webui_ui_mode_is_legacy() -> None:
    assert DEFAULT_SETTINGS["webui_ui_mode"] == "legacy"


def test_apply_preview_cookie_for_mode() -> None:
    response = web.Response()
    apply_preview_cookie_for_mode(response, "next")
    morsel = response.cookies[UI_COOKIE_NAME]
    assert morsel.value == "1"
    assert morsel["path"] == "/"
    assert morsel["httponly"] is True
    assert int(morsel["max-age"]) == UI_COOKIE_MAX_AGE
    assert morsel["samesite"].lower() == "lax"

    apply_preview_cookie_for_mode(response, "legacy")
    cleared = response.cookies[UI_COOKIE_NAME]
    assert cleared.value == ""
    assert int(cleared["max-age"]) == 0
    assert cleared["path"] == "/"

    with pytest.raises(ValueError):
        apply_preview_cookie_for_mode(web.Response(), "invalid")


@pytest.mark.asyncio
async def test_post_next_persists_and_sets_cookie(client) -> None:
    test_client, settings = client
    response = await test_client.post(
        "/api/lm/settings", json={"webui_ui_mode": "next"}
    )
    assert response.status == 200
    assert (await response.json())["success"] is True
    assert settings.get("webui_ui_mode") == "next"
    assert ("webui_ui_mode", "next") in settings.set_calls

    header = _make_cookie_header(response)
    parsed = SimpleCookie(header)
    morsel = parsed[UI_COOKIE_NAME]
    assert morsel.value == "1"
    assert morsel["path"] == "/"
    assert morsel["httponly"] is True

    get_response = await test_client.get("/api/lm/settings")
    payload = await get_response.json()
    assert payload["settings"]["webui_ui_mode"] == "next"


@pytest.mark.asyncio
async def test_post_legacy_clears_cookie(client) -> None:
    test_client, settings = client
    # Seed a preview cookie via mode=next first.
    await test_client.post("/api/lm/settings", json={"webui_ui_mode": "next"})
    jar = test_client.session.cookie_jar
    base_url = test_client.make_url("/")
    assert jar.filter_cookies(base_url).get(UI_COOKIE_NAME)

    response = await test_client.post(
        "/api/lm/settings", json={"webui_ui_mode": "legacy"}
    )
    assert response.status == 200
    assert (await response.json())["success"] is True
    assert settings.get("webui_ui_mode") == "legacy"

    header = _make_cookie_header(response)
    parsed = SimpleCookie(header)
    morsel = parsed[UI_COOKIE_NAME]
    assert int(morsel["max-age"]) == 0 or morsel["expires"]

    cookies = jar.filter_cookies(base_url)
    cookie = cookies.get(UI_COOKIE_NAME)
    assert cookie is None or cookie.value != "1"


@pytest.mark.asyncio
async def test_post_same_value_still_restores_cookie(client) -> None:
    test_client, settings = client
    # Persisted value is already "next", but the cookie jar is empty (manually cleared).
    settings._values["webui_ui_mode"] = "next"
    assert UI_COOKIE_NAME not in test_client.session.cookie_jar

    response = await test_client.post(
        "/api/lm/settings", json={"webui_ui_mode": "next"}
    )
    assert response.status == 200
    assert (await response.json())["success"] is True
    # Unchanged value skips redundant persistence, but still sets the cookie.
    assert settings.set_calls == []
    morsel = SimpleCookie(_make_cookie_header(response))[UI_COOKIE_NAME]
    assert morsel.value == "1"
    assert morsel["httponly"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize("bad_value", ["foo", "NEXT", "", None, 1, True])
async def test_post_invalid_webui_ui_mode_rejected_atomically(
    client, bad_value: Any
) -> None:
    test_client, settings = client
    # Seed existing cookie to prove rejection does not touch it either.
    await test_client.post("/api/lm/settings", json={"webui_ui_mode": "next"})
    settings.set_calls.clear()

    response = await test_client.post(
        "/api/lm/settings",
        json={"language": "fr", "webui_ui_mode": bad_value},
    )
    assert response.status == 400
    payload = await response.json()
    assert payload["success"] is False
    assert payload["error"] == "webui_ui_mode must be 'next' or 'legacy'"
    # Atomic validation before any writes: neither key was persisted.
    assert settings.set_calls == []
    assert settings.get("webui_ui_mode") == "next"
    assert settings.get("language") == DEFAULT_SETTINGS["language"]
    assert not [
        h for h in response.headers.getall("Set-Cookie", [])
        if h.startswith(f"{UI_COOKIE_NAME}=")
    ]


@pytest.mark.asyncio
async def test_get_settings_includes_default_webui_ui_mode(client) -> None:
    test_client, _ = client
    response = await test_client.get("/api/lm/settings")
    assert response.status == 200
    payload = await response.json()
    assert payload["success"] is True
    assert payload["settings"]["webui_ui_mode"] == "legacy"


@pytest.mark.asyncio
async def test_switching_ui_mode_preserves_dismissed_banners(client) -> None:
    """The brand-menu switch is a pure UI mode toggle; it never touches banner state."""
    test_client, settings = client
    settings._values["dismissed_banners"] = ["user-dismissed-banner"]

    await test_client.post("/api/lm/settings", json={"webui_ui_mode": "next"})
    response = await test_client.post(
        "/api/lm/settings", json={"webui_ui_mode": "legacy"}
    )
    assert response.status == 200
    assert settings.get("webui_ui_mode") == "legacy"
    assert settings.get("dismissed_banners") == ["user-dismissed-banner"]
