from __future__ import annotations

import asyncio
import json
import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any, Dict, cast

import pytest

from py.services.model_lifecycle_service import ModelLifecycleService, _require_path_in_library_roots
from py.services.pending_delete_service import PENDING_DELETE_DIR_NAME, _reset_pending_delete_service
from py.utils.metadata_manager import MetadataManager
from py.utils.models import LoraMetadata


async def _empty_metadata_loader(path: str) -> Dict[str, object]:
    """Default metadata loader for tests: return an empty payload."""
    return {}


class ScannerWithRoots:
    def __init__(self, roots):
        self._roots = list(roots)

    def get_model_roots(self):
        return self._roots


class TestRequirePathInLibraryRoots:
    def test_accepts_path_within_root(self, tmp_path):
        root = tmp_path / "loras"
        root.mkdir()
        model = root / "model.safetensors"
        model.write_text("")

        scanner = ScannerWithRoots([str(root)])
        _require_path_in_library_roots(str(model), scanner)

    def test_rejects_path_outside_roots(self, tmp_path):
        root = tmp_path / "loras"
        root.mkdir()
        outside = tmp_path / "outside" / "model.safetensors"
        outside.parent.mkdir(parents=True)
        outside.write_text("")

        scanner = ScannerWithRoots([str(root)])
        with pytest.raises(ValueError, match="outside configured library"):
            _require_path_in_library_roots(str(outside), scanner)

    def test_rejects_when_no_roots_configured(self, tmp_path):
        f = tmp_path / "model.safetensors"
        f.write_text("")

        scanner = ScannerWithRoots([])
        with pytest.raises(ValueError, match="no model library directories"):
            _require_path_in_library_roots(str(f), scanner)

    def test_accepts_path_matching_root_exactly(self, tmp_path):
        root = tmp_path / "loras"
        root.mkdir()

        scanner = ScannerWithRoots([str(root)])
        _require_path_in_library_roots(str(root), scanner)

    def test_accepts_symlink_within_root(self, tmp_path):
        """Symlinks under a configured root are legitimate business paths
        and should be accepted — containment works on business-path space,
        not resolved physical paths."""
        root = tmp_path / "loras"
        root.mkdir()

        outside_dir = tmp_path / "outside"
        outside_dir.mkdir()
        outside_file = outside_dir / "escaped.safetensors"
        outside_file.write_text("")

        symlink = root / "link.safetensors"
        symlink.symlink_to(outside_file)

        scanner = ScannerWithRoots([str(root)])
        # Symlink path is under root in business-path space → accepted
        _require_path_in_library_roots(str(symlink), scanner)

    def test_rejects_dot_dot_traversal(self, tmp_path):
        """Verify that ``..`` components are still resolved and blocked —
        ``abspath`` normalises dot-dot but does not resolve symlinks."""
        root = tmp_path / "loras"
        root.mkdir()

        # A path that traverses up out of the root via ..
        escaped = os.path.join(str(root), "..", "..", "etc", "passwd")

        scanner = ScannerWithRoots([str(root)])
        with pytest.raises(ValueError, match="outside configured library"):
            _require_path_in_library_roots(escaped, scanner)


class ScannerForDelete:
    def __init__(self, raw_data, roots, model_type="lora"):
        self.model_type = model_type
        self.cache = DummyCache(raw_data)
        self._hash_index = DummyHashIndex()
        self._roots = list(roots)
        self._persist_calls = []
        self._persist_deleted_calls = []
        self._tags_count = {}
        for item in raw_data:
            for tag in item.get('tags', []):
                self._tags_count[tag] = self._tags_count.get(tag, 0) + 1

    def get_model_roots(self):
        return self._roots

    async def get_cached_data(self):
        return self.cache

    async def _persist_current_cache(self):
        self._persist_calls.append(True)

    async def _persist_deleted_models(self, file_paths):
        self._persist_deleted_calls.append(list(file_paths))


@pytest.mark.asyncio
async def test_delete_model_rejects_path_outside_roots(tmp_path: Path):
    root = tmp_path / "loras"
    root.mkdir()
    model = root / "model.safetensors"
    model.write_bytes(b"data")

    scanner = ScannerForDelete(
        raw_data=[{"file_path": str(model)}],
        roots=[str(root)],
    )
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManager({"civitai": {"modelId": 1}}),
        metadata_loader=_empty_metadata_loader,
    )
    # Path within root should work (model file exists)
    result = await service.delete_model(str(model))
    assert result["success"] is True

    # Path outside root should be rejected
    outside = tmp_path / "outside.safetensors"
    outside.write_bytes(b"data")
    scanner2 = ScannerForDelete(
        raw_data=[],
        roots=[str(root)],
    )
    service2 = ModelLifecycleService(
        scanner=scanner2,
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )
    with pytest.raises(ValueError, match="outside configured library"):
        await service2.delete_model(str(outside))


@pytest.mark.asyncio
async def test_rename_model_rejects_path_outside_roots(tmp_path: Path):
    root = tmp_path / "loras"
    root.mkdir()

    scanner = ScannerWithRoots([str(root)])
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )
    outside = tmp_path / "outside.safetensors"
    outside.write_bytes(b"data")

    with pytest.raises(ValueError, match="outside configured library"):
        await service.rename_model(file_path=str(outside), new_file_name="new_name")


