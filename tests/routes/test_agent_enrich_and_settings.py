from __future__ import annotations

import asyncio
from typing import Any, Dict, List
from unittest import mock

import pytest

from py.routes.handlers.agent_handlers import AgentHandler
from py.routes.handlers.misc_handlers import SettingsHandler
from py.services.agent import AgentService, AgentProgressReporter


class _FakeRequest:
    def __init__(
        self,
        *,
        body: Dict[str, Any] | None = None,
        query: Dict[str, str] | None = None,
        match_info: Dict[str, str] | None = None,
        can_read_body: bool = True,
    ) -> None:
        self._body = body or {}
        self.query = query or {}
        self.match_info = match_info or {}
        self.can_read_body = can_read_body

    async def json(self) -> Dict[str, Any]:
        return self._body


class _DictSettings(dict):
    pass


@pytest.mark.asyncio
async def test_agent_execute_and_cancel_are_cooperatively_honored() -> None:
    """Real AgentService loop stops dequeuing after cancel request and emits cancelled."""
    service = AgentService()
    registry = mock.Mock()
    skill = mock.Mock(llm_required=False, input_schema={})
    registry.get_skill.return_value = skill
    llm = mock.Mock()
    llm.is_configured.return_value = True

    emitted: List[Dict[str, Any]] = []

    async def _capture(self: Any, payload: Dict[str, Any]) -> None:
        emitted.append(payload)

    async def _slow_read_metadata(_path: str) -> Dict[str, Any]:
        await asyncio.sleep(0.02)
        return {"source_platform": "tensorart"}

    handler = AgentHandler(agent_service=service)
    model_paths = [f"/tmp/m{i}.safetensors" for i in range(6)]

    with (
        mock.patch.object(service, "_ensure_registry", new=mock.AsyncMock(return_value=registry)),
        mock.patch.object(service, "_ensure_llm", new=mock.AsyncMock(return_value=llm)),
        mock.patch(
            "py.services.llm_service.LLMService.get_instance",
            new=mock.AsyncMock(return_value=llm),
        ),
        mock.patch("py.metadata_ops.read_metadata", new=_slow_read_metadata),
        mock.patch.object(AgentProgressReporter, "on_progress", new=_capture),
    ):
        resp = await handler.execute_agent_skill(
            _FakeRequest(
                body={"model_paths": model_paths},
                match_info={"skill_name": "enrich_hf_metadata"},
            )
        )
        assert resp.status == 200

        # Let the background loop start processing the first model before cancelling.
        await asyncio.sleep(0.005)
        cancel_resp = await handler.cancel_agent_skill(
            _FakeRequest(body={"skill_name": "enrich_hf_metadata"})
        )
        assert cancel_resp.status == 200
        assert '"cancel_requested": true' in cancel_resp.text

        # Second cancel while same run still active is idempotent (already set -> false).
        tasks = list(handler._background_tasks)
        assert tasks
        await asyncio.gather(*tasks)

    assert emitted[0].get("status") == "started"
    assert emitted[-1].get("status") == "cancelled"
    assert emitted[-1].get("cancelled") is True
    assert int(emitted[-1].get("processed", 99)) < len(model_paths)
    assert "enrich_hf_metadata" not in handler._cancel_events

    idle_resp = await handler.cancel_agent_skill(
        _FakeRequest(body={"skill_name": "enrich_hf_metadata"})
    )
    assert '"cancel_requested": false' in idle_resp.text


@pytest.mark.asyncio
async def test_cancel_without_active_run_returns_idle() -> None:
    handler = AgentHandler(agent_service=AgentService())
    resp = await handler.cancel_agent_skill(
        _FakeRequest(can_read_body=False, query={"skill_name": "enrich_hf_metadata"})
    )
    assert '"status": "idle"' in resp.text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("settings_extra", "expected"),
    [
        ({"llm_provider": "openai", "llm_model": "gpt-4o-mini", "llm_api_key": "sk-test"}, True),
        ({"llm_provider": "openai", "llm_model": "gpt-4o-mini", "llm_api_key": ""}, False),
        (
            {
                "llm_provider": "custom",
                "llm_model": "local-model",
                "llm_api_key": "sk-test",
                "llm_api_base": "",
            },
            False,
        ),
        (
            {
                "llm_provider": "custom",
                "llm_model": "local-model",
                "llm_api_key": "sk-test",
                "llm_api_base": "http://127.0.0.1:11434/v1",
            },
            True,
        ),
        ({"llm_provider": "ollama", "llm_model": "qwen2.5", "llm_api_key": ""}, True),
    ],
)
async def test_get_settings_exposes_non_secret_llm_configured(
    settings_extra: Dict[str, Any], expected: bool
) -> None:
    settings = _DictSettings(settings_extra)
    handler = SettingsHandler(settings_service=settings)
    resp = await handler.get_settings(_FakeRequest(can_read_body=False))
    import json

    body = json.loads(resp.text)
    assert resp.status == 200
    assert body["settings"]["llm_configured"] is expected
    assert "llm_api_key" not in body["settings"]
    assert body["settings"]["llm_api_key_set"] == bool(settings_extra.get("llm_api_key"))
