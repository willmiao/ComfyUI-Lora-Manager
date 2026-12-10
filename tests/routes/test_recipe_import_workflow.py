"""Workflow preservation for remote recipe imports.

CivitAI serves a re-encoded, usually metadata-free ``optimized`` rendition as
the recipe preview. Workflow recovery uses embedded media, meta.comfy, and the
``original=true`` rendition as fallbacks. These tests pin that recovery and its
transport through the remote import paths.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from PIL import Image, PngImagePlugin

from py.routes.handlers.recipe_handlers import RecipeManagementHandler
from py.services.recipes.persistence_service import PersistenceResult
from py.utils.exif_utils import ExifUtils


async def _noop_ensure() -> None:
    return None


class CapturingPersistence:
    """Persistence service double recording the save payload."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def save_recipe(self, **kwargs: Any) -> PersistenceResult:
        self.calls.append(kwargs)
        return PersistenceResult({"success": True, "recipe_id": "recipe-1"})

    def _workflow_document(self, workflow: Any) -> Any:
        if isinstance(workflow, str):
            try:
                workflow = json.loads(workflow)
            except ValueError:
                return None
        return workflow if isinstance(workflow, (dict, list)) else None


class StubScanner:
    """Scanner double exposing only what the remote import paths touch."""

    def __init__(self, recipe: dict[str, Any] | None = None) -> None:
        self.recipes_dir = "/tmp/recipes"
        self.recipe = recipe
        self.updates: list[tuple[str, dict[str, Any]]] = []

    async def build_local_hash_cache(self) -> dict[str, Any]:
        return {}

    async def get_local_lora(self, name, base_model=None):
        return None

    async def get_recipe_by_id(self, recipe_id):
        return self.recipe

    async def update_recipe_metadata(self, recipe_id, metadata):
        self.updates.append((recipe_id, metadata))
        return True


def _make_handler(
    persistence: CapturingPersistence,
    *,
    downloader_factory=None,
    scanner: StubScanner | None = None,
    civitai_client: Any = None,
) -> RecipeManagementHandler:
    async def default_downloader_factory():
        class Downloader:
            async def download_file(self, url, path, use_auth=False):
                Path(path).write_bytes(b"downloaded")
                return True, "ok"

        return Downloader()

    analysis_service = SimpleNamespace(
        _recipe_parser_factory=SimpleNamespace(create_parser=lambda metadata: None)
    )

    return RecipeManagementHandler(
        ensure_dependencies_ready=_noop_ensure,
        recipe_scanner_getter=lambda: scanner or StubScanner(),
        logger=logging.getLogger(__name__),
        persistence_service=persistence,  # pyright: ignore[reportArgumentType]
        analysis_service=analysis_service,  # pyright: ignore[reportArgumentType]
        downloader_factory=downloader_factory or default_downloader_factory,
        civitai_client_getter=lambda: civitai_client,
    )


def _meta_with_comfy() -> dict[str, Any]:
    return {
        "id": 143518055,
        "meta": {"prompt": "p", "comfy": '{"prompt": {"1": {"class_type": "KSampler"}}}'},
    }


def test_meta_indicates_comfy_workflow() -> None:
    assert RecipeManagementHandler._meta_indicates_comfy_workflow(
        {"meta": {"comfy": "{}"}}
    )
    assert RecipeManagementHandler._meta_indicates_comfy_workflow({"comfy": "{}"})
    assert not RecipeManagementHandler._meta_indicates_comfy_workflow({"meta": {}})
    assert not RecipeManagementHandler._meta_indicates_comfy_workflow(
        {"meta": {"comfy": None}}
    )
    assert not RecipeManagementHandler._meta_indicates_comfy_workflow(None)
    assert not RecipeManagementHandler._meta_indicates_comfy_workflow("comfy")


