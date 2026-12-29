from __future__ import annotations

import logging
from pathlib import Path

import pytest
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from py.routes.log_routes import LogRoutes
from py.services.runtime_log_service import (
    RuntimeLogBuffer,
    reset_runtime_log_capture_for_tests,
)


def _seed(buffer: RuntimeLogBuffer, message: str, level: int = logging.INFO) -> None:
    record = logging.LogRecord(
        "py.services.seed",
        level,
        str(Path(__file__).resolve().parents[2] / "py" / "services" / "seed.py"),
        1,
        message,
        None,
        None,
    )
    buffer.add(record, message)


@pytest.mark.asyncio
async def test_log_routes_end_to_end() -> None:
    reset_runtime_log_capture_for_tests()
    buffer = RuntimeLogBuffer(capacity=100)
    _seed(buffer, "info entry")
    _seed(buffer, "boom conflict", level=logging.WARNING)

    app = web.Application()
    # Route through a controller with an injected buffer while also exercising
    # the idempotent global registration helper on a separate app below.
    app.router.add_get("/api/lm/logs", LogRoutes(buffer).get_logs)
    client = TestClient(TestServer(app))
    await client.start_server()
    try:
        resp = await client.get("/api/lm/logs", params={"level": "WARNING"})
        assert resp.status == 200
        body = await resp.json()
        assert body["success"] is True
        assert [e["message"] for e in body["entries"]] == ["boom conflict"]

        for bad_params in ({"since": "abc"}, {"limit": "abc"}, {"level": "trace"}):
            bad = await client.get("/api/lm/logs", params=bad_params)
            assert bad.status == 400
            assert (await bad.json())["success"] is False

        # Global setup helper registers once per app and cleans up on shutdown.
        app2 = web.Application()
        LogRoutes.setup_routes(app2)
        LogRoutes.setup_routes(app2)
        paths = [
            r.resource.canonical
            for r in app2.router.routes()
            if r.method == "GET" and r.resource and r.resource.canonical == "/api/lm/logs"
        ]
        assert len(paths) == 1
    finally:
        await client.close()
        reset_runtime_log_capture_for_tests()
