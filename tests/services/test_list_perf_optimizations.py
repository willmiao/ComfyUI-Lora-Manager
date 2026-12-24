"""Unit tests for backend list performance optimizations (B1, B2, B3).

Covers:
- Precompiled auto_tag extraction equivalence and ModelCache precomputed freshness.
- ModelFilterSet pass-through and folder_include semantics/equivalence.
- Sort LRU caching, MRU compatibility, eviction, and invalidation.
- update_available_only pre-filtering equivalence without mutating cache items.
"""

from __future__ import annotations

import asyncio
import random
import re
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

import pytest

from py.services.auto_tag_service import AUTO_TAG_CATEGORIES, extract_auto_tags
from py.services.base_model_service import BaseModelService
from py.services.lora_service import LoraService
from py.services.model_cache import ModelCache
from py.services.model_query import FilterCriteria, ModelFilterSet
from py.services.model_update_service import ModelUpdateRecord, ModelVersionRecord
from py.utils.models import LoraMetadata


# ── Reference implementations (original pre-optimization semantics) ────────


def legacy_extract_auto_tags(model_data: Dict[str, Any]) -> List[str]:
    sources: List[str] = []
    file_name = model_data.get("file_name", "")
    if file_name:
        sources.append(file_name)
    base_model = model_data.get("base_model", "")
    if base_model:
        sources.append(base_model)
    civitai = model_data.get("civitai", {})
    if isinstance(civitai, dict):
        version_name = civitai.get("name", "")
        if version_name:
            sources.append(version_name)

    is_wan = "wan" in base_model.lower()
    found = set()
    if sources:
        for label, pattern in AUTO_TAG_CATEGORIES.items():
            if label in ("HIGH", "LOW"):
                if not is_wan:
                    continue
                ci = "".join(f"[{c.lower()}{c.upper()}]" for c in label)
                if label == "LOW":
                    regex = re.compile(r"(?<![Ff])" + ci + r"(?![a-z])")
                else:
                    regex = re.compile(ci + r"(?![a-z])")
            else:
                regex = re.compile(pattern, re.IGNORECASE)
            for source in sources:
                if regex.search(source):
                    found.add(label)
                    break

    user_tags = model_data.get("tags")
    if user_tags:
        label_map = {label.lower(): label for label in AUTO_TAG_CATEGORIES}
        for t in user_tags:
            canonical = label_map.get(t.lower())
            if canonical:
                found.add(canonical)
    return sorted(found)


def legacy_filter_apply(
    filter_set: ModelFilterSet,
    data: List[Dict[str, Any]],
    criteria: FilterCriteria,
) -> List[Dict[str, Any]]:
    """Original ModelFilterSet.apply logic (before pass-through/folder_include changes)."""
    items = list(data)
    if filter_set._settings.get("show_only_sfw", False):
        threshold = filter_set._nsfw_levels.get("R", 0)
        items = [
            item
            for item in items
            if not item.get("preview_nsfw_level")
            or item.get("preview_nsfw_level") < threshold
        ]
    if criteria.favorites_only:
        items = [item for item in items if item.get("favorite", False)]

    folder = criteria.folder
    folder_include = criteria.folder_include or []
    folder_exclude = criteria.folder_exclude or []
    options = criteria.search_options or {}
    recursive = bool(options.get("recursive", True))

    if folder_exclude:
        for exclude_folder in folder_exclude:
            if exclude_folder:
                exclude_prefix = (
                    exclude_folder if exclude_folder.endswith("/") else f"{exclude_folder}/"
                )
                items = [
                    item
                    for item in items
                    if item.get("folder") != exclude_folder
                    and not item.get("folder", "").startswith(exclude_prefix)
                ]

    if folder is not None:
        if recursive:
            if folder:
                folder_with_sep = f"{folder}/"
                items = [
                    item
                    for item in items
                    if item.get("folder") == folder
                    or item.get("folder", "").startswith(folder_with_sep)
                ]
        else:
            items = [item for item in items if item.get("folder") == folder]

    if folder_include:
        matched_items = []
        for include_folder in folder_include:
            if include_folder:
                if recursive:
                    folder_prefix = (
                        include_folder
                        if include_folder.endswith("/")
                        else f"{include_folder}/"
                    )
                    folder_items = [
                        item
                        for item in items
                        if item.get("folder") == include_folder
                        or item.get("folder", "").startswith(folder_prefix)
                    ]
                else:
                    folder_items = [
                        item for item in items if item.get("folder") == include_folder
                    ]
                matched_items.extend(folder_items)
        seen = set()
        items = []
        for item in matched_items:
            identifier = item.get("file_path") or ("__id__", id(item))
            if identifier not in seen:
                seen.add(identifier)
                items.append(item)
    elif folder is not None:
        if recursive:
            if folder:
                folder_prefix = folder if folder.endswith("/") else f"{folder}/"
                items = [
                    item
                    for item in items
                    if item.get("folder") == folder
                    or item.get("folder", "").startswith(folder_prefix)
                ]
        else:
            items = [item for item in items if item.get("folder") == folder]

    base_models = criteria.base_models or []
    if base_models:
        base_model_set = set(base_models)
        items = [item for item in items if item.get("base_model") in base_model_set]

    tag_filters = criteria.tags or {}
    if tag_filters and isinstance(tag_filters, dict):
        include_tags = {t.lower() for t, s in tag_filters.items() if t and s != "exclude"}
        exclude_tags = {t.lower() for t, s in tag_filters.items() if t and s == "exclude"}
        if include_tags:
            items = [
                item
                for item in items
                if {t.strip().lower() for t in (item.get("tags") or [])} & include_tags
            ]
        if exclude_tags:
            items = [
                item
                for item in items
                if not ({t.strip().lower() for t in (item.get("tags") or [])} & exclude_tags)
            ]

    model_types = criteria.model_types or []
    if model_types:
        normalized_types = {mt.lower() for mt in model_types if mt}
        if normalized_types:
            items = [
                item
                for item in items
                if str(item.get("sub_type") or item.get("model_type") or "LORA").lower()
                in normalized_types
            ]

    auto_tag_filters = criteria.auto_tags or {}
    if auto_tag_filters:
        include_at = {t for t, s in auto_tag_filters.items() if t and s != "exclude"}
        exclude_at = {t for t, s in auto_tag_filters.items() if t and s == "exclude"}
        if include_at:
            items = [
                item
                for item in items
                if any(tag in include_at for tag in (item.get("auto_tags") or []))
            ]
        if exclude_at:
            items = [
                item
                for item in items
                if not any(tag in exclude_at for tag in (item.get("auto_tags") or []))
            ]
    return items


