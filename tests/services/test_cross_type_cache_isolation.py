"""Cross-type cache isolation for single-model metadata and duplicate checks.

A model from another library (e.g. a checkpoint hovered on the Checkpoints
page but requested through the ``loras`` route by mistake) must never be read
into or inserted into the LoRA scanner's in-memory or persistent cache.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from py.routes.handlers.model_handlers import ModelManagementHandler
from py.services.lora_service import LoraService
from py.utils.sidecar_paths import get_metadata_path


def _write_sidecar(file_path: str, payload: dict) -> None:
    sidecar = get_metadata_path(file_path)
    os.makedirs(os.path.dirname(sidecar), exist_ok=True)
    with open(sidecar, "w", encoding="utf-8") as handle:
        json.dump(payload, handle)


def _make_lora_service(roots, *, cached=None):
    scanner = Mock()
    scanner.get_model_roots = Mock(return_value=list(roots))
    scanner.get_configured_model_roots = Mock(return_value=list(roots))
    scanner.get_cached_data = AsyncMock(
        return_value=SimpleNamespace(raw_data=list(cached or []))
    )
    scanner.is_file_path_available = Mock(
        side_effect=lambda p: any(str(p).startswith(str(r) + "/") for r in roots)
    )
    scanner.sync_cache_from_metadata = AsyncMock(return_value=True)
    return LoraService(scanner), scanner


def _payload_for(file_path: str, *, civitai_type: str) -> dict:
    stat = os.stat(file_path)
    stem = os.path.splitext(os.path.basename(file_path))[0]
    return {
        "file_path": file_path,
        "file_name": stem,
        "model_name": stem,
        "size": stat.st_size,
        "modified": stat.st_mtime,
        "sha256": "a" * 64,
        "base_model": "Anima",
        "preview_url": "",
        "civitai": {
            "id": 3263843,
            "modelId": 2458426,
            "name": "v1",
            "model": {"type": civitai_type},
        },
    }


@pytest.mark.asyncio
async def test_get_model_metadata_ignores_path_outside_lora_roots(tmp_path):
    lora_root = tmp_path / "loras"
    unet_root = tmp_path / "unet"
    lora_root.mkdir()
    (unet_root / "Anima").mkdir(parents=True)

    foreign = str(unet_root / "Anima" / "anima-turbo.safetensors")
    with open(foreign, "wb") as handle:
        handle.write(b"weights")
    _write_sidecar(foreign, _payload_for(foreign, civitai_type="Checkpoint"))

    service, scanner = _make_lora_service([str(lora_root)])
    metadata = await service.get_model_metadata(foreign)
    metadata_fallback, partial, offline = await service.get_model_metadata_with_fallback(foreign)
    await asyncio.sleep(0)

    assert metadata is None
    assert metadata_fallback is None
    assert partial is False
    assert offline is True
    scanner.sync_cache_from_metadata.assert_not_called()


@pytest.mark.asyncio
async def test_get_model_metadata_still_syncs_legitimate_in_root_model(tmp_path):
    lora_root = tmp_path / "loras"
    lora_root.mkdir()
    local_model = str(lora_root / "style.safetensors")
    with open(local_model, "wb") as handle:
        handle.write(b"weights")
    _write_sidecar(local_model, _payload_for(local_model, civitai_type="LORA"))

    service, scanner = _make_lora_service([str(lora_root)])
    metadata = await service.get_model_metadata(local_model)
    await asyncio.sleep(0)

    assert metadata is not None
    assert metadata["id"] == 3263843
    scanner.sync_cache_from_metadata.assert_called_once()


class _DummyRequest:
    def __init__(self, body):
        self._body = body

    async def json(self):
        return self._body


@pytest.mark.asyncio
async def test_verify_duplicates_rejects_paths_outside_service_roots(tmp_path):
    lora_root = tmp_path / "loras"
    lora_root.mkdir()
    inside = str(lora_root / "a.safetensors")
    outside = str(tmp_path / "b.safetensors")

    scanner = Mock()
    scanner.get_model_roots = Mock(return_value=[str(lora_root)])
    service = SimpleNamespace(scanner=scanner)
    metadata_sync = SimpleNamespace(
        verify_duplicate_hashes=AsyncMock(return_value={"verified_as_duplicates": True}),
        load_local_metadata=AsyncMock(return_value={}),
    )
    handler = ModelManagementHandler(
        service=service,
        logger=logging.getLogger("test"),
        metadata_sync=metadata_sync,
        preview_service=Mock(),
        tag_update_service=Mock(),
        lifecycle_service=Mock(),
    )

    response = await handler.verify_duplicates(
        _DummyRequest({"file_paths": [inside, outside]})
    )
    assert response.status == 400
    metadata_sync.verify_duplicate_hashes.assert_not_called()

    ok_response = await handler.verify_duplicates(_DummyRequest({"file_paths": [inside]}))
    assert ok_response.status == 200
    metadata_sync.verify_duplicate_hashes.assert_awaited_once()
