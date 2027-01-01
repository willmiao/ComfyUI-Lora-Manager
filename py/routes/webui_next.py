"""Serve the Vite-built next-generation WebUI shell.

The new SPA is built into ``static/webui`` (with a Vite manifest at
``static/webui/manifest.json``). This module renders a minimal HTML shell from
that manifest and exposes an aiohttp middleware that intercepts the
allow-listed page routes.

The active shell is a single browser preference cookie (``lm_ui_mode``) with a
server-side default (:data:`DEFAULT_UI_MODE`). During the Beta rollout the
default stays ``"legacy"``; changing the constant to ``"next"`` makes the new UI
the default without touching any stored user settings. When the old UI is
retired, drop the cookie preference and its switch entry points and serve the
SPA unconditionally.

Everything else -- legacy pages, APIs and static assets -- passes through
untouched, and a missing manifest or missing build asset falls back to the
legacy handler.

The standalone server also installs :func:`register_spa_fallback` as its last
route: unmatched browser navigations serve the SPA shell when the next UI is
selected (so the client-side catch-all can redirect), or a branded 404 page
that links back to LoRA Manager in legacy mode. This is registered only by the
standalone server so it can never shadow ComfyUI's own routes when the plugin
runs inside ComfyUI.
"""

from __future__ import annotations

import html
import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Awaitable, Callable, Mapping

from aiohttp import web

from ..utils.url_utils import relative_root_prefix

logger = logging.getLogger(__name__)

