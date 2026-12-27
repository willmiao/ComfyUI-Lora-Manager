"""Tests for the opt-in next-generation WebUI preview at /loras?ui=next."""

from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any, AsyncIterator, Dict, List, Optional

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from py.routes import webui_next
from py.routes.webui_next import (
    PREVIEW_PAGE_PATHS,
    UI_COOKIE_MAX_AGE,
    UI_COOKIE_NAME,
    WebuiNextShellRenderer,
    WebuiNextUnavailable,
    create_webui_next_middleware,
    register_webui_next_middleware,
    webui_next_preview,
)

_SAMPLE_MANIFEST: Dict[str, Dict[str, Any]] = {
    "index.html": {
        "file": "assets/index-abc123.js",
        "name": "index",
        "src": "index.html",
        "isEntry": True,
        "css": ["assets/index-abc123.css"],
        "imports": ["_vendor-111.js"],
        "dynamicImports": ["assets/recipes-xyz.js"],
    },
    "_vendor-111.js": {
        "file": "assets/vendor-111.js",
        "name": "vendor",
        "css": ["assets/vendor-111.css"],
        "imports": ["_shared-222.js"],
    },
    "_shared-222.js": {
        "file": "assets/shared-222.js",
        "name": "shared",
    },
}


def _write_manifest(static_root: Path, manifest: Dict[str, Any]) -> Path:
    webui_dir = static_root / "webui"
    webui_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = webui_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    return manifest_path


def _write_asset(static_root: Path, relative_path: str, content: str = "/* asset */") -> None:
    asset_path = static_root / "webui" / relative_path
    asset_path.parent.mkdir(parents=True, exist_ok=True)
    asset_path.write_text(content, encoding="utf-8")


def _prepare_sample_build(static_root: Path) -> None:
    _write_manifest(static_root, _SAMPLE_MANIFEST)
    for chunk in _SAMPLE_MANIFEST.values():
        _write_asset(static_root, chunk["file"], f"// {chunk['file']}")
        for css_path in chunk.get("css", []):
            _write_asset(static_root, css_path, f"/* {css_path} */")


# ---------------------------------------------------------------------------
# Shell renderer tests
# ---------------------------------------------------------------------------


