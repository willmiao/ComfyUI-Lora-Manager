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
