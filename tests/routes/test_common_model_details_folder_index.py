from __future__ import annotations

import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from aiohttp import web
from aiohttp.test_utils import make_mocked_request

from py.routes.checkpoint_routes import CheckpointRoutes
from py.routes.embedding_routes import EmbeddingRoutes
from py.routes.handlers.model_handlers import ModelQueryHandler
from py.routes.lora_routes import LoraRoutes
from py.routes.other_routes import OtherRoutes
from py.routes.workflow_routes import WorkflowRoutes
from py.routes.wildcard_routes import WildcardRoutes


class _DummyRequest:
    def __init__(self, query: dict[str, str]) -> None:
        self.query = query


async def _async(value: Any) -> Any:
    return value


def test_common_routes_register_details_and_folder_index_once_per_prefix() -> None:
    app = web.Application()
    for cls, prefix in (
        (LoraRoutes, "loras"),
        (CheckpointRoutes, "checkpoints"),
        (EmbeddingRoutes, "embeddings"),
        (OtherRoutes, "other"),
        (WorkflowRoutes, "workflows"),
        (WildcardRoutes, "wildcards"),
    ):
        instance = cls()
        instance.setup_routes(app, prefix)

    registered = {
        (resource.canonical, route.method)
        for resource in app.router.resources()
        for route in resource
    }
    for prefix in ("loras", "checkpoints", "embeddings", "other", "workflows", "wildcards"):
        assert (f"/api/lm/{prefix}/details", "GET") in registered
        assert (f"/api/lm/{prefix}/folder-index", "GET") in registered


@pytest.mark.asyncio
async def test_details_matches_absolute_file_path_across_model_types() -> None:
    items = [
        {
            "file_name": "base",
            "folder": "sdxl",
            "model_name": "Base",
            "file_path": "/lib/ckpt/sdxl/base.safetensors",
        },
        {
            "file_name": "other",
            "folder": "sdxl",
            "model_name": "Other",
            "file_path": "/lib/ckpt/sdxl/other.safetensors",
        },
    ]

    class Service:
        model_type = "checkpoint"
        scanner = SimpleNamespace(
            get_cached_data=lambda: _async(SimpleNamespace(raw_data=items))
        )

        async def get_model_info_by_name(self, name: str):
            return None

        async def annotate_update_flags(self, records: list[dict[str, Any]]):
            return [{**r, "update_available": True} for r in records]

        async def get_model_metadata(self, file_path: str):
            return {"name": "Sidecar version"}

        async def get_model_description(self, file_path: str):
            return "Model desc"

    handler = ModelQueryHandler(service=Service(), logger=logging.getLogger(__name__))
    resp = await handler.get_model_details(
        _DummyRequest({"name": "/lib/ckpt/sdxl/other.safetensors"})  # type: ignore[arg-type]
    )
    payload = json.loads(resp.text)
    assert resp.status == 200
    assert payload["metadata"]["model_name"] == "Other"
    assert payload["metadata"]["update_available"] is True
    assert payload["metadata"]["civitai"]["name"] == "Sidecar version"


@pytest.mark.asyncio
async def test_folder_index_returns_counts_for_non_lora_cache() -> None:
    items = [
        {"file_name": "a", "folder": "Illustrious/sub", "model_name": "A"},
        {"file_name": "b", "folder": "Illustrious", "model_name": "B"},
        {"file_name": "c", "folder": "Illustrious", "model_name": "C", "exclude": True},
    ]
    service = SimpleNamespace(
        scanner=SimpleNamespace(
            cache_version=1,
            get_cached_data=lambda: _async(SimpleNamespace(raw_data=items)),
        )
    )
    handler = ModelQueryHandler(service=service, logger=logging.getLogger(__name__))
    resp = await handler.get_folder_index(  # type: ignore[arg-type]
        _DummyRequest({"include_items": "false"})
    )
    payload = json.loads(resp.text)
    assert payload["success"] is True
    assert payload["root"]["count"] == 2
    assert payload["root"]["folders"]["Illustrious"]["count"] == 2
    assert payload["root"]["folders"]["Illustrious"]["folders"]["sub"]["count"] == 1
    assert "items" not in payload["root"]


@pytest.mark.asyncio
async def test_details_merges_service_format_response_fields(monkeypatch) -> None:
    item = {
        "file_name": "wf",
        "model_name": "Workflow A",
        "file_path": "/lib/wf/wf.json",
        "node_count": 12,
    }

    class Service:
        model_type = "workflow"
        scanner = SimpleNamespace(
            get_cached_data=lambda: _async(SimpleNamespace(raw_data=[item]))
        )

        async def format_response(self, data: dict[str, Any]) -> dict[str, Any]:
            return {**data, "sub_type": "workflow", "node_count": 12, "workflow_format": "ui"}

        async def get_model_info_by_name(self, name: str):
            return None

        async def annotate_update_flags(self, records: list[dict[str, Any]]):
            return records

        async def get_model_metadata(self, file_path: str):
            return None

        async def get_model_description(self, file_path: str):
            return ""

    monkeypatch.setattr(
        "py.routes.handlers.model_query_support.config",
        SimpleNamespace(get_preview_static_url=lambda u: u or ""),
    )
    monkeypatch.setattr(
        "py.routes.handlers.model_query_support.MetadataManager.load_metadata_payload",
        staticmethod(lambda path: _async({})),
    )

    from py.routes.handlers.model_query_support import build_model_details_response

    resp = await build_model_details_response(
        Service(),
        _DummyRequest({"name": "/lib/wf/wf.json"}),
        logger=logging.getLogger("test"),
        settings_manager_factory=lambda: None,
    )
    body = json.loads(resp.text)
    assert body["metadata"]["sub_type"] == "workflow"
    assert body["metadata"]["workflow_format"] == "ui"


