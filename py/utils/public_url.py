from __future__ import annotations

import asyncio
import ipaddress
import socket
from typing import Any
from urllib.parse import quote, urljoin, urlparse
from urllib.request import getproxies, proxy_bypass

import aiohttp

_MAX_REDIRECTS = 5
_TIMEOUT_SECONDS = 30.0
_CHUNK_SIZE = 64 * 1024
_BLOCKED_HOST_SUFFIXES = ("localhost", "local", "internal", "intranet", "lan", "home")


def _normalized_hostname(hostname: str) -> str:
    return (hostname or "").strip().strip("[]").lower().rstrip(".")


def _validate_public_url(url: str) -> tuple[str, int]:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("Only HTTP and HTTPS image URLs are supported")
    if parsed.username or parsed.password:
        raise ValueError("Image URLs must not contain credentials")

    host = _normalized_hostname(parsed.hostname or "")
    if not host or "%" in host:
        raise ValueError("Image URL has an invalid host")
    if any(host == suffix or host.endswith("." + suffix) for suffix in _BLOCKED_HOST_SUFFIXES):
        raise ValueError("Image URLs on local or private networks are not allowed")

    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        if "." not in host:
            raise ValueError("Image URLs on local or private networks are not allowed")
    else:
        if address.version == 6 and address.ipv4_mapped is not None:
            address = address.ipv4_mapped
        if not address.is_global:
            raise ValueError("Image URLs on local or private networks are not allowed")

    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
    except ValueError as exc:
        raise ValueError("Image URL has an invalid port") from exc
    return host, port


async def _resolve_public_addresses(
    hostname: str, port: int, family: socket.AddressFamily
) -> list[tuple[Any, ...]]:
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(
        hostname,
        port,
        family=family,
        type=socket.SOCK_STREAM,
    )
    if not infos:
        raise ValueError("Image URL host could not be resolved")

    for info in infos:
        raw_address = info[4][0]
        address = ipaddress.ip_address(raw_address)
        if address.version == 6 and address.ipv4_mapped is not None:
            address = address.ipv4_mapped
        if not address.is_global:
            raise ValueError("Image URLs on local or private networks are not allowed")
    return infos


class PublicAddressResolver(aiohttp.abc.AbstractResolver):
    async def resolve(
        self, hostname: str, port: int = 0, family: socket.AddressFamily = socket.AF_UNSPEC
    ) -> list[dict[str, Any]]:
        host = _normalized_hostname(hostname)
        infos = await _resolve_public_addresses(host, port, family)
        return [
            {
                "hostname": host,
                "host": info[4][0],
                "port": info[4][1],
                "family": info[0],
                "proto": info[2],
                "flags": info[3],
            }
            for info in infos
        ]

    async def close(self) -> None:
        return None


def _get_app_proxy_url() -> str | None:
    from ..services.settings_manager import get_settings_manager

    settings = get_settings_manager()
    if not settings.get("proxy_enabled", False):
        return None
    proxy_type = (settings.get("proxy_type", "http") or "http").lower()
    host = (settings.get("proxy_host", "") or "").strip()
    port = (settings.get("proxy_port", "") or "").strip()
    if not host or not port:
        return None

    username = (settings.get("proxy_username", "") or "").strip()
    password = settings.get("proxy_password", "") or ""
    credentials = ""
    if username and password:
        credentials = f"{quote(username, safe='')}:{quote(password, safe='')}@"
    elif username:
        credentials = f"{quote(username, safe='')}@"
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    return f"{proxy_type}://{credentials}{host}:{port}"


def _proxy_for_url(
    url: str, app_proxy: str | None, environment_proxies: dict[str, str]
) -> str | None:
    if app_proxy:
        return app_proxy
    parsed = urlparse(url)
    if proxy_bypass(parsed.hostname or ""):
        return None
    return environment_proxies.get(parsed.scheme) or environment_proxies.get("all")


def _create_connector(proxy_url: str | None) -> aiohttp.TCPConnector:
    if proxy_url and proxy_url.lower().startswith("socks"):
        try:
            from aiohttp_socks import ProxyConnector
        except ImportError as exc:
            raise ValueError(
                "A SOCKS proxy is configured but aiohttp-socks is not installed"
            ) from exc
        return ProxyConnector.from_url(proxy_url)
    if proxy_url:
        return aiohttp.TCPConnector()
    return aiohttp.TCPConnector(resolver=PublicAddressResolver())


async def download_public_url(
    url: str, *, max_bytes: int = 64 * 1024 * 1024
) -> tuple[bytes, dict[str, str]]:
    current_url = url
    app_proxy = _get_app_proxy_url()
    environment_proxies = {} if app_proxy else getproxies()

    for redirect_count in range(_MAX_REDIRECTS + 1):
        host, port = _validate_public_url(current_url)
        proxy_url = _proxy_for_url(current_url, app_proxy, environment_proxies)
        if proxy_url:
            await _resolve_public_addresses(host, port, socket.AF_UNSPEC)

        connector = _create_connector(proxy_url)
        timeout = aiohttp.ClientTimeout(total=_TIMEOUT_SECONDS)
        request_proxy = (
            None if proxy_url and proxy_url.lower().startswith("socks") else proxy_url
        )
        async with aiohttp.ClientSession(
            connector=connector,
            timeout=timeout,
            trust_env=False,
            headers={"User-Agent": "ComfyUI-LoRA-Manager/1.0"},
        ) as session:
            async with session.get(
                current_url, allow_redirects=False, proxy=request_proxy
            ) as response:
                if response.status in {301, 302, 303, 307, 308}:
                    if redirect_count >= _MAX_REDIRECTS:
                        raise ValueError("Too many redirects while downloading image")
                    location = response.headers.get("Location")
                    if not location:
                        raise ValueError("Image redirect is missing its destination")
                    current_url = urljoin(current_url, location)
                    continue

                if response.status != 200:
                    raise ValueError(f"Failed to download image: HTTP {response.status}")
                content_length = response.content_length
                if content_length is not None and content_length > max_bytes:
                    raise ValueError("Image is too large")

                chunks: list[bytes] = []
                size = 0
                async for chunk in response.content.iter_chunked(_CHUNK_SIZE):
                    size += len(chunk)
                    if size > max_bytes:
                        raise ValueError("Image is too large")
                    chunks.append(chunk)
                return b"".join(chunks), dict(response.headers)

    raise ValueError("Too many redirects while downloading image")
