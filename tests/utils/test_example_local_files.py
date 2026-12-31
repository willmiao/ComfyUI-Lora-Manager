from __future__ import annotations

import asyncio

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from py.services import metadata_sync_service as sync_module
from py.services.metadata_sync_service import MetadataSyncService
from py.utils import example_images_migration as migration_module
from py.utils import example_images_processor as processor_module
from py.utils.example_local_files import (
    ARCHIVED_FLAG,
    LOCAL_FILE_KEY,
    ExampleLocalIndex,
    is_safe_local_filename,
    merge_images_with_retention,
    stable_example_filename,
)
from py.utils.example_images_paths import get_model_folder


def _img(url: str, **extra: Any) -> dict[str, Any]:
    return {"url": url, "type": "image", "width": 100, "height": 150, **extra}


def test_safe_local_filename_rules() -> None:
    assert is_safe_local_filename("image_3.jpeg")
    assert is_safe_local_filename("img_ab12.webp")
    assert not is_safe_local_filename("../image_3.jpeg")
    assert not is_safe_local_filename("sub/image_3.jpeg")
    assert not is_safe_local_filename("sub\\image_3.jpeg")
    assert not is_safe_local_filename("notes.txt")
    assert not is_safe_local_filename("")
    assert not is_safe_local_filename(None)


def test_local_index_pairs_by_localfile_and_respects_claims() -> None:
    names = ["image_0.jpg", "image_1.jpg", "image_2.jpg"]
    entries = [
        {**_img("url-a"), LOCAL_FILE_KEY: "image_1.jpg"},
        _img("url-b"),  # index 1 legacy candidate image_1.jpg is claimed by A
        _img("url-archived", **{ARCHIVED_FLAG: True}),  # no localFile -> no index guess
    ]
    index = ExampleLocalIndex(names, entries)

    assert index.find(entries[0], 0) == "image_1.jpg"
    assert index.find(entries[1], 1) is None
    assert index.find(entries[2], 2) is None
    # Missing explicit localFile never falls back to a positional file.
    missing_explicit = {**_img("url-c"), LOCAL_FILE_KEY: "image_9.jpg"}
    assert index.find(missing_explicit, 0) is None


def test_merge_retains_local_history_and_inherits_on_reorder(tmp_path: Path) -> None:
    for name in ("image_0.jpg", "image_1.jpg", "image_2.jpg"):
        (tmp_path / name).write_bytes(b"x")

    old = [_img("url-a"), _img("url-b"), _img("url-c")]
    # Remote reorders A to index 1, drops B and C, and adds brand-new D.
    incoming = [_img("url-a"), _img("url-d")]
    (tmp_path / "image_0.jpg").unlink()  # A's legacy file missing -> no local binding for A

    index = ExampleLocalIndex.from_dir(str(tmp_path), old)
    merged = merge_images_with_retention(old, incoming, index)

    # B's file is image_1.jpg and C's file is image_2.jpg (bound from old positions).
    assert [item["url"] for item in merged] == ["url-a", "url-d", "url-b", "url-c"]
    assert ARCHIVED_FLAG not in merged[0] and ARCHIVED_FLAG not in merged[1]
    assert merged[2][ARCHIVED_FLAG] is True and merged[2][LOCAL_FILE_KEY] == "image_1.jpg"
    assert merged[3][ARCHIVED_FLAG] is True and merged[3][LOCAL_FILE_KEY] == "image_2.jpg"

    # Second merge with reordered incoming preserves active order and dedups archives.
    second = merge_images_with_retention(merged, [_img("url-d"), _img("url-a")], index)
    assert [item["url"] for item in second] == ["url-d", "url-a", "url-b", "url-c"]
    assert second[0].get(ARCHIVED_FLAG) is None or not second[0].get(ARCHIVED_FLAG)

    # Reappearing URL returns to active with its localFile carried forward and flag cleared.
    third = merge_images_with_retention(second, [_img("url-b")], index)
    assert third[0]["url"] == "url-b"
    assert not third[0].get(ARCHIVED_FLAG)
    assert third[0][LOCAL_FILE_KEY] == "image_1.jpg"


