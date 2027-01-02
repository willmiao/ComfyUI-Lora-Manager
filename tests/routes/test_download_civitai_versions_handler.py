"""Tests for the library-agnostic download CivitAI versions endpoint (#1321)."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from py.routes.handlers.download_routing_handlers import DownloadRoutingHandler
from py.services.errors import ResourceNotFoundError
from py.services.service_registry import ServiceRegistry
from py.services.settings_manager import get_settings_manager


class FakeRequest:
    def __init__(self, model_id="123"):
        self.match_info = {"model_id": model_id}


def _cache(entries):
    by_version: dict[int, list] = {}
    index: dict[int, dict] = {}
    for e in entries:
        vid = e["version_id"]
        by_version.setdefault(vid, []).append(e)
        index.setdefault(vid, e)
    return SimpleNamespace(
        version_index=index,
        get_files_by_version_id=lambda vid: by_version.get(vid, []),
    )


def _scanner(model_type: str, entries=()):
    scanner = SimpleNamespace(model_type=model_type, _entries=list(entries))
    scanner.get_cached_data = AsyncMock(return_value=_cache(scanner._entries))
    return scanner


@pytest.fixture
def harness(monkeypatch):
    settings = get_settings_manager()
    orig_other = settings.settings.get("enable_other_models")
    orig_sub = settings.settings.get("enabled_other_sub_types")
    settings.settings["enable_other_models"] = True
    settings.settings["enabled_other_sub_types"] = [
        "vae",
        "upscaler",
        "text_encoder",
        "clip_vision",
        "controlnet",
    ]

    scanners = {
        "lora": _scanner("lora"),
        "checkpoint": _scanner("checkpoint"),
        "embedding": _scanner("embedding"),
        "other": _scanner("other"),
    }
    monkeypatch.setattr(
        ServiceRegistry, "get_lora_scanner", AsyncMock(return_value=scanners["lora"])
    )
    monkeypatch.setattr(
        ServiceRegistry,
        "get_checkpoint_scanner",
        AsyncMock(return_value=scanners["checkpoint"]),
    )
    monkeypatch.setattr(
        ServiceRegistry,
        "get_embedding_scanner",
        AsyncMock(return_value=scanners["embedding"]),
    )
    monkeypatch.setattr(
        ServiceRegistry, "get_other_scanner", AsyncMock(return_value=scanners["other"])
    )
    history = SimpleNamespace(get_downloaded_version_ids=AsyncMock(return_value=[101]))
    monkeypatch.setattr(
        ServiceRegistry,
        "get_downloaded_version_history_service",
        AsyncMock(return_value=history),
    )

    response_payload = {
        "type": "Checkpoint",
        "creator": {"username": "Lykon"},
        "name": "Test Model",
        "tags": ["anime"],
        "modelVersions": [
            {
                "id": 101,
                "name": "v1",
                "baseModel": "SDXL 1.0",
                "files": [
                    {
                        "id": 11,
                        "name": "model.safetensors",
                        "type": "Model",
                        "sizeKB": 2048,
                        "primary": True,
                    }
                ],
            },
            {
                "id": 102,
                "name": "v2",
                "baseModel": "SDXL 1.0",
                "files": [
                    {
                        "id": 12,
                        "name": "model-v2.safetensors",
                        "type": "Model",
                        "sizeKB": 1024,
                        "primary": True,
                    }
                ],
            },
        ],
    }
    provider = SimpleNamespace(get_model_versions=AsyncMock(return_value=response_payload))
    provider_factory = AsyncMock(return_value=provider)

    def _make_handler():
        return DownloadRoutingHandler(metadata_provider_factory=provider_factory)

    yield SimpleNamespace(
        scanners=scanners,
        history=history,
        provider=provider,
        payload=response_payload,
        make_handler=_make_handler,
        settings=settings,
    )

    if orig_other is None:
        settings.settings.pop("enable_other_models", None)
    else:
        settings.settings["enable_other_models"] = orig_other
    if orig_sub is None:
        settings.settings.pop("enabled_other_sub_types", None)
    else:
        settings.settings["enabled_other_sub_types"] = orig_sub


@pytest.mark.asyncio
async def test_checkpoint_type_returns_checkpoints_library_without_page_restriction(harness):
    harness.scanners["checkpoint"].get_cached_data = AsyncMock(
        return_value=_cache(
            [
                {
                    "version_id": 101,
                    "file_path": "/models/ckpt/model.safetensors",
                    "file_name": "model.safetensors",
                }
            ]
        )
    )
    handler = harness.make_handler()
    resp = await handler.get_civitai_download_versions(FakeRequest("4384"))
    data = json.loads(resp.text)

    assert resp.status == 200
    assert data["library"] == "checkpoints"
    assert data["modelType"] == "Checkpoint"
    assert len(data["versions"]) == 2
    v1, v2 = data["versions"]
    assert v1["existsLocally"] is True
    assert v1["localPath"] == "/models/ckpt/model.safetensors"
    assert v1["modelSizeKB"] == 2048
    assert v1["modelTags"] == ["anime"]
    assert v1["model"]["name"] == "Test Model"
    assert v1["model"]["tags"] == ["anime"]
    assert v1["creator"]["username"] == "Lykon"
    assert v2["existsLocally"] is False
    harness.scanners["lora"].get_cached_data.assert_not_called()
    harness.history.get_downloaded_version_ids.assert_awaited_with("checkpoint", 4384)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "civitai_type,expected_library,scanner_key,internal_type",
    [
        ("LORA", "loras", "lora", "lora"),
        ("LoCon", "loras", "lora", "lora"),
        ("TextualInversion", "embeddings", "embedding", "embedding"),
        ("UNet", "checkpoints", "checkpoint", "checkpoint"),
        ("VAE", "other", "other", "other"),
    ],
)
async def test_types_map_to_matching_libraries(
    harness, civitai_type, expected_library, scanner_key, internal_type
):
    harness.payload["type"] = civitai_type
    handler = harness.make_handler()
    resp = await handler.get_civitai_download_versions(FakeRequest("555"))
    data = json.loads(resp.text)

    assert resp.status == 200
    assert data["library"] == expected_library
    harness.scanners[scanner_key].get_cached_data.assert_awaited()
    harness.history.get_downloaded_version_ids.assert_awaited_with(internal_type, 555)


@pytest.mark.asyncio
async def test_other_disabled_returns_400_reason(harness):
    harness.settings.settings["enable_other_models"] = False
    harness.payload["type"] = "VAE"
    handler = harness.make_handler()
    resp = await handler.get_civitai_download_versions(FakeRequest("1"))
    data = json.loads(resp.text)

    assert resp.status == 400
    assert data["reason"] == "other_models_disabled"


@pytest.mark.asyncio
async def test_unsupported_type_returns_400(harness):
    harness.payload["type"] = "Wildcards"
    handler = harness.make_handler()
    resp = await handler.get_civitai_download_versions(FakeRequest("1"))
    data = json.loads(resp.text)

    assert resp.status == 400
    assert "Unsupported model type" in data["error"]


@pytest.mark.asyncio
async def test_not_found_propagates_404(harness):
    harness.provider.get_model_versions = AsyncMock(
        side_effect=ResourceNotFoundError("Model not found on CivitAI")
    )
    handler = harness.make_handler()
    resp = await handler.get_civitai_download_versions(FakeRequest("999"))
    assert resp.status == 404