@pytest.mark.asyncio
async def test_fetch_original_media_reads_workflow_and_cleans_up(tmp_path, monkeypatch):
    workflow = json.dumps({"nodes": [{"id": 1}], "last_node_id": 1})
    source = tmp_path / "original.png"
    png_info = PngImagePlugin.PngInfo()
    png_info.add_text("workflow", workflow)
    png_info.add_text("prompt", '{"1": {"class_type": "KSampler"}}')
    Image.new("RGB", (32, 32), color="red").save(source, pnginfo=png_info)

    written: list[str] = []

    async def downloader_factory():
        class Downloader:
            async def download_file(self, url, path, use_auth=False):
                written.append(str(path))
                Path(path).write_bytes(source.read_bytes())
                return True, "ok"

        return Downloader()

    handler = _make_handler(CapturingPersistence(), downloader_factory=downloader_factory)

    raw_metadata, recovered = await handler._fetch_original_media(
        "https://image.civitai.com/x/original=true/x.png"
    )

    assert recovered == workflow
    # extract_image_metadata prefers the prompt chunk over the workflow.
    assert raw_metadata is not None and "class_type" in raw_metadata
    assert written and not os.path.exists(written[0])


@pytest.mark.asyncio
async def test_fetch_original_media_degrades_on_download_failure():
    async def downloader_factory():
        class Downloader:
            async def download_file(self, url, path, use_auth=False):
                return False, "boom"

        return Downloader()

    handler = _make_handler(CapturingPersistence(), downloader_factory=downloader_factory)

    assert await handler._fetch_original_media("https://image.civitai.com/x.png") == (
        None,
        None,
    )
    assert await handler._fetch_original_media(None) == (None, None)


@pytest.mark.asyncio
async def test_remote_import_transports_workflow_to_save(monkeypatch):
    workflow = json.dumps({"nodes": [{"id": 4}]})
    persistence = CapturingPersistence()
    handler = _make_handler(persistence)

    async def fake_download_remote_media(image_url):
        return (
            b"optimized-preview",
            ".jpg",
            _meta_with_comfy(),
            12345,
            "https://image.civitai.com/x/original=true/x.png",
        )

    fetched: list[str] = []

    async def fake_fetch_original_media(original_url):
        fetched.append(original_url)
        return None, workflow

    handler._download_remote_media = fake_download_remote_media  # type: ignore[method-assign]
    handler._fetch_original_media = fake_fetch_original_media  # type: ignore[method-assign]
    monkeypatch.setattr(
        ExifUtils, "extract_image_metadata", staticmethod(lambda path: None)
    )

    response = await handler._do_import_remote_recipe(
        image_url="https://civitai.red/images/143518055",
        name="Recipe",
        lora_entries=[],
        checkpoint_entry=None,
        gen_params_request={},
        tags=[],
        base_model="Krea 2",
        source_path="https://civitai.red/images/143518055",
    )

    assert response.status == 200
    assert fetched == ["https://image.civitai.com/x/original=true/x.png"]
    assert persistence.calls[0]["metadata"]["workflow"] == workflow


@pytest.mark.asyncio
async def test_remote_import_fetches_original_without_comfy_meta(monkeypatch):
    """CivitAI may omit meta.comfy even when the original embeds a workflow.

    The optimized rendition is metadata-free here, so the payload-based remote
    import must fall back to the original like the URL import path does.
    """
    workflow = json.dumps({"nodes": [{"id": 7}]})
    persistence = CapturingPersistence()
    handler = _make_handler(persistence)

    async def fake_download_remote_media(image_url):
        return (
            b"optimized-preview",
            ".jpg",
            {"id": 146726313, "meta": {"prompt": "p", "Version": "ComfyUI"}},
            None,
            "https://image.civitai.com/x/original=true/x.png",
        )

    fetched: list[str] = []

    async def fake_fetch_original_media(original_url):
        fetched.append(original_url)
        return None, workflow

    handler._download_remote_media = fake_download_remote_media  # type: ignore[method-assign]
    handler._fetch_original_media = fake_fetch_original_media  # type: ignore[method-assign]
    monkeypatch.setattr(
        ExifUtils, "extract_image_metadata", staticmethod(lambda path: None)
    )

    response = await handler._do_import_remote_recipe(
        image_url="https://civitai.red/images/146726313",
        name="Recipe",
        lora_entries=[],
        checkpoint_entry=None,
        gen_params_request={},
        tags=[],
        base_model="Krea 2 Turbo",
        source_path="https://civitai.red/images/146726313",
    )

    assert response.status == 200
    assert fetched == ["https://image.civitai.com/x/original=true/x.png"]
    assert persistence.calls[0]["metadata"]["workflow"] == workflow