# ── Helpers ────────────────────────────────────────────────────────────────


class StubSettings:
    def __init__(self, values: Optional[Dict[str, Any]] = None):
        self._values = values or {}

    def get(self, key: str, default: Any = None) -> Any:
        return self._values.get(key, default)


class DummyService(BaseModelService):
    async def format_response(self, model_data):
        return model_data


class FakeScanner:
    def __init__(self, cache: ModelCache):
        self._cache = cache

    async def get_cached_data(self):
        return self._cache


def _make_model_item(
    idx: int,
    *,
    file_name: Optional[str] = None,
    base_model: str = "SDXL",
    tags: Optional[List[str]] = None,
    civitai_name: Optional[str] = None,
    model_id: Optional[int] = None,
    version_id: Optional[int] = None,
    folder: str = "",
    modified: float = 1000.0,
    size: int = 100,
) -> Dict[str, Any]:
    item: Dict[str, Any] = {
        "file_path": f"/models/sub_{folder}/{file_name or f'model_{idx}'}.safetensors",
        "file_name": file_name or f"model_{idx}",
        "model_name": file_name or f"model_{idx}",
        "base_model": base_model,
        "tags": list(tags or []),
        "folder": folder,
        "modified": modified + idx,
        "size": size + idx,
    }
    civitai: Dict[str, Any] = {}
    if civitai_name is not None:
        civitai["name"] = civitai_name
    if model_id is not None:
        civitai["modelId"] = model_id
    if version_id is not None:
        civitai["id"] = version_id
    if civitai:
        item["civitai"] = civitai
    return item


# ── B1: auto_tag extraction & precomputed freshness ────────────────────────


def test_precompiled_auto_tags_equivalence_fuzz():
    rng = random.Random(1234)
    tokens = [
        "HIGH", "High", "HIGHNoise", "highlight", "_HIGH_", "HIGH-noise",
        "LOW", "LOWNoise", "Flow", "flow", "FLOW", "low", "FLoW",
        "I2V", "T2V", "TI2V", "i2v-hn", "Lightning", "lightning",
        "Turbo", "TURBO", "WAN2.2", "wan", "SDXL", "Pony", "aLOW", "LOW1",
    ]
    bases = ["Wan Video 2.2", "wan2.1", "SDXL", "Pony", "", "Flux"]
    for _ in range(5000):
        item = {
            "file_name": "_".join(rng.choices(tokens, k=rng.randint(0, 5))),
            "base_model": rng.choice(bases),
            "civitai": {"name": "_".join(rng.choices(tokens, k=rng.randint(0, 3)))},
            "tags": rng.choices(
                ["HIGH", "low", "I2V", "t2v", "turbo", "foo", "TI2V", "lightning"],
                k=rng.randint(0, 4),
            ),
        }
        assert extract_auto_tags(item) == legacy_extract_auto_tags(item)


def test_auto_tag_categories_order_preserved():
    assert list(AUTO_TAG_CATEGORIES.keys()) == [
        "HIGH", "LOW", "I2V", "T2V", "TI2V", "Lightning", "Turbo"
    ]


