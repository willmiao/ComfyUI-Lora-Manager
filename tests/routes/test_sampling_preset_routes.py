import json

import pytest

from py.routes.checkpoint_routes import CheckpointRoutes
from py.services.sampling_preset_service import (
    SamplingPresetModelAmbiguous,
    SamplingPresetModelNotFound,
)


class DummyRequest:
    def __init__(self, query=None, payload=None):
        self.query = query or {}
        self.payload = payload or {}

    async def json(self):
        return self.payload


class FakeService:
    def __init__(self, error=None):
        self.error = error
        self.saved = None

    async def get_presets(self, **kwargs):
        if self.error:
            raise self.error
        return {"name": "model.safetensors", "recommended": {"values": {}}, "custom": None}

    async def save_custom_preset(self, preset, **kwargs):
        if self.error:
            raise self.error
        self.saved = (preset, kwargs)
        return {"name": "model.safetensors", "recommended": {"values": {}}, "custom": preset}

    async def save_overrides(self, overrides, **kwargs):
        if self.error:
            raise self.error
        self.saved = (overrides, kwargs)
        return {"name": "model.safetensors", "recommended": {"values": {}}, "custom": None}


@pytest.fixture
def routes():
    return CheckpointRoutes()


@pytest.mark.parametrize(
    "error,status",
    [
        (ValueError("bad request"), 400),
        (SamplingPresetModelNotFound("missing"), 404),
        (SamplingPresetModelAmbiguous("ambiguous"), 409),
    ],
)
async def test_get_sampling_presets_errors(routes, error, status):
    routes.sampling_presets = FakeService(error)
    response = await routes.get_sampling_presets(DummyRequest(query={"name": "x"}))
    assert response.status == status
    assert json.loads(response.text)["success"] is False


async def test_save_custom_sampling_preset(routes):
    service = FakeService()
    routes.sampling_presets = service
    preset = {"steps": 8, "cfg": 1, "sampler": "euler", "scheduler": "normal"}
    response = await routes.save_custom_sampling_preset(DummyRequest(payload={
        "name": "model.safetensors",
        "preset": preset,
    }))

    assert response.status == 200
    assert json.loads(response.text)["custom"] == preset
    assert service.saved == (preset, {"file_path": None, "name": "model.safetensors"})


async def test_save_sampling_preset_overrides_forwards_fields_and_identity(routes):
    service = FakeService()
    routes.sampling_presets = service
    response = await routes.save_sampling_preset_overrides(DummyRequest(payload={
        "name": "model.safetensors",
        "overrides": {"steps": 30, "scheduler": None},
    }))

    assert response.status == 200
    assert json.loads(response.text)["success"] is True
    assert service.saved == (
        {"steps": 30, "scheduler": None},
        {"file_path": None, "name": "model.safetensors", "reset": False},
    )


async def test_save_sampling_preset_overrides_reset_clears(routes):
    service = FakeService()
    routes.sampling_presets = service
    response = await routes.save_sampling_preset_overrides(DummyRequest(payload={
        "file_path": "/models/model.safetensors",
        "reset": True,
    }))

    assert response.status == 200
    assert service.saved[1] == {
        "file_path": "/models/model.safetensors",
        "name": None,
        "reset": True,
    }


@pytest.mark.parametrize(
    "error,status",
    [
        (ValueError("bad request"), 400),
        (SamplingPresetModelNotFound("missing"), 404),
        (SamplingPresetModelAmbiguous("ambiguous"), 409),
    ],
)
async def test_save_sampling_preset_overrides_errors(routes, error, status):
    routes.sampling_presets = FakeService(error)
    response = await routes.save_sampling_preset_overrides(DummyRequest(payload={
        "name": "x",
        "overrides": {"steps": 8},
    }))
    assert response.status == status
    assert json.loads(response.text)["success"] is False


async def test_sampling_preset_options_come_from_the_installed_registry(routes, monkeypatch):
    monkeypatch.setattr(
        "py.routes.checkpoint_routes.installed_sampling_options",
        lambda: (["euler", "res_multistep"], ["normal", "beta"]),
    )
    response = await routes.get_sampling_preset_options(DummyRequest())

    assert json.loads(response.text) == {
        "success": True,
        "samplers": ["euler", "res_multistep"],
        "schedulers": ["normal", "beta"],
    }
