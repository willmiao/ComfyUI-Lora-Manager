"""Route registration and handler contract tests for Studio Stats endpoints."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest
from aiohttp import web
from aiohttp.test_utils import make_mocked_request

from py.routes import stats_routes as stats_module
from py.routes.stats_routes import StatsRoutes


class _FakeCache:
    def __init__(self, raw_data):
        self.raw_data = raw_data


class _FakeScanner:
    def __init__(self, raw_data):
        self._cache = _FakeCache(raw_data)

    async def get_cached_data(self):
        return self._cache


class _FakeUsage:
    async def get_stats(self):
        return {
            "total_executions": 5,
            "loras": {"s1": {"total": 5, "history": {}}},
            "checkpoints": {},
            "embeddings": {},
        }


@pytest.fixture
def dashboard_routes(monkeypatch):
    lora_items = [
        {
            "sha256": "s1",
            "model_name": "Used One",
            "file_name": "used-one",
            "file_path": "/roots/loras/used-one.safetensors",
            "size": 1024,
            "base_model": "Krea 2",
            "folder": "loras",
            "preview_url": "",
        },
        {
            "sha256": "s2",
            "model_name": "Unused Two",
            "file_name": "unused-two",
            "file_path": "/roots/loras/unused-two.safetensors",
            "size": 2048,
            "base_model": "Pony",
            "folder": "loras",
            "preview_url": "",
        },
    ]
    lora_scanner = _FakeScanner(lora_items)
    ckpt_scanner = _FakeScanner([])
    emb_scanner = _FakeScanner([])

    async def get_lora(cls):
        return lora_scanner

    async def get_ckpt(cls):
        return ckpt_scanner

    async def get_emb(cls):
        return emb_scanner

    monkeypatch.setattr(stats_module.ServiceRegistry, "get_lora_scanner", classmethod(get_lora))
    monkeypatch.setattr(stats_module.ServiceRegistry, "get_checkpoint_scanner", classmethod(get_ckpt))
    monkeypatch.setattr(stats_module.ServiceRegistry, "get_embedding_scanner", classmethod(get_emb))
    monkeypatch.setattr(stats_module, "UsageStats", lambda: _FakeUsage())
    monkeypatch.setattr(
        stats_module,
        "settings",
        SimpleNamespace(get=lambda key, default=None: ["/roots/loras"] if key == "loras" else default),
    )

    class FakeFileService:
        async def get_downloaded_file_records(self, since_timestamp=None):
            return [
                {
                    "model_type": "lora",
                    "version_id": 10,
                    "file_id": 1,
                    "file_name": "used-one.safetensors",
                    "downloaded_at": since_timestamp + 3600 if since_timestamp else 1,
                    "model_id": 100,
                    "last_file_path": "/roots/loras/used-one.safetensors",
                }
            ]

    class FakeQueueService:
        async def get_history_window_rows(self, since_timestamp, limit=20000):
            return []

    async def fake_history(cls):
        return FakeFileService()

    async def fake_queue(cls):
        return FakeQueueService()

    monkeypatch.setattr(
        stats_module.ServiceRegistry, "get_downloaded_version_history_service", classmethod(fake_history)
    )
    monkeypatch.setattr(
        stats_module.ServiceRegistry, "get_download_queue_service", classmethod(fake_queue)
    )
    return StatsRoutes()


def test_dashboard_routes_registered_on_app():
    app = web.Application()
    routes = StatsRoutes()
    routes.setup_routes(app)
    paths = {route.resource.canonical for route in app.router.routes()}
    assert "/statistics" in paths
    assert "/api/lm/stats/dashboard" in paths
    assert "/api/lm/stats/dashboard-models" in paths
    assert "/api/lm/stats/download-analytics" in paths


@pytest.mark.asyncio
async def test_get_stats_dashboard_handler(dashboard_routes):
    req = make_mocked_request("GET", "/api/lm/stats/dashboard?days=7&type=lora")
    res = await dashboard_routes.get_stats_dashboard(req)
    assert res.status == 200
    body = json.loads(res.text)
    assert body["success"] is True
    assert body["data"]["summary"]["total_models"] == 2
    assert body["data"]["summary"]["total_size"] == 3072
    assert body["data"]["summary"]["never_used_bytes"] == 2048
    assert len(body["data"]["usage_timeline"]) == 7
    assert body["data"]["storage"]["by_root"][0]["root"] == "/roots/loras"


@pytest.mark.asyncio
async def test_get_stats_dashboard_models_pagination_and_filter(dashboard_routes):
    req = make_mocked_request("GET", "/api/lm/stats/dashboard-models?filter=never_used&limit=1")
    res = await dashboard_routes.get_stats_dashboard_models(req)
    body = json.loads(res.text)
    assert body["success"] is True
    assert body["data"]["total"] == 1
    assert body["data"]["bytes"] == 2048
    assert body["data"]["items"][0]["name"] == "Unused Two"


@pytest.mark.asyncio
async def test_get_stats_download_analytics_handler(dashboard_routes):
    req = make_mocked_request("GET", "/api/lm/stats/download-analytics?days=30&filter=all&limit=5")
    res = await dashboard_routes.get_stats_download_analytics(req)
    body = json.loads(res.text)
    assert body["success"] is True
    data = body["data"]
    assert data["summary"]["files"] == 1
    assert data["after_download"]["used"] == 1
    assert data["table"]["items"][0]["name"] == "Used One"
    assert data["table"]["items"][0]["source_url"] == "https://civitai.com/models/100?modelVersionId=10"


@pytest.mark.asyncio
async def test_get_stats_download_analytics_handler_respects_civitai_host(
    dashboard_routes, monkeypatch
):
    monkeypatch.setattr(
        stats_module,
        "settings",
        SimpleNamespace(
            get=lambda key, default=None: (
                "civitai.red"
                if key == "civitai_host"
                else (["/roots/loras"] if key == "loras" else default)
            )
        ),
    )
    req = make_mocked_request("GET", "/api/lm/stats/download-analytics?days=30&filter=all&limit=5")
    res = await dashboard_routes.get_stats_download_analytics(req)
    body = json.loads(res.text)
    assert body["success"] is True
    assert body["data"]["table"]["items"][0]["source_url"] == "https://civitai.red/models/100?modelVersionId=10"


@pytest.mark.asyncio
async def test_get_stats_download_analytics_type_scope_param(dashboard_routes):
    req = make_mocked_request("GET", "/api/lm/stats/download-analytics?days=30&type=checkpoint")
    res = await dashboard_routes.get_stats_download_analytics(req)
    body = json.loads(res.text)
    assert body["success"] is True
    assert body["data"]["type"] == "checkpoint"
    assert body["data"]["summary"]["files"] == 0
    assert body["data"]["table"]["total"] == 0

    req_lora = make_mocked_request("GET", "/api/lm/stats/download-analytics?days=30&type=lora")
    body_lora = json.loads((await dashboard_routes.get_stats_download_analytics(req_lora)).text)
    assert body_lora["data"]["summary"]["files"] == 1
    assert body_lora["data"]["type"] == "lora"
