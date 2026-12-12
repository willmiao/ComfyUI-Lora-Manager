from __future__ import annotations

from py.utils import proxy


def test_app_proxy_takes_precedence_over_system_proxies(monkeypatch):
    monkeypatch.setattr(proxy, "get_app_proxy_url", lambda: "http://app.proxy:7890")
    monkeypatch.setattr(
        proxy,
        "getproxies",
        lambda: (_ for _ in ()).throw(AssertionError("system proxies should not be read")),
    )

    assert proxy.get_proxy_for_url("https://example.com") == "http://app.proxy:7890"


def test_system_proxy_is_used_when_app_proxy_is_disabled(monkeypatch):
    monkeypatch.setattr(proxy, "get_app_proxy_url", lambda: None)
    monkeypatch.setattr(proxy, "getproxies", lambda: {"https": "http://system.proxy:7890"})
    monkeypatch.setattr(proxy, "proxy_bypass", lambda _host: False)

    assert proxy.get_proxy_for_url("https://example.com") == "http://system.proxy:7890"


def test_no_proxy_bypass_is_respected(monkeypatch):
    monkeypatch.setattr(proxy, "proxy_bypass", lambda host: host == "example.com")

    assert proxy.proxy_for_url(
        "https://example.com", None, {"https": "http://system.proxy:7890"}
    ) is None


def test_direct_connection_is_used_without_a_configured_proxy(monkeypatch):
    monkeypatch.setattr(proxy, "get_app_proxy_url", lambda: None)
    monkeypatch.setattr(proxy, "getproxies", dict)
    monkeypatch.setattr(proxy, "proxy_bypass", lambda _host: False)

    assert proxy.get_proxy_for_url("https://example.com") is None
