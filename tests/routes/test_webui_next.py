"""Tests for the Studio Console WebUI shell middleware and shell renderer."""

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
from yarl import URL

from py.routes import webui_next
from py.routes.webui_next import (
    DEFAULT_UI_MODE,
    PREVIEW_PAGE_PATHS,
    UI_MODE_COOKIE_NAME,
    WebuiNextShellRenderer,
    WebuiNextUnavailable,
    create_webui_next_middleware,
    register_webui_next_middleware,
    resolve_ui_mode,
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
    assert "var presetIds = ['default', 'nord'" in shell
    assert "'dusk', 'phosphor']" in shell
    assert "lora_manager_custom_accent_derived" in shell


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


def _pref_cookie(mode: str) -> Dict[str, str]:
    return {"Cookie": f"{UI_MODE_COOKIE_NAME}={mode}"}


async def test_default_mode_serves_legacy(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get("/loras")
        body = await response.text()

    assert DEFAULT_UI_MODE == "legacy"
    assert response.status == 200
    assert "legacy-loras" in body
    assert '<div id="app">' not in body
    assert UI_MODE_COOKIE_NAME not in response.cookies
    assert response.headers.get("Cache-Control") != "no-store"


async def test_next_cookie_serves_shell_without_setting_cookie(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get("/loras", headers=_pref_cookie("next"))
        body = await response.text()

    assert response.status == 200
    assert response.headers["Content-Type"].startswith("text/html")
    assert response.headers["Cache-Control"] == "no-store"
    assert UI_MODE_COOKIE_NAME not in response.cookies
    assert '<div id="app">' in body
    assert 'src="loras_static/webui/assets/index-abc123.js"' in body
    assert "legacy-loras" not in body


async def test_legacy_cookie_serves_legacy(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get("/loras", headers=_pref_cookie("legacy"))
        body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert '<div id="app">' not in body


async def test_invalid_cookie_falls_back_to_default(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get("/loras", headers=_pref_cookie("bogus"))
        body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body


async def test_query_ui_next_sets_cookie_and_redirects_to_clean_url(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get(
            "/loras",
            params=[
                ("folder", "pack name"),
                ("ui", "next"),
                ("tag_include", "a"),
                ("tag_include", "b"),
            ],
            allow_redirects=False,
        )
        location = response.headers["Location"]
        landed = await client.get(location, allow_redirects=False)
        landed_body = await landed.text()

    assert response.status == 302
    assert response.headers["Cache-Control"] == "no-store"
    clean_url = URL(location)
    assert clean_url.path == "/loras"
    assert "ui" not in clean_url.query
    assert clean_url.query["folder"] == "pack name"
    assert clean_url.query.getall("tag_include") == ["a", "b"]

    morsel = response.cookies[UI_MODE_COOKIE_NAME]
    assert morsel.value == "next"
    assert morsel["path"] == "/"
    assert int(morsel["max-age"]) == webui_next.UI_MODE_COOKIE_MAX_AGE
    assert morsel["samesite"].lower() == "lax"
    assert not morsel["httponly"]

    assert landed.status == 200
    assert '<div id="app">' in landed_body


async def test_query_ui_legacy_persists_and_lands_on_classic_recipes(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        opt_in = await client.get("/loras?ui=next")
        assert '<div id="app">' in await opt_in.text()

        switch = await client.get("/recipes?ui=legacy&folder=pack", allow_redirects=False)
        first_location = switch.headers["Location"]
        second = await client.get(first_location, allow_redirects=False)
        landed = await client.get(second.headers["Location"])
        landed_body = await landed.text()

    assert switch.status == 302
    assert switch.cookies[UI_MODE_COOKIE_NAME].value == "legacy"
    assert first_location == "/recipes?folder=pack"
    assert second.status == 302
    assert second.headers["Location"] == "/loras/recipes?folder=pack"
    assert landed.status == 200
    assert "legacy-recipes" in landed_body


async def test_invalid_or_non_get_ui_params_are_ignored(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        invalid = await client.get(
            "/loras?ui=bogus", headers=_pref_cookie("next"), allow_redirects=False
        )
        invalid_body = await invalid.text()
        post = await client.post(
            "/loras?ui=next", allow_redirects=False
        )
        post_body = await post.text()
        api = await client.get(
            "/api/lm/loras/list?ui=legacy", headers=_pref_cookie("next")
        )
        api_body = await api.json()

    assert invalid.status == 200
    assert '<div id="app">' in invalid_body
    assert UI_MODE_COOKIE_NAME not in invalid.cookies

    assert post.status == 200
    assert post_body == "legacy-post"
    assert UI_MODE_COOKIE_NAME not in post.cookies

    assert api.status == 200
    assert api_body == {"legacy": True}


async def test_resolve_ui_mode_only_honors_valid_cookie(tmp_path: Path) -> None:
    from types import SimpleNamespace

    request = SimpleNamespace(cookies={UI_MODE_COOKIE_NAME: "next"})
    assert resolve_ui_mode(request) == "next"
    request = SimpleNamespace(cookies={UI_MODE_COOKIE_NAME: "bogus"})
    assert resolve_ui_mode(request) == DEFAULT_UI_MODE
    request = SimpleNamespace(cookies={})
    assert resolve_ui_mode(request) == DEFAULT_UI_MODE


async def test_shell_asset_urls_resolve_through_loras_static_route(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        shell_response = await client.get("/loras", headers=_pref_cookie("next"))
        shell = await shell_response.text()
        asset_path = "loras_static/webui/assets/index-abc123.js"
        assert f'src="{asset_path}"' in shell

        asset_response = await client.get(f"/{asset_path}")
        asset_body = await asset_response.text()

    assert asset_response.status == 200
    assert asset_body == "// assets/index-abc123.js"


async def test_missing_manifest_falls_back_to_legacy(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    static_root = tmp_path / "static-without-build"

    with caplog.at_level(logging.WARNING, logger="py.routes.webui_next"):
        async with _preview_client(static_root) as client:
            response = await client.get("/loras", headers=_pref_cookie("next"))
            body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert UI_MODE_COOKIE_NAME not in response.cookies
    assert response.headers.get("Cache-Control") != "no-store"
    assert any(
        "WebUI build unavailable" in record.message for record in caplog.records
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
        response = await client.get("/loras", headers=_pref_cookie("next"))
        body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert UI_MODE_COOKIE_NAME not in response.cookies
    assert response.headers.get("Cache-Control") != "no-store"


async def test_broken_build_falls_back_when_cookie_selects_next(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _write_manifest(static_root, {"index.html": {"file": "../outside.js"}})

    async with _preview_client(static_root) as client:
        response = await client.get("/loras", headers=_pref_cookie("next"))
        body = await response.text()

    assert response.status == 200
    assert "legacy-loras" in body
    assert UI_MODE_COOKIE_NAME not in response.cookies


async def test_legacy_mode_redirects_spa_recipes_path(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get(
            "/recipes", params={"folder": "mix"}, allow_redirects=False
        )

    assert response.status == 302
    assert response.headers["Location"] == "/loras/recipes?folder=mix"


async def test_next_mode_serves_shell_for_both_recipe_paths(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        for path in ("/recipes", "/loras/recipes"):
            response = await client.get(path, headers=_pref_cookie("next"))
            body = await response.text()
            assert response.status == 200
            assert '<div id="app">' in body


@pytest.mark.parametrize(
    "method, path, expected",
    [
        ("GET", "/api/lm/loras/list", '"legacy": true'),
        ("POST", "/loras", "legacy-post"),
    ],
)
async def test_non_allowlisted_routes_are_unaffected(
    tmp_path: Path, method: str, path: str, expected: str
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.request(method, path, headers=_pref_cookie("next"))
        body = await response.text()

    assert response.status == 200
    assert expected in body
    assert '<div id="app">' not in body
    assert UI_MODE_COOKIE_NAME not in response.cookies


async def test_static_asset_requests_are_unaffected(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get(
            "/loras_static/webui/assets/index-abc123.js", headers=_pref_cookie("next")
        )
        body = await response.text()

    assert response.status == 200
    assert body == "// assets/index-abc123.js"
    assert UI_MODE_COOKIE_NAME not in response.cookies


async def test_head_request_serves_shell(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.head("/loras", headers=_pref_cookie("next"))

    assert response.status == 200
    assert response.headers["Content-Type"].startswith("text/html")
    assert response.headers["Cache-Control"] == "no-store"
    assert UI_MODE_COOKIE_NAME not in response.cookies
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
        response = await client.get("/loras", headers=_pref_cookie("next"))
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
        ("/loras/recipes", "legacy-recipes"),
        ("/statistics", "legacy-statistics"),
    ],
)
async def test_module_paths_serve_shell_or_legacy_from_cookie(
    tmp_path: Path, path: str, legacy_marker: str
) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _preview_client(static_root) as client:
        response = await client.get(path, headers=_pref_cookie("next"))
        body = await response.text()
        assert response.status == 200
        assert '<div id="app">' in body
        assert legacy_marker not in body
        assert UI_MODE_COOKIE_NAME not in response.cookies

        default_response = await client.get(path)
        assert legacy_marker in await default_response.text()

        legacy_response = await client.get(path, headers=_pref_cookie("legacy"))
        assert legacy_marker in await legacy_response.text()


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

# ---------------------------------------------------------------------------
# Standalone unmatched-navigation fallback
# ---------------------------------------------------------------------------


def _build_fallback_app(static_root: Path) -> web.Application:
    from py.middleware.error_middleware import api_json_error

    renderer = WebuiNextShellRenderer(static_root=static_root)
    app = web.Application(middlewares=[api_json_error, create_webui_next_middleware(renderer)])
    app.router.add_get("/loras", _legacy_loras)
    app.router.add_get("/api/lm/loras/list", _legacy_api)
    if static_root.is_dir():
        app.router.add_static("/loras_static", static_root)
    webui_next.register_spa_fallback(app)
    return app


@asynccontextmanager
async def _fallback_client(static_root: Path) -> AsyncIterator[TestClient[Any, Any]]:
    client = TestClient(TestServer(_build_fallback_app(static_root)))
    await client.start_server()
    try:
        yield client
    finally:
        await client.close()


async def test_unknown_navigation_serves_spa_shell_in_next_mode(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _fallback_client(static_root) as client:
        response = await client.get(
            "/some/unknown/path",
            headers={**_pref_cookie("next"), "Accept": "text/html"},
        )
        body = await response.text()

    assert response.status == 200
    assert response.headers["Content-Type"].startswith("text/html")
    assert response.headers["Cache-Control"] == "no-store"
    assert '<div id="app">' in body
    assert "Page not found" not in body


async def test_unknown_navigation_serves_branded_404_in_legacy_mode(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _fallback_client(static_root) as client:
        response = await client.get(
            "/some/unknown/path",
            headers={**_pref_cookie("legacy"), "Accept": "text/html"},
        )
        body = await response.text()

    assert response.status == 404
    assert response.headers["Content-Type"].startswith("text/html")
    assert "Page not found" in body
    assert 'href="../../loras"' in body
    assert "Open LoRA Manager" in body


async def test_unknown_non_html_requests_stay_plain_404(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _fallback_client(static_root) as client:
        response = await client.get(
            "/some/unknown/path",
            headers={**_pref_cookie("next"), "Accept": "application/json"},
        )
        body = await response.text()

    assert response.status == 404
    assert not response.headers["Content-Type"].startswith("text/html")
    assert '<div id="app">' not in body


async def test_unknown_api_route_returns_json_404(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _fallback_client(static_root) as client:
        response = await client.get(
            "/api/lm/does-not-exist",
            headers={**_pref_cookie("next"), "Accept": "text/html"},
        )
        payload = await response.json()

    assert response.status == 404
    assert payload["success"] is False
    assert "404" in payload["error"]


async def test_real_routes_still_win_over_spa_fallback(tmp_path: Path) -> None:
    static_root = tmp_path / "static"
    _prepare_sample_build(static_root)

    async with _fallback_client(static_root) as client:
        legacy = await client.get("/loras", headers=_pref_cookie("legacy"))
        legacy_body = await legacy.text()
        api = await client.get("/api/lm/loras/list", headers=_pref_cookie("next"))
        api_payload = await api.json()

    assert "legacy-loras" in legacy_body
    assert api_payload == {"legacy": True}