@pytest.mark.asyncio
async def test_model_cache_precomputes_auto_tags_without_mutating_item_keys():
    item = _make_model_item(
        1, file_name="wan_i2v_high", base_model="Wan 2.2", tags=["turbo"]
    )
    original_keys = set(item.keys())
    cache = ModelCache(raw_data=[item], folders=[])
    await asyncio.sleep(0)

    # raw_data item dict itself is not polluted with an extra auto_tags key,
    # so model_scanner._cache_entries_differ comparisons stay clean.
    assert set(item.keys()) == original_keys
    assert cache.get_auto_tags_for_item(item) == ["HIGH", "I2V", "Turbo"]
    assert cache.auto_tags_map[item["file_path"]] == ["HIGH", "I2V", "Turbo"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "field, new_value, expected_subset",
    [
        ("tags", ["HIGH", "I2V"], {"HIGH", "I2V"}),
        ("file_name", "turbo_t2v_model", {"Turbo", "T2V"}),
        ("base_model", "Wan 2.2 I2V-A14B", {"I2V"}),
        ("civitai_name", "LOW version lightning", {"LOW", "Lightning"}),
    ],
)
async def test_model_cache_auto_tags_refresh_on_upsert_fields(
    field, new_value, expected_subset
):
    init_base = "Wan 2.2" if field == "civitai_name" else "SDXL"
    item = _make_model_item(2, file_name="plain", base_model=init_base, civitai_name="v1")
    cache = ModelCache(raw_data=[item], folders=[])
    await asyncio.sleep(0)

    if field == "civitai_name":
        item["civitai"] = {"name": new_value}
    else:
        item[field] = new_value

    # Via explicit ModelCache update method:
    cache.refresh_auto_tags(item)
    cache.add_to_version_index(item)
    assert expected_subset.issubset(set(cache.get_auto_tags_for_item(item)))


@pytest.mark.asyncio
async def test_model_cache_auto_tags_detects_external_in_place_mutation():
    item = _make_model_item(3, file_name="sdxl_model", base_model="SDXL", tags=["foo"])
    cache = ModelCache(raw_data=[item], folders=[])
    await asyncio.sleep(0)
    assert "I2V" not in cache.get_auto_tags_for_item(item)

    # External writer mutates tags in place without calling any ModelCache method.
    # Layer 2 user-tag fallback includes canonical user tags case-insensitively.
    item["tags"] = ["I2V", "high"]
    assert cache.get_auto_tags_for_item(item) == ["HIGH", "I2V"]


@pytest.mark.asyncio
async def test_lora_service_paginated_auto_tags_filter_and_page_freshness():
    items = [
        _make_model_item(
            i,
            file_name=f"model_{i}_i2v" if i % 2 == 0 else f"model_{i}_plain",
            base_model="Wan 2.2" if i % 3 == 0 else "SDXL",
            folder="a" if i % 2 == 0 else "b",
            model_id=1000 + i,
            version_id=2000 + i,
        )
        for i in range(50)
    ]
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)
    scanner = FakeScanner(cache)
    service = LoraService(scanner=scanner, update_service=None)

    result = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        auto_tags={"I2V": "include"},
    )
    assert result["total"] > 0
    for formatted in result["items"]:
        # format_response returns auto_tags for each item
        assert "I2V" in formatted["auto_tags"]
    # Original cache items were not polluted with auto_tags/update_available keys
    for original in cache.raw_data:
        assert "auto_tags" not in original
        assert "update_available" not in original

    # Simulate external metadata edit changing tags in place -> page auto_tags fresh
    target_path = result["items"][0]["file_path"]
    target_item = next(it for it in items if it["file_path"] == target_path)
    target_item["tags"] = ["LOW"]
    target_item["file_name"] = "renamed_t2v"
    target_item["base_model"] = "Wan 2.2"
    fresh = await service.get_paginated_data(
        page=1, page_size=60, sort_by="name:asc", search="renamed_t2v"
    )
    # name:asc page 1 page_size 60 covers all items
    matches = [it for it in fresh["items"] if it["file_name"] == "renamed_t2v"]
    assert len(matches) == 1
    assert "LOW" in matches[0]["auto_tags"] and "T2V" in matches[0]["auto_tags"]


# ── B1b: ModelFilterSet pass-through & folder_include ──────────────────────


def test_filter_set_pass_through_noop_cases_return_same_list():
    fs = ModelFilterSet(StubSettings())
    data = [
        _make_model_item(1, folder=""),
        _make_model_item(2, folder="sub"),
        _make_model_item(3, folder="sub/deep"),
    ]
    noop_criteria = [
        FilterCriteria(),
        FilterCriteria(folder=None),
        FilterCriteria(folder="", search_options={"recursive": True}),
        FilterCriteria(folder="", search_options={}),
        FilterCriteria(folder_exclude=[""]),
        FilterCriteria(folder_exclude=None, tags={}, auto_tags={}, base_models=[]),
        FilterCriteria(model_types=[], folder_include=None),
    ]
    for criteria in noop_criteria:
        out = fs.apply(data, criteria)
        assert out is data, f"expected pass-through for {criteria}"
        assert out == data


