from __future__ import annotations

import ipaddress
import os
from typing import Awaitable, Callable
from urllib.parse import urlsplit

from aiohttp import web

_WILDCARD_HOSTS = {"0.0.0.0", "::", ""}
_PLUGIN_API_PREFIX = "/api/lm/"
_PLUGIN_WEBSOCKET_PATHS = {
    "/ws/fetch-progress",
    "/ws/download-progress",
    "/ws/init-progress",
    "/ws/batch-import-progress",
}
_NO_CORS_API_EXCEPTIONS = {"/api/lm/previews"}


def _normalized_host(host: str) -> str:
    return host.strip().strip("[]").lower().rstrip(".")


def _is_loopback_host(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _host_allowed(host_header: str, bind_host: str) -> bool:
    if not host_header or any(char in host_header for char in "/\\@"):
        return False
    try:
        hostname = _normalized_host(urlsplit("//" + host_header).hostname or "")
    except ValueError:
        return False
    if not hostname:
        return False

    normalized_binds = {
        _normalized_host(value) for value in bind_host.split(",")
    }
    allowed_hosts = {
        _normalized_host(value)
        for value in os.environ.get("LORA_MANAGER_ALLOWED_HOSTS", "").split(",")
        if value.strip()
    }
    if hostname in allowed_hosts:
        return True
    if _is_loopback_host(hostname):
        return True
    if normalized_binds & _WILDCARD_HOSTS:
        try:
            ipaddress.ip_address(hostname)
        except ValueError:
            return False
        return True
    return hostname in normalized_binds


def _create_security_middleware(
    bind_host: str | Callable[[], str],
    *,
    plugin_only: bool,
):
    @web.middleware
    async def request_security(
        request: web.Request,
        handler: Callable[[web.Request], Awaitable[web.Response]],
    ) -> web.Response:
        if plugin_only and not (
            request.path == "/api/lm"
            or request.path.startswith(_PLUGIN_API_PREFIX)
            or request.path in _PLUGIN_WEBSOCKET_PATHS
        ):
            return await handler(request)

        host_header = request.headers.get("Host", "")
        allowed_bind_host = bind_host() if callable(bind_host) else bind_host
        if not _host_allowed(host_header, allowed_bind_host):
            return web.json_response(
                {"success": False, "error": "Forbidden Host header"}, status=403
            )

        # Opening a page by clicking a link from another local origin (for
        # example a dashboard on 127.0.0.1:3080 linking to the standalone UI
        # on 127.0.0.1:8188) is a normal top-level navigation, not a
        # cross-origin API call. Allow document navigations to non-API page
        # routes; state-changing GET endpoints all live under /api/ and stay
        # protected, as do embeds and non-navigation page requests.
        is_page_navigation = (
            request.method in {"GET", "HEAD"}
            and request.path != "/api"
            and not request.path.startswith("/api/")
            and request.headers.get("Sec-Fetch-Mode", "").lower() == "navigate"
            and request.headers.get("Sec-Fetch-Dest", "").lower() == "document"
        )
        if (
            not is_page_navigation
            and request.headers.get("Sec-Fetch-Site", "").lower()
            in {"cross-site", "same-site"}
        ):
            return web.json_response(
                {"success": False, "error": "Non-same-origin request refused"},
                status=403,
            )

        origin = request.headers.get("Origin")
        if origin:
            parsed = urlsplit(origin)
            if (
                parsed.scheme not in {"http", "https"}
                or not parsed.netloc
                or parsed.netloc.lower() != host_header.lower()
            ):
                return web.json_response(
                    {"success": False, "error": "Request origin does not match Host"},
                    status=403,
                )

        if (
            request.method == "GET"
            and request.path.startswith(_PLUGIN_API_PREFIX)
            and request.path not in _NO_CORS_API_EXCEPTIONS
            and request.headers.get("Sec-Fetch-Mode", "").lower() == "no-cors"
        ):
            return web.json_response(
                {"success": False, "error": "Embedded API request refused"},
                status=403,
            )

        return await handler(request)

    return request_security


def create_request_security_middleware(bind_host: str):
    return _create_security_middleware(bind_host, plugin_only=False)


def create_plugin_request_security_middleware(
    bind_host: str | Callable[[], str],
):
    return _create_security_middleware(bind_host, plugin_only=True)
