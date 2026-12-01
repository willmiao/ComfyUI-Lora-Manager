from __future__ import annotations

import asyncio
import ipaddress
import socket
from typing import Any
from urllib.parse import urljoin, urlparse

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


async def download_public_url(
    url: str, *, max_bytes: int = 64 * 1024 * 1024
) -> tuple[bytes, dict[str, str]]:
    current_url = url
    connector = aiohttp.TCPConnector(resolver=PublicAddressResolver())
    timeout = aiohttp.ClientTimeout(total=_TIMEOUT_SECONDS)
    async with aiohttp.ClientSession(
        connector=connector,
        timeout=timeout,
        trust_env=False,
        headers={"User-Agent": "ComfyUI-LoRA-Manager/1.0"},
    ) as session:
        for redirect_count in range(_MAX_REDIRECTS + 1):
            _validate_public_url(current_url)
            async with session.get(current_url, allow_redirects=False) as response:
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
