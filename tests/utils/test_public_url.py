from __future__ import annotations

import socket

import pytest

from py.utils import public_url


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/secret",
        "http://[::1]/secret",
        "http://10.0.0.2/secret",
        "http://localhost/secret",
        "http://intranet/secret",
        "ftp://example.com/file",
        "https://user:pass@example.com/file",
    ],
)
def test_public_url_validation_rejects_unsafe_urls(url):
    with pytest.raises(ValueError):
        public_url._validate_public_url(url)


def test_public_url_validation_accepts_public_https_url():
    assert public_url._validate_public_url("https://example.com/image.png") == (
        "example.com",
        443,
    )


@pytest.mark.asyncio
async def test_dns_resolution_rejects_private_addresses(monkeypatch):
    class FakeLoop:
        async def getaddrinfo(self, *args, **kwargs):
            return [
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 80))
            ]

    monkeypatch.setattr(public_url.asyncio, "get_running_loop", lambda: FakeLoop())
    with pytest.raises(ValueError, match="local or private"):
        await public_url._resolve_public_addresses(
            "example.com", 80, socket.AF_UNSPEC
        )


class _FakeContent:
    def __init__(self, data: bytes):
        self._data = data

    async def iter_chunked(self, _size):
        yield self._data


class _FakeResponse:
    def __init__(self, status=200, *, data=b"image", headers=None):
        self.status = status
        self.headers = headers or {}
        self.content_length = len(data)
        self.content = _FakeContent(data)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None


class _FakeSession:
    def __init__(self, responses):
        self._responses = responses
        self.calls = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    def get(self, url, *, allow_redirects, proxy=None):
        assert allow_redirects is False
        self.calls.append(url)
        return self._responses[url]


def _install_fake_session(monkeypatch, session):
    monkeypatch.setattr(public_url.aiohttp, "ClientSession", lambda **kwargs: session)
    monkeypatch.setattr(public_url.aiohttp, "TCPConnector", lambda **kwargs: object())


@pytest.mark.asyncio
async def test_redirect_to_loopback_is_rejected_before_second_request(monkeypatch):
    first = "https://example.com/start"
    session = _FakeSession(
        {first: _FakeResponse(302, data=b"", headers={"Location": "http://127.0.0.1/secret"})}
    )
    _install_fake_session(monkeypatch, session)

    with pytest.raises(ValueError, match="local or private"):
        await public_url.download_public_url(first)
    assert session.calls == [first]


@pytest.mark.asyncio
async def test_public_redirect_is_followed_with_validation_per_hop(monkeypatch):
    first = "https://example.com/start"
    second = "https://cdn.example.com/image.png"
    session = _FakeSession(
        {
            first: _FakeResponse(302, data=b"", headers={"Location": second}),
            second: _FakeResponse(data=b"public-image"),
        }
    )
    _install_fake_session(monkeypatch, session)
    validated = []
    original = public_url._validate_public_url

    def record(url):
        validated.append(url)
        return original(url)

    monkeypatch.setattr(public_url, "_validate_public_url", record)
    content, _headers = await public_url.download_public_url(first)

    assert content == b"public-image"
    assert session.calls == [first, second]
    assert validated == [first, second]