def test_filter_set_active_edge_cases_do_not_pass_through():
    fs = ModelFilterSet(StubSettings({"show_only_sfw": False}))
    data = [
        _make_model_item(1, folder=""),
        _make_model_item(2, folder="sub"),
        _make_model_item(3, folder="sub/deep"),
    ]

    # folder='' with recursive=False MUST filter (only folder == '')
    out_root_nonrec = fs.apply(
        data, FilterCriteria(folder="", search_options={"recursive": False})
    )
    assert out_root_nonrec is not data
    assert [it["folder"] for it in out_root_nonrec] == [""]

    # folder_include=[""] is non-empty and historically returns empty list
    out_empty_inc = fs.apply(data, FilterCriteria(folder_include=[""]))
    assert out_empty_inc == []

    # folder='' with recursive=True is a no-op -> pass-through allowed, same content
    out_root_rec = fs.apply(
        data, FilterCriteria(folder="", search_options={"recursive": True})
    )
    assert out_root_rec == legacy_filter_apply(
        fs, data, FilterCriteria(folder="", search_options={"recursive": True})
    )

    active_cases = [
        FilterCriteria(folder="sub"),
        FilterCriteria(folder="sub", search_options={"recursive": False}),
        FilterCriteria(folder_exclude=["sub"]),
        FilterCriteria(favorites_only=True),
        FilterCriteria(base_models=["SDXL"]),
        FilterCriteria(tags={"foo": "include"}),
        FilterCriteria(auto_tags={"I2V": "include"}),
        FilterCriteria(model_types=["LORA"]),
    ]
    for criteria in active_cases:
        out = fs.apply(data, criteria)
        assert out == legacy_filter_apply(fs, data, criteria)


def test_sfw_filter_blocks_pass_through():
    fs = ModelFilterSet(StubSettings({"show_only_sfw": True}))
    data = [
        {"file_path": "/a", "preview_nsfw_level": 1, "folder": ""},
        {"file_path": "/b", "preview_nsfw_level": 16, "folder": ""},
    ]
    out = fs.apply(data, FilterCriteria())
    assert out is not data
    assert [it["file_path"] for it in out] == ["/a"]


def test_filter_set_folder_include_and_pass_through_equivalence_fuzz():
    rng = random.Random(99)
    folders = ["", "characters", "characters/", "characters/anime", "styles", "styles/painting"]
    inc_pool = ["", "characters", "characters/", "styles", "styles/painting", "missing"]
    for _ in range(400):
        data = [
            _make_model_item(i, folder=rng.choice(folders), base_model=rng.choice(["SDXL", "Pony"]))
            for i in range(rng.randint(5, 30))
        ]
        # Give some items explicit non-polluted auto_tags for filter comparison
        for it in data:
            it["auto_tags"] = extract_auto_tags(it)
        settings_val = rng.choice([True, False])
        fs = ModelFilterSet(StubSettings({"show_only_sfw": settings_val}))
        criteria = FilterCriteria(
            folder=rng.choice([None, "", "characters", "styles/"]),
            folder_include=rng.choice([None, [], ["characters"], ["styles/", "characters/anime"], ["", "styles"]]),
            folder_exclude=rng.choice([None, [], ["styles"], [""]]),
            base_models=rng.choice([None, [], ["SDXL"]]),
            favorites_only=rng.choice([True, False]),
            tags=rng.choice([None, {}, {"alpha": "include"}]),
            auto_tags=rng.choice([None, {}, {"I2V": "include"}]),
            model_types=rng.choice([None, [], ["LORA"]]),
            search_options={"recursive": rng.choice([True, False])},
        )
        for it in data:
            it.setdefault("tags", [])
        expected = legacy_filter_apply(fs, data, criteria)
        actual = fs.apply(data, criteria)
        assert [id(x) for x in actual] == [id(x) for x in expected]


def test_folder_include_dedupe_by_file_path_and_order():
    fs = ModelFilterSet(StubSettings())
    a = _make_model_item(1, folder="b", file_name="a")
    b = _make_model_item(2, folder="a", file_name="b")
    c = _make_model_item(3, folder="b/sub", file_name="c")
    data = [a, b, c]

    # Prefix b matches a and c; prefix a matches b. Historical grouped order:
    # items matching include[0] first (a, c), then remaining from include[1] (b).
    out = fs.apply(
        data,
        FilterCriteria(folder_include=["b", "a"], search_options={"recursive": True}),
    )
    assert [it["file_name"] for it in out] == ["a", "c", "b"]

    # Non-recursive exact matching
    out_nr = fs.apply(
        data,
        FilterCriteria(folder_include=["b/"], search_options={"recursive": False}),
    )
    assert out_nr == [] or out_nr == [it for it in data if it.get("folder") == "b/"]



# ── B3: ModelCache multi-slot sort LRU ─────────────────────────────────────


