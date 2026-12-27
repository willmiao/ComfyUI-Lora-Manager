"""Tests for memoized natural sort keys and pre-pagination filtered-list caching."""

from __future__ import annotations

import asyncio
import random
from typing import Any, Dict

import pytest
from natsort import natsorted

from py.services.lora_service import LoraService
from py.services.model_cache import ModelCache
from py.services.model_query import ModelFilterSet


class _FakeScanner:
    def __init__(self, cache: ModelCache) -> None:
        self._cache = cache

    async def get_cached_data(self) -> ModelCache:
        return self._cache


def _make_items(n: int) -> list[Dict[str, Any]]:
    base_models = ["Flux.1 D", "SDXL 1.0", "SD 1.5"]
    return [
        {
            "model_name": f"Style {i % 90} v{i % 7}",
            "file_name": f"file_{i:05d}.safetensors",
            "file_path": f"/models/loras/f{i % 20:02d}/file_{i:05d}.safetensors",
            "folder": f"f{i % 20:02d}",
            "sha256": f"{i:064x}",
            "size": 1000 + (i % 500),
            "modified": 1_700_000_000 + i,
            "base_model": base_models[i % 3],
            "model_type": "lora",
            "tags": ["anime", "style"] if i % 5 == 0 else ["photo"],
            "favorite": i % 5 == 0,
            "civitai": {"modelId": 1000 + (i % 500), "id": i},
            "from_civitai": True,
        }
        for i in range(n)
    ]


async def _build_service(n: int = 20_000) -> tuple[LoraService, ModelCache]:
    cache = ModelCache(raw_data=_make_items(n), folders=[f"f{i:02d}" for i in range(20)])
    await cache.resort()
    settings = {"model_name_display": "model_name", "version_grouping": "model", "show_only_sfw": False}
    service = LoraService(scanner=_FakeScanner(cache))
    service.settings = settings
    service.filter_set = ModelFilterSet(settings)
    return service, cache


class TestNaturalSortMemo:
    async def test_name_sort_matches_natsorted_exact_order_asc_and_desc(self):
        rng = random.Random(42)
        names = [
            "Alpha", "alpha", "Alpha 2", "Alpha 02", "Alpha 10", "Alpha 1.5",
            "Alpha-3", "Alpha_3", "Alpha (1)", "Z_99", "中文 2", "中文 10", "123 start", "v1a2b10",
        ]
        items = []
        for i in range(6000):
            name = f"{rng.choice(names)} {rng.randint(0, 999)}" if i % 3 else rng.choice(names)
            items.append({
                "model_name": name,
                "file_name": f"f{rng.randint(0, 2000)}.safetensors",
                "file_path": f"/m/{i:05d}_{rng.randint(0, 999)}.safetensors",
                "folder": "m",
            })

        cache = ModelCache(raw_data=items, folders=[])
        await asyncio.sleep(0)
        cache.name_display_mode = "model_name"
        for order in ("asc", "desc"):
            got = cache._sort_data(cache.raw_data, "name", order)
            expected = natsorted(
                cache.raw_data,
                key=lambda x: (cache._get_display_name(x).lower(), x.get("file_path", "").lower()),
                reverse=(order == "desc"),
            )
            assert [x["file_path"] for x in got] == [x["file_path"] for x in expected]

        # Repeat to exercise memo hits -> still exact same order.
        got_second = cache._sort_data(cache.raw_data, "name", "asc")
        expected_second = natsorted(
            cache.raw_data,
            key=lambda x: (cache._get_display_name(x).lower(), x.get("file_path", "").lower()),
        )
        assert [x["file_path"] for x in got_second] == [x["file_path"] for x in expected_second]

    async def test_memoized_key_tracks_in_place_name_change(self):
        cache = ModelCache(raw_data=[
            {"model_name": "Model 10", "file_name": "b", "file_path": "/m/a"},
            {"model_name": "Model 2", "file_name": "a", "file_path": "/m/b"},
        ], folders=[])
        await asyncio.sleep(0)
        sorted_first = cache._sort_data(cache.raw_data, "name", "asc")
        assert [x["file_path"] for x in sorted_first] == ["/m/b", "/m/a"]
        # Mutate display name and drop sort LRU -> natural key memo must not serve stale key.
        cache.raw_data[0]["model_name"] = "Model 1"
        cache.invalidate_non_mru_sorts()
        sorted_second = cache._sort_data(cache.raw_data, "name", "asc")
        assert [x["file_path"] for x in sorted_second] == ["/m/a", "/m/b"]


