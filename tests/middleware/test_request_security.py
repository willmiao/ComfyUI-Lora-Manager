from __future__ import annotations

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from py.middleware.request_security import create_request_security_middleware


async def _client(bind_host="127.0.0.1"):
    app = web.Application(middlewares=[create_request_security_middleware(bind_host)])

    async def handler(request):
        return web.json_response({"success": True})

    app.router.add_get("/api/lm/settings", handler)
    app.router.add_post("/api/lm/settings", handler)
    app.router.add_get("/api/lm/downloads/history/clear", handler)
    client = TestClient(TestServer(app))
    await client.start_server()
    return client


@pytest.mark.asyncio
async def test_foreign_host_is_rejected():
    client = await _client()
    try:
        response = await client.get(
            "/api/lm/settings", headers={"Host": "rebind.attacker.example"}
        )
        assert response.status == 403
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_cross_site_post_is_rejected_before_handler():
    client = await _client()
    try:
        response = await client.post(
            "/api/lm/settings",
            data="{}",
            headers={"Origin": "https://evil.example", "Content-Type": "text/plain"},
        )
        assert response.status == 403
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_cross_site_state_changing_get_is_rejected():
    client = await _client()
    try:
        response = await client.get(
            "/api/lm/downloads/history/clear",
            headers={"Sec-Fetch-Site": "cross-site"},
        )
        assert response.status == 403
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_same_origin_and_non_browser_clients_keep_working():
    client = await _client()
    try:
        origin = f"http://{client.host}:{client.port}"
        same_origin = await client.post(
            "/api/lm/settings", json={}, headers={"Origin": origin}
        )
        non_browser = await client.get("/api/lm/settings")
        assert same_origin.status == 200
        assert non_browser.status == 200
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_wildcard_bind_accepts_ip_but_not_attacker_hostname():
    client = await _client(bind_host="0.0.0.0")
    try:
        ip_response = await client.get(
            "/api/lm/settings", headers={"Host": "192.168.1.10:8188"}
        )
        domain_response = await client.get(
            "/api/lm/settings", headers={"Host": "rebind.attacker.example"}
        )
        assert ip_response.status == 200
        assert domain_response.status == 403
    finally:
        await client.close()