@pytest.mark.asyncio
async def test_bulk_delete_rejects_any_path_outside_roots(tmp_path: Path):
    root = tmp_path / "loras"
    root.mkdir()
    model_ok = root / "model.safetensors"
    model_ok.write_bytes(b"data")
    outside = tmp_path / "outside.safetensors"
    outside.write_bytes(b"data")

    scanner = ScannerWithRoots([str(root)])
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )
    with pytest.raises(ValueError, match="outside configured library"):
        await service.bulk_delete_models([str(model_ok), str(outside)])


class DummyCache:
    def __init__(self, raw_data):
        self.raw_data = raw_data

    async def resort(self):
        return


class DummyHashIndex:
    def __init__(self):
        self.removed = []

    def remove_by_path(self, path, *args):
        self.removed.append(path)


class VersionAwareScanner:
    def __init__(self, raw_data, model_type="lora", root: Path | None = None):
        self.model_type = model_type
        self.cache = DummyCache(raw_data)
        self._hash_index = DummyHashIndex()
        self._root = root

    async def get_cached_data(self):
        return self.cache

    def get_model_roots(self):
        return [str(self._root)] if self._root is not None else []

    async def get_model_versions_by_id(self, model_id):
        collected = []
        for item in self.cache.raw_data:
            civitai = item.get("civitai")
            if not isinstance(civitai, dict):
                continue
            candidate = civitai.get("modelId")
            try:
                normalized = int(cast(Any, candidate))
            except (TypeError, ValueError):
                continue
            if normalized != model_id:
                continue
            version_id = civitai.get("id")
            if version_id is None:
                continue
            collected.append({"versionId": version_id})
        return collected


class DummyMetadataManager:
    def __init__(self, payload):
        self._payload = dict(payload)

    async def load_metadata_payload(self, file_path: str):
        return dict(self._payload)


class DummyUpdateService:
    def __init__(self):
        self.calls = []

    async def update_in_library_versions(self, model_type, model_id, version_ids):
        self.calls.append((model_type, model_id, version_ids))


class DummyScanner:
    def __init__(self, root: Path | None = None):
        self.calls = []
        self.model_type = "checkpoint"
        self._root = root

    def get_model_roots(self):
        return [str(self._root)] if self._root is not None else []

    async def update_single_model_cache(self, old_path, new_path, metadata):
        self.calls.append((old_path, new_path, metadata))


class PassthroughMetadataManager:
    def __init__(self):
        self.saved_payloads = []

    async def save_metadata(self, path: str, metadata):
        self.saved_payloads.append((path, metadata.copy()))
        await MetadataManager.save_metadata(path, metadata)


@pytest.mark.asyncio
async def test_rename_model_preserves_compound_extensions(tmp_path: Path):
    old_name = "Qwen-Image-Edit-2509-Lightning-8steps-V1.0-bf16.0-bf16"
    new_name = f"{old_name}-testing"

    model_path = tmp_path / f"{old_name}.safetensors"
    model_path.write_bytes(b"lora")

    preview_path = tmp_path / f"{old_name}.preview.webp"
    preview_path.write_bytes(b"preview")

    metadata_path = tmp_path / f"{old_name}.metadata.json"
    metadata_payload = {
        "file_name": old_name,
        "file_path": model_path.as_posix(),
        "preview_url": preview_path.as_posix(),
    }
    metadata_path.write_text(json.dumps(metadata_payload))

    async def metadata_loader(path: str):
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    scanner = DummyScanner(tmp_path)
    metadata_manager = PassthroughMetadataManager()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=metadata_manager,
        metadata_loader=metadata_loader,
    )

    result = await service.rename_model(
        file_path=model_path.as_posix(),
        new_file_name=new_name,
    )

    expected_main = tmp_path / f"{new_name}.safetensors"
    expected_metadata = tmp_path / f"{new_name}.metadata.json"
    expected_preview = tmp_path / f"{new_name}.preview.webp"

    assert expected_main.exists()
    assert not model_path.exists()
    assert isinstance(result["new_file_path"], str)
    assert result["new_file_path"].endswith(f"{new_name}.safetensors")
    assert expected_preview.exists()
    assert not preview_path.exists()

    saved_metadata = json.loads(expected_metadata.read_text())
    assert saved_metadata["file_name"] == new_name
    assert saved_metadata["file_path"].endswith(f"{new_name}.safetensors")
    assert saved_metadata["preview_url"].endswith(f"{new_name}.preview.webp")

    assert scanner.calls
    old_call_path, new_call_path, payload = scanner.calls[0]
    assert old_call_path.endswith(f"{old_name}.safetensors")
    assert new_call_path.endswith(f"{new_name}.safetensors")
    assert payload["file_name"] == new_name


@pytest.mark.asyncio
async def test_delete_model_updates_update_service(tmp_path: Path):
    model_path = tmp_path / "sample.safetensors"
    model_path.write_bytes(b"content")

    other_path = tmp_path / "another.safetensors"
    other_path.write_bytes(b"other")

    raw_data = [
        {
            "file_path": model_path.as_posix(),
            "civitai": {"modelId": 42, "id": 1001},
        },
        {
            "file_path": other_path.as_posix(),
            "civitai": {"modelId": 42, "id": 1002},
        },
    ]

    scanner = VersionAwareScanner(raw_data, root=tmp_path)
    metadata_manager = DummyMetadataManager({"civitai": {"modelId": 42, "id": 1001}})

    async def metadata_loader(path: str):
        return {}

    update_service = DummyUpdateService()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=metadata_manager,
        metadata_loader=metadata_loader,
        update_service=update_service,  # pyright: ignore[reportArgumentType]
    )

    result = await service.delete_model(model_path.as_posix())
    await service._wait_for_update_sync_tasks()

    assert result["success"] is True
    assert not model_path.exists()
    assert update_service.calls == [("lora", 42, [1002])]