@pytest.mark.asyncio
async def test_remote_import_skips_original_when_optimized_metadata_parses(
    monkeypatch,
):
    """Keep the lazy download when the optimized preview parses and has no comfy."""
    persistence = CapturingPersistence()
    handler = _make_handler(persistence)

    class Parser:
        async def parse_metadata(self, raw, **kwargs):
            return {"gen_params": {"prompt": "p"}}

    handler._analysis_service._recipe_parser_factory = SimpleNamespace(
        create_parser=lambda metadata: Parser()
    )

    async def fake_download_remote_media(image_url):
        return (
            b"optimized-preview",
            ".jpg",
            {"id": 1, "meta": {"prompt": "p"}},
            None,
            "https://image.civitai.com/x/original=true/x.png",
        )

    async def fail_fetch(original_url):  # pragma: no cover - must not be called
        raise AssertionError("original rendition should not be fetched")

    handler._download_remote_media = fake_download_remote_media  # type: ignore[method-assign]
    handler._fetch_original_media = fail_fetch  # type: ignore[method-assign]
    monkeypatch.setattr(
        ExifUtils, "extract_image_metadata", staticmethod(lambda path: "parameters")
    )

    response = await handler._do_import_remote_recipe(
        image_url="https://civitai.red/images/1",
        name="Recipe",
        lora_entries=[],
        checkpoint_entry=None,
        gen_params_request={},
        tags=[],
        base_model="SDXL 1.0",
        source_path="https://civitai.red/images/1",
    )

    assert response.status == 200
    assert "workflow" not in persistence.calls[0]["metadata"]


@pytest.mark.asyncio
async def test_remote_import_honours_comfy_meta_when_optimized_metadata_parses(
    monkeypatch,
):
    """meta.comfy remains an extra trigger even when the embedded parse succeeded."""
    workflow = json.dumps({"nodes": [{"id": 8}]})
    persistence = CapturingPersistence()
    handler = _make_handler(persistence)

    class Parser:
        async def parse_metadata(self, raw, **kwargs):
            return {"gen_params": {"prompt": "p"}}

    handler._analysis_service._recipe_parser_factory = SimpleNamespace(
        create_parser=lambda metadata: Parser()
    )

    async def fake_download_remote_media(image_url):
        return (
            b"optimized-preview",
            ".jpg",
            {"id": 3, "meta": {"prompt": "p", "comfy": "{}"}},
            None,
            "https://image.civitai.com/x/original=true/x.png",
        )

    fetched: list[str] = []

    async def fake_fetch_original_media(original_url):
        fetched.append(original_url)
        return None, workflow

    handler._download_remote_media = fake_download_remote_media  # type: ignore[method-assign]
    handler._fetch_original_media = fake_fetch_original_media  # type: ignore[method-assign]
    monkeypatch.setattr(
        ExifUtils, "extract_image_metadata", staticmethod(lambda path: "parameters")
    )

    response = await handler._do_import_remote_recipe(
        image_url="https://civitai.red/images/3",
        name="Recipe",
        lora_entries=[],
        checkpoint_entry=None,
        gen_params_request={},
        tags=[],
        base_model="SDXL 1.0",
        source_path="https://civitai.red/images/3",
    )

    assert response.status == 200
    assert fetched == ["https://image.civitai.com/x/original=true/x.png"]
    assert persistence.calls[0]["metadata"]["workflow"] == workflow


@pytest.mark.asyncio
async def test_url_import_transports_workflow_to_save(monkeypatch):
    workflow = json.dumps({"nodes": [{"id": 5}]})
    persistence = CapturingPersistence()
    handler = _make_handler(persistence)

    async def fake_download_remote_media(image_url):
        return (
            b"optimized-preview",
            ".jpg",
            {"id": 9, "meta": {"prompt": "p"}},
            None,
            "https://image.civitai.com/x/original=true/x.png",
        )

    async def fake_fetch_original_media(original_url):
        return None, workflow

    handler._download_remote_media = fake_download_remote_media  # type: ignore[method-assign]
    handler._fetch_original_media = fake_fetch_original_media  # type: ignore[method-assign]
    monkeypatch.setattr(
        ExifUtils, "extract_image_metadata", staticmethod(lambda path: None)
    )

    response = await handler._do_import_from_url(
        "https://civitai.red/images/143518055", StubScanner()
    )

    assert response.status == 200
    assert persistence.calls[0]["metadata"]["workflow"] == workflow


