from __future__ import annotations

from urllib.parse import quote, urlparse
from urllib.request import getproxies, proxy_bypass

import aiohttp


def get_app_proxy_url() -> str | None:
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


def proxy_for_url(
    url: str, app_proxy: str | None, environment_proxies: dict[str, str]
) -> str | None:
    if app_proxy:
        return app_proxy
    parsed = urlparse(url)
    if proxy_bypass(parsed.hostname or ""):
        return None
    return environment_proxies.get(parsed.scheme) or environment_proxies.get("all")


def get_proxy_for_url(url: str) -> str | None:
    app_proxy = get_app_proxy_url()
    environment_proxies = {} if app_proxy else getproxies()
    return proxy_for_url(url, app_proxy, environment_proxies)


def create_proxy_connector(proxy_url: str) -> aiohttp.TCPConnector:
    if proxy_url.lower().startswith("socks"):
        try:
            from aiohttp_socks import ProxyConnector
        except ImportError as exc:
            raise ValueError(
                "A SOCKS proxy is configured but aiohttp-socks is not installed"
            ) from exc
        return ProxyConnector.from_url(proxy_url)
    return aiohttp.TCPConnector()


__all__ = [
    "create_proxy_connector",
    "get_app_proxy_url",
    "get_proxy_for_url",
    "proxy_for_url",
]