@pytest.mark.asyncio
async def test_delete_model_does_not_wait_for_update_sync(tmp_path: Path):
    model_path = tmp_path / "sample.safetensors"
    model_path.write_bytes(b"content")
    scanner = VersionAwareScanner(
        [{"file_path": model_path.as_posix(), "civitai": {"modelId": 42, "id": 1001}}],
        root=tmp_path,
    )

    class BlockingUpdateService:
        def __init__(self):
            self.started = asyncio.Event()
            self.release = asyncio.Event()

        async def update_in_library_versions(self, model_type, model_id, version_ids):
            self.started.set()
            await self.release.wait()

    update_service = BlockingUpdateService()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManager({"civitai": {"modelId": 42}}),
        metadata_loader=_empty_metadata_loader,
        update_service=update_service,
    )

    deletion = asyncio.create_task(service.delete_model(model_path.as_posix()))
    await asyncio.wait_for(update_service.started.wait(), timeout=1)
    try:
        assert deletion.done()
        assert deletion.result()["success"] is True
    finally:
        update_service.release.set()
    await deletion
    await service._wait_for_update_sync_tasks()


@pytest.mark.asyncio
async def test_consecutive_deletes_sync_latest_versions_last(tmp_path: Path):
    first_path = (tmp_path / "v1.safetensors").as_posix()
    second_path = (tmp_path / "v2.safetensors").as_posix()
    Path(first_path).write_bytes(b"one")
    Path(second_path).write_bytes(b"two")
    scanner = VersionAwareScanner(
        [
            {"file_path": first_path, "civitai": {"modelId": 42, "id": 1001}},
            {"file_path": second_path, "civitai": {"modelId": 42, "id": 1002}},
        ],
        root=tmp_path,
    )

    class OrderedUpdateService:
        def __init__(self):
            self.calls = []
            self.first_started = asyncio.Event()
            self.release_first = asyncio.Event()

        async def update_in_library_versions(self, model_type, model_id, version_ids):
            self.calls.append(version_ids)
            if len(self.calls) == 1:
                self.first_started.set()
                await self.release_first.wait()

    update_service = OrderedUpdateService()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManager({"civitai": {"modelId": 42}}),
        metadata_loader=_empty_metadata_loader,
        update_service=update_service,
    )

    await service.delete_model(first_path)
    await asyncio.wait_for(update_service.first_started.wait(), timeout=1)
    try:
        await service.delete_model(second_path)
        # Let the second task start; the lifecycle lock keeps it from reading
        # and writing ahead of the already-running first synchronization.
        await asyncio.sleep(0)
    finally:
        update_service.release_first.set()
    await service._wait_for_update_sync_tasks()

    assert update_service.calls == [[1002], []]


@pytest.mark.asyncio
async def test_rename_model_preserves_extension(tmp_path: Path):
    old_name = "model"
    old_extension = ".gguf"
    new_name = "model-renamed"

    model_path = tmp_path / f"{old_name}{old_extension}"
    model_path.write_bytes(b"model")

    preview_path = tmp_path / f"{old_name}.preview.png"
    preview_path.write_bytes(b"preview")

    metadata_path = tmp_path / f"{old_name}.metadata.json"
    metadata_payload = {
        "file_name": old_name,
        "file_path": model_path.as_posix(),
        "preview_url": preview_path.as_posix(),
    }
    metadata_path.write_text(json.dumps(metadata_payload))

    async def metadata_loader(path: str):
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    scanner = DummyScanner(tmp_path)
    metadata_manager = PassthroughMetadataManager()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=metadata_manager,
        metadata_loader=metadata_loader,
    )

    result = await service.rename_model(
        file_path=model_path.as_posix(),
        new_file_name=new_name,
    )

    expected_main = tmp_path / f"{new_name}{old_extension}"
    expected_metadata = tmp_path / f"{new_name}.metadata.json"
    expected_preview = tmp_path / f"{new_name}.preview.png"

    assert expected_main.exists()
    assert not model_path.exists()
    assert isinstance(result["new_file_path"], str)
    assert result["new_file_path"].endswith(f"{new_name}{old_extension}")
    assert expected_preview.exists()
    assert not preview_path.exists()

    saved_metadata = json.loads(expected_metadata.read_text())
    assert saved_metadata["file_name"] == new_name
    assert saved_metadata["file_path"].endswith(f"{new_name}{old_extension}")
    assert saved_metadata["preview_url"].endswith(f"{new_name}.preview.png")

    assert scanner.calls
    old_call_path, new_call_path, payload = scanner.calls[0]
    assert old_call_path.endswith(f"{old_name}{old_extension}")
    assert new_call_path.endswith(f"{new_name}{old_extension}")
    assert payload["file_name"] == new_name