class _Request:
    def __init__(self, recipe_id: str) -> None:
        self.match_info = {"recipe_id": recipe_id}


@pytest.mark.asyncio
async def test_fetch_recipe_workflow_prefers_api_comfy_without_original_download():
    workflow = {"nodes": [{"id": 14, "type": "SaveVideo"}], "links": []}
    scanner = StubScanner(
        {
            "id": "video-1",
            "file_path": "/tmp/optimized.mp4",
            "source_path": "https://civitai.red/images/147938858",
        }
    )

    class Client:
        async def get_image_info(self, image_id, source_url=None):
            return {
                "url": "https://image.civitai.com/x/original=true/video.mp4",
                "meta": {
                    "id": 147938858,
                    "meta": {"comfy": json.dumps({"workflow": workflow})},
                },
            }

    handler = _make_handler(
        CapturingPersistence(), scanner=scanner, civitai_client=Client()
    )

    async def fail_fetch(_url):  # pragma: no cover - must not be called
        raise AssertionError("original video should not be downloaded")

    handler._fetch_original_media = fail_fetch  # type: ignore[method-assign]
    response = await handler.fetch_recipe_workflow(_Request("video-1"))

    assert response.status == 200
    assert scanner.updates == [
        ("video-1", {"workflow": workflow, "has_workflow": True})
    ]


@pytest.mark.asyncio
async def test_fetch_recipe_workflow_falls_back_to_original_video():
    workflow = {"nodes": [{"id": 1}], "links": []}
    scanner = StubScanner(
        {
            "id": "video-2",
            "file_path": "/tmp/optimized.mp4",
            "source_path": "https://civitai.red/images/123",
        }
    )

    class Client:
        async def get_image_info(self, image_id, source_url=None):
            return {
                "url": "https://image.civitai.com/x/original=true/video.mp4",
                "meta": None,
            }

    handler = _make_handler(
        CapturingPersistence(), scanner=scanner, civitai_client=Client()
    )
    fetched = []

    async def fake_fetch(url):
        fetched.append(url)
        return None, workflow

    handler._fetch_original_media = fake_fetch  # type: ignore[method-assign]
    response = await handler.fetch_recipe_workflow(_Request("video-2"))

    assert response.status == 200
    assert fetched == ["https://image.civitai.com/x/original=true/video.mp4"]
    assert scanner.updates[0][1]["workflow"] == workflow


@pytest.mark.asyncio
async def test_remote_video_import_uses_api_comfy_without_original_download(monkeypatch):
    workflow = {"nodes": [{"id": 14, "type": "SaveVideo"}], "links": []}
    prompt = {"14": {"class_type": "SaveVideo", "inputs": {}}}
    persistence = CapturingPersistence()
    handler = _make_handler(persistence)

    class Parser:
        async def parse_metadata(self, raw, **kwargs):
            return {"loras": [], "gen_params": {"prompt": "p"}}

    handler._analysis_service._recipe_parser_factory = SimpleNamespace(
        create_parser=lambda metadata: Parser()
    )

    async def fake_download_remote_media(image_url):
        return (
            b"optimized-video",
            ".mp4",
            {
                "id": 147938858,
                "meta": {
                    "additionalResources": [],
                    "comfy": json.dumps({"workflow": workflow, "prompt": prompt}),
                },
            },
            None,
            "https://image.civitai.com/x/original=true/video.mp4",
        )

    async def fail_fetch(_url):  # pragma: no cover - must not be called
        raise AssertionError("original video should not be downloaded")

    handler._download_remote_media = fake_download_remote_media  # type: ignore[method-assign]
    handler._fetch_original_media = fail_fetch  # type: ignore[method-assign]
    monkeypatch.setattr(
        ExifUtils, "extract_image_metadata", staticmethod(lambda path: None)
    )

    response = await handler._do_import_remote_recipe(
        image_url="https://civitai.red/images/147938858",
        name="Video Recipe",
        lora_entries=[],
        checkpoint_entry=None,
        gen_params_request={},
        tags=[],
        base_model="MiniMax H3",
        source_path="https://civitai.red/images/147938858",
    )

    assert response.status == 200
    assert persistence.calls[0]["metadata"]["workflow"] == workflow
