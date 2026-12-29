from __future__ import annotations

import logging
import weakref
from aiohttp import web

from ..services.runtime_log_service import (
    DEFAULT_LIMIT,
    MAX_LIMIT,
    RuntimeLogBuffer,
    get_runtime_log_buffer,
    setup_runtime_log_capture,
    teardown_runtime_log_capture,
)

logger = logging.getLogger(__name__)

_REGISTERED_APPS: weakref.WeakSet[web.Application] = weakref.WeakSet()

async def _on_shutdown(_app: web.Application) -> None:
    teardown_runtime_log_capture()


class LogRoutes:
    """Read-only runtime log query endpoints for the Studio Console SPA."""

    def __init__(self, buffer: RuntimeLogBuffer | None = None) -> None:
        self._buffer = buffer or get_runtime_log_buffer()

    @classmethod
    def setup_routes(cls, app: web.Application) -> None:
        setup_runtime_log_capture()
        if app in _REGISTERED_APPS:
            return
        _REGISTERED_APPS.add(app)
        app.on_shutdown.append(_on_shutdown)
        controller = cls()
        app.router.add_get("/api/lm/logs", controller.get_logs)

    async def get_logs(self, request: web.Request) -> web.Response:
        # Intentionally no per-request logging here: the SPA polls this endpoint
        # while the dialog is open and logging would feed back into itself.
        query = request.query
        try:
            since = max(0, int(query.get("since", "0")))
        except (TypeError, ValueError):
            return web.json_response(
                {"success": False, "error": "Invalid since cursor"}, status=400
            )
        try:
            limit = int(query.get("limit", str(DEFAULT_LIMIT)))
        except (TypeError, ValueError):
            return web.json_response(
                {"success": False, "error": "Invalid limit"}, status=400
            )
        limit = max(1, min(limit, MAX_LIMIT))

        level = (query.get("level") or "").strip() or None
        raw_q = query.get("q") or ""
        q = raw_q.strip()[:200] or None

        try:
            result = self._buffer.query(since=since, level=level, q=q, limit=limit)
        except ValueError as exc:
            return web.json_response({"success": False, "error": str(exc)}, status=400)

        return web.json_response({"success": True, **result})