@pytest.mark.asyncio
async def test_rename_model_records_original_file_name(tmp_path: Path):
    old_name = "V1"
    new_name = "flux-my-model-v3"

    model_path = tmp_path / f"{old_name}.safetensors"
    model_path.write_bytes(b"model")

    metadata_path = tmp_path / f"{old_name}.metadata.json"
    metadata_payload = {
        "file_name": old_name,
        "file_path": model_path.as_posix(),
    }
    metadata_path.write_text(json.dumps(metadata_payload))

    async def metadata_loader(path: str):
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    service = ModelLifecycleService(
        scanner=DummyScanner(tmp_path),
        metadata_manager=PassthroughMetadataManager(),
        metadata_loader=metadata_loader,
    )

    await service.rename_model(
        file_path=model_path.as_posix(),
        new_file_name=new_name,
    )

    saved_metadata = json.loads((tmp_path / f"{new_name}.metadata.json").read_text())
    assert saved_metadata["original_file_name"] == old_name

    # A second rename keeps the very first recorded name.
    second_name = "flux-my-model-v4"
    await service.rename_model(
        file_path=(tmp_path / f"{new_name}.safetensors").as_posix(),
        new_file_name=second_name,
    )

    saved_metadata = json.loads(
        (tmp_path / f"{second_name}.metadata.json").read_text()
    )
    assert saved_metadata["original_file_name"] == old_name


@pytest.mark.asyncio
async def test_rename_model_with_dotted_basename(tmp_path: Path):
    old_name = "model.v1"
    old_extension = ".gguf"
    new_name = "renamed-model"

    model_path = tmp_path / f"{old_name}{old_extension}"
    model_path.write_bytes(b"content")

    metadata_path = tmp_path / f"{old_name}.metadata.json"
    metadata_payload = {
        "file_name": old_name,
        "file_path": model_path.as_posix(),
    }
    metadata_path.write_text(json.dumps(metadata_payload))

    async def metadata_loader(path: str):
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    scanner = DummyScanner(tmp_path)
    metadata_manager = PassthroughMetadataManager()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=metadata_manager,
        metadata_loader=metadata_loader,
    )

    result = await service.rename_model(
        file_path=model_path.as_posix(),
        new_file_name=new_name,
    )

    expected_main = tmp_path / f"{new_name}{old_extension}"
    assert expected_main.exists()
    assert result["new_file_path"] == expected_main.as_posix()
    renamed_files = result["renamed_files"]
    assert isinstance(renamed_files, list)
    assert any(
        isinstance(p, str) and p.endswith(f"{new_name}{old_extension}")
        for p in renamed_files
    )

    saved_metadata = json.loads((tmp_path / f"{new_name}.metadata.json").read_text())
    assert saved_metadata["file_name"] == new_name
    assert saved_metadata["file_path"].endswith(f"{new_name}{old_extension}")

@pytest.mark.asyncio
async def test_delete_model_removes_gguf_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    model_path = tmp_path / "model.gguf"
    model_path.write_bytes(b"content")

    metadata_path = tmp_path / "model.metadata.json"
    metadata_path.write_text(json.dumps({}))

    preview_path = tmp_path / "model.preview.png"
    preview_path.write_bytes(b"preview")

    raw_data = [
        {
            "file_path": model_path.as_posix(),
            "civitai": {"modelId": 1, "id": 10},
        }
    ]

    scanner = VersionAwareScanner(raw_data, root=tmp_path)
    metadata_manager = DummyMetadataManager({"civitai": {"modelId": 1, "id": 10}})

    async def metadata_loader(path: str):
        return {}

    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=metadata_manager,
        metadata_loader=metadata_loader,
    )

    # Undo staging is covered by its own tests; force the hard-delete fallback
    # so this test keeps asserting the returned deleted-file list.
    class _NoStagePendingDelete:
        async def stage_model_delete(self, **_kwargs):
            return None

    async def _no_stage_service():
        return _NoStagePendingDelete()

    monkeypatch.setattr(
        "py.services.model_lifecycle_service.get_pending_delete_service",
        _no_stage_service,
    )

    result = await service.delete_model(model_path.as_posix())

    assert result["success"] is True
    assert not model_path.exists()
    assert not metadata_path.exists()
    assert not preview_path.exists()
    deleted_files = result["deleted_files"]
    assert isinstance(deleted_files, list)
    assert any(isinstance(item, str) and item.endswith("model.gguf") for item in deleted_files)


# =============================================================================
# Tests for exclude_model functionality
# =============================================================================


@pytest.mark.asyncio
async def test_exclude_model_marks_as_excluded(tmp_path: Path):
    """Verify exclude_model marks model as excluded and updates metadata."""
    model_path = tmp_path / "test_model.safetensors"
    model_path.write_bytes(b"content")

    metadata_path = tmp_path / "test_model.metadata.json"
    metadata_payload = {"file_name": "test_model", "file_path": str(model_path)}
    metadata_path.write_text(json.dumps(metadata_payload))

    raw_data = [
        {
            "file_path": str(model_path),
            "tags": ["tag1", "tag2"],
        }
    ]

    class ExcludeTestScanner:
        def __init__(self, raw_data):
            self.cache = DummyCache(raw_data)
            self.model_type = "lora"
            self._tags_count = {"tag1": 1, "tag2": 1}
            self._hash_index = DummyHashIndex()
            self._excluded_models = []

        async def get_cached_data(self):
            return self.cache

        def get_model_roots(self):
            return [str(tmp_path)]

    scanner = ExcludeTestScanner(raw_data)

    saved_metadata = []

    class SavingMetadataManager:
        async def save_metadata(self, path: str, metadata: Dict[str, Any]):
            saved_metadata.append((path, metadata.copy()))

    async def metadata_loader(path: str) -> Dict[str, Any]:
        return metadata_payload.copy()

    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=SavingMetadataManager(),
        metadata_loader=metadata_loader,
    )

    result = await service.exclude_model(str(model_path))

    assert result["success"] is True
    assert isinstance(result["message"], str)
    assert "excluded" in result["message"].lower()
    assert saved_metadata[0][1]["exclude"] is True
    assert str(model_path) in scanner._excluded_models