@pytest.mark.asyncio
async def test_details_preview_url_is_served_once_and_not_double_wrapped(
    tmp_path, monkeypatch
) -> None:
    from py.config import Config
    from py.routes.handlers.model_query_support import build_model_details_response
    from py.routes.handlers.preview_handlers import PreviewHandler

    library_root = tmp_path / "loras"
    library_root.mkdir()
    model_path = library_root / "model.safetensors"
    model_path.write_bytes(b"model")
    preview_file = library_root / "model.webp"
    preview_file.write_bytes(b"preview-bytes")

    test_config = Config()
    test_config.apply_library_settings(
        {
            "folder_paths": {
                "loras": [str(library_root)],
                "checkpoints": [],
                "unet": [],
                "embeddings": [],
            }
        }
    )

    raw_item = {
        "file_name": "model",
        "model_name": "Model",
        "file_path": str(model_path),
        "preview_url": str(preview_file),
        "preview_nsfw_level": 1,
    }

    class Service:
        model_type = "lora"
        scanner = SimpleNamespace(
            get_cached_data=lambda: _async(SimpleNamespace(raw_data=[raw_item]))
        )

        async def format_response(self, data: dict[str, Any]) -> dict[str, Any]:
            # Mirrors LoraService.format_response, which already converts
            # preview_url into a static preview URL.
            return {
                "file_path": data["file_path"],
                "preview_url": test_config.get_preview_static_url(
                    data.get("preview_url", "")
                ),
            }

        async def get_model_info_by_name(self, name: str):
            return None

        async def annotate_update_flags(self, records: list[dict[str, Any]]):
            return records

        async def get_model_metadata(self, file_path: str):
            return None

        async def get_model_description(self, file_path: str):
            return ""

    monkeypatch.setattr(
        "py.routes.handlers.model_query_support.config", test_config
    )
    monkeypatch.setattr(
        "py.routes.handlers.model_query_support.MetadataManager.load_metadata_payload",
        staticmethod(lambda path: _async({})),
    )

    resp = await build_model_details_response(
        Service(),
        _DummyRequest({"name": str(model_path)}),
        logger=logging.getLogger("test"),
        settings_manager_factory=lambda: None,
    )
    metadata = json.loads(resp.text)["metadata"]
    expected_url = test_config.get_preview_static_url(str(preview_file))
    assert metadata["preview_url"] == expected_url

    # The exact URL returned by /details must be directly servable by /api/lm/previews.
    preview_request = make_mocked_request("GET", metadata["preview_url"])
    handler = PreviewHandler(config=test_config)
    preview_response = await handler.serve_preview(preview_request)
    assert preview_response.status == 200
    assert Path(preview_response._path) == preview_file

    # Also keep working when format_response is absent (raw cache path).
    class RawService:
        model_type = "lora"
        scanner = SimpleNamespace(
            get_cached_data=lambda: _async(SimpleNamespace(raw_data=[raw_item]))
        )

        async def get_model_info_by_name(self, name: str):
            return None

        async def annotate_update_flags(self, records: list[dict[str, Any]]):
            return records

        async def get_model_metadata(self, file_path: str):
            return None

        async def get_model_description(self, file_path: str):
            return ""

    raw_service = RawService()

    resp_raw = await build_model_details_response(
        raw_service,
        _DummyRequest({"name": str(model_path)}),
        logger=logging.getLogger("test"),
        settings_manager_factory=lambda: None,
    )
    raw_metadata = json.loads(resp_raw.text)["metadata"]
    assert raw_metadata["preview_url"] == expected_url

@pytest.mark.asyncio
async def test_details_uses_lora_casing_when_model_is_missing() -> None:
    from py.routes.handlers.model_query_support import build_model_details_response

    class Service:
        model_type = "lora"
        scanner = SimpleNamespace(get_cached_data=lambda: _async(SimpleNamespace(raw_data=[])))

        async def get_model_info_by_name(self, name: str):
            return None

    resp = await build_model_details_response(
        Service(),
        _DummyRequest({"name": "missing.safetensors"}),
        logger=logging.getLogger("test"),
        settings_manager_factory=lambda: None,
    )
    payload = json.loads(resp.text)
    assert resp.status == 404
    assert payload["error"] == "LoRA not found in the local library"
