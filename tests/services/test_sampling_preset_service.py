import json

import pytest

from py.services.checkpoint_scanner import CheckpointScanner
from py.services.sampling_preset_service import (
    SamplingPresetModelAmbiguous,
    SamplingPresetService,
)
from py.utils.metadata_manager import MetadataManager


class FakeCache:
    def __init__(self, items):
        self.raw_data = items


class FakeScanner:
    def __init__(self, items, roots):
        self.cache = FakeCache(items)
        self.roots = roots
        self.updates = []

    async def get_cached_data(self):
        return self.cache

    def get_model_roots(self):
        return self.roots

    async def update_single_model_cache(self, original, new, metadata):
        self.updates.append((original, new, metadata))
        return True


class FakeMetadataSync:
    async def load_local_metadata(self, path):
        raise AssertionError("not used by this test double")

    async def save_metadata_updates(self, *, file_path, updates, metadata_loader, update_cache):
        metadata = await MetadataManager.load_metadata_payload(file_path)
        for key, value in updates.items():
            if isinstance(value, dict) and isinstance(metadata.get(key), dict):
                metadata[key].update(value)
            else:
                metadata[key] = value
        assert await MetadataManager.save_metadata(file_path, metadata)
        await update_cache(file_path, file_path, metadata)
        return metadata


def write_sidecar(model, images):
    model.write_bytes(b"model")
    sidecar = model.with_suffix(".metadata.json")
    sidecar.write_text(json.dumps({
        "file_name": model.stem,
        "model_name": model.stem,
        "file_path": str(model),
        "size": model.stat().st_size,
        "modified": model.stat().st_mtime,
        "sha256": "a" * 64,
        "base_model": "SDXL 1.0",
        "preview_url": "",
        "civitai": {"images": images},
    }))


@pytest.fixture
def model(tmp_path):
    path = tmp_path / "folder" / "model.safetensors"
    path.parent.mkdir()
    write_sidecar(path, [
        {"meta": {"steps": 8, "cfgScale": 1, "sampler": "Euler a"}},
        {"meta": {"steps": 8, "cfgScale": 1, "sampler": "Euler a", "scheduler": "normal"}},
    ])
    return path


@pytest.fixture
def service(model, tmp_path):
    scanner = FakeScanner([
        {"file_path": str(model), "sub_type": "checkpoint"},
    ], [str(tmp_path)])
    return SamplingPresetService(scanner, FakeMetadataSync()), scanner


async def test_get_presets_by_comfyui_relative_name(service, model):
    presets, _ = service
    result = await presets.get_presets(name="folder/model.safetensors")

    assert result["file_path"] == str(model)
    assert result["recommended"]["status"] == "available"
    assert result["recommended"]["values"] == {
        "steps": 8,
        "cfg": 1.0,
        "sampler": "euler_ancestral",
        "scheduler": "normal",
    }
    assert result["custom"] is None


async def test_save_custom_persists_sidecar_and_updates_cache(service, model):
    presets, scanner = service
    result = await presets.save_custom_preset(
        {"steps": 30, "cfg": 4.5, "sampler": "DPM++ 2M", "scheduler": "Karras"},
        name="folder/model.safetensors",
    )

    assert result["custom"] == {
        "steps": 30,
        "cfg": 4.5,
        "sampler": "dpmpp_2m",
        "scheduler": "karras",
    }
    sidecar = json.loads(model.with_suffix(".metadata.json").read_text())
    assert sidecar["sampling_presets"]["custom"] == result["custom"]
    assert len(scanner.updates) == 1


async def test_ambiguous_relative_name_is_rejected(model, tmp_path):
    other_root = tmp_path / "other"
    other = other_root / "folder" / "model.safetensors"
    other.parent.mkdir(parents=True)
    write_sidecar(other, [])
    scanner = FakeScanner([
        {"file_path": str(model), "sub_type": "checkpoint"},
        {"file_path": str(other), "sub_type": "diffusion_model"},
    ], [str(other_root), str(tmp_path)])
    presets = SamplingPresetService(scanner, FakeMetadataSync())

    with pytest.raises(SamplingPresetModelAmbiguous):
        await presets.get_presets(name="folder/model.safetensors")