@pytest.mark.asyncio
async def test_exclude_model_updates_tag_counts(tmp_path: Path):
    """Verify exclude_model decrements tag counts correctly."""
    model_path = tmp_path / "test_model.safetensors"
    model_path.write_bytes(b"content")

    metadata_path = tmp_path / "test_model.metadata.json"
    metadata_path.write_text(json.dumps({}))

    raw_data = [
        {
            "file_path": str(model_path),
            "tags": ["tag1", "tag2"],
        }
    ]

    class TagCountScanner:
        def __init__(self, raw_data):
            self.cache = DummyCache(raw_data)
            self.model_type = "lora"
            self._tags_count = {"tag1": 2, "tag2": 1}
            self._hash_index = DummyHashIndex()
            self._excluded_models = []

        async def get_cached_data(self):
            return self.cache

        def get_model_roots(self):
            return [str(tmp_path)]

    scanner = TagCountScanner(raw_data)

    class DummyMetadataManagerLocal:
        async def save_metadata(self, path: str, metadata: Dict[str, Any]):
            pass

    async def metadata_loader(path: str):
        return {}

    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManagerLocal(),
        metadata_loader=metadata_loader,
    )

    await service.exclude_model(str(model_path))

    # tag2 count should become 0 and be removed
    assert "tag2" not in scanner._tags_count
    # tag1 count should decrement to 1
    assert scanner._tags_count["tag1"] == 1


@pytest.mark.asyncio
async def test_exclude_model_empty_path_raises_error():
    """Verify exclude_model raises ValueError for empty path."""
    service = ModelLifecycleService(
        scanner=VersionAwareScanner([]),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    with pytest.raises(ValueError, match="Model path is required"):
        await service.exclude_model("")


@pytest.mark.asyncio
async def test_unexclude_model_restores_cache_entry(tmp_path: Path):
    """Verify unexclude_model clears exclude metadata and restores cache entry."""
    model_path = tmp_path / "restored_model.safetensors"
    model_path.write_bytes(b"content")

    metadata_payload = {
        "file_name": "restored_model",
        "model_name": "restored_model",
        "file_path": str(model_path),
        "sha256": "abc123",
        "exclude": True,
        "tags": ["tag1"],
    }
    metadata_path = tmp_path / "restored_model.metadata.json"
    metadata_path.write_text(json.dumps(metadata_payload))

    class RestoreScanner:
        def __init__(self):
            self.model_type = "lora"
            self.model_class = LoraMetadata
            self._excluded_models = [str(model_path)]
            self.updated = []

        def get_model_roots(self):
            return [str(tmp_path)]

        async def update_single_model_cache(self, old_path, new_path, metadata):
            exclude_value = metadata.get("exclude") if isinstance(metadata, dict) else metadata.exclude
            self.updated.append((old_path, new_path, exclude_value))

    saved_metadata = []

    class SavingMetadataManager:
        async def save_metadata(self, path: str, metadata: Dict[str, Any]):
            saved_metadata.append((path, metadata.copy()))
            await MetadataManager.save_metadata(path, metadata)

    async def metadata_loader(path: str):
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    scanner = RestoreScanner()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=SavingMetadataManager(),
        metadata_loader=metadata_loader,
    )

    result = await service.unexclude_model(str(model_path))

    assert result["success"] is True
    assert isinstance(result["message"], str)
    assert "restored" in result["message"].lower()
    assert scanner._excluded_models == []
    assert saved_metadata[0][1]["exclude"] is False
    assert scanner.updated == [
        (str(model_path), str(model_path), False)
    ]


# =============================================================================
# Tests for bulk_delete_models functionality
# =============================================================================


@pytest.mark.asyncio
async def test_bulk_delete_models_deletes_multiple_files(tmp_path: Path):
    """Verify bulk_delete_models deletes multiple models via scanner."""
    model1_path = tmp_path / "model1.safetensors"
    model1_path.write_bytes(b"content1")
    model2_path = tmp_path / "model2.safetensors"
    model2_path.write_bytes(b"content2")

    file_paths = [str(model1_path), str(model2_path)]

    class BulkDeleteScanner:
        def __init__(self):
            self.model_type = "lora"
            self.bulk_delete_calls = []

        def get_model_roots(self):
            return [str(tmp_path)]

        async def bulk_delete_models(self, paths):
            self.bulk_delete_calls.append(paths)
            return {"success": True, "deleted": paths}

    scanner = BulkDeleteScanner()

    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    result = await service.bulk_delete_models(file_paths)

    assert result["success"] is True
    assert len(scanner.bulk_delete_calls) == 1
    assert scanner.bulk_delete_calls[0] == file_paths