def test_renderer_builds_shell_from_vite_manifest(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    renderer = WebuiNextShellRenderer(static_root=static_root)
    shell = renderer.render("/loras")

    # Mount point and module entry.
    assert '<div id="app">' in shell
    assert (
        '<script type="module" src="loras_static/webui/assets/index-abc123.js"></script>'
        in shell
    )

    # Entry + imported chunk styles, in dependency order, deduplicated.
    assert (
        '<link rel="stylesheet" href="loras_static/webui/assets/index-abc123.css">'
        in shell
    )
    assert (
        '<link rel="stylesheet" href="loras_static/webui/assets/vendor-111.css">'
        in shell
    )
    assert (
        '<link rel="modulepreload" href="loras_static/webui/assets/vendor-111.js">'
        in shell
    )
    assert (
        '<link rel="modulepreload" href="loras_static/webui/assets/shared-222.js">'
        in shell
    )

    # Asset URLs are relative, never root-absolute, so subpath proxies work.
    assert 'src="/' not in shell
    assert 'href="/' not in shell

    # Theme pre-paint bootstrap mirrors legacy templates/base.html keys/behavior.
    assert "lora_manager_theme" in shell
    assert "lora_manager_theme_preset" in shell
    assert "data-theme" in shell
    assert "data-theme-preset" in shell
    assert "prefers-color-scheme: dark" in shell
    assert "document.documentElement.setAttribute('data-theme', 'dark')" in shell


def test_renderer_inlines_boot_skeleton_without_external_assets(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)
    renderer = WebuiNextShellRenderer(static_root=static_root)
    shell = renderer.render("/loras")

    app_start = shell.index('<div id="app">')
    app_end = shell.index('<script type="module"')
    mount_inner = shell[app_start:app_end]
    assert 'id="lm-boot-skeleton"' in mount_inner
    assert 'id="lm-sk-style"' in mount_inner
    assert 'class="lm-sk-brand">LoRA Manager</span>' in mount_inner
    assert '<link' not in mount_inner
    assert 'src=' not in mount_inner
    assert 'prefers-reduced-motion:reduce' in mount_inner


def test_renderer_exposes_app_version_for_doctor_client_check(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    renderer = WebuiNextShellRenderer(
        static_root=static_root,
        version_getter=lambda: '1.2.3-abc"def',
    )
    shell = renderer.render("/loras")

    assert '<body data-app-version="1.2.3-abc&quot;def">' in shell

    # Legacy head contract: viewport, COOP/COEP, favicon.
    assert 'name="viewport"' in shell
    assert 'http-equiv="Cross-Origin-Opener-Policy" content="same-origin"' in shell
    assert 'http-equiv="Cross-Origin-Embedder-Policy" content="require-corp"' in shell
    assert (
        'href="loras_static/images/favicon-32x32.png"' in shell
        and 'rel="icon"' in shell
    )

    assets = renderer.load_assets()
    assert assets.entry_script == "assets/index-abc123.js"
    assert assets.styles == (
        "assets/index-abc123.css",
        "assets/vendor-111.css",
    )
    assert assets.modulepreloads == (
        "assets/vendor-111.js",
        "assets/shared-222.js",
    )


def test_renderer_accepts_manifest_path_and_relative_prefix(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    renderer = WebuiNextShellRenderer(
        manifest_path=static_root / "webui" / "manifest.json"
    )
    nested_shell = renderer.render("/loras/recipes")

    assert (
        'src="../loras_static/webui/assets/index-abc123.js"' in nested_shell
    )
    assert (
        'href="../loras_static/webui/assets/index-abc123.css"' in nested_shell
    )
    assert (
        'href="../loras_static/images/favicon-32x32.png"' in nested_shell
    )
    assert 'src="/' not in nested_shell
    assert 'href="/' not in nested_shell


def test_renderer_supports_minimal_manifest_without_css_or_imports(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _write_manifest(static_root, {"index.html": {"file": "assets/index.js"}})
    _write_asset(static_root, "assets/index.js")

    shell = WebuiNextShellRenderer(static_root=static_root).render("/loras")

    assert 'src="loras_static/webui/assets/index.js"' in shell
    assert 'rel="stylesheet"' not in shell
    assert 'rel="modulepreload"' not in shell
    assert '<div id="app">' in shell


def test_renderer_handles_cyclic_imports(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _write_manifest(
        static_root,
        {
            "index.html": {"file": "assets/index.js", "imports": ["_a.js"]},
            "_a.js": {"file": "assets/a.js", "imports": ["_b.js"]},
            "_b.js": {"file": "assets/b.js", "imports": ["_a.js"]},
        },
    )
    for name in ("assets/index.js", "assets/a.js", "assets/b.js"):
        _write_asset(static_root, name)

    assets = WebuiNextShellRenderer(static_root=static_root).load_assets()

    assert assets.modulepreloads == ("assets/a.js", "assets/b.js")


@pytest.mark.parametrize(
    "bad_path",
    [
        "../evil.js",
        "assets/../../evil.js",
        "/etc/passwd",
        "assets\\evil.js",
        "assets//evil.js",
        "./assets/index.js",
        "",
    ],
)
def test_renderer_rejects_unsafe_entry_asset_paths(tmp_path: Path, bad_path: str) -> None:
    static_root = tmp_path / "static"
    _write_manifest(static_root, {"index.html": {"file": bad_path}})

    renderer = WebuiNextShellRenderer(static_root=static_root)
    with pytest.raises(WebuiNextUnavailable):
        renderer.load_assets()


def test_renderer_rejects_unsafe_css_and_import_paths(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _write_asset(static_root, "assets/index.js")

    _write_manifest(
        static_root,
        {"index.html": {"file": "assets/index.js", "css": ["../evil.css"]}},
    )
    with pytest.raises(WebuiNextUnavailable):
        WebuiNextShellRenderer(static_root=static_root).load_assets()

    nested_root = tmp_path / "nested-static"
    _write_asset(nested_root, "assets/index.js")
    _write_manifest(
        nested_root,
        {
            "index.html": {"file": "assets/index.js", "imports": ["_bad.js"]},
            "_bad.js": {"file": "assets/../../evil.js"},
        },
    )
    with pytest.raises(WebuiNextUnavailable):
        WebuiNextShellRenderer(static_root=nested_root).load_assets()


def test_renderer_rejects_missing_manifest_entry_import_and_asset(tmp_path: Path) -> None:
    static_root = tmp_path / "static"

    # Missing manifest file altogether.
    with pytest.raises(WebuiNextUnavailable):
        WebuiNextShellRenderer(static_root=static_root).load_assets()

    # Manifest without the index.html entry.
    _write_manifest(static_root, {"other.js": {"file": "assets/other.js"}})
    with pytest.raises(WebuiNextUnavailable):
        WebuiNextShellRenderer(static_root=static_root).load_assets()

    # Entry is declared but the built file is absent.
    _write_manifest(static_root, {"index.html": {"file": "assets/index.js"}})
    with pytest.raises(WebuiNextUnavailable):
        WebuiNextShellRenderer(static_root=static_root).load_assets()

    # Referenced import key is not in the manifest.
    _write_asset(static_root, "assets/index.js")
    _write_manifest(
        static_root,
        {"index.html": {"file": "assets/index.js", "imports": ["_missing.js"]}},
    )
    with pytest.raises(WebuiNextUnavailable):
        WebuiNextShellRenderer(static_root=static_root).load_assets()


def test_renderer_rejects_invalid_manifest_json(tmp_path: Path) -> None:
    webui_dir = tmp_path / "static" / "webui"
    webui_dir.mkdir(parents=True)
    (webui_dir / "manifest.json").write_text("{not valid json", encoding="utf-8")

    with pytest.raises(WebuiNextUnavailable):
        WebuiNextShellRenderer(static_root=tmp_path / "static").load_assets()


# ---------------------------------------------------------------------------
# Middleware tests
# ---------------------------------------------------------------------------


async def _legacy_loras(request: web.Request) -> web.Response:
    return web.Response(
        text="<html><body>legacy-loras</body></html>",
        content_type="text/html",
    )


async def _legacy_post(request: web.Request) -> web.Response:
    return web.Response(text="legacy-post", content_type="text/html")


async def _legacy_recipes(request: web.Request) -> web.Response:
    return web.Response(
        text="<html><body>legacy-recipes</body></html>",
        content_type="text/html",
    )


async def _legacy_api(request: web.Request) -> web.Response:
    return web.json_response({"legacy": True})


def _build_app(static_root: Optional[Path]) -> web.Application:
    renderer = WebuiNextShellRenderer(
        static_root=static_root if static_root is not None else Path("/nonexistent-webui-preview")
    )
    app = web.Application(middlewares=[create_webui_next_middleware(renderer)])
    app.router.add_get("/loras", _legacy_loras)
    app.router.add_get(
        "/checkpoints",
        lambda request: web.Response(text="legacy-checkpoints", content_type="text/html"),
    )
    app.router.add_get(
        "/embeddings",
        lambda request: web.Response(text="legacy-embeddings", content_type="text/html"),
    )
    for page in ("/other", "/workflows", "/wildcards"):
        app.router.add_get(
            page,
            lambda request, marker=page: web.Response(text=f"legacy{marker}", content_type="text/html"),
        )
    app.router.add_post("/loras", _legacy_post)
    app.router.add_get("/loras/recipes", _legacy_recipes)
    app.router.add_get(
        "/recipes",
        lambda request: web.Response(text="legacy/recipes", content_type="text/html"),
    )
    app.router.add_get(
        "/statistics",
        lambda request: web.Response(text="legacy-statistics", content_type="text/html"),
    )
    app.router.add_get("/api/lm/loras/list", _legacy_api)
    if static_root is not None and static_root.is_dir():
        app.router.add_static("/loras_static", static_root)
    return app


@asynccontextmanager
async def _preview_client(static_root: Optional[Path]) -> AsyncIterator[TestClient[Any, Any]]:
    server = TestServer(_build_app(static_root))
    client = TestClient(server)
    await client.start_server()
    try:
        yield client
    finally:
        await client.close()


def _assert_preview_cookie_set(response: Any) -> None:
    morsel = response.cookies[UI_COOKIE_NAME]
    assert morsel.value == "1"
    assert morsel["path"] == "/"
    assert morsel["max-age"] == str(UI_COOKIE_MAX_AGE)
    assert morsel["httponly"] is True
    assert morsel["samesite"] == "Lax"


def _assert_preview_cookie_cleared(response: Any) -> None:
    morsel = response.cookies[UI_COOKIE_NAME]
    assert morsel.value == ""
    assert morsel["max-age"] == "0"
    assert morsel["path"] == "/"


async def test_ui_next_serves_shell_and_sets_preview_cookie(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get("/loras", params={"ui": "next"})
        body = await response.text()

    assert response.status == 200
    assert response.headers["Content-Type"].startswith("text/html")
    assert response.headers["Cache-Control"] == "no-store"
    _assert_preview_cookie_set(response)
    assert '<div id="app">' in body
    assert 'src="loras_static/webui/assets/index-abc123.js"' in body
    assert "legacy-loras" not in body


async def test_shell_asset_urls_resolve_through_loras_static_route(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        shell_response = await client.get("/loras", params={"ui": "next"})
        shell = await shell_response.text()
        asset_path = "loras_static/webui/assets/index-abc123.js"
        assert f'src="{asset_path}"' in shell

        asset_response = await client.get(f"/{asset_path}")
        asset_body = await asset_response.text()

    assert asset_response.status == 200
    assert asset_body == "// assets/index-abc123.js"


async def test_cookie_only_request_serves_shell_without_resetting_cookie(
    tmp_path: Path,
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get(
            "/loras", headers={"Cookie": f"{UI_COOKIE_NAME}=1"}
        )
        body = await response.text()

    assert response.status == 200
    assert response.headers["Cache-Control"] == "no-store"
    assert UI_COOKIE_NAME not in response.cookies
    assert 'src="loras_static/webui/assets/index-abc123.js"' in body


async def test_request_without_opt_in_uses_legacy_handler(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get("/loras")
        body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert UI_COOKIE_NAME not in response.cookies
    assert response.headers.get("Cache-Control") != "no-store"


@pytest.mark.parametrize(
    "cookie_header",
    [
        f"{UI_COOKIE_NAME}=1",
        None,
    ],
)
async def test_ui_legacy_bypasses_shell_without_clearing_preview_cookie(
    tmp_path: Path, cookie_header: Optional[str]
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)
    headers = {"Cookie": cookie_header} if cookie_header else {}

    async with _preview_client(static_root) as client:
        response = await client.get(
            "/loras",
            params={"ui": "legacy", "model": "detail-link"},
            headers=headers,
        )
        body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert 'src="loras_static/webui/' not in body
    assert response.headers.get("Cache-Control") != "no-store"
    # A legacy bridge request must leave the stored preview preference alone.
    assert UI_COOKIE_NAME not in response.cookies


async def test_ui_legacy_bridge_keeps_preview_serving_on_next_visit(
    tmp_path: Path,
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        # ``ui=next`` sets the cookie; opening a classic page link with
        # ``ui=legacy`` must not poison the preference for subsequent visits.
        first = await client.get("/loras", params={"ui": "next"})
        await first.text()
        _assert_preview_cookie_set(first)

        bridge = await client.get(
            "/loras", params={"ui": "legacy", "model": "detail-link"}
        )
        bridge_body = await bridge.text()
        assert "legacy-loras" in bridge_body
        assert UI_COOKIE_NAME not in bridge.cookies

        # The browser still carries lm_ui_next, so a plain visit resumes the SPA.
        again = await client.get("/loras")
        again_body = await again.text()

    assert again.status == 200
    assert again.headers["Cache-Control"] == "no-store"
    assert '<div id="app">' in again_body
    assert "legacy-loras" not in again_body


async def test_ui_exit_bypasses_shell_and_clears_cookie_persistently(
    tmp_path: Path,
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        preview = await client.get("/loras", params={"ui": "next"})
        await preview.text()
        _assert_preview_cookie_set(preview)

        leave = await client.get("/loras", params={"ui": "exit"})
        leave_body = await leave.text()
        assert "legacy-loras" in leave_body
        assert 'src="loras_static/webui/' not in leave_body
        assert leave.headers.get("Cache-Control") != "no-store"
        _assert_preview_cookie_cleared(leave)

        # The cookie is gone, so the next visit stays on the legacy UI.
        after = await client.get("/loras")
        after_body = await after.text()

    assert "legacy-loras" in after_body
    assert '<div id="app">' not in after_body


async def test_ui_legacy_with_clear_preview_clears_cookie_persistently(
    tmp_path: Path,
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        preview = await client.get("/loras", params={"ui": "next"})
        await preview.text()
        _assert_preview_cookie_set(preview)

        leave = await client.get(
            "/loras", params={"ui": "legacy", "clear_preview": "1"}
        )
        leave_body = await leave.text()
        assert "legacy-loras" in leave_body
        _assert_preview_cookie_cleared(leave)

        after = await client.get("/loras")
        after_body = await after.text()

    assert "legacy-loras" in after_body
    assert '<div id="app">' not in after_body


async def test_missing_manifest_falls_back_to_legacy_without_cookie(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    static_root = tmp_path / "static-without-build"

    with caplog.at_level(logging.WARNING, logger="py.routes.webui_next"):
        async with _preview_client(static_root) as client:
            response = await client.get("/loras", params={"ui": "next"})
            body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert UI_COOKIE_NAME not in response.cookies
    assert response.headers.get("Cache-Control") != "no-store"
    assert any(
        "WebUI preview unavailable" in record.message for record in caplog.records
    )


async def test_missing_asset_falls_back_to_legacy(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _write_manifest(
        static_root,
        {"index.html": {"file": "assets/index.js", "css": ["assets/index.css"]}},
    )
    _write_asset(static_root, "assets/index.js")
    # assets/index.css is deliberately missing.

    async with _preview_client(static_root) as client:
        response = await client.get("/loras", params={"ui": "next"})
        body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert UI_COOKIE_NAME not in response.cookies
    assert response.headers.get("Cache-Control") != "no-store"


async def test_cookie_preview_falls_back_when_build_is_broken(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _write_manifest(static_root, {"index.html": {"file": "../outside.js"}})

    async with _preview_client(static_root) as client:
        response = await client.get(
            "/loras", headers={"Cookie": f"{UI_COOKIE_NAME}=1"}
        )
        body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert UI_COOKIE_NAME not in response.cookies


@pytest.mark.parametrize(
    "method, path, expected",
    [
        ("GET", "/api/lm/loras/list?ui=next", '"legacy": true'),
        ("POST", "/loras?ui=next", "legacy-post"),
    ],
)
async def test_non_allowlisted_routes_are_unaffected(
    tmp_path: Path, method: str, path: str, expected: str
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.request(method, path)
        body = await response.text()

    assert response.status == 200
    assert expected in body
    assert '<div id="app">' not in body
    assert UI_COOKIE_NAME not in response.cookies


async def test_static_asset_requests_are_unaffected(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get(
            "/loras_static/webui/assets/index-abc123.js", params={"ui": "next"}
        )
        body = await response.text()

    assert response.status == 200
    assert body == "// assets/index-abc123.js"
    assert UI_COOKIE_NAME not in response.cookies


async def test_head_request_serves_shell_and_sets_cookie(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.head("/loras", params={"ui": "next"})

    assert response.status == 200
    assert response.headers["Content-Type"].startswith("text/html")
    assert response.headers["Cache-Control"] == "no-store"
    _assert_preview_cookie_set(response)
    assert await response.text() == ""


async def test_default_module_middleware_uses_static_root(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)
    monkeypatch.setattr(webui_next, "DEFAULT_STATIC_ROOT", static_root)

    app = web.Application(middlewares=[webui_next_preview])
    app.router.add_get("/loras", _legacy_loras)
    server = TestServer(app)
    client = TestClient(server)
    await client.start_server()
    try:
        response = await client.get("/loras", params={"ui": "next"})
        body = await response.text()
    finally:
        await client.close()

    assert '<div id="app">' in body
    assert "legacy-loras" not in body


# ---------------------------------------------------------------------------
# Registration / allowlist tests
# ---------------------------------------------------------------------------


def test_preview_allowlist_covers_native_model_pages() -> None:
    assert PREVIEW_PAGE_PATHS == frozenset(
        {
            "/loras",
            "/checkpoints",
            "/embeddings",
            "/other",
            "/workflows",
            "/wildcards",
            "/recipes",
            "/loras/recipes",
            "/statistics",
        }
    )


@pytest.mark.parametrize(
    ("path", "legacy_marker"),
    [
        ("/checkpoints", "legacy-checkpoints"),
        ("/embeddings", "legacy-embeddings"),
        ("/other", "legacy/other"),
        ("/workflows", "legacy/workflows"),
        ("/wildcards", "legacy/wildcards"),
        ("/recipes", "legacy/recipes"),
        ("/loras/recipes", "legacy-recipes"),
        ("/statistics", "legacy-statistics"),
    ],
)
async def test_checkpoints_and_embeddings_preview_shell_and_legacy_bridge(
    tmp_path: Path, path: str, legacy_marker: str
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get(path, params={"ui": "next"})
        body = await response.text()
        assert response.status == 200
        assert '<div id="app">' in body
        assert legacy_marker not in body
        _assert_preview_cookie_set(response)

        cookie_only = await client.get(path)
        assert '<div id="app">' in await cookie_only.text()

        bridged = await client.get(path, params={"ui": "legacy"})
        assert legacy_marker in await bridged.text()


def test_register_middleware_is_idempotent() -> None:
    app = web.Application()
    assert register_webui_next_middleware(app) is True
    assert register_webui_next_middleware(app) is False
    assert list(app.middlewares).count(webui_next_preview) == 1


async def test_lora_manager_add_routes_registers_middleware_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from py import lora_manager

    app = web.Application()
    monkeypatch.setattr(
        lora_manager.PromptServer, "instance", SimpleNamespace(app=app)
    )

    recorded_static: List[str] = []
    recorded_get: List[str] = []

    def _record_static(path: str, directory: str, *args: Any, **kwargs: Any) -> Any:
        recorded_static.append(path)
        return SimpleNamespace()

    def _record_get(path: str, handler: Any, *args: Any, **kwargs: Any) -> Any:
        recorded_get.append(path)
        return SimpleNamespace()

    monkeypatch.setattr(app.router, "add_static", _record_static)
    monkeypatch.setattr(app.router, "add_get", _record_get)
    monkeypatch.setattr(
        lora_manager.settings,
        "get",
        lambda key, default=None: default,
    )
    monkeypatch.setattr(
        lora_manager, "register_default_model_types", lambda: None
    )
    monkeypatch.setattr(
        lora_manager.ModelServiceFactory, "setup_all_routes", lambda app_: None
    )

    class _NoopRoutes:
        @staticmethod
        def setup_routes(app_: web.Application, **kwargs: Any) -> None:
            return None

    for attr in (
        "StatsRoutes",
        "RecipeRoutes",
        "UpdateRoutes",
        "MiscRoutes",
        "PendingDeleteRoutes",
        "ExampleImagesRoutes",
        "PreviewRoutes",
    ):
        monkeypatch.setattr(lora_manager, attr, _NoopRoutes)

    async def _ws_noop(request: web.Request) -> web.Response:  # pragma: no cover
        return web.Response(status=204)

    monkeypatch.setattr(
        lora_manager,
        "ws_manager",
        SimpleNamespace(
            handle_connection=_ws_noop,
            handle_download_connection=_ws_noop,
            handle_init_connection=_ws_noop,
        ),
    )

    asyncio_logger = logging.getLogger("asyncio")
    original_filters = list(asyncio_logger.filters)
    try:
        lora_manager.LoraManager.add_routes()
        middlewares = list(app.middlewares)
        assert middlewares.count(webui_next_preview) == 1
        assert middlewares[-1] is webui_next_preview

        # Repeated add_routes() calls must not register the middleware twice.
        lora_manager.LoraManager.add_routes()
        assert list(app.middlewares).count(webui_next_preview) == 1
    finally:
        asyncio_logger.filters[:] = original_filters
