"""Tests for converting a library model from the legacy torch format."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import threading
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from py.routes.handlers.model_handlers import ModelManagementHandler
from py.services import model_lifecycle_service
from py.services.model_scanner import ModelScanner
from py.services.model_lifecycle_service import ModelLifecycleService
from py.utils.constants import EMPTY_HASH_SHA256
from py.utils.metadata_manager import MetadataManager
from tests.utils.test_legacy_checkpoint_converter import tensor, write_legacy

SERVICE = "py.services.model_lifecycle_service"


class Scanner:
    model_type = "other"

    def __init__(self, root, entries):
        self._root = str(root)
        self._cache = SimpleNamespace(raw_data=entries)
        self.updates = []

    def get_model_roots(self):
        return [self._root]

    async def get_cached_data(self, force_refresh: bool = False):
        return self._cache

    async def update_single_model_cache(self, old, new, metadata):
        self.updates.append((old, new, metadata))
        return True


class FailingMetadataManager(MetadataManager):
    @staticmethod
    def _save_metadata_sync(path, metadata):
        return False


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def library(tmp_path):
    weights = np.arange(6, dtype="<f4").reshape(2, 3)
    model = write_legacy(tmp_path / "up.pth", {"w": tensor("0", weights)}, {"0": weights})
    sidecar = tmp_path / "up.metadata.json"
    sidecar.write_text(json.dumps({
        "file_name": "up", "model_name": "Nice name", "file_path": model.as_posix(),
        "size": model.stat().st_size, "modified": 1.0, "sha256": "", "hash_status": "pending",
        "base_model": "Other", "preview_url": "", "notes": "keep me", "favorite": True,
        "custom_field": 7,
    }))
    scanner = Scanner(tmp_path, [{"file_path": model.as_posix()}])
    return SimpleNamespace(root=tmp_path, model=model, sidecar=sidecar, scanner=scanner)


@pytest.fixture(autouse=True)
def runtime(monkeypatch, tmp_path_factory):
    """Run as ComfyUI on PyTorch 2.16 with an isolated example image folder."""
    examples = tmp_path_factory.mktemp("examples")
    monkeypatch.setattr(f"{SERVICE}.legacy_format_warning_active", lambda: True)
    monkeypatch.setattr(f"{SERVICE}.get_model_folder", lambda sha256: str(examples / sha256))
    return examples


def make_service(library, manager=MetadataManager):
    async def loader(path):
        return {}

    return ModelLifecycleService(
        scanner=library.scanner, metadata_manager=manager, metadata_loader=loader
    )


@pytest.mark.asyncio
async def test_convert_keeps_backup_metadata_and_original_hash(library):
    original = sha(library.model)
    result = await make_service(library).convert_legacy_model(str(library.model))

    converted = library.root / "up.safetensors"
    assert result["new_file_path"] == converted.as_posix()
    assert not library.model.exists()
    assert sha(library.root / "up.pth.legacy") == original

    saved = json.loads(library.sidecar.read_text())
    assert saved["sha256"] == sha(converted)
    assert saved["source_sha256"] == original
    assert saved["hash_status"] == "completed"
    assert saved["file_path"] == converted.as_posix()
    assert saved["size"] == converted.stat().st_size
    assert (saved["notes"], saved["favorite"], saved["custom_field"]) == ("keep me", True, 7)
    assert library.scanner.updates[0][:2] == (str(library.model), converted.as_posix())


@pytest.mark.asyncio
async def test_cache_entry_carries_the_original_hash(library):
    original = sha(library.model)
    await make_service(library).convert_legacy_model(str(library.model))

    # Once as a rescan reads it from disk, once as the conversion passes it on.
    metadata, _ = await MetadataManager.load_metadata(library.scanner.updates[0][1])
    scanner = object.__new__(ModelScanner)
    for source in (metadata, library.scanner.updates[0][2]):
        assert scanner._build_cache_entry(source)["source_sha256"] == original


@pytest.mark.asyncio
async def test_example_images_follow_the_new_hash(library, runtime):
    original = sha(library.model)
    (runtime / original).mkdir()
    (runtime / original / "custom_1.png").write_bytes(b"image")

    await make_service(library).convert_legacy_model(str(library.model))

    converted = sha(library.root / "up.safetensors")
    for name in (original, converted):
        assert (runtime / name / "custom_1.png").read_bytes() == b"image"


@pytest.mark.asyncio
@pytest.mark.parametrize("recorded", ["../private", "<absolute>", "a" * 63, 7, "a" * 64, EMPTY_HASH_SHA256])
async def test_recorded_sidecar_hash_is_never_trusted(library, runtime, recorded):
    """A sidecar may be crafted or stale, and example images are served."""
    private = runtime.parent / "private"
    private.mkdir(exist_ok=True)
    (private / "id_key").write_text("secret")
    if recorded == "<absolute>":
        recorded = str(private)
    sidecar = json.loads(library.sidecar.read_text())
    library.sidecar.write_text(json.dumps({**sidecar, "sha256": recorded}))
    original = sha(library.model)

    await make_service(library).convert_legacy_model(str(library.model))

    assert not list(runtime.rglob("id_key"))
    assert json.loads(library.sidecar.read_text())["source_sha256"] == original


@pytest.mark.asyncio
async def test_names_in_the_file_do_not_reach_the_log(library, caplog):
    weights = np.arange(6, dtype="<f4").reshape(2, 3)
    state = {"w": tensor("0", weights), "\x1b]0;owned\x07\nERROR forged": 1}
    write_legacy(library.model, state, {"0": weights})
    with caplog.at_level(logging.INFO):
        await make_service(library).convert_legacy_model(str(library.model))
    assert "forged" not in caplog.text


@pytest.mark.asyncio
@pytest.mark.parametrize("path", [None, "", 5, ["up.pth"], {"a": 1}])
async def test_refuses_anything_but_a_path(library, path):
    with pytest.raises(ValueError):
        await make_service(library).convert_legacy_model(path)


@pytest.mark.asyncio
async def test_failed_example_copy_keeps_the_conversion(library, runtime, monkeypatch):
    (runtime / sha(library.model)).mkdir()

    def fail(*_args, **_kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(f"{SERVICE}.shutil.copytree", fail)
    result = await make_service(library).convert_legacy_model(str(library.model))
    assert result["success"] and library.scanner.updates


@pytest.mark.asyncio
async def test_refuses_where_the_badge_is_hidden(library, monkeypatch):
    monkeypatch.setattr(f"{SERVICE}.legacy_format_warning_active", lambda: False)
    with pytest.raises(ValueError, match="2.16"):
        await make_service(library).convert_legacy_model(str(library.model))
    assert library.model.exists()


@pytest.mark.asyncio
async def test_failed_metadata_write_restores_the_library(library):
    before = {p.name: p.read_bytes() for p in library.root.iterdir()}
    with pytest.raises(OSError):
        await make_service(library, FailingMetadataManager).convert_legacy_model(str(library.model))
    assert {p.name: p.read_bytes() for p in library.root.iterdir()} == before
    assert library.scanner.updates == []


async def cancel_during(monkeypatch, service, path, step):
    """Cancel a conversion while its worker thread is inside ``step``."""
    reached, release = threading.Event(), threading.Event()
    real = getattr(model_lifecycle_service, step)

    def blocking(*args):
        reached.set()
        assert release.wait(10)
        return real(*args)

    monkeypatch.setattr(model_lifecycle_service, step, blocking)
    task = asyncio.create_task(service.convert_legacy_model(str(path)))
    assert await asyncio.to_thread(reached.wait, 10)
    for _ in range(2):
        task.cancel()
        await asyncio.sleep(0.02)
        assert not task.done()
    release.set()
    with pytest.raises(asyncio.CancelledError):
        await task


@pytest.mark.asyncio
@pytest.mark.parametrize("step", ["convert_legacy_checkpoint", "resolve_quantization"])
async def test_cancelled_request_still_finishes_the_conversion(library, monkeypatch, step):
    await cancel_during(monkeypatch, make_service(library), library.model, step)

    converted = library.root / "up.safetensors"
    assert sorted(p.name for p in library.root.iterdir()) == [
        "up.metadata.json", "up.pth.legacy", "up.safetensors",
    ]
    assert json.loads(library.sidecar.read_text())["sha256"] == sha(converted)
    assert [update[1] for update in library.scanner.updates] == [converted.as_posix()]


@pytest.mark.asyncio
async def test_cancelled_request_still_rolls_back(library, monkeypatch):
    before = {p.name: p.read_bytes() for p in library.root.iterdir()}
    service = make_service(library, FailingMetadataManager)
    await cancel_during(monkeypatch, service, library.model, "convert_legacy_checkpoint")
    assert {p.name: p.read_bytes() for p in library.root.iterdir()} == before
    assert library.scanner.updates == []


@pytest.mark.asyncio
@pytest.mark.parametrize("existing", ["up.safetensors", "up.pth.legacy"])
async def test_refuses_when_a_target_exists(library, existing):
    (library.root / existing).write_bytes(b"mine")
    with pytest.raises(ValueError, match="already exists"):
        await make_service(library).convert_legacy_model(str(library.model))
    assert (library.root / existing).read_bytes() == b"mine"
    assert library.model.exists()


@pytest.mark.asyncio
async def test_refuses_paths_outside_the_library(library, tmp_path_factory):
    outside = tmp_path_factory.mktemp("outside") / "up.pth"
    outside.write_bytes(library.model.read_bytes())
    for path in (str(outside), f"{library.root}/../{outside.parent.name}/up.pth"):
        assert Path(path).is_file()
        with pytest.raises(ValueError, match="outside"):
            await make_service(library).convert_legacy_model(path)
    assert [p.name for p in outside.parent.iterdir()] == ["up.pth"]


async def request_conversion(library, payload):
    handler = ModelManagementHandler(
        service=None, logger=logging.getLogger(__name__), metadata_sync=None,
        preview_service=None, tag_update_service=None, lifecycle_service=make_service(library),
    )

    async def read():
        return payload

    response = await handler.convert_legacy_model(SimpleNamespace(json=read))
    return response.status, json.loads(response.text)


@pytest.mark.asyncio
async def test_handler_reports_errors_as_bad_request(library):
    payload = {"file_path": str(library.model)}
    assert (await request_conversion(library, {}))[0] == 400
    status, body = await request_conversion(library, payload)
    assert status == 200 and body["success"]
    assert (await request_conversion(library, payload))[0] == 400


@pytest.mark.asyncio
async def test_failed_cache_update_still_reports_the_conversion(library, monkeypatch):
    async def fail(*_args):
        raise RuntimeError("database is locked")

    broadcasts = []
    monkeypatch.setattr(library.scanner, "update_single_model_cache", fail)
    monkeypatch.setattr(
        "py.routes.handlers.model_handlers._broadcast_models_changed",
        lambda: broadcasts.append(True),
    )
    status, body = await request_conversion(library, {"file_path": str(library.model)})
    assert status == 200 and body["success"] and broadcasts
    assert (library.root / "up.safetensors").exists()