class TestFilteredResultCache:
    @pytest.mark.asyncio
    async def test_concurrent_window_pages_share_one_filter_pass(self):
        service, cache = await _build_service(20_000)
        original_apply = service.filter_set.apply
        calls = 0

        def counting_apply(data, criteria):
            nonlocal calls
            calls += 1
            return original_apply(data, criteria)

        service.filter_set.apply = counting_apply  # type: ignore[method-assign]

        # Sequential baseline without cache (each fresh filter key).
        base = {
            "page_size": 60, "sort_by": "name:asc", "recursive": True,
            "group_by_model": True, "base_models": ["Flux.1 D"], "tags": {"anime": "include"},
        }
        # Build expected pages by direct uncached filter computation.
        p1 = await service.get_paginated_data(page=1, **base)
        assert p1["total"] > 0

        # Clear cache and run 8 concurrent window pages: filter should run once.
        service._filtered_result_cache.clear()
        calls = 0
        pages = await asyncio.gather(*[
            service.get_paginated_data(page=idx, **base) for idx in (1, 2, 3, 4, 5, 6, 7, 8)
        ])
        assert calls == 1, f"expected 1 filter pass for 8 window pages, got {calls}"
        assert all(p["total"] == p1["total"] for p in pages)
        assert pages[0]["items"] == p1["items"]
        # Page item dicts must not leak response-only keys into raw cache dicts.
        assert all("auto_tags" not in it and "update_available" not in it for it in cache.raw_data)
        # Raw data dicts themselves must not be the group-deduped copies with version_count.
        raw_by_path = {it["file_path"]: it for it in cache.raw_data}
        for page in pages:
            for it in page["items"]:
                assert "auto_tags" not in raw_by_path[it["file_path"]]

    @pytest.mark.asyncio
    async def test_cache_invalidates_on_metadata_revision_and_parameter_change(self):
        service, cache = await _build_service(2_000)
        params = {"page": 1, "page_size": 60, "sort_by": "name:asc", "favorites_only": True, "recursive": True}
        first = await service.get_paginated_data(**params)
        assert first["total"] > 0

        # Change parameter -> distinct cache entry, recomputes.
        all_items = await service.get_paginated_data(page=1, page_size=60, sort_by="name:asc", favorites_only=False, recursive=True)
        assert all_items["total"] > first["total"]

        # Unfavorite all cached items in place and bump revision hook -> fresh filter result.
        for it in cache.raw_data:
            it["favorite"] = False
        cache.invalidate_non_mru_sorts()
        after = await service.get_paginated_data(**params)
        assert after["total"] == 0

    @pytest.mark.asyncio
    async def test_inflight_shield_isolates_caller_cancellation(self):
        service = LoraService(scanner=_FakeScanner(ModelCache(raw_data=[{"file_path": "/m/1"}], folders=[])))
        key = ("test", 1)

        async def slow_factory():
            await asyncio.sleep(0.05)
            return ([{"file_path": "/m/1"}], 1, 0)

        t1 = asyncio.create_task(service._get_or_compute_filtered_list(key, slow_factory))
        await asyncio.sleep(0.01)
        t2 = asyncio.create_task(service._get_or_compute_filtered_list(key, slow_factory))
        t1.cancel()
        with pytest.raises(asyncio.CancelledError):
            await t1
        items, count, _ = await t2
        assert count == 1 and items[0]["file_path"] == "/m/1"
