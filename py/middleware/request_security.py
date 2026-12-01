from __future__ import annotations

import ipaddress
from typing import Awaitable, Callable
from urllib.parse import urlsplit

from aiohttp import web

_WILDCARD_HOSTS = {"0.0.0.0", "::", ""}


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

    normalized_bind = _normalized_host(bind_host)
    if _is_loopback_host(hostname):
        return True
    if normalized_bind in _WILDCARD_HOSTS:
        try:
            ipaddress.ip_address(hostname)
        except ValueError:
            return False
        return True
    return hostname == normalized_bind


def create_request_security_middleware(bind_host: str):
    @web.middleware
    async def request_security(
        request: web.Request,
        handler: Callable[[web.Request], Awaitable[web.Response]],
    ) -> web.Response:
        host_header = request.headers.get("Host", "")
        if not _host_allowed(host_header, bind_host):
            return web.json_response(
                {"success": False, "error": "Forbidden Host header"}, status=403
            )

        if request.headers.get("Sec-Fetch-Site", "").lower() == "cross-site":
            return web.json_response(
                {"success": False, "error": "Cross-site request refused"}, status=403
            )

        origin = request.headers.get("Origin")
        if origin and request.method not in {"GET", "HEAD", "OPTIONS"}:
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

        return await handler(request)

    return request_security