def test_merge_keeps_local_only_entries_and_drops_lost_files(tmp_path: Path) -> None:
    (tmp_path / "local.png").write_bytes(b"img")
    old = [
        {"url": "", LOCAL_FILE_KEY: "local.png", "meta": {"prompt": "local"}},
        _img("url-gone"),  # no local file on disk
    ]
    index = ExampleLocalIndex.from_dir(str(tmp_path), old)
    merged = merge_images_with_retention(old, [_img("url-new")], index)
    assert len(merged) == 2
    assert merged[1]["url"] == ""
    assert merged[1][LOCAL_FILE_KEY] == "local.png"
    assert merged[1][ARCHIVED_FLAG] is True


@pytest.mark.asyncio
async def test_update_model_metadata_persists_archived_images(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model_dir = tmp_path / "hash"
    model_dir.mkdir()
    (model_dir / "image_1.jpg").write_bytes(b"b")

    monkeypatch.setattr(sync_module, "get_model_folder", lambda _hash: str(model_dir))

    metadata_manager = SimpleNamespace(
        save_metadata=AsyncMock(),
        hydrate_model_data=AsyncMock(side_effect=lambda payload: payload),
    )
    preview_service = SimpleNamespace(ensure_preview_for_metadata=AsyncMock())
    settings = SimpleNamespace(get=lambda key, default=None: default)
    provider = SimpleNamespace(get_model_by_hash=AsyncMock(), get_model_version=AsyncMock())
    service = MetadataSyncService(
        metadata_manager=metadata_manager,
        preview_service=preview_service,
        settings=settings,
        default_metadata_provider_factory=AsyncMock(return_value=provider),
        metadata_provider_selector=AsyncMock(return_value=provider),
    )

    local = {
        "sha256": "a" * 64,
        "model_name": "M",
        "civitai": {"images": [_img("url-a"), _img("url-b"), _img("url-c")]},
    }
    remote = {
        "source": "api",
        "images": [_img("url-a"), _img("url-new")],
        "model": {"name": "M"},
    }
    result = await service.update_model_metadata(
        "model.metadata.json", local, remote, provider
    )
    images = result["civitai"]["images"]
    assert [item["url"] for item in images] == ["url-a", "url-new", "url-b"]
    assert images[2][ARCHIVED_FLAG] is True and images[2][LOCAL_FILE_KEY] == "image_1.jpg"
    metadata_manager.save_metadata.assert_awaited()


@pytest.mark.asyncio
async def test_download_does_not_skip_new_url_when_index_file_belongs_to_archive(
    tmp_path: Path,
) -> None:
    archived_url = "https://image.civitai.com/old/a.jpg"
    new_url = "https://image.civitai.com/new/b.jpg"
    # image_1.jpg belongs to archived entry 0 (explicit localFile), NOT index 1.
    (tmp_path / "image_1.jpg").write_bytes(b"archived-bytes")
    images = [
        _img(archived_url, **{LOCAL_FILE_KEY: "image_1.jpg", ARCHIVED_FLAG: True}),
        _img(new_url),
    ]

    calls: list[str] = []

    class Downloader:
        async def download_to_memory(self, url, use_auth=False, return_headers=False):
            calls.append(url)
            return True, b"\xff\xd8\xffdata", {"content-type": "image/jpeg"}

    outcome = await processor_module.ExampleImagesProcessor.download_model_images_with_tracking(
        "h", "m", images, str(tmp_path), False, Downloader()
    )
    assert calls == [new_url]
    assert outcome.local_files[archived_url] == "image_1.jpg"
    saved_name = outcome.local_files[new_url]
    assert saved_name == stable_example_filename(new_url, ".jpg")
    assert (tmp_path / saved_name).exists()
    assert (tmp_path / "image_1.jpg").read_bytes() == b"archived-bytes"


@pytest.mark.asyncio
async def test_delete_archived_image_guards_and_removes_only_target(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    settings_manager = processor_module.get_settings_manager()
    original_path = settings_manager.settings.get("example_images_path")
    monkeypatch.setitem(settings_manager.settings, "example_images_path", str(tmp_path))
    try:
        model_hash = "d" * 64
        model_file = tmp_path / "m.safetensors"
        model_file.write_bytes(b"w")
        sidecar = tmp_path / "m.metadata.json"
        images = [
            _img("active-url", **{LOCAL_FILE_KEY: "image_0.jpg"}),
            _img("arch-url", **{LOCAL_FILE_KEY: "image_1.jpg", ARCHIVED_FLAG: True}),
        ]
        sidecar.write_text(
            json.dumps(
                {
                    "sha256": model_hash,
                    "model_name": "M",
                    "file_path": str(model_file),
                    "civitai": {"images": images, "customImages": []},
                }
            ),
            encoding="utf-8",
        )
        folder = Path(get_model_folder(model_hash))
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "image_0.jpg").write_bytes(b"active")
        (folder / "image_1.jpg").write_bytes(b"arch")

        model_data = {
            "sha256": model_hash,
            "model_name": "M",
            "file_path": str(model_file),
            "civitai": {"images": json.loads(json.dumps(images)), "customImages": []},
        }

        class Scanner:
            def has_hash(self, h):
                return h == model_hash

            async def get_cached_data(self):
                return SimpleNamespace(raw_data=[model_data])

            async def sync_cache_from_metadata(self, *_args):
                return True

        scanner = Scanner()
        for method in ("get_lora_scanner", "get_checkpoint_scanner", "get_embedding_scanner", "get_other_scanner"):
            monkeypatch.setattr(
                processor_module.ServiceRegistry, method, classmethod(lambda cls, s=scanner: s)
            )
        # _model_scanners is a coroutine helper in some versions; patch directly.
        monkeypatch.setattr(
            processor_module.ExampleImagesProcessor,
            "_model_scanners",
            staticmethod(lambda: _return_list([scanner])),
        )
        monkeypatch.setattr(
            processor_module.MetadataManager,
            "hydrate_model_data",
            staticmethod(lambda data: _return_value(data)),
        )
        monkeypatch.setattr(
            processor_module.MetadataManager,
            "save_metadata",
            staticmethod(lambda _p, payload: _return_value(True)),
        )
        monkeypatch.setattr(
            processor_module, "update_cache_from_metadata", lambda *a: _return_value(True)
        )

        # Reject active (non-archived) images even when local_file matches.
        resp = await processor_module.ExampleImagesProcessor.delete_custom_image(
            _Req({"model_hash": model_hash, "local_file": "image_0.jpg"})
        )
        assert resp.status == 404
        assert (folder / "image_0.jpg").exists()

        # Path traversal rejected before touching disk.
        resp_bad = await processor_module.ExampleImagesProcessor.delete_custom_image(
            _Req({"model_hash": model_hash, "local_file": "../image_1.jpg"})
        )
        assert resp_bad.status == 400

        # Valid archived deletion removes entry and file only.
        resp_ok = await processor_module.ExampleImagesProcessor.delete_custom_image(
            _Req({"model_hash": model_hash, "local_file": "image_1.jpg"})
        )
        assert resp_ok.status == 200
        body = json.loads(resp_ok.text)
        assert [i["url"] for i in body["regular_images"]] == ["active-url"]
        assert not (folder / "image_1.jpg").exists()
        assert (folder / "image_0.jpg").exists()
    finally:
        if original_path is None:
            settings_manager.settings.pop("example_images_path", None)
        else:
            settings_manager.settings["example_images_path"] = original_path


class _Req:
    def __init__(self, payload: dict[str, Any]) -> None:
        self._payload = payload

    async def json(self) -> dict[str, Any]:
        return self._payload


async def _return_list(value):
    return value


async def _return_value(value):
    return value


@pytest.mark.asyncio
async def test_startup_v4_marker_never_backfills_legacy_sidecars(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    example_root = tmp_path / "example_images"
    library_root = example_root
    example_root.mkdir()

    model_hash = "e" * 64
    folder = example_root / model_hash
    folder.mkdir()
    (folder / "image_0.jpg").write_bytes(b"0")

    model_file = tmp_path / "m.safetensors"
    model_file.write_bytes(b"w")
    sidecar = tmp_path / "m.metadata.json"
    payload = {
        "sha256": model_hash,
        "file_path": str(model_file),
        "file_name": "m.safetensors",
        "model_name": "M",
        "size": 1,
        "modified": 0,
        "base_model": "SDXL 1.0",
        "preview_url": "",
        "civitai": {"images": [_img("u0")]},
    }
    sidecar.write_text(json.dumps(payload), encoding="utf-8")

    progress_path = library_root / ".download_progress.json"
    progress_path.write_text(
        json.dumps({"naming_version": 3, "keep": "value"}),
        encoding="utf-8",
    )

    monkeypatch.setattr(
        migration_module.settings,
        "get",
        lambda key, default=None: str(example_root) if key == "example_images_path" else default,
    )
    monkeypatch.setattr(
        migration_module,
        "iter_library_roots",
        lambda: [("default", str(library_root))],
    )
    monkeypatch.setattr(
        migration_module.ExampleImagesMigration,
        "_consolidate_library_folders",
        staticmethod(lambda: None),
    )

    async def forbidden_backfill(*args, **kwargs):
        raise AssertionError("startup migration must not read or rewrite sidecars")

    async def forbidden_scanner(*args, **kwargs):
        raise AssertionError("startup migration must not access scanners")

    monkeypatch.setattr(
        migration_module.MetadataManager,
        "load_metadata_payload",
        staticmethod(forbidden_backfill),
    )
    monkeypatch.setattr(
        migration_module.MetadataManager,
        "save_metadata",
        staticmethod(forbidden_backfill),
    )
    for method in (
        "get_lora_scanner",
        "get_checkpoint_scanner",
        "get_embedding_scanner",
    ):
        monkeypatch.setattr(
            migration_module.ServiceRegistry,
            method,
            classmethod(forbidden_scanner),
        )

    await migration_module.ExampleImagesMigration.check_and_run_migrations()

    persisted = json.loads(sidecar.read_text(encoding="utf-8"))
    assert persisted == payload
    assert LOCAL_FILE_KEY not in persisted["civitai"]["images"][0]
    progress_data = json.loads(progress_path.read_text(encoding="utf-8"))
    assert progress_data["naming_version"] == migration_module.CURRENT_NAMING_VERSION
    assert progress_data["keep"] == "value"


@pytest.mark.asyncio
async def test_metadata_refresh_lazily_binds_legacy_local_files(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model_dir = tmp_path / "hash"
    model_dir.mkdir()
    (model_dir / "image_0.jpg").write_bytes(b"a")
    (model_dir / "image_1.jpg").write_bytes(b"b")

    monkeypatch.setattr(sync_module, "get_model_folder", lambda _hash: str(model_dir))

    metadata_manager = SimpleNamespace(
        save_metadata=AsyncMock(),
        hydrate_model_data=AsyncMock(side_effect=lambda payload: payload),
    )
    preview_service = SimpleNamespace(ensure_preview_for_metadata=AsyncMock())
    settings = SimpleNamespace(get=lambda key, default=None: default)
    provider = SimpleNamespace(get_model_by_hash=AsyncMock(), get_model_version=AsyncMock())
    service = MetadataSyncService(
        metadata_manager=metadata_manager,
        preview_service=preview_service,
        settings=settings,
        default_metadata_provider_factory=AsyncMock(return_value=provider),
        metadata_provider_selector=AsyncMock(return_value=provider),
    )

    local = {
        "sha256": "a" * 64,
        "model_name": "M",
        "civitai": {"images": [_img("url-a"), _img("url-b")]},
    }
    remote = {
        "source": "api",
        "images": [_img("url-b"), _img("url-a")],
        "model": {"name": "M"},
    }

    result = await service.update_model_metadata(
        "model.metadata.json", local, remote, provider
    )

    images = result["civitai"]["images"]
    assert [item["url"] for item in images] == ["url-b", "url-a"]
    assert images[0][LOCAL_FILE_KEY] == "image_1.jpg"
    assert images[1][LOCAL_FILE_KEY] == "image_0.jpg"
    metadata_manager.save_metadata.assert_awaited()
