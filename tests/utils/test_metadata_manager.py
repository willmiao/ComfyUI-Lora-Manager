from __future__ import annotations

import asyncio
import builtins
import json
import threading
import time

import pytest
import os

from py.utils import metadata_manager as metadata_manager_module
from py.utils.metadata_manager import MetadataManager
from py.utils.models import LoraMetadata


@pytest.mark.asyncio
async def test_metadata_file_io_runs_off_event_loop(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    model_path = tmp_path / "MyModel.safetensors"
    model_path.write_bytes(b"fake model data")
    event_loop_thread = threading.get_ident()
    io_threads = []
    original_open = builtins.open

    def recording_open(*args, **kwargs):
        io_threads.append(threading.get_ident())
        return original_open(*args, **kwargs)

    monkeypatch.setattr(builtins, "open", recording_open)
    assert await MetadataManager.save_metadata(
        str(model_path),
        {
            "file_path": str(model_path),
            "model_name": "My Model",
            "sha256": "abc123",
            "base_model": "SDXL",
            "preview_url": "",
        },
    )
    await MetadataManager.load_metadata(str(model_path), LoraMetadata)

    assert len(io_threads) >= 2
    assert all(thread_id != event_loop_thread for thread_id in io_threads)


@pytest.mark.asyncio
async def test_save_metadata_fills_missing_file_facts(tmp_path) -> None:
    """A payload missing file_name/size/modified is healed on write."""
    model_path = tmp_path / "MyModel.safetensors"
    model_path.write_bytes(b"fake model data")
    payload = {"file_path": str(model_path), "model_name": "My Model"}

    result = await MetadataManager.save_metadata(str(model_path), payload)
    assert result is True

    metadata_path = tmp_path / "MyModel.metadata.json"
    saved = json.loads(metadata_path.read_text(encoding="utf-8"))
    stat_result = model_path.stat()
    assert saved["file_name"] == "MyModel"
    assert saved["size"] == stat_result.st_size
    assert saved["modified"] == stat_result.st_mtime


@pytest.mark.asyncio
async def test_save_metadata_keeps_existing_file_facts(tmp_path) -> None:
    """Existing file facts are never overwritten on write."""
    model_path = tmp_path / "MyModel.safetensors"
    model_path.write_bytes(b"fake model data")
    payload = {
        "file_path": str(model_path),
        "file_name": "CustomName",
        "size": 123,
        "modified": 456.0,
    }

    result = await MetadataManager.save_metadata(str(model_path), payload)
    assert result is True

    metadata_path = tmp_path / "MyModel.metadata.json"
    saved = json.loads(metadata_path.read_text(encoding="utf-8"))
    assert saved["file_name"] == "CustomName"
    assert saved["size"] == 123
    assert saved["modified"] == 456.0


@pytest.mark.asyncio
async def test_load_metadata_payload_restores_file_facts_when_sidecar_missing(
    tmp_path,
) -> None:
    """Missing sidecar: the payload is rebuilt with local file facts."""
    model_path = tmp_path / "MyModel.safetensors"
    model_path.write_bytes(b"fake model data")

    payload = await MetadataManager.load_metadata_payload(str(model_path))

    stat_result = model_path.stat()
    assert payload["file_path"] == str(model_path).replace(os.sep, "/")
    assert payload["file_name"] == "MyModel"
    assert payload["size"] == stat_result.st_size
    assert payload["modified"] == stat_result.st_mtime


@pytest.mark.asyncio
async def test_hydrate_model_data_restores_required_fields_when_sidecar_missing(
    tmp_path,
) -> None:
    """Self-heal repro: sidecar deleted, cache entry hydrated, base fields kept."""
    model_path = tmp_path / "MyModel.safetensors"
    model_path.write_bytes(b"fake model data")
    model_data = {
        "file_path": str(model_path),
        "folder": "extra_loras",
        "file_name": "MyModel",
        "model_name": "My Model",
        "size": 10,
        "modified": 100.0,
        "sha256": "abc123",
        "base_model": "Illustrious",
        "preview_url": "",
        "civitai": {"id": 123},
    }

    await MetadataManager.hydrate_model_data(model_data)

    stat_result = model_path.stat()
    assert model_data["file_name"] == "MyModel"
    assert model_data["model_name"] == "My Model"
    assert model_data["size"] == stat_result.st_size
    # `modified` is the import timestamp per schema; the cache value wins.
    assert model_data["modified"] == 100.0
    assert model_data["sha256"] == "abc123"
    assert model_data["base_model"] == "Illustrious"
    assert model_data["folder"] == "extra_loras"
    assert model_data["civitai"] == {"id": 123}


@pytest.mark.asyncio
async def test_hydrate_model_data_disk_wins_when_sidecar_exists(tmp_path) -> None:
    """Existing sidecar stays authoritative; no cache key is resurrected."""
    model_path = tmp_path / "MyModel.safetensors"
    model_path.write_bytes(b"fake model data")
    stat_result = model_path.stat()
    sidecar = {
        "file_path": str(model_path),
        "file_name": "MyModel",
        "model_name": "Disk Name",
        "size": stat_result.st_size,
        "modified": stat_result.st_mtime,
        "sha256": "diskhash",
        "base_model": "SDXL",
        "preview_url": "",
    }
    (tmp_path / "MyModel.metadata.json").write_text(
        json.dumps(sidecar), encoding="utf-8"
    )
    model_data = {
        "file_path": str(model_path),
        "folder": "extra_loras",
        "model_name": "Cache Name",
        "sha256": "cachehash",
        "civitai": {"id": 999},
    }

    await MetadataManager.hydrate_model_data(model_data)

    assert model_data["model_name"] == "Disk Name"
    assert model_data["sha256"] == "diskhash"
    # civitai is present only as the dataclass default {}; the cache's value
    # ({"id": 999}) is not resurrected.
    assert model_data["civitai"] == {}
    assert model_data["folder"] == "extra_loras"


@pytest.mark.asyncio
async def test_hydrate_model_data_keeps_sha256_missing_for_caller_persist_fix(
    tmp_path,
) -> None:
    """Sidecar exists but lacks sha256: hydrate leaves it missing so the
    caller's self-heal persist block still has work to do."""
    model_path = tmp_path / "MyModel.safetensors"
    model_path.write_bytes(b"fake model data")
    stat_result = model_path.stat()
    sidecar = {
        "file_path": str(model_path),
        "file_name": "MyModel",
        "model_name": "My Model",
        "size": stat_result.st_size,
        "modified": stat_result.st_mtime,
        "base_model": "SDXL",
        "preview_url": "",
        # sha256 deliberately absent
    }
    (tmp_path / "MyModel.metadata.json").write_text(
        json.dumps(sidecar), encoding="utf-8"
    )
    model_data = {
        "file_path": str(model_path),
        "sha256": "cachehash",
        "model_name": "Cache Name",
    }

    await MetadataManager.hydrate_model_data(model_data)

    assert "sha256" not in model_data


@pytest.mark.asyncio
async def test_load_metadata_payload_tolerates_missing_model_file(tmp_path) -> None:
    """A nonexistent model file must not crash payload loading."""
    missing_path = tmp_path / "Ghost.safetensors"
    payload = await MetadataManager.load_metadata_payload(str(missing_path))
    assert payload["file_path"] == str(missing_path).replace(os.sep, "/")
    assert "file_name" not in payload
    assert "size" not in payload
    assert "modified" not in payload


@pytest.mark.asyncio
async def test_self_healed_sidecar_is_parseable(tmp_path) -> None:
    """End-to-end repro: deleted sidecar + refresh recreates a parseable file."""
    model_path = tmp_path / "MyModel.safetensors"
    model_path.write_bytes(b"fake model data")
    model_data = {
        "file_path": str(model_path),
        "folder": "extra_loras",
        "file_name": "MyModel",
        "model_name": "My Model",
        "size": 10,
        "modified": 100.0,
        "sha256": "abc123",
        "base_model": "Illustrious",
        "preview_url": "",
        "civitai": {"id": 123},
    }

    # Simulate the self-heal flow: hydrate from (missing) sidecar, then persist.
    await MetadataManager.hydrate_model_data(model_data)
    data_to_save = model_data.copy()
    data_to_save.pop("folder", None)
    await MetadataManager.save_metadata(str(model_path), data_to_save)

    metadata, should_skip = await MetadataManager.load_metadata(
        str(model_path), LoraMetadata
    )
    assert should_skip is False
    assert metadata is not None
    assert metadata.file_name == "MyModel"
    assert metadata.model_name == "My Model"
    assert metadata.sha256 == "abc123"


@pytest.mark.asyncio
async def test_provenance_fields_survive_a_load_save_round_trip(tmp_path) -> None:
    """Non-underscore extras must persist; underscore keys are ephemeral.

    Regression test for `llm_confidence`: it was written as `_llm_confidence`,
    which `BaseModelMetadata.from_dict()` drops (and `to_dict()` strips), so the
    value was erased by the next metadata write and was invisible to
    `read_metadata()`.  The enrichment evaluation harness depends on it.
    """
    model_path = tmp_path / "Model.safetensors"
    model_path.write_bytes(b"fake model data")
    metadata_path = tmp_path / "Model.metadata.json"

    payload = {
        "file_path": str(model_path),
        "file_name": "Model",
        "model_name": "Model",
        "sha256": "deadbeef",
        "base_model": "Krea 2",
        "preview_url": "",
        "metadata_source": "agent:enrich_hf_metadata",
        "llm_enriched_at": "2026-01-01T00:00:00+00:00",
        "llm_confidence": "medium",
        "_llm_confidence": "medium",
    }
    assert await MetadataManager.save_metadata(str(model_path), payload) is True

    # A read must surface the supported key...
    loaded = await MetadataManager.load_metadata_payload(str(model_path))
    assert loaded["llm_confidence"] == "medium"
    assert loaded["metadata_source"] == "agent:enrich_hf_metadata"

    # ...but the underscore alias is intentionally not persisted.
    assert "_llm_confidence" not in loaded

    # Re-saving what we read must not lose the confidence.
    assert await MetadataManager.save_metadata(str(model_path), loaded) is True
    saved = json.loads(metadata_path.read_text(encoding="utf-8"))
    assert saved["llm_confidence"] == "medium"
    assert saved["llm_enriched_at"] == "2026-01-01T00:00:00+00:00"


@pytest.mark.asyncio
async def test_create_default_metadata_ignores_an_empty_model_file(tmp_path) -> None:
    """A zero-byte model must not get a sidecar carrying the empty-string hash.

    Regression test for issue #1162: every unread/unfinished file hashes to the
    same placeholder, so accepting it turns the library into one bogus
    duplicate group and resolves it against polluted remote entries.
    """
    model_path = tmp_path / "Emilia(RE0).safetensors"
    model_path.write_bytes(b"")

    assert await MetadataManager.create_default_metadata(str(model_path)) is None
    assert not (tmp_path / "Emilia(RE0).safetensors.metadata.json").exists()




@pytest.mark.asyncio
async def test_save_metadata_retries_transient_replace_error(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model_path = tmp_path / "Retry.safetensors"
    model_path.write_bytes(b"fake model data")
    sidecar = tmp_path / "Retry.metadata.json"
    sidecar.write_text('{"old": true}', encoding="utf-8")

    real_replace = os.replace
    attempts = 0
    sleeps: list[float] = []

    def flaky_replace(src, dst):
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            raise PermissionError(13, "Access is denied")
        real_replace(src, dst)

    monkeypatch.setattr(metadata_manager_module.os, "replace", flaky_replace)
    monkeypatch.setattr(metadata_manager_module.time, "sleep", sleeps.append)

    payload = {
        "file_path": str(model_path),
        "file_name": "Retry",
        "model_name": "Retry",
        "sha256": "a" * 64,
        "base_model": "Unknown",
        "preview_url": "",
    }
    assert await MetadataManager.save_metadata(str(model_path), payload) is True
    assert attempts == 3
    assert len(sleeps) == 2
    assert sleeps[0] == pytest.approx(0.02)
    assert sleeps[1] == pytest.approx(0.04)

    saved = json.loads(sidecar.read_text(encoding="utf-8"))
    assert saved["file_name"] == "Retry"
    assert list(tmp_path.glob("*.tmp")) == []


@pytest.mark.asyncio
async def test_save_metadata_gives_up_after_replace_retries(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model_path = tmp_path / "Denied.safetensors"
    model_path.write_bytes(b"fake model data")
    sidecar = tmp_path / "Denied.metadata.json"
    sidecar.write_text('{"old": true}', encoding="utf-8")

    attempts = 0
    sleeps: list[float] = []

    def always_denied(src, dst):
        nonlocal attempts
        attempts += 1
        raise PermissionError(13, "Access is denied")

    monkeypatch.setattr(metadata_manager_module.os, "replace", always_denied)
    monkeypatch.setattr(metadata_manager_module.time, "sleep", sleeps.append)

    payload = {
        "file_path": str(model_path),
        "file_name": "Denied",
        "model_name": "Denied",
        "sha256": "b" * 64,
        "base_model": "Unknown",
        "preview_url": "",
    }
    assert await MetadataManager.save_metadata(str(model_path), payload) is False
    assert attempts == metadata_manager_module._REPLACE_RETRY_ATTEMPTS
    assert len(sleeps) == attempts - 1
    assert sleeps[-1] == pytest.approx(metadata_manager_module._REPLACE_RETRY_MAX_DELAY)
    assert sidecar.read_text(encoding="utf-8") == '{"old": true}'
    assert list(tmp_path.glob("*.tmp")) == []


@pytest.mark.asyncio
async def test_save_metadata_does_not_retry_non_transient_errors(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model_path = tmp_path / "DiskFull.safetensors"
    model_path.write_bytes(b"fake model data")

    attempts = 0
    sleeps: list[float] = []

    def disk_full(src, dst):
        nonlocal attempts
        attempts += 1
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(metadata_manager_module.os, "replace", disk_full)
    monkeypatch.setattr(metadata_manager_module.time, "sleep", sleeps.append)

    payload = {
        "file_path": str(model_path),
        "file_name": "DiskFull",
        "model_name": "DiskFull",
        "sha256": "c" * 64,
        "base_model": "Unknown",
        "preview_url": "",
    }
    assert await MetadataManager.save_metadata(str(model_path), payload) is False
    assert attempts == 1
    assert sleeps == []


@pytest.mark.asyncio
async def test_concurrent_saves_to_same_sidecar_are_serialized(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model_path = tmp_path / "Concurrent.safetensors"
    model_path.write_bytes(b"fake model data")
    sidecar = tmp_path / "Concurrent.metadata.json"

    real_replace = os.replace
    active = 0
    max_active = 0
    active_guard = threading.Lock()

    def tracking_replace(src, dst):
        nonlocal active, max_active
        with active_guard:
            active += 1
            max_active = max(max_active, active)
        try:
            time.sleep(0.05)
            real_replace(src, dst)
        finally:
            with active_guard:
                active -= 1

    monkeypatch.setattr(metadata_manager_module.os, "replace", tracking_replace)

    def payload(name: str) -> dict:
        return {
            "file_path": str(model_path),
            "file_name": name,
            "model_name": name,
            "sha256": "d" * 64,
            "base_model": "Unknown",
            "preview_url": "",
        }

    results = await asyncio.gather(
        MetadataManager.save_metadata(str(model_path), payload("First")),
        MetadataManager.save_metadata(str(model_path), payload("Second")),
    )

    assert results == [True, True]
    assert max_active == 1
    saved = json.loads(sidecar.read_text(encoding="utf-8"))
    assert saved["model_name"] in {"First", "Second"}