@pytest.mark.asyncio
async def test_bulk_delete_syncs_each_deleted_model_once(tmp_path: Path):
    deleted_v1 = (tmp_path / "v1.safetensors").as_posix()
    deleted_v2 = (tmp_path / "v2.safetensors").as_posix()
    kept_v3 = (tmp_path / "v3.safetensors").as_posix()
    deleted_other = (tmp_path / "other.safetensors").as_posix()
    raw_data = [
        {"file_path": deleted_v1, "civitai": {"modelId": 42, "id": 1001}},
        {"file_path": deleted_v2, "civitai": {"modelId": 42, "id": 1002}},
        {"file_path": kept_v3, "civitai": {"modelId": 42, "id": 1003}},
        {"file_path": deleted_other, "civitai": {"modelId": 7, "id": 2001}},
    ]

    class BulkVersionScanner(VersionAwareScanner):
        async def bulk_delete_models(self, paths):
            deleted = set(paths)
            self.cache.raw_data = [
                item for item in self.cache.raw_data
                if item["file_path"] not in deleted
            ]
            return {
                "success": True,
                "results": [
                    {"file_path": path, "success": True}
                    for path in paths
                ],
            }

    scanner = BulkVersionScanner(raw_data, root=tmp_path)
    update_service = DummyUpdateService()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
        update_service=update_service,
    )

    result = await service.bulk_delete_models([deleted_v1, deleted_v2, deleted_other])
    await service._wait_for_update_sync_tasks()

    assert result["success"] is True
    assert {
        (model_type, model_id, tuple(version_ids))
        for model_type, model_id, version_ids in update_service.calls
    } == {
        ("lora", 42, (1003,)),
        ("lora", 7, ()),
    }