@pytest.mark.asyncio
async def test_sort_lru_alternating_sorts_reuse_cache(monkeypatch):
    items = [
        _make_model_item(i, file_name=f"m_{100 - i}", modified=float(1000 - i))
        for i in range(50)
    ]
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)

    sort_calls = []
    orig_sort_data = cache._sort_data

    def counting_sort_data(data, sort_key, order, seed=None):
        sort_calls.append((sort_key, order, seed))
        return orig_sort_data(data, sort_key, order, seed)

    monkeypatch.setattr(cache, "_sort_data", counting_sort_data)

    a1 = await cache.get_sorted_data("name", "asc", None)
    d1 = await cache.get_sorted_data("date", "desc", None)
    assert len(sort_calls) == 2

    # Alternate both orders multiple times -> all served from LRU
    for _ in range(6):
        a2 = await cache.get_sorted_data("name", "asc", None)
        d2 = await cache.get_sorted_data("date", "desc", None)
        assert [it["file_path"] for it in a2] == [it["file_path"] for it in a1]
        assert [it["file_path"] for it in d2] == [it["file_path"] for it in d1]
    assert len(sort_calls) == 2

    # MRU compatibility: _last_sort and _last_sorted_data track most recent sort
    assert cache._last_sort == ("date", "desc", None)
    assert [it["file_path"] for it in cache._last_sorted_data] == [
        it["file_path"] for it in d1
    ]
    assert list(cache._sort_cache.keys())[-1] == ("date", "desc", None)


@pytest.mark.asyncio
async def test_sort_lru_capacity_eviction_and_returned_copy_isolation(monkeypatch):
    items = [_make_model_item(i, file_name=f"m_{i}") for i in range(20)]
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)
    assert cache.SORT_CACHE_SIZE == 4

    sort_calls = []
    orig_sort_data = cache._sort_data

    def counting_sort_data(data, sort_key, order, seed=None):
        sort_calls.append((sort_key, order, seed))
        return orig_sort_data(data, sort_key, order, seed)

    monkeypatch.setattr(cache, "_sort_data", counting_sort_data)

    # Fill 4 distinct slots: (name, asc), (name, desc), (size, asc), (size, desc)
    first_name_asc = await cache.get_sorted_data("name", "asc")
    await cache.get_sorted_data("name", "desc")
    await cache.get_sorted_data("size", "asc")
    await cache.get_sorted_data("size", "desc")
    assert len(cache._sort_cache) == 4
    assert len(sort_calls) == 4

    # 5th distinct sort evicts LRU entry ("name", "asc")
    await cache.get_sorted_data("date", "asc")
    assert len(cache._sort_cache) == 4
    assert ("name", "asc", None) not in cache._sort_cache

    # Requesting evicted sort recomputes it
    again_name_asc = await cache.get_sorted_data("name", "asc")
    assert len(sort_calls) == 6
    assert [it["file_path"] for it in again_name_asc] == [
        it["file_path"] for it in first_name_asc
    ]

    # Mutating/sorting a returned list in place does NOT corrupt cached list
    returned = await cache.get_sorted_data("name", "asc")
    returned.reverse()
    returned.clear()
    fresh_hit = await cache.get_sorted_data("name", "asc")
    assert [it["file_path"] for it in fresh_hit] == [
        it["file_path"] for it in again_name_asc
    ]
    assert len(sort_calls) == 6  # still cache hit


@pytest.mark.asyncio
async def test_sort_lru_invalidation_on_resort_and_raw_data_reassignment():
    items = [
        _make_model_item(1, file_name="alpha", modified=10.0),
        _make_model_item(2, file_name="beta", modified=20.0),
    ]
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)
    await cache.get_sorted_data("name", "asc")
    await cache.get_sorted_data("date", "desc")
    assert len(cache._sort_cache) == 2

    # Simulate scanner adding item to raw_data and calling resort()
    new_item = _make_model_item(3, file_name="aardvark", modified=5.0)
    cache.raw_data.append(new_item)
    await cache.resort()

    # Non-MRU slots must not serve pre-resort snapshots (no missing item)
    for sort_key, order in (("name", "asc"), ("date", "desc"), ("size", "asc")):
        res = await cache.get_sorted_data(sort_key, order)
        assert len(res) == 3
        assert any(it["file_name"] == "aardvark" for it in res)
        assert [it["file_path"] for it in res] == [
            it["file_path"]
            for it in sorted(
                cache.raw_data,
                key=lambda x: (
                    (x["file_name"].lower(), x["file_path"].lower())
                    if sort_key == "name"
                    else (
                        (-x["modified"], x["file_name"].lower(), x["file_path"].lower())
                        if sort_key == "date"
                        else (x["size"], x["file_name"].lower(), x["file_path"].lower())
                    )
                ),
            )
        ]

    # Raw_data list reassignment + in-place length change without resort is guarded
    cache.raw_data = [items[0]]
    only_one = await cache.get_sorted_data("name", "asc")
    assert len(only_one) == 1

    cache.raw_data.append(items[1])
    two_now = await cache.get_sorted_data("name", "asc")
    assert len(two_now) == 2


