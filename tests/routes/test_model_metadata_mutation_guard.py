"""Guard metadata mutations against stale model paths."""

from __future__ import annotations

import json
import logging
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from py.routes.handlers.model_handlers import ModelManagementHandler
from py.services.service_registry import ServiceRegistry


class FakeRequest:
    def __init__(self, payload):
        self._payload = payload

    async def json(self):
        return self._payload


def make_handler(roots=None) -> ModelManagementHandler:
    metadata_sync = SimpleNamespace(
        save_metadata_updates=AsyncMock(return_value={"tags": ["new"]}),
        load_local_metadata=AsyncMock(return_value={}),
    )
    scanner = SimpleNamespace(update_single_model_cache=AsyncMock())
    if roots is not None:
        scanner.get_model_roots = lambda: roots
    return ModelManagementHandler(
        service=SimpleNamespace(scanner=scanner),
        logger=logging.getLogger(__name__),
        metadata_sync=metadata_sync,
        preview_service=None,
        tag_update_service=SimpleNamespace(add_tags=AsyncMock(return_value=(["new"], []))),
        lifecycle_service=None,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("method_name", ["save_metadata", "add_tags"])
async def test_missing_model_does_not_create_ghost_sidecar(tmp_path, method_name):
    model_path = tmp_path / "old-folder" / "model.safetensors"
    sidecar_path = model_path.with_suffix(".metadata.json")
    handler = make_handler(roots=[str(tmp_path)])

    response = await getattr(handler, method_name)(
        FakeRequest({"file_path": str(model_path), "tags": ["new"]})
    )

    assert response.status == 409
    assert json.loads(response.text)["success"] is False
    assert not sidecar_path.exists()
    assert not model_path.parent.exists()
    handler._metadata_sync.save_metadata_updates.assert_not_called()
    handler._tag_update_service.add_tags.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("method_name", ["save_metadata", "add_tags"])
async def test_empty_library_roots_fail_closed(tmp_path, method_name):
    model_path = tmp_path / "model.safetensors"
    model_path.write_bytes(b"model")
    handler = make_handler(roots=[])

    response = await getattr(handler, method_name)(
        FakeRequest({"file_path": str(model_path), "tags": ["new"]})
    )

    assert response.status == 400
    assert "no model library directories are configured" in json.loads(response.text)["error"]
    assert not model_path.with_suffix(".metadata.json").exists()
    handler._metadata_sync.save_metadata_updates.assert_not_called()
    handler._tag_update_service.add_tags.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("method_name", ["save_metadata", "add_tags"])
async def test_model_outside_library_is_rejected(tmp_path, method_name):
    models_root = tmp_path / "models"
    models_root.mkdir()
    outside_model = tmp_path / "outside.safetensors"
    outside_model.write_bytes(b"model")
    handler = make_handler(roots=[str(models_root)])

    response = await getattr(handler, method_name)(
        FakeRequest({"file_path": str(outside_model), "tags": ["new"]})
    )

    assert response.status == 400
    assert "outside configured library directories" in json.loads(response.text)["error"]
    assert not outside_model.with_suffix(".metadata.json").exists()
    handler._metadata_sync.save_metadata_updates.assert_not_called()
    handler._tag_update_service.add_tags.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("method_name", ["save_metadata", "add_tags"])
async def test_existing_model_can_update_metadata(tmp_path, method_name):
    model_path = tmp_path / "model.safetensors"
    model_path.write_bytes(b"model")
    handler = make_handler(roots=[str(tmp_path)])

    response = await getattr(handler, method_name)(
        FakeRequest({"file_path": str(model_path), "tags": ["new"]})
    )

    assert response.status == 200
    assert json.loads(response.text)["success"] is True
    if method_name == "save_metadata":
        handler._metadata_sync.save_metadata_updates.assert_awaited_once()
        handler._tag_update_service.add_tags.assert_not_called()
    else:
        handler._tag_update_service.add_tags.assert_awaited_once()
        handler._metadata_sync.save_metadata_updates.assert_not_called()

@pytest.mark.asyncio
async def test_save_metadata_rejects_invalid_creator(tmp_path):
    model_path = tmp_path / "model.safetensors"
    model_path.write_bytes(b"model")
    handler = make_handler(roots=[str(tmp_path)])

    response = await handler.save_metadata(
        FakeRequest(
            {
                "file_path": str(model_path),
                "civitai": {"creator": {"username": "   "}},
            }
        )
    )

    assert response.status == 400
    payload = json.loads(response.text)
    assert payload["success"] is False
    assert "Creator name is required" in payload["error"]
    handler._metadata_sync.save_metadata_updates.assert_not_called()


@pytest.mark.asyncio
async def test_save_model_name_syncs_recipe_lora_display_names(tmp_path, monkeypatch):
    model_path = tmp_path / "model.safetensors"
    model_path.write_bytes(b"model")
    cache = SimpleNamespace(resort=AsyncMock())
    scanner = SimpleNamespace(
        model_type="lora",
        update_single_model_cache=AsyncMock(),
        get_cached_data=AsyncMock(return_value=cache),
        get_model_roots=lambda: [str(tmp_path)],
    )
    metadata_sync = SimpleNamespace(
        save_metadata_updates=AsyncMock(
            return_value={"sha256": "abcdef", "model_name": "Corrected Name"}
        ),
        load_local_metadata=AsyncMock(return_value={}),
    )
    handler = ModelManagementHandler(
        service=SimpleNamespace(scanner=scanner, model_type="lora"),
        logger=logging.getLogger(__name__),
        metadata_sync=metadata_sync,
        preview_service=None,
        tag_update_service=SimpleNamespace(add_tags=AsyncMock()),
        lifecycle_service=None,
    )
    recipe_scanner = SimpleNamespace(
        update_lora_display_name_by_hash=AsyncMock(return_value=(1, 1))
    )

    async def get_recipe_scanner():
        return recipe_scanner

    monkeypatch.setattr(
        ServiceRegistry,
        "get_recipe_scanner",
        staticmethod(get_recipe_scanner),
    )

    response = await handler.save_metadata(
        FakeRequest(
            {
                "file_path": str(model_path),
                "model_name": "Corrected Name",
            }
        )
    )

    assert response.status == 200
    recipe_scanner.update_lora_display_name_by_hash.assert_awaited_once_with(
        "abcdef", "Corrected Name"
    )


@pytest.mark.asyncio
async def test_save_metadata_normalizes_creator_before_saving(tmp_path):
    model_path = tmp_path / "model.safetensors"
    model_path.write_bytes(b"model")
    handler = make_handler(roots=[str(tmp_path)])

    response = await handler.save_metadata(
        FakeRequest(
            {
                "file_path": str(model_path),
                "civitai": {"creator": {"username": "  @Lykon  "}},
            }
        )
    )

    assert response.status == 200
    handler._metadata_sync.save_metadata_updates.assert_awaited_once()
    updates = handler._metadata_sync.save_metadata_updates.await_args.kwargs["updates"]
    assert updates["civitai"]["creator"] == {
        "username": "Lykon",
        "image": None,
        "source": "manual",
    }
