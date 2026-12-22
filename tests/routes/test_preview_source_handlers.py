from __future__ import annotations

import json
import logging
from types import SimpleNamespace
from typing import Any, Optional

import pytest

from py.routes.handlers import model_handlers
from py.routes.handlers.model_handlers import ModelManagementHandler
from py.routes.lora_routes import LoraRoutes
from py.utils.metadata_manager import MetadataManager


class FakeJsonRequest:
    def __init__(self, payload: dict[str, Any]) -> None:
        self._payload = payload

    async def json(self) -> dict[str, Any]:
        return self._payload


class FakeMultipartField:
    def __init__(self, name: str, data: bytes, content_type: Optional[str] = None):
        self.name = name
        self._data = data
        self.headers: dict[str, str] = {}
        if content_type:
            self.headers["Content-Type"] = content_type

    async def read(self) -> bytes:
        return self._data


class FakeMultipartReader:
    def __init__(self, fields: list[FakeMultipartField]) -> None:
        self._fields = list(fields)

    async def next(self) -> Optional[FakeMultipartField]:
        if self._fields:
            return self._fields.pop(0)
        return None


class FakeMultipartRequest:
    def __init__(self, fields: list[FakeMultipartField]) -> None:
        self._reader = FakeMultipartReader(fields)

    async def multipart(self) -> FakeMultipartReader:
        return self._reader


