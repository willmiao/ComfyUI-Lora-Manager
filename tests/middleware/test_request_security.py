from __future__ import annotations

import pytest
from aiohttp import WSServerHandshakeError, web
from aiohttp.test_utils import TestClient, TestServer

from py.middleware import request_security


async def _client(bind_host="127.0.0.1"):
    app = web.Application(
        middlewares=[request_security.create_request_security_middleware(bind_host)]
    )

    async def handler(request):
        return web.json_response({"success": True})

    async def websocket_handler(request):
        socket = web.WebSocketResponse()
        await socket.prepare(request)
        await socket.close()
        return socket

    app.router.add_get("/api/lm/settings", handler)
    app.router.add_post("/api/lm/settings", handler)
    app.router.add_get("/api/lm/downloads/history/clear", handler)
    app.router.add_get("/api/lm/previews", handler)
    app.router.add_get("/ws/fetch-progress", websocket_handler)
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
@pytest.mark.parametrize("site", ["cross-site", "same-site"])
async def test_non_same_origin_state_changing_get_is_rejected(site):
    client = await _client()
    try:
        response = await client.get(
            "/api/lm/downloads/history/clear",
            headers={"Sec-Fetch-Site": site},
        )
        assert response.status == 403
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_embedded_api_get_is_rejected_but_fetch_and_previews_keep_working():
    client = await _client()
    try:
        embedded = await client.get(
            "/api/lm/downloads/history/clear",
            headers={
                "Sec-Fetch-Site": "same-origin",
                "Sec-Fetch-Mode": "no-cors",
                "Sec-Fetch-Dest": "image",
            },
        )
        same_origin_fetch = await client.get(
            "/api/lm/downloads/history/clear",
            headers={"Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors"},
        )
        preview = await client.get(
            "/api/lm/previews?path=preview.png",
            headers={"Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "no-cors"},
        )
        assert embedded.status == 403
        assert same_origin_fetch.status == 200
        assert preview.status == 200
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_websocket_origin_is_checked_for_get_handshakes():
    client = await _client()
    try:
        with pytest.raises(WSServerHandshakeError) as exc_info:
            await client.ws_connect(
                "/ws/fetch-progress", headers={"Origin": "https://evil.example"}
            )
        assert exc_info.value.status == 403

        origin = f"http://{client.host}:{client.port}"
        socket = await client.ws_connect(
            "/ws/fetch-progress", headers={"Origin": origin}
        )
        await socket.close()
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


@pytest.mark.asyncio
async def test_plugin_middleware_protects_only_lora_manager_routes():
    app = web.Application(
        middlewares=[
            request_security.create_plugin_request_security_middleware(
                lambda: "127.0.0.1"
            )
        ]
    )

    async def handler(request):
        return web.json_response({"success": True})

    app.router.add_get("/api/lm/settings", handler)
    app.router.add_get("/prompt", handler)
    client = TestClient(TestServer(app))
    await client.start_server()
    try:
        foreign_api = await client.get(
            "/api/lm/settings", headers={"Host": "rebind.attacker.example"}
        )
        foreign_core = await client.get(
            "/prompt", headers={"Host": "rebind.attacker.example"}
        )
        same_site = await client.get(
            "/api/lm/settings", headers={"Sec-Fetch-Site": "same-site"}
        )
        same_origin = await client.get(
            "/api/lm/settings", headers={"Sec-Fetch-Site": "same-origin"}
        )
        assert foreign_api.status == 403
        assert foreign_core.status == 200
        assert same_site.status == 403
        assert same_origin.status == 200
    finally:
        await client.close()