@pytest.mark.asyncio
async def test_sort_lru_invalidation_on_name_display_mode_change():
    items = [
        _make_model_item(1, file_name="zzz"),
        _make_model_item(2, file_name="aaa"),
    ]
    items[0]["model_name"] = "bbb"
    items[1]["model_name"] = "ccc"
    cache = ModelCache(raw_data=items, folders=[], name_display_mode="model_name")
    await asyncio.sleep(0)
    await cache.get_sorted_data("name", "asc")
    await cache.get_sorted_data("size", "asc")

    await cache.update_name_display_mode("file_name")
    by_file = await cache.get_sorted_data("name", "asc")
    assert [it["file_name"] for it in by_file] == ["aaa", "zzz"]


# ── B2: update_available_only without full dict copies ────────────────────


def _version(
    vid: int,
    base: str,
    *,
    in_lib: bool,
    ea: bool = False,
    paid: bool = False,
) -> ModelVersionRecord:
    return ModelVersionRecord(
        version_id=vid,
        name=f"v{vid}",
        base_model=base,
        released_at=None,
        size_bytes=None,
        preview_url=None,
        is_in_library=in_lib,
        should_ignore=False,
        is_early_access=ea,
        is_paid=paid,
        paid_access="{}" if paid else None,
    )


def _build_records() -> Dict[int, ModelUpdateRecord]:
    return {
        1: ModelUpdateRecord(
            model_type="lora",
            model_id=1,
            versions=[
                _version(10, "Pony", in_lib=True),
                _version(20, "Pony", in_lib=False),
                _version(30, "Flux", in_lib=False),
            ],
            last_checked_at=1.0,
            should_ignore_model=False,
        ),
        2: ModelUpdateRecord(
            model_type="lora",
            model_id=2,
            versions=[
                _version(50, "SDXL", in_lib=True),
                _version(60, "Pony", in_lib=False, ea=True),
                _version(70, "SDXL", in_lib=False, paid=True),
            ],
            last_checked_at=1.0,
            should_ignore_model=False,
        ),
        3: ModelUpdateRecord(
            model_type="lora",
            model_id=3,
            versions=[
                _version(80, "SDXL", in_lib=True),
            ],
            last_checked_at=1.0,
            should_ignore_model=False,
        ),
    }


class FakeBulkBoolUpdateService:
    """Only has_updates_bulk + has_update; ~5% True pattern."""

    def __init__(self, flags: Dict[int, bool]):
        self.flags = flags
        self.bulk_calls: List[Any] = []
        self.single_calls: List[Any] = []

    async def has_updates_bulk(
        self, model_type, model_ids, hide_early_access=False, hide_paid=False
    ):
        self.bulk_calls.append((model_type, list(model_ids), hide_early_access, hide_paid))
        return {mid: self.flags.get(mid, False) for mid in model_ids}

    async def has_update(
        self, model_type, model_id, hide_early_access=False, hide_paid=False
    ):
        self.single_calls.append((model_type, model_id))
        return self.flags.get(model_id, False)


class FakeRecordsUpdateService(FakeBulkBoolUpdateService):
    """Implements get_records_bulk (same_base mode) and falls back to bulk bool."""

    def __init__(self, records: Dict[int, ModelUpdateRecord], flags: Dict[int, bool]):
        super().__init__(flags)
        self.records = records
        self.record_calls: List[Any] = []
        self.fail_records = False
        self.fail_bulk = False

    async def get_records_bulk(self, model_type, model_ids):
        self.record_calls.append((model_type, list(model_ids)))
        if self.fail_records:
            raise RuntimeError("records bulk failed")
        return {mid: self.records[mid] for mid in model_ids if mid in self.records}

    async def has_updates_bulk(
        self, model_type, model_ids, hide_early_access=False, hide_paid=False
    ):
        self.bulk_calls.append((model_type, list(model_ids), hide_early_access, hide_paid))
        if self.fail_bulk:
            raise RuntimeError("bulk bool failed")
        return await super().has_updates_bulk(
            model_type, model_ids, hide_early_access, hide_paid
        )


class FakePerIdOnlyUpdateService:
    """No bulk methods at all; forces asyncio.gather of has_update."""

    def __init__(self, decisions: Dict[int, Any]):
        self.decisions = decisions
        self.calls: List[Any] = []

    async def has_update(
        self, model_type, model_id, hide_early_access=False, hide_paid=False
    ):
        self.calls.append((model_id, hide_early_access, hide_paid))
        val = self.decisions.get(model_id, False)
        if isinstance(val, Exception):
            raise val
        return val


class FlakyBulkBoolUpdateService(FakeBulkBoolUpdateService):
    async def has_updates_bulk(self, *args, **kwargs):
        raise RuntimeError("bulk unavailable")