async def test_custom_save_validates_before_writing(service, model):
    presets, scanner = service
    with pytest.raises(ValueError):
        await presets.save_custom_preset(
            {"steps": 0, "cfg": 1, "sampler": "euler", "scheduler": "normal"},
            name="folder/model.safetensors",
        )
    assert not scanner.updates
    assert "sampling_presets" not in json.loads(model.with_suffix(".metadata.json").read_text())


async def test_missing_civitai_metadata_has_a_distinct_status():
    result = SamplingPresetService.build_response("/models/model.safetensors", {})
    assert result["recommended"]["status"] == "no_metadata"


async def test_cache_projection_only_includes_nonempty_presets(model):
    metadata = json.loads(model.with_suffix(".metadata.json").read_text())
    scanner = CheckpointScanner()
    assert "sampling_presets" not in scanner._build_cache_entry(metadata)

    custom = {"steps": 8, "cfg": 1, "sampler": "euler", "scheduler": "normal"}
    metadata["sampling_presets"] = {"custom": custom}
    entry = scanner._build_cache_entry(metadata)
    assert entry["sampling_presets"]["custom"] == custom


async def test_overrides_merge_over_the_inferred_recommendation(service, model):
    presets, _ = service
    result = await presets.save_overrides(
        {"steps": 30, "sampler": "DPM++ 2M"},
        name="folder/model.safetensors",
    )

    assert result["recommended"]["inferred"] == {
        "steps": 8,
        "cfg": 1.0,
        "sampler": "euler_ancestral",
        "scheduler": "normal",
    }
    assert result["recommended"]["overrides"] == {"steps": 30, "sampler": "dpmpp_2m"}
    assert result["recommended"]["values"] == {
        "steps": 30,
        "cfg": 1.0,
        "sampler": "dpmpp_2m",
        "scheduler": "normal",
    }
    sidecar = json.loads(model.with_suffix(".metadata.json").read_text())
    assert sidecar["sampling_presets"]["overrides"] == {
        "steps": 30,
        "sampler": "dpmpp_2m",
    }


async def test_overrides_keep_the_custom_preset(service, model):
    presets, _ = service
    custom = {"steps": 30, "cfg": 4.5, "sampler": "dpmpp_2m", "scheduler": "karras"}
    await presets.save_custom_preset(custom, name="folder/model.safetensors")
    result = await presets.save_overrides(
        {"steps": 12}, name="folder/model.safetensors"
    )

    assert result["custom"] == custom
    assert result["recommended"]["values"]["steps"] == 12
    sidecar = json.loads(model.with_suffix(".metadata.json").read_text())
    assert sidecar["sampling_presets"]["custom"] == custom
    assert sidecar["sampling_presets"]["overrides"] == {"steps": 12}


async def test_none_removes_an_override_and_reset_clears_all(service, model):
    presets, _ = service
    await presets.save_overrides(
        {"steps": 30, "scheduler": "beta"}, name="folder/model.safetensors"
    )
    result = await presets.save_overrides(
        {"steps": None}, name="folder/model.safetensors"
    )
    assert result["recommended"]["overrides"] == {"scheduler": "beta"}
    assert result["recommended"]["values"]["steps"] == 8

    result = await presets.save_overrides(reset=True, name="folder/model.safetensors")
    assert result["recommended"]["overrides"] == {}
    assert result["recommended"]["values"] == result["recommended"]["inferred"]


async def test_overrides_are_validated_before_writing(service, model):
    presets, scanner = service
    with pytest.raises(ValueError):
        await presets.save_overrides({"steps": 0}, name="folder/model.safetensors")
    with pytest.raises(ValueError):
        await presets.save_overrides({"bogus": 1}, name="folder/model.safetensors")
    assert not scanner.updates
    assert "sampling_presets" not in json.loads(model.with_suffix(".metadata.json").read_text())