@pytest.mark.asyncio
async def test_bulk_delete_models_empty_list_raises_error():
    """Verify bulk_delete_models raises ValueError for empty list."""
    service = ModelLifecycleService(
        scanner=VersionAwareScanner([]),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    with pytest.raises(ValueError, match="No file paths provided"):
        await service.bulk_delete_models([])


# =============================================================================
# Tests for error paths and edge cases
# =============================================================================


@pytest.mark.asyncio
async def test_delete_model_empty_path_raises_error():
    """Verify delete_model raises ValueError for empty path."""
    service = ModelLifecycleService(
        scanner=VersionAwareScanner([]),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    with pytest.raises(ValueError, match="Model path is required"):
        await service.delete_model("")


@pytest.mark.asyncio
async def test_rename_model_empty_path_raises_error():
    """Verify rename_model raises ValueError for empty path."""
    service = ModelLifecycleService(
        scanner=DummyScanner(),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    with pytest.raises(ValueError, match="required"):
        await service.rename_model(file_path="", new_file_name="new_name")


@pytest.mark.asyncio
async def test_rename_model_empty_name_raises_error(tmp_path: Path):
    """Verify rename_model raises ValueError for empty new name."""
    model_path = tmp_path / "model.safetensors"
    model_path.write_bytes(b"content")

    service = ModelLifecycleService(
        scanner=DummyScanner(tmp_path),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    with pytest.raises(ValueError, match="required"):
        await service.rename_model(file_path=str(model_path), new_file_name="")


@pytest.mark.asyncio
async def test_rename_model_invalid_characters_raises_error(tmp_path: Path):
    """Verify rename_model raises ValueError for invalid characters."""
    model_path = tmp_path / "model.safetensors"
    model_path.write_bytes(b"content")

    service = ModelLifecycleService(
        scanner=DummyScanner(tmp_path),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    invalid_names = [
        "model/name",
        "model\\\\name",
        "model:name",
        "model*name",
        "model?name",
        'model"name',
        "model<name>",
        "model|name",
    ]

    for invalid_name in invalid_names:
        with pytest.raises(ValueError, match="Invalid characters"):
            await service.rename_model(
                file_path=str(model_path), new_file_name=invalid_name
            )


@pytest.mark.asyncio
async def test_rename_model_existing_file_raises_error(tmp_path: Path):
    """Verify rename_model raises ValueError if target exists."""
    old_name = "model"
    new_name = "existing"
    extension = ".safetensors"

    old_path = tmp_path / f"{old_name}{extension}"
    old_path.write_bytes(b"content")

    # Create existing file with target name
    existing_path = tmp_path / f"{new_name}{extension}"
    existing_path.write_bytes(b"existing content")

    service = ModelLifecycleService(
        scanner=DummyScanner(tmp_path),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    with pytest.raises(ValueError, match="already exists"):
        await service.rename_model(
            file_path=str(old_path), new_file_name=new_name
        )


# =============================================================================
# Tests for _extract_model_id_from_payload utility
# =============================================================================


@pytest.mark.asyncio
async def test_extract_model_id_from_civitai_payload():
    """Verify model ID extraction from civitai-formatted payload."""
    service = ModelLifecycleService(
        scanner=DummyScanner(),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    # Test civitai.modelId
    payload1 = {"civitai": {"modelId": 12345}}
    assert service._extract_model_id_from_payload(payload1) == 12345

    # Test civitai.model.id nested
    payload2 = {"civitai": {"model": {"id": 67890}}}
    assert service._extract_model_id_from_payload(payload2) == 67890

    # Test model_id fallback
    payload3 = {"model_id": 11111}
    assert service._extract_model_id_from_payload(payload3) == 11111

    # Test civitai_model_id fallback
    payload4 = {"civitai_model_id": 22222}
    assert service._extract_model_id_from_payload(payload4) == 22222


@pytest.mark.asyncio
async def test_extract_model_id_returns_none_for_invalid_payload():
    """Verify model ID extraction returns None for invalid payloads."""
    service = ModelLifecycleService(
        scanner=DummyScanner(),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    assert service._extract_model_id_from_payload({}) is None
    assert service._extract_model_id_from_payload(None) is None
    assert service._extract_model_id_from_payload("string") is None
    assert service._extract_model_id_from_payload({"civitai": None}) is None
    assert service._extract_model_id_from_payload({"civitai": {}}) is None


@pytest.mark.asyncio
async def test_extract_model_id_handles_string_values():
    """Verify model ID extraction handles string values."""
    service = ModelLifecycleService(
        scanner=DummyScanner(),
        metadata_manager=DummyMetadataManager({}),
        metadata_loader=_empty_metadata_loader,
    )

    payload = {"civitai": {"modelId": "54321"}}
    assert service._extract_model_id_from_payload(payload) == 54321


# =============================================================================
# Tests for delete_model undo staging
# =============================================================================


@pytest.fixture(autouse=True)
def _reset_pending_delete_singleton() -> Iterator[None]:
    """Reset the pending-delete singleton around every test in this module.

    The singleton keeps an in-process list of staging roots across tests;
    resetting avoids cross-test pollution (a stale root from one tmp_path
    leaking into the next test's opportunistic purge enumeration).
    """
    _reset_pending_delete_service()
    yield
    _reset_pending_delete_service()


@pytest.fixture(autouse=True)
def _stub_scanner_registry_getters(monkeypatch: pytest.MonkeyPatch) -> None:
    """Prevent purge enumeration from instantiating real scanner singletons.

    ``stage_model_delete`` triggers an opportunistic purge whose root
    enumeration queries the ServiceRegistry scanner getters; stubbing them to
    ``None`` keeps tests fast and isolated (mirrors test_pending_delete_service).
    """
    from py.services.service_registry import ServiceRegistry

    async def _none(*_args: Any, **_kwargs: Any) -> None:
        return None

    monkeypatch.setattr(ServiceRegistry, "get_lora_scanner", _none)
    monkeypatch.setattr(ServiceRegistry, "get_checkpoint_scanner", _none)
    monkeypatch.setattr(ServiceRegistry, "get_embedding_scanner", _none)


def _make_delete_service(scanner: Any) -> ModelLifecycleService:
    return ModelLifecycleService(
        scanner=scanner,
        metadata_manager=DummyMetadataManager({"civitai": {"modelId": 1}}),
        metadata_loader=_empty_metadata_loader,
    )


@pytest.mark.asyncio
async def test_delete_model_stages_file(tmp_path: Path):
    """Artifacts are renamed into a ``.lm-pending-delete/<batch_id>/`` staging
    dir under the model root, the response carries the batch_id, the cache
    entry is removed and the cache is persisted (``_persist_calls`` tracked by
    ``ScannerForDelete``)."""
    root = tmp_path / "loras"
    root.mkdir()
    model_path = root / "model.safetensors"
    model_path.write_bytes(b"content")
    metadata_path = root / "model.metadata.json"
    metadata_path.write_text(json.dumps({}))
    preview_path = root / "model.preview.png"
    preview_path.write_bytes(b"preview")

    scanner = ScannerForDelete(
        raw_data=[
            {
                "file_path": str(model_path),
                "civitai": {"modelId": 1, "id": 10},
                "sha256": "abc123",
                "tags": ["shared", "removed"],
            }
        ],
        roots=[str(root)],
    )
    scanner._tags_count["shared"] = 2
    service = _make_delete_service(scanner)

    result = await service.delete_model(str(model_path))

    assert result["success"] is True
    batch_id = result["batch_id"]
    assert isinstance(batch_id, str)

    assert not model_path.exists()
    assert not metadata_path.exists()
    assert not preview_path.exists()
    batch_dir = root / PENDING_DELETE_DIR_NAME / batch_id
    assert batch_dir.is_dir()
    assert (batch_dir / "model.safetensors").read_bytes() == b"content"
    assert (batch_dir / "model.metadata.json").exists()
    assert (batch_dir / "model.preview.png").exists()

    assert scanner.cache.raw_data == []
    assert scanner._hash_index.removed == [str(model_path)]
    assert scanner._persist_calls == []
    assert scanner._persist_deleted_calls == [[str(model_path)]]
    assert scanner._tags_count == {"shared": 1}


@pytest.mark.asyncio
async def test_delete_model_falls_back_when_staging_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """Staging rename failure: delete_model_artifacts fallback removes the
    files, batch_id is None and no staged data is left behind."""
    root = tmp_path / "loras"
    root.mkdir()
    model_path = root / "model.safetensors"
    model_path.write_bytes(b"content")

    real_rename = os.rename

    def _failing_rename(src: str, dst: str) -> None:
        if PENDING_DELETE_DIR_NAME in dst:
            raise OSError("simulated staging failure")
        real_rename(src, dst)

    monkeypatch.setattr(os, "rename", _failing_rename)

    scanner = ScannerForDelete(
        raw_data=[{"file_path": str(model_path)}],
        roots=[str(root)],
    )
    service = _make_delete_service(scanner)

    result = await service.delete_model(str(model_path))

    assert result["success"] is True
    assert result["batch_id"] is None
    assert result["deleted_files"]
    assert not model_path.exists()
    # No staged batch files remain (the batch dir is rolled back; an empty
    # staging parent, if left behind by the rollback, holds no data).
    staging_parent = root / PENDING_DELETE_DIR_NAME
    assert not staging_parent.exists() or not any(staging_parent.iterdir())


@pytest.mark.asyncio
async def test_delete_model_artifacts_removes_derived_workflow_document(tmp_path: Path):
    from py.services.model_lifecycle_service import delete_model_artifacts

    artifact = tmp_path / "pack.zip"
    artifact.write_bytes(b"zip")
    derived = tmp_path / "pack.workflow.json"
    derived.write_text("{}", encoding="utf-8")
    metadata = tmp_path / "pack.metadata.json"
    metadata.write_text("{}", encoding="utf-8")

    deleted = await delete_model_artifacts(
        str(tmp_path), "pack", main_extension=".zip"
    )

    assert not artifact.exists()
    assert not derived.exists()
    assert not metadata.exists()
    assert any(str(name).endswith("pack.workflow.json") for name in deleted)


@pytest.mark.asyncio
async def test_delete_model_artifacts_image_artifact_deleted_once(tmp_path: Path):
    """An image workflow artifact doubles as its own preview: same path."""
    from py.services.model_lifecycle_service import delete_model_artifacts

    artifact = tmp_path / "flow.png"
    artifact.write_bytes(b"png")

    deleted = await delete_model_artifacts(
        str(tmp_path), "flow", main_extension=".png"
    )

    assert not artifact.exists()
    assert len(deleted) == len(set(deleted))


@pytest.mark.asyncio
async def test_rename_model_carries_derived_workflow_document(tmp_path: Path):
    old_name = "pack"
    new_name = "pack-renamed"

    model_path = tmp_path / f"{old_name}.zip"
    model_path.write_bytes(b"zip")

    derived = tmp_path / f"{old_name}.workflow.json"
    derived.write_text("{}", encoding="utf-8")

    metadata_path = tmp_path / f"{old_name}.metadata.json"
    metadata_payload = {
        "file_name": old_name,
        "file_path": model_path.as_posix(),
    }
    metadata_path.write_text(json.dumps(metadata_payload))

    async def metadata_loader(path: str):
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    scanner = DummyScanner(tmp_path)
    metadata_manager = PassthroughMetadataManager()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=metadata_manager,
        metadata_loader=metadata_loader,
    )

    result = await service.rename_model(
        file_path=model_path.as_posix(),
        new_file_name=new_name,
    )

    assert (tmp_path / f"{new_name}.zip").exists()
    assert (tmp_path / f"{new_name}.workflow.json").exists()
    assert not derived.exists()
    assert isinstance(result["new_file_path"], str)
    assert result["new_file_path"].endswith(f"{new_name}.zip")


@pytest.mark.asyncio
async def test_rename_image_workflow_artifact_renames_main_file_once(tmp_path: Path):
    """The image artifact matches both the main-file and a preview pattern."""
    old_name = "flow"
    new_name = "flow-renamed"

    model_path = tmp_path / f"{old_name}.png"
    model_path.write_bytes(b"png")

    metadata_path = tmp_path / f"{old_name}.metadata.json"
    metadata_payload = {
        "file_name": old_name,
        "file_path": model_path.as_posix(),
        "preview_url": model_path.as_posix(),
    }
    metadata_path.write_text(json.dumps(metadata_payload))

    async def metadata_loader(path: str):
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)

    scanner = DummyScanner(tmp_path)
    metadata_manager = PassthroughMetadataManager()
    service = ModelLifecycleService(
        scanner=scanner,
        metadata_manager=metadata_manager,
        metadata_loader=metadata_loader,
    )

    result = await service.rename_model(
        file_path=model_path.as_posix(),
        new_file_name=new_name,
    )

    assert (tmp_path / f"{new_name}.png").exists()
    assert not model_path.exists()
    renamed = result["renamed_files"]
    assert len(renamed) == len(set(renamed))


@pytest.mark.asyncio
async def test_delete_workflow_artifact_preserves_same_stem_sibling(
    tmp_path: Path, monkeypatch
):
    from py import config as config_module
    from py.services.model_lifecycle_service import delete_model_artifacts

    monkeypatch.setattr(config_module.config, "workflows_roots", [tmp_path.as_posix()])
    zip_path = tmp_path / "same.zip"
    webp_path = tmp_path / "same.webp"
    zip_path.write_bytes(b"zip")
    webp_path.write_bytes(b"webp")

    for base in ("same.zip", "same.webp"):
        (tmp_path / f"{base}.metadata.json").write_text("{}", encoding="utf-8")
        (tmp_path / f"{base}.workflow.json").write_text("{}", encoding="utf-8")
        (tmp_path / f"{base}.preview.webp").write_bytes(b"preview")

    await delete_model_artifacts(str(tmp_path), "same", main_extension=".zip")

    assert not zip_path.exists()
    assert not (tmp_path / "same.zip.metadata.json").exists()
    assert not (tmp_path / "same.zip.workflow.json").exists()
    assert not (tmp_path / "same.zip.preview.webp").exists()
    assert webp_path.read_bytes() == b"webp"
    assert (tmp_path / "same.webp.metadata.json").is_file()
    assert (tmp_path / "same.webp.workflow.json").is_file()
    assert (tmp_path / "same.webp.preview.webp").is_file()