def _make_paged_dataset(n: int = 60) -> List[Dict[str, Any]]:
    bases = ["Pony", "Flux", "SDXL"]
    items = []
    for i in range(n):
        mid = (i % 4) + 1  # model ids 1..4 (4 has no record/flag)
        vid = 10 if i % 3 == 0 else (11 if i % 3 == 1 else 55)
        items.append(
            _make_model_item(
                i,
                file_name=f"item_{i:03d}",
                base_model=bases[i % len(bases)],
                model_id=mid if i % 10 != 9 else None,
                version_id=vid if i % 11 != 0 else None,
            )
        )
    return items


async def _assert_update_filter_matches_legacy(
    service: BaseModelService, criteria_kwargs: Dict[str, Any]
):
    # Legacy expected result: run unchanged _annotate_update_flags over copies
    # of the filtered items, then filter & paginate like the old code did.
    from py.services.model_query import ModelCacheRepository, SortParams

    sort_params = ModelCacheRepository.parse_sort(criteria_kwargs.get("sort_by", "name:asc"))
    sorted_data = await service.cache_repository.fetch_sorted(sort_params)
    from py.services.model_query import FilterCriteria as FC
    filtered = service.filter_set.apply(sorted_data, FC())
    legacy_annotated = await service._annotate_update_flags(filtered)
    legacy_filtered = [it for it in legacy_annotated if it.get("update_available")]
    legacy_paginated = service._paginate(
        legacy_filtered, criteria_kwargs["page"], criteria_kwargs["page_size"]
    )
    expected_items = legacy_paginated["items"]

    actual = await service.get_paginated_data(**criteria_kwargs)
    assert actual["total"] == legacy_paginated["total"]
    assert actual["total_pages"] == legacy_paginated["total_pages"]
    assert [it["file_path"] for it in actual["items"]] == [
        it["file_path"] for it in expected_items
    ]
    for act, exp in zip(actual["items"], expected_items):
        assert act["update_available"] is True and exp["update_available"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "version_grouping, hide_ea, hide_paid, page, page_size",
    [
        ("same_base", False, False, 1, 7),
        ("same_base", True, False, 2, 5),
        ("same_base", False, True, 3, 4),
        ("same_base", True, True, 1, 100),
        ("model", False, False, 2, 6),
        ("different", False, False, 1, 10),
    ],
)
async def test_update_available_only_same_base_records_equivalence(
    version_grouping, hide_ea, hide_paid, page, page_size
):
    items = _make_paged_dataset(80)
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)
    records = _build_records()
    flags = {1: True, 2: True, 3: False, 4: True}
    upd = FakeRecordsUpdateService(records, flags)
    settings = StubSettings(
        {
            "version_grouping": version_grouping,
            "hide_early_access_updates": hide_ea,
            "hide_paid_updates": hide_paid,
        }
    )
    service = DummyService(
        model_type="lora",
        scanner=FakeScanner(cache),
        metadata_class=LoraMetadata,
        settings_provider=settings,
        update_service=upd,
    )

    kwargs = dict(
        page=page,
        page_size=page_size,
        sort_by="name:asc",
        update_available_only=True,
    )
    await _assert_update_filter_matches_legacy(service, kwargs)

    # Original cache items never got update_available or auto_tags attached
    for original in cache.raw_data:
        assert "update_available" not in original
        assert "auto_tags" not in original

    # Verify settings flags forwarded to bulk methods
    if version_grouping == "same_base":
        assert upd.record_calls, "same_base should use get_records_bulk"
    else:
        assert not upd.record_calls, "non-same_base uses has_updates_bulk"
    for call in upd.bulk_calls:
        assert call[2] == hide_ea and call[3] == hide_paid


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "service_factory",
    [
        lambda: FakeBulkBoolUpdateService({1: True, 2: False, 3: True, 4: True}),
        lambda: FlakyBulkBoolUpdateService({1: True, 2: False, 3: True, 4: True}),
        lambda: FakePerIdOnlyUpdateService(
            {1: True, 2: RuntimeError("per-id boom"), 3: False, 4: True}
        ),
    ],
)
@pytest.mark.asyncio
async def test_update_available_only_bool_and_fallback_modes_equivalence(
    service_factory,
):
    items = _make_paged_dataset(60)
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)
    upd = service_factory()
    settings = StubSettings({"version_grouping": "model"})

    service = DummyService(
        model_type="lora",
        scanner=FakeScanner(cache),
        metadata_class=LoraMetadata,
        settings_provider=settings,
        update_service=upd,
    )
    kwargs = dict(
        page=2, page_size=5, sort_by="date:desc", update_available_only=True
    )
    await _assert_update_filter_matches_legacy(service, kwargs)
    for original in cache.raw_data:
        assert "update_available" not in original
        assert "auto_tags" not in original


