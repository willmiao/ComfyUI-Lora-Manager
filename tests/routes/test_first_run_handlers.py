"""Route-layer tests for the first-run endpoints and init-status gating."""

from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

from py.routes.handlers.misc_handlers import FirstRunHandler, HealthCheckHandler
from py.routes.misc_route_registrar import MISC_ROUTE_DEFINITIONS


class FakeRequest:
    def __init__(self, *, json_data=None, query=None, method="POST"):
        self._json_data = json_data or {}
        self.query = query or {}
        self.method = method

    async def json(self):
        return self._json_data


def _json_payload(response) -> dict[str, Any]:
    text = response.text
    assert text is not None
    return json.loads(text)


def _make_manager(*, awaiting: bool = True, info=None) -> SimpleNamespace:
    return SimpleNamespace(
        is_awaiting_first_scan=lambda: awaiting,
        collect_first_run_info=AsyncMock(return_value=info or {}),
        start_initial_scan=AsyncMock(return_value={"status": "scanning"}),
    )


async def test_first_run_info_reports_awaiting_status():
    manager = _make_manager(
        info={"loras": {"roots": [], "file_count": 0, "total_bytes": 0}}
    )
    handler = FirstRunHandler(first_run_manager=manager)

    response = await handler.get_first_run_info(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["status"] == "awaiting_first_scan"
    assert payload["loras"]["file_count"] == 0
    manager.collect_first_run_info.assert_awaited_once()


async def test_first_run_info_reports_completed_when_gate_closed():
    manager = _make_manager(awaiting=False)
    handler = FirstRunHandler(first_run_manager=manager)

    response = await handler.get_first_run_info(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload == {"status": "completed"}
    manager.collect_first_run_info.assert_not_awaited()


async def test_start_first_scan_post_happy_path():
    manager = _make_manager()
    handler = FirstRunHandler(first_run_manager=manager)

    response = await handler.start_first_scan(
        FakeRequest(
            json_data={
                "sidecar_storage_mode": "alongside",
                "defer": True,
            }
        )  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["status"] == "scanning"
    manager.start_initial_scan.assert_awaited_once_with(
        sidecar_storage_mode="alongside",
        sidecar_storage_path=None,
        defer=True,
    )


async def test_start_first_scan_get_query_params():
    manager = _make_manager()
    handler = FirstRunHandler(first_run_manager=manager)

    response = await handler.start_first_scan(
        FakeRequest(
            method="GET",
            query={
                "sidecar_storage_mode": "centralized",
                "sidecar_storage_path": "/tmp/sidecars",
                "defer": "true",
            },
        )  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 200
    assert payload["success"] is True
    manager.start_initial_scan.assert_awaited_once_with(
        sidecar_storage_mode="centralized",
        sidecar_storage_path="/tmp/sidecars",
        defer=True,
    )


async def test_start_first_scan_returns_400_on_invalid_params():
    manager = _make_manager()
    manager.start_initial_scan = AsyncMock(
        side_effect=ValueError("sidecar_storage_path is required")
    )
    handler = FirstRunHandler(first_run_manager=manager)

    response = await handler.start_first_scan(
        FakeRequest(json_data={"sidecar_storage_mode": "centralized"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    assert response.status == 400
    assert payload["success"] is False
    assert "sidecar_storage_path" in payload["error"]


async def test_init_status_reports_awaiting_first_scan():
    async def ready_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: False)

    handler = HealthCheckHandler(
        scanner_getters={"lora": ready_scanner},
        first_run_manager=SimpleNamespace(
            is_awaiting_first_scan=lambda: True
        ),
    )

    response = await handler.get_init_status(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["status"] == "awaiting_first_scan"


async def test_init_status_unaffected_when_gate_completed():
    async def ready_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: False)

    handler = HealthCheckHandler(
        scanner_getters={"lora": ready_scanner},
        first_run_manager=SimpleNamespace(
            is_awaiting_first_scan=lambda: False
        ),
    )

    response = await handler.get_init_status(FakeRequest(method="GET"))  # pyright: ignore[reportArgumentType]
    payload = _json_payload(response)

    assert payload["status"] == "complete"


def test_first_run_route_definitions_registered():
    routes = {(d.method, d.path) for d in MISC_ROUTE_DEFINITIONS}

    assert ("GET", "/api/lm/first-run-info") in routes
    assert ("POST", "/api/lm/first-scan/start") in routes
    assert ("GET", "/api/lm/first-scan/start") in routes
    assert ("POST", "/api/lm/initial-scan/resume") in routes


async def test_init_status_includes_structured_scanner_states():
    async def ready_scanner():
        return SimpleNamespace(_cache=object(), is_initializing=lambda: False)

    async def busy_scanner():
        return SimpleNamespace(
            _cache=object(), is_initializing=lambda: True, _init_error="stale"
        )

    async def failed_scanner():
        return SimpleNamespace(
            _cache=object(), is_initializing=lambda: False, _init_error="disk unreadable"
        )

    async def empty_scanner():
        return SimpleNamespace(_cache=None, is_initializing=lambda: False)

    handler = HealthCheckHandler(
        scanner_getters={
            "lora": ready_scanner,
            "checkpoint": busy_scanner,
            "embedding": failed_scanner,
            "recipe": empty_scanner,
        }
    )

    response = await handler.get_init_status(
        FakeRequest(method="GET", query={"page": "loras"})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)

    # Legacy top-level status stays scoped to ?page=loras.
    assert payload["status"] == "complete"
    assert payload["awaiting_first_scan"] is False
    states = payload["scanners"]
    assert states["lora"]["state"] == "ready"
    assert states["lora"]["ready"] is True
    assert states["lora"]["pageType"] == "loras"
    assert states["checkpoint"]["state"] == "initializing"
    assert states["checkpoint"]["pageType"] == "checkpoints"
    # Stale error ignored while scanner is busy.
    assert "error" not in states["checkpoint"]
    assert states["embedding"]["state"] == "error"
    assert states["embedding"]["error"] == "disk unreadable"
    assert states["recipe"]["state"] == "pending"
    assert states["recipe"]["pageType"] == "recipes"


async def test_resume_initial_scan_handler_passes_targets_and_validates_input():
    manager = _make_manager()
    manager.resume_initial_scan = AsyncMock(
        return_value={"status": "scanning", "started": ["checkpoints"]}
    )
    handler = FirstRunHandler(first_run_manager=manager)

    response = await handler.resume_initial_scan(
        FakeRequest(json_data={"scanners": ["checkpoint"]})  # pyright: ignore[reportArgumentType]
    )
    payload = _json_payload(response)
    assert response.status == 200
    assert payload["success"] is True
    assert payload["started"] == ["checkpoints"]
    manager.resume_initial_scan.assert_awaited_once_with(targets=["checkpoint"])

    # Query-string comma list also accepted.
    response_q = await handler.resume_initial_scan(
        FakeRequest(method="POST", query={"scanners": "lora, checkpoint"})  # pyright: ignore[reportArgumentType]
    )
    assert response_q.status == 200
    manager.resume_initial_scan.assert_awaited_with(
        targets=["lora", "checkpoint"]
    )

    # Omitted scanners -> targets=None (auto-resume deferred/failed scanners).
    await handler.resume_initial_scan(FakeRequest(json_data={}))  # pyright: ignore[reportArgumentType]
    manager.resume_initial_scan.assert_awaited_with(targets=None)

    # Invalid type -> 400 without calling manager.
    manager.resume_initial_scan.reset_mock()
    bad = await handler.resume_initial_scan(
        FakeRequest(json_data={"scanners": "not-a-list-ok-string"})  # pyright: ignore[reportArgumentType]
    )
    # Comma string is tolerated; non-string items in a list are rejected.
    assert bad.status == 200
    manager.resume_initial_scan.assert_awaited_once_with(
        targets=["not-a-list-ok-string"]
    )

    manager.resume_initial_scan.reset_mock()
    bad_list = await handler.resume_initial_scan(
        FakeRequest(json_data={"scanners": ["loras", 42]})  # pyright: ignore[reportArgumentType]
    )
    assert bad_list.status == 400
    manager.resume_initial_scan.assert_not_awaited()

    manager.resume_initial_scan.side_effect = ValueError("Unknown scanner target")
    invalid_name = await handler.resume_initial_scan(
        FakeRequest(json_data={"scanners": ["bogus"]})  # pyright: ignore[reportArgumentType]
    )
    assert invalid_name.status == 400
