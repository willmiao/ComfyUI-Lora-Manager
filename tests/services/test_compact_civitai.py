import gc
import json

import pytest

from py.services.compact_civitai import CompactCivitaiPayload
from py.services.model_cache import ModelCache


def _payload() -> dict:
    return {
        "id": 101,
        "modelId": 42,
        "name": "Version",
        "publishedAt": "2026-01-02T03:04:05Z",
        "creator": {"username": "author", "image": "avatar.png"},
        "trainedWords": ["alpha", "beta"],
        "model": {"type": "LORA"},
    }


def test_nested_values_use_untracked_json_bytes() -> None:
    payload = CompactCivitaiPayload(_payload())

    for key in ("creator", "trainedWords", "model"):
        stored = dict.__getitem__(payload, key)
        assert isinstance(stored, bytes)
        assert not gc.is_tracked(stored)
        assert payload.get(key) == _payload()[key]
        assert isinstance(dict.__getitem__(payload, key), bytes)

    assert payload.get("id") == 101
    assert payload.copy() == _payload()
    assert payload == _payload()


def test_json_and_nested_dict_access_keep_standard_shape() -> None:
    payload = CompactCivitaiPayload(_payload())

    assert json.loads(json.dumps({"civitai": payload})) == {
        "civitai": _payload()
    }

    payload["model"]["type"] = "Checkpoint"
    assert payload.get("model") == {"type": "Checkpoint"}
    payload.setdefault("creator", {})["username"] = "updated"
    assert payload.get("creator")["username"] == "updated"


def test_mutations_and_copy_use_unpacked_values() -> None:
    payload = CompactCivitaiPayload(_payload())
    copied = payload.copy()

    copied["trainedWords"].append("copy-only")
    assert payload.get("trainedWords") == ["alpha", "beta"]

    payload.update({"custom": {"nested": True}})
    assert payload.get("custom") == {"nested": True}
    assert payload.pop("custom") == {"nested": True}
    assert payload.pop("missing", "fallback") == "fallback"


@pytest.mark.asyncio
async def test_model_cache_compacts_entries_without_changing_api_shape() -> None:
    item = {
        "file_path": "/models/a.safetensors",
        "file_name": "model-a",
        "model_name": "Model A",
        "folder": "",
        "civitai": _payload(),
    }
    cache = ModelCache(raw_data=[item], folders=[])

    payload = item["civitai"]
    assert isinstance(payload, CompactCivitaiPayload)
    assert isinstance(dict.__getitem__(payload, "model"), bytes)
    assert cache.get_versions_by_model_id(42) == [
        {"versionId": 101, "name": "Version", "fileName": "model-a"}
    ]

    sorted_data = await cache.get_sorted_data()
    assert json.loads(json.dumps(sorted_data)) == [item]
    assert isinstance(dict.__getitem__(payload, "model"), bytes)