@pytest.mark.asyncio
async def test_update_available_only_records_bulk_failure_falls_back_to_bool():
    items = _make_paged_dataset(40)
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)
    upd = FakeRecordsUpdateService(_build_records(), {1: True, 2: False, 3: True})
    upd.fail_records = True
    settings = StubSettings({"version_grouping": "same_base"})
    service = DummyService(
        model_type="lora",
        scanner=FakeScanner(cache),
        metadata_class=LoraMetadata,
        settings_provider=settings,
        update_service=upd,
    )
    await _assert_update_filter_matches_legacy(
        service, dict(page=1, page_size=10, update_available_only=True)
    )

    # Both bulk paths failing -> falls back to has_update
    upd2 = FakeRecordsUpdateService(_build_records(), {1: False, 2: True, 3: True})
    upd2.fail_records = True
    upd2.fail_bulk = True
    upd2.has_update = FakePerIdOnlyUpdateService({1: False, 2: True, 3: True}).has_update
    service2 = DummyService(
        model_type="lora",
        scanner=FakeScanner(cache),
        metadata_class=LoraMetadata,
        settings_provider=settings,
        update_service=upd2,
    )
    await _assert_update_filter_matches_legacy(
        service2, dict(page=1, page_size=10, update_available_only=True)
    )


@pytest.mark.asyncio
async def test_update_available_only_with_none_update_service_and_no_civitai_ids():
    items = [
        _make_model_item(1, model_id=None),
        _make_model_item(2, model_id=10, version_id=100),
    ]
    # Add an item with no civitai dict at all and one with non-int modelId
    items.append({"file_path": "/models/no_civ.safetensors", "file_name": "no_civ"})
    items.append(
        {
            "file_path": "/models/bad_id.safetensors",
            "file_name": "bad_id",
            "civitai": {"modelId": "not-an-int"},
        }
    )
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)
    scanner = FakeScanner(cache)

    svc_none = LoraService(scanner=scanner, update_service=None)
    res_upd = await svc_none.get_paginated_data(
        page=1, page_size=10, update_available_only=True
    )
    assert res_upd["items"] == [] and res_upd["total"] == 0 and res_upd["total_pages"] == 0

    res_norm = await svc_none.get_paginated_data(page=1, page_size=10)
    assert all(it["update_available"] is False for it in res_norm["items"])
    assert all(it["auto_tags"] == extract_auto_tags(it) or "auto_tags" in it for it in res_norm["items"])
    for original in cache.raw_data:
        assert "update_available" not in original
        assert "auto_tags" not in original

    # Items without valid modelId always excluded from update_available_only
    upd = FakePerIdOnlyUpdateService({10: True})
    svc_upd = LoraService(scanner=scanner, update_service=upd)
    res = await svc_upd.get_paginated_data(
        page=1, page_size=10, update_available_only=True
    )
    assert res["total"] == 1
    assert res["items"][0]["file_name"] == "model_2" or res["items"][0]["civitai"]["id"] == 100
    # Fallback has_update called only for model_id=10 once
    assert [c[0] for c in upd.calls] == [10]


@pytest.mark.asyncio
async def test_lora_service_update_available_only_format_response_e2e():
    items = _make_paged_dataset(30)
    cache = ModelCache(raw_data=items, folders=[])
    await asyncio.sleep(0)
    scanner = FakeScanner(cache)
    upd = FakeBulkBoolUpdateService({mid: mid % 2 == 1 for mid in range(1, 5)})
    service = LoraService(scanner=scanner, update_service=upd)

    result = await service.get_paginated_data(
        page=1, page_size=5, sort_by="name:asc", update_available_only=True
    )
    assert result["total"] > 0
    for raw_item in result["items"]:
        formatted = await service.format_response(raw_item)
        assert formatted is not None
        assert formatted["update_available"] is True
        assert isinstance(formatted["auto_tags"], list)
    for original in cache.raw_data:
        assert "update_available" not in original
        assert "auto_tags" not in original


@pytest.mark.asyncio
async def test_invalidate_non_mru_sorts_preserves_or_drops_mru_as_requested():
    items = [
        {"file_path": f"/m/{i}.safetensors", "file_name": f"m{i}", "model_name": f"M{i}", "size": 100 - i, "modified": 1000 + i}
        for i in range(10)
    ]
    cache = ModelCache(raw_data=items, folders=[])
    for _ in range(5):
        await asyncio.sleep(0)
    await cache.get_sorted_data("name", "asc")
    await cache.get_sorted_data("size", "desc")
    assert len(cache._sort_cache) == 2
    assert cache._last_sort == ("size", "desc", None)

    # Keep MRU (size:desc) and drop the non-MRU name:asc slot.
    cache.invalidate_non_mru_sorts(keep_mru=True)
    assert list(cache._sort_cache.keys()) == [("size", "desc", None)]

    # Drop all slots when keep_mru=False.
    cache.invalidate_non_mru_sorts(keep_mru=False)
    assert len(cache._sort_cache) == 0
    # Subsequent reads recompute fresh sorted lists.
    fresh = await cache.get_sorted_data("name", "asc")
    assert [x["file_name"] for x in fresh[:3]] == ["m0", "m1", "m2"]