class RecordingPreviewService:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def replace_preview(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(kwargs)
        return {
            "preview_path": f"/tmp/preview-{len(self.calls)}.webp",
            "preview_nsfw_level": kwargs["nsfw_level"],
            "preview_source": kwargs.get("preview_source") or {"type": "upload"},
        }


@pytest.fixture
def handler_env(monkeypatch):
    monkeypatch.setattr(
        model_handlers, "_require_path_in_library_roots", lambda *a, **kw: None
    )
    monkeypatch.setattr(model_handlers.os.path, "isfile", lambda _p: True)

    preview_service = RecordingPreviewService()
    cache_updates: list[tuple[str, str, int]] = []

    async def update_preview_in_cache(mp: str, pp: str, nsfw: int) -> bool:
        cache_updates.append((mp, pp, nsfw))
        return True

    async def default_load_local_metadata(_metadata_path: str) -> dict[str, Any]:
        return {}

    handler = object.__new__(ModelManagementHandler)
    handler._preview_service = preview_service
    handler._service = SimpleNamespace(
        scanner=SimpleNamespace(update_preview_in_cache=update_preview_in_cache)
    )
    handler._metadata_sync = SimpleNamespace(
        load_local_metadata=default_load_local_metadata
    )
    handler._logger = logging.getLogger("test_preview_source_handlers")

    return SimpleNamespace(
        handler=handler,
        preview_service=preview_service,
        cache_updates=cache_updates,
        monkeypatch=monkeypatch,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("preview_first", [False, True])
async def test_replace_preview_multipart_accepts_preview_source_any_order(
    handler_env, preview_first: bool
):
    handler = handler_env.handler
    source_payload = {"type": "civitai", "index": 2, "url": "https://example.com/2.jpg"}

    preview_field = FakeMultipartField(
        "preview_file",
        b"file-bytes",
        content_type="image/png",
    )
    # Add filename disposition header expected by the handler regex
    preview_field.headers["Content-Disposition"] = 'form-data; name="preview_file"; filename="pic.png"'
    model_field = FakeMultipartField("model_path", b"/models/demo.safetensors")
    nsfw_field = FakeMultipartField("nsfw_level", b"7")
    source_field = FakeMultipartField(
        "preview_source", json.dumps(source_payload).encode("utf-8")
    )
    extra_fields = [nsfw_field, source_field]
    if preview_first:
        extra_fields.reverse()

    response = await handler.replace_preview(
        FakeMultipartRequest([preview_field, model_field, *extra_fields])
    )

    assert response.status == 200
    body = json.loads(response.text)
    assert body["success"] is True
    assert body["preview_source"] == source_payload
    assert len(handler_env.preview_service.calls) == 1
    call = handler_env.preview_service.calls[0]
    assert call["nsfw_level"] == 7
    assert call["preview_source"] == source_payload
    assert call["original_filename"] == "pic.png"


@pytest.mark.asyncio
async def test_replace_preview_multipart_defaults_to_none_without_source(handler_env):
    handler = handler_env.handler
    fields = [
        FakeMultipartField("preview_file", b"file-bytes", content_type="image/png"),
        FakeMultipartField("model_path", b"/models/demo.safetensors"),
    ]
    fields[0].headers["Content-Disposition"] = 'filename="pic.png"'

    response = await handler.replace_preview(FakeMultipartRequest(fields))

    assert response.status == 200
    assert handler_env.preview_service.calls[0]["preview_source"] is None


@pytest.mark.asyncio
async def test_set_preview_from_url_uses_explicit_preview_source(handler_env, monkeypatch):
    handler = handler_env.handler
    source_payload = {"type": "custom", "id": "custom-42"}

    async def fake_load_local_metadata(_metadata_path):
        pytest.fail("explicit preview_source should skip sidecar inference")

    handler._metadata_sync = SimpleNamespace(
        load_local_metadata=fake_load_local_metadata
    )

    class FakeDownloader:
        async def download_public_to_memory(self, url):
            return True, b"image-bytes", {"Content-Type": "image/jpeg"}

    async def fake_get_downloader():
        return FakeDownloader()

    monkeypatch.setattr("py.services.downloader.get_downloader", fake_get_downloader)

    image_url = "https://example.com/images/photo.jpg"
    response = await handler.set_preview_from_url(
        FakeJsonRequest(
            {
                "model_path": "/models/demo.safetensors",
                "image_url": image_url,
                "nsfw_level": 1,
                "preview_source": source_payload,
            }
        )
    )

    assert response.status == 200
    body = json.loads(response.text)
    assert body["success"] is True
    assert body["preview_source"] == source_payload
    assert handler_env.preview_service.calls[0]["preview_source"] == source_payload


@pytest.mark.asyncio
async def test_set_preview_from_url_infers_civitai_index_from_sidecar(handler_env, monkeypatch):
    handler = handler_env.handler
    image_url = "https://example.com/images/second.jpg"
    seen_metadata_paths: list[str] = []

    async def fake_load_local_metadata(metadata_path):
        seen_metadata_paths.append(metadata_path)
        return {
            "civitai": {
                "images": [
                    {"url": "https://example.com/images/first.jpg"},
                    {"url": image_url},
                ]
            }
        }

    handler._metadata_sync = SimpleNamespace(
        load_local_metadata=fake_load_local_metadata
    )

    class FakeDownloader:
        async def download_public_to_memory(self, url):
            return True, b"image-bytes", {"Content-Type": "image/jpeg"}

    async def fake_get_downloader():
        return FakeDownloader()

    monkeypatch.setattr("py.services.downloader.get_downloader", fake_get_downloader)

    response = await handler.set_preview_from_url(
        FakeJsonRequest(
            {
                "model_path": "/models/demo.safetensors",
                "image_url": image_url,
            }
        )
    )

    assert response.status == 200
    body = json.loads(response.text)
    expected_source = {"type": "civitai", "index": 1, "url": image_url}
    assert body["success"] is True
    assert body["preview_source"] == expected_source
    assert handler_env.preview_service.calls[0]["preview_source"] == expected_source
    assert len(seen_metadata_paths) == 1


@pytest.mark.asyncio
async def test_set_preview_from_url_inference_error_falls_back_to_external(
    handler_env, monkeypatch
):
    handler = handler_env.handler

    async def failing_load_local_metadata(_metadata_path):
        raise RuntimeError("sidecar read failed")

    handler._metadata_sync = SimpleNamespace(
        load_local_metadata=failing_load_local_metadata
    )

    class FakeDownloader:
        async def download_public_to_memory(self, url):
            return True, b"image-bytes", {"Content-Type": "image/jpeg"}

    async def fake_get_downloader():
        return FakeDownloader()

    monkeypatch.setattr("py.services.downloader.get_downloader", fake_get_downloader)

    image_url = "https://example.com/images/other.jpg"
    response = await handler.set_preview_from_url(
        FakeJsonRequest(
            {
                "model_path": "/models/demo.safetensors",
                "image_url": image_url,
            }
        )
    )

    assert response.status == 200
    body = json.loads(response.text)
    assert body["preview_source"] == {"type": "external", "url": image_url}


class DummyDetailsRequest:
    def __init__(self, query: dict[str, str]) -> None:
        self.query = query


@pytest.mark.asyncio
async def test_get_lora_details_includes_sidecar_preview_source(monkeypatch):
    file_path = "/models/demo.safetensors"
    expected_source = {"type": "civitai", "index": 3}

    async def fake_get_model_info_by_name(_name):
        return {"file_path": file_path, "model_name": "Demo", "preview_url": ""}

    async def fake_annotate_update_flags(items):
        return items

    async def fake_get_model_metadata(_file_path):
        return {"images": []}

    async def fake_get_model_description(_file_path):
        return ""

    async def fake_load_metadata_payload(path):
        assert path == file_path
        return {"preview_source": expected_source, "civitai": {"images": []}}

    routes = object.__new__(LoraRoutes)
    routes.service = SimpleNamespace(
        get_model_info_by_name=fake_get_model_info_by_name,
        annotate_update_flags=fake_annotate_update_flags,
        get_model_metadata=fake_get_model_metadata,
        get_model_description=fake_get_model_description,
    )
    monkeypatch.setattr(
        MetadataManager, "load_metadata_payload", fake_load_metadata_payload
    )

    response = await routes.get_lora_details(DummyDetailsRequest({"name": "demo"}))

    assert response.status == 200
    payload = json.loads(response.text)
    assert payload["metadata"]["preview_source"] == expected_source


@pytest.mark.asyncio
async def test_get_lora_details_survives_preview_source_load_failure(monkeypatch):
    file_path = "/models/demo.safetensors"

    async def fake_get_model_info_by_name(_name):
        return {"file_path": file_path, "model_name": "Demo", "preview_url": ""}

    async def fake_annotate_update_flags(items):
        return items

    async def fake_get_model_metadata(_file_path):
        return None

    async def fake_get_model_description(_file_path):
        return ""

    async def failing_load_metadata_payload(_path):
        raise OSError("unreadable sidecar")

    routes = object.__new__(LoraRoutes)
    routes.service = SimpleNamespace(
        get_model_info_by_name=fake_get_model_info_by_name,
        annotate_update_flags=fake_annotate_update_flags,
        get_model_metadata=fake_get_model_metadata,
        get_model_description=fake_get_model_description,
    )
    monkeypatch.setattr(
        MetadataManager, "load_metadata_payload", failing_load_metadata_payload
    )

    response = await routes.get_lora_details(DummyDetailsRequest({"name": "demo"}))

    assert response.status == 200
    payload = json.loads(response.text)
    assert payload["success"] is True
    assert payload["metadata"]["preview_source"] is None