# Page paths served by the Studio Console SPA shell.
PREVIEW_PAGE_PATHS: frozenset[str] = frozenset(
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

# Shell preference cookie: 30 days, shared across all LoRA Manager pages so the
# explicit choice sticks while the user navigates. Kept in sync with the
# frontend helper (webui/src/lib/uiModeSwitch.ts and static/js/components/BrandMenu.js).
UI_MODE_COOKIE_NAME = "lm_ui_mode"
UI_MODE_COOKIE_MAX_AGE = 30 * 24 * 60 * 60
UI_MODES = frozenset({"next", "legacy"})
# Beta rollout default. Flip to "next" when the new UI becomes the default;
# remove the cookie/middleware override entirely when the classic UI retires.
DEFAULT_UI_MODE = "legacy"

# Directory layout under ``static/``:
#   static/webui/manifest.json  -- Vite build manifest
#   static/webui/assets/...     -- hashed JS/CSS referenced by the manifest
WEBUI_DIR_NAME = "webui"
MANIFEST_NAME = "manifest.json"
ENTRY_KEY = "index.html"
ASSET_URL_PREFIX = "loras_static/webui/"

_PREVIEW_METHODS = frozenset({"GET", "HEAD"})
_NON_PAGE_PREFIXES = (
    "/api/",
    "/ws/",
    "/loras_static/",
    "/locales/",
    "/example_images_static/",
)

DEFAULT_STATIC_ROOT = Path(__file__).resolve().parents[2] / "static"

_THEME_BOOTSTRAP_SCRIPT = """\
    <script>
      (function() {
        var savedTheme = localStorage.getItem('lora_manager_theme') || 'auto';
        var savedPreset = localStorage.getItem('lora_manager_theme_preset') || 'default';
        var presetIds = ['default', 'nord', 'midnight', 'monokai', 'dracula', 'solarized', 'terracotta', 'obsidian', 'linen', 'celadon', 'matcha', 'sakura', 'sumi', 'dusk', 'phosphor'];
        var effectivePreset = presetIds.indexOf(savedPreset) >= 0 ? savedPreset : 'default';
        var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

        if (savedTheme === 'dark' || (savedTheme === 'auto' && prefersDark)) {
          document.documentElement.setAttribute('data-theme', 'dark');
        } else {
          document.documentElement.setAttribute('data-theme', 'light');
        }

        if (effectivePreset !== 'default') {
          document.documentElement.setAttribute('data-theme-preset', effectivePreset);
        } else {
          document.documentElement.removeAttribute('data-theme-preset');
        }

        try {
          var customSeed = localStorage.getItem('lora_manager_custom_accent');
          var rawCache = localStorage.getItem('lora_manager_custom_accent_derived');
          if (customSeed && rawCache) {
            var cache = JSON.parse(rawCache);
            if (cache.version === 1 && cache.seed === customSeed && cache.preset === effectivePreset) {
              var tokens = cache[document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'];
              if (tokens) {
                Object.keys(tokens).forEach(function(token) {
                  if (token.indexOf('--lm-') === 0) document.documentElement.style.setProperty(token, tokens[token]);
                });
              }
            }
          }
        } catch (e) {
          /* Ignore malformed local custom accent cache. */
        }
      })();
    </script>"""


def _build_boot_skeleton_html() -> str:
    """Static first-paint placeholder inside #app until Vue mounts.

    Uses theme tokens from the render-blocking head stylesheet with matching hex
    fallbacks, and puts its scoped <style> inside #app so Vue's mount cleanup
    removes both markup and styles together. Zero external requests.
    """
    card = (
        '<div class="lm-sk-card"><div class="lm-sk-cover"></div>'
        '<div class="lm-sk-meta"><div class="lm-sk-b" style="width:74%;height:12px"></div>'
        '<div class="lm-sk-b" style="width:46%;height:10px"></div></div></div>'
    )
    cards = card * 20
    rail_bars = "".join(
        f'<div class="lm-sk-b" style="height:22px;width:{78 - (i % 3) * 12}%"></div>'
        for i in range(9)
    )
    css = (
        "#lm-boot-skeleton{position:fixed;inset:0;z-index:1;box-sizing:border-box;"
        "background:var(--lm-ground,#090b0e);font-family:system-ui,sans-serif}"
        "#lm-boot-skeleton *{box-sizing:border-box}"
        "#lm-boot-skeleton .lm-sk-header{height:58px;display:flex;align-items:center;"
        "justify-content:space-between;gap:16px;padding:0 20px;"
        "border-bottom:1px solid var(--lm-line,#1a1f26);background:var(--lm-header,#0b0d10)}"
        "#lm-boot-skeleton .lm-sk-row{display:flex;align-items:center;gap:12px}"
        "#lm-boot-skeleton .lm-sk-b{background:var(--lm-surface-3,#151a21);border-radius:6px}"
        "#lm-boot-skeleton .lm-sk-logo{width:22px;height:22px;border-radius:6px;"
        "background:var(--lm-surface-3,#151a21)}"
        "#lm-boot-skeleton .lm-sk-brand{font-size:14px;font-weight:600;"
        "color:var(--lm-ink,#e6e9ef);letter-spacing:.01em}"
        "#lm-boot-skeleton .lm-sk-search{height:32px;flex:0 1 340px;border-radius:8px;"
        "background:var(--lm-surface-2,#10141a);border:1px solid var(--lm-line,#1a1f26)}"
        "#lm-boot-skeleton .lm-sk-icon{width:18px;height:18px;border-radius:5px;"
        "background:var(--lm-surface-3,#151a21)}"
        "#lm-boot-skeleton .lm-sk-body{display:flex;height:calc(100vh - 58px)}"
        "#lm-boot-skeleton .lm-sk-rail{width:232px;flex:none;padding:18px 12px 16px;"
        "border-right:1px solid var(--lm-line,#1a1f26);background:var(--lm-rail,#0b0e12);"
        "display:flex;flex-direction:column;gap:14px}"
        "#lm-boot-skeleton .lm-sk-main{flex:1;min-width:0;padding:16px 20px;overflow:hidden}"
        "#lm-boot-skeleton .lm-sk-bar{display:flex;justify-content:space-between;"
        "align-items:center;margin-bottom:16px}"
        "#lm-boot-skeleton .lm-sk-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));"
        "gap:14px;animation:lmSkBreathe 1.5s ease-in-out infinite}"
        "#lm-boot-skeleton .lm-sk-card{border:1px solid var(--lm-line,#1a1f26);"
        "border-radius:10px;background:var(--lm-surface,#0c0f13);overflow:hidden}"
        "#lm-boot-skeleton .lm-sk-cover{height:230px;background:var(--lm-media-bg,#11151a)}"
        "#lm-boot-skeleton .lm-sk-meta{padding:10px 12px;display:flex;flex-direction:column;gap:8px}"
        "@keyframes lmSkBreathe{0%,100%{opacity:.85}50%{opacity:1}}"
        "@media (max-width:1280px){#lm-boot-skeleton .lm-sk-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}"
        "@media (max-width:900px){#lm-boot-skeleton .lm-sk-rail{display:none}"
        "#lm-boot-skeleton .lm-sk-grid{grid-template-columns:repeat(3,minmax(0,1fr))}"
        "#lm-boot-skeleton .lm-sk-nav{display:none}}"
        "@media (max-width:600px){#lm-boot-skeleton .lm-sk-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}"
        "@media (prefers-reduced-motion:reduce){#lm-boot-skeleton .lm-sk-grid{animation:none}}"
    )
    inner = (
        f'<style id="lm-sk-style">{css}</style>'
        '<div id="lm-boot-skeleton" aria-hidden="true">'
        '<header class="lm-sk-header">'
        '<div class="lm-sk-row"><div class="lm-sk-logo"></div>'
        '<span class="lm-sk-brand">LoRA Manager</span>'
        '<div class="lm-sk-nav lm-sk-row" style="margin-left:20px">'
        + "".join('<div class="lm-sk-b" style="width:46px;height:13px"></div>' for _ in range(4))
        + '</div></div>'
        '<div class="lm-sk-search"></div>'
        '<div class="lm-sk-row"><div class="lm-sk-icon"></div><div class="lm-sk-icon"></div></div>'
        '</header>'
        '<div class="lm-sk-body">'
        f'<aside class="lm-sk-rail"><div class="lm-sk-b" style="width:56%;height:13px"></div>{rail_bars}</aside>'
        '<main class="lm-sk-main">'
        '<div class="lm-sk-bar"><div class="lm-sk-b" style="width:150px;height:16px"></div>'
        '<div class="lm-sk-row"><div class="lm-sk-b" style="width:84px;height:28px"></div>'
        '<div class="lm-sk-b" style="width:96px;height:28px"></div></div></div>'
        f'<div class="lm-sk-grid">{cards}</div>'
        '</main></div></div>'
    )
    return f'<div id="app">{inner}</div>'


_BOOT_SKELETON_MOUNT_HTML = _build_boot_skeleton_html()


class WebuiNextUnavailable(RuntimeError):
    """Raised when the WebUI build cannot be served safely."""


@dataclass(frozen=True)
class ShellAssets:
    """Files referenced by a rendered shell, relative to ``static/webui``."""

    entry_script: str
    styles: tuple[str, ...]
    modulepreloads: tuple[str, ...]


def _validate_asset_path(value: object) -> str:
    """Return a safe relative POSIX asset path or raise ``WebuiNextUnavailable``.

    The manifest is a build artifact, but it is still data from disk: reject
    absolute paths, backslashes and any ``.`` / ``..`` / empty segment so a
    malformed or tampered manifest can never point outside the build directory.
    """

    if not isinstance(value, str) or not value:
        raise WebuiNextUnavailable("WebUI manifest asset path must be a non-empty string")
    if "\\" in value or "\x00" in value or value.startswith("/"):
        raise WebuiNextUnavailable(f"Unsafe WebUI manifest asset path: {value!r}")
    if any(ord(char) < 0x20 or char.isspace() for char in value):
        raise WebuiNextUnavailable(f"Unsafe WebUI manifest asset path: {value!r}")

    segments = value.split("/")
    if any(segment in ("", ".", "..") for segment in segments):
        raise WebuiNextUnavailable(f"Unsafe WebUI manifest asset path: {value!r}")
    return value


class WebuiNextShellRenderer:
    """Build the SPA shell from a Vite manifest.

    ``static_root`` points at the plugin's ``static`` directory (the manifest
    lives at ``<static_root>/webui/manifest.json``). ``manifest_path`` can be
    supplied instead to point directly at the manifest; its parent directory is
    treated as the asset root. Asset URLs are always rendered relative to the
    page using :func:`relative_root_prefix` so reverse-proxy subpath mounts work
    without any global URL patching.
    """

    def __init__(
        self,
        static_root: str | Path | None = None,
        manifest_path: str | Path | None = None,
        version_getter: Callable[[], str] | None = None,
    ) -> None:
        self._version_getter = version_getter
        if manifest_path is not None:
            self.manifest_path = Path(manifest_path)
            self.asset_root = self.manifest_path.parent
        else:
            root = Path(static_root) if static_root is not None else DEFAULT_STATIC_ROOT
            self.manifest_path = root / WEBUI_DIR_NAME / MANIFEST_NAME
            self.asset_root = self.manifest_path.parent

    def _ensure_asset_exists(self, relative_path: str) -> None:
        asset_path = self.asset_root / relative_path
        try:
            resolved = asset_path.resolve()
            root = self.asset_root.resolve()
            resolved.relative_to(root)
        except (OSError, ValueError) as exc:
            raise WebuiNextUnavailable(
                f"Unsafe WebUI asset path resolved outside build directory: {relative_path!r}"
            ) from exc
        if not resolved.is_file():
            raise WebuiNextUnavailable(f"Missing WebUI build asset: {relative_path}")

    def _load_manifest(self) -> Mapping[str, object]:
        try:
            raw_manifest = self.manifest_path.read_text(encoding="utf-8")
        except OSError as exc:
            raise WebuiNextUnavailable(
                f"WebUI manifest is not available at {self.manifest_path}"
            ) from exc

        try:
            manifest = json.loads(raw_manifest)
        except ValueError as exc:
            raise WebuiNextUnavailable(
                f"WebUI manifest is not valid JSON: {self.manifest_path}"
            ) from exc

        if not isinstance(manifest, dict):
            raise WebuiNextUnavailable("WebUI manifest must contain a JSON object")
        return manifest

    def load_assets(self) -> ShellAssets:
        """Read the manifest and resolve the entry script, CSS and modulepreloads."""

        manifest = self._load_manifest()
        entry = manifest.get(ENTRY_KEY)
        if not isinstance(entry, dict):
            raise WebuiNextUnavailable(
                f"WebUI manifest entry {ENTRY_KEY!r} is missing"
            )
        if not self.asset_root.is_dir():
            raise WebuiNextUnavailable(
                f"WebUI build directory is missing: {self.asset_root}"
            )

        styles: list[str] = []
        styles_seen: set[str] = set()
        modulepreloads: list[str] = []
        preloads_seen: set[str] = set()
        visited_chunks: set[str] = {ENTRY_KEY}

        def add_styles(values: object) -> None:
            if values is None:
                return
            if not isinstance(values, list):
                raise WebuiNextUnavailable(
                    "WebUI manifest 'css' field must be a list"
                )
            for value in values:
                relative_path = _validate_asset_path(value)
                self._ensure_asset_exists(relative_path)
                if relative_path not in styles_seen:
                    styles_seen.add(relative_path)
                    styles.append(relative_path)

        def visit_chunk(entry_key: str) -> None:
            chunk = manifest.get(entry_key)
            if not isinstance(chunk, dict):
                raise WebuiNextUnavailable(
                    f"WebUI manifest references unknown import {entry_key!r}"
                )
            chunk_file = _validate_asset_path(chunk.get("file"))
            self._ensure_asset_exists(chunk_file)
            if chunk_file not in preloads_seen:
                preloads_seen.add(chunk_file)
                modulepreloads.append(chunk_file)
            add_styles(chunk.get("css"))

            imports = chunk.get("imports")
            if imports is None:
                imports = []
            elif not isinstance(imports, list):
                raise WebuiNextUnavailable(
                    f"WebUI manifest 'imports' for {entry_key!r} must be a list"
                )
            for imported_key in imports:
                if not isinstance(imported_key, str) or not imported_key:
                    raise WebuiNextUnavailable(
                        f"WebUI manifest has an invalid import key under {entry_key!r}"
                    )
                if imported_key in visited_chunks:
                    continue
                visited_chunks.add(imported_key)
                visit_chunk(imported_key)

        entry_script = _validate_asset_path(entry.get("file"))
        self._ensure_asset_exists(entry_script)
        add_styles(entry.get("css"))

        entry_imports = entry.get("imports")
        if entry_imports is None:
            entry_imports = []
        elif not isinstance(entry_imports, list):
            raise WebuiNextUnavailable("WebUI manifest entry 'imports' must be a list")
        for imported_key in entry_imports:
            if not isinstance(imported_key, str) or not imported_key:
                raise WebuiNextUnavailable(
                    "WebUI manifest entry has an invalid import key"
                )
            if imported_key in visited_chunks:
                continue
            visited_chunks.add(imported_key)
            visit_chunk(imported_key)

        return ShellAssets(
            entry_script=entry_script,
            styles=tuple(styles),
            modulepreloads=tuple(modulepreloads),
        )

    def render(self, request_path: str) -> str:
        """Render the HTML shell for a request path (used for the relative prefix)."""

        assets = self.load_assets()
        rel_prefix = relative_root_prefix(request_path)
        app_version = self._resolve_app_version()

        def asset_url(relative_path: str) -> str:
            return html.escape(
                f"{rel_prefix}{ASSET_URL_PREFIX}{relative_path}", quote=True
            )

        legacy_prefix = html.escape(rel_prefix, quote=True)

        styles = [
            f'    <link rel="stylesheet" href="{asset_url(path)}">'
            for path in assets.styles
        ]
        modulepreloads = [
            f'    <link rel="modulepreload" href="{asset_url(path)}">'
            for path in assets.modulepreloads
        ]

        head_parts = [
            '    <meta charset="utf-8">',
            "    <title>LoRA Manager</title>",
            '    <meta name="viewport" content="width=device-width, initial-scale=1">',
            '    <meta name="color-scheme" content="dark light">',
            "    <style>html{background:#090b0e}html[data-theme='light']{background:#f4f2ed}body{margin:0}</style>",
            _THEME_BOOTSTRAP_SCRIPT,
            '    <meta http-equiv="Cross-Origin-Opener-Policy" content="same-origin">',
            '    <meta http-equiv="Cross-Origin-Embedder-Policy" content="require-corp">',
            f'    <link rel="icon" type="image/png" sizes="32x32" href="{legacy_prefix}loras_static/images/favicon-32x32.png">',
            f'    <link rel="icon" type="image/png" sizes="16x16" href="{legacy_prefix}loras_static/images/favicon-16x16.png">',
            f'    <link rel="manifest" href="{legacy_prefix}loras_static/images/site.webmanifest">',
            *styles,
            *modulepreloads,
        ]

        return "\n".join(
            [
                "<!DOCTYPE html>",
                "<html lang=\"en\">",
                "<head>",
                *head_parts,
                "</head>",
                f'<body data-app-version="{html.escape(app_version, quote=True)}">',
                f'    {_BOOT_SKELETON_MOUNT_HTML}',
                f'    <script type="module" src="{asset_url(assets.entry_script)}"></script>',
                "</body>",
                "</html>",
                "",
            ]
        )

    def _resolve_app_version(self) -> str:
        """Resolve the backend build version at request time for clientVersion checks."""
        try:
            getter = self._version_getter
            if getter is None:
                from .handlers.misc_handlers import _get_app_version_string

                getter = _get_app_version_string
            return str(getter() or "").strip()
        except Exception as exc:  # pragma: no cover - defensive fallback
            logger.debug("Failed to resolve app version for WebUI shell: %s", exc)
            return ""


def resolve_ui_mode(request: web.Request) -> str:
    """Return the active shell mode for this request.

    Only the dedicated preference cookie is honored here. ``?ui=next|legacy``
    is handled as a one-shot switch before shell selection: it writes this
    cookie and redirects to a clean URL without ``ui``.
    """

    cookie_mode = request.cookies.get(UI_MODE_COOKIE_NAME)
    if cookie_mode in UI_MODES:
        return cookie_mode
    return DEFAULT_UI_MODE


def _ui_mode_switch_response(request: web.Request) -> web.HTTPFound | None:
    """Turn a valid one-shot ``?ui=next|legacy`` link into a cookie + clean redirect."""

    if request.method != "GET" or request.path not in PREVIEW_PAGE_PATHS:
        return None
    mode = request.query.get("ui")
    if mode not in UI_MODES:
        return None

    clean_query = [(key, value) for key, value in request.query.items() if key != "ui"]
    clean_location = str(request.rel_url.with_query(clean_query))
    response = web.HTTPFound(location=clean_location)
    response.set_cookie(
        UI_MODE_COOKIE_NAME,
        mode,
        max_age=UI_MODE_COOKIE_MAX_AGE,
        path="/",
        samesite="Lax",
    )
    response.headers["Cache-Control"] = "no-store"
    return response


async def _serve_legacy(
    request: web.Request,
    handler: Callable[[web.Request], Awaitable[web.StreamResponse]],
) -> web.StreamResponse:
    # Classic recipes live at /loras/recipes while the SPA uses /recipes.
    # Redirect across shells so a cookie-only switch can reload the current URL.
    if request.path == "/recipes":
        location = "/loras/recipes"
        if request.query_string:
            location = f"{location}?{request.query_string}"
        raise web.HTTPFound(location)
    return await handler(request)


async def _handle_preview_request(
    request: web.Request,
    handler: Callable[[web.Request], Awaitable[web.StreamResponse]],
    renderer: WebuiNextShellRenderer,
) -> web.StreamResponse:
    if request.method not in _PREVIEW_METHODS or request.path not in PREVIEW_PAGE_PATHS:
        return await handler(request)

    switch_response = _ui_mode_switch_response(request)
    if switch_response is not None:
        raise switch_response

    if resolve_ui_mode(request) != "next":
        return await _serve_legacy(request, handler)

    try:
        shell_html = renderer.render(request.path)
    except WebuiNextUnavailable as exc:
        # Missing build output is an expected state in dev/legacy checkouts:
        # fall back to the legacy page.
        logger.warning(
            "WebUI build unavailable for %s; serving legacy page: %s",
            request.path,
            exc,
        )
        return await _serve_legacy(request, handler)

    response = web.Response(text=shell_html, content_type="text/html", charset="utf-8")
    response.headers["Cache-Control"] = "no-store"
    return response


def _render_not_found_html(request_path: str) -> str:
    prefix = relative_root_prefix(request_path)
    home_href = html.escape(f"{prefix}loras", quote=True)
    return (
        "<!DOCTYPE html>\n"
        '<html lang="en">\n'
        "<head>\n"
        '  <meta charset="utf-8">\n'
        '  <meta name="viewport" content="width=device-width, initial-scale=1">\n'
        "  <title>Page not found · LoRA Manager</title>\n"
        "  <style>\n"
        "    html{color-scheme:dark light}body{margin:0;min-height:100vh;display:grid;"
        "place-items:center;background:#090b0e;color:#e6e9ef;font:16px/1.5 system-ui,sans-serif}\n"
        "    main{max-width:420px;padding:32px;text-align:center}"
        "    h1{margin:0 0 8px;font-size:22px}p{margin:0 0 20px;color:#98a2b3}"
        "    a{display:inline-flex;padding:10px 18px;border-radius:10px;background:#7ba3ff;"
        "color:#0b1020;font-weight:600;text-decoration:none}\n"
        "  </style>\n"
        "</head>\n"
        "<body>\n"
        "  <main>\n"
        "    <h1>Page not found</h1>\n"
        "    <p>The page you requested does not exist.</p>\n"
        f'    <a href="{home_href}">Open LoRA Manager</a>\n'
        "  </main>\n"
        "</body>\n"
        "</html>\n"
    )


async def _spa_fallback_handler(request: web.Request) -> web.StreamResponse:
    """Last-route handler for unmatched standalone navigations."""

    if request.method not in _PREVIEW_METHODS:
        raise web.HTTPNotFound()
    path = request.path
    if path.startswith(_NON_PAGE_PREFIXES):
        raise web.HTTPNotFound()
    accept = request.headers.get("Accept", "").lower()
    if "text/html" not in accept:
        raise web.HTTPNotFound()

    if resolve_ui_mode(request) == "next":
        try:
            shell_html = WebuiNextShellRenderer().render(path)
        except WebuiNextUnavailable:
            pass
        else:
            response = web.Response(
                text=shell_html, content_type="text/html", charset="utf-8"
            )
            response.headers["Cache-Control"] = "no-store"
            return response

    return web.Response(
        text=_render_not_found_html(path),
        content_type="text/html",
        charset="utf-8",
        status=404,
    )


def register_spa_fallback(app: web.Application) -> None:
    """Register the standalone catch-all navigation route.

    Must be called after every real route has been registered so aiohttp only
    falls through to it for unmatched paths.
    """

    app.router.add_route("*", "/{tail:.*}", _spa_fallback_handler)


def create_webui_next_middleware(
    renderer: WebuiNextShellRenderer | None = None,
) -> Callable[[web.Request, Callable[[web.Request], Awaitable[web.StreamResponse]]], Awaitable[web.StreamResponse]]:
    """Create the WebUI shell middleware bound to *renderer* (defaults to bundled build)."""

    shell_renderer = renderer or WebuiNextShellRenderer()

    @web.middleware
    async def shell_middleware(
        request: web.Request,
        handler: Callable[[web.Request], Awaitable[web.StreamResponse]],
    ) -> web.StreamResponse:
        return await _handle_preview_request(request, handler, shell_renderer)

    return shell_middleware


@web.middleware
async def webui_next_preview(
    request: web.Request,
    handler: Callable[[web.Request], Awaitable[web.StreamResponse]],
) -> web.StreamResponse:
    """Application middleware serving the Studio Console SPA shell."""

    return await _handle_preview_request(request, handler, WebuiNextShellRenderer())


def register_webui_next_middleware(app: web.Application) -> bool:
    """Install :data:`webui_next_preview` on *app* at most once.

    Returns ``True`` when the middleware was added and ``False`` when it was
    already registered, making repeated ``add_routes()`` calls safe.
    """

    if webui_next_preview in app.middlewares:
        return False
    app.middlewares.append(webui_next_preview)
    return True


__all__ = [
    "DEFAULT_STATIC_ROOT",
    "DEFAULT_UI_MODE",
    "PREVIEW_PAGE_PATHS",
    "ShellAssets",
    "UI_MODES",
    "UI_MODE_COOKIE_NAME",
    "WebuiNextShellRenderer",
    "WebuiNextUnavailable",
    "create_webui_next_middleware",
    "register_webui_next_middleware",
    "register_spa_fallback",
    "resolve_ui_mode",
    "webui_next_preview",
]
