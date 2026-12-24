"""Large-library model list performance benchmarks (opt-in via -m performance).

Runs entirely in memory with synthetic model dicts and an isolated fake scanner,
so it never touches model folders or persistent settings.
"""

from __future__ import annotations

import asyncio
import statistics
import time
from typing import Any, Dict, List

import pytest

from py.services.lora_service import LoraService
from py.services.model_cache import ModelCache
from py.services.model_query import ModelFilterSet

pytestmark = pytest.mark.performance


class _FakeScanner:
    def __init__(self, cache: ModelCache) -> None:
        self._cache = cache

    async def get_cached_data(self) -> ModelCache:
        return self._cache


class _FakeBulkUpdateService:
    def __init__(self, updated_ratio: int = 20) -> None:
        self.updated_ratio = updated_ratio
        self.bulk_calls = 0

    async def has_updates_bulk(
        self,
        model_type: str,
        model_ids: List[int],
        hide_early_access: bool = False,
        hide_paid: bool = False,
    ) -> Dict[int, bool]:
        self.bulk_calls += 1
        return {mid: (mid % self.updated_ratio == 0) for mid in model_ids}


def _make_items(n: int) -> List[Dict[str, Any]]:
    return [
        {
            "model_name": f"Style Concept {i % 50000} Variation {i}",
            "file_name": f"model_{i:06d}.safetensors",
            "file_path": f"/virtual/loras/g{i % 40}/model_{i:06d}.safetensors",
            "folder": f"g{i % 40}",
            "sha256": f"{i:064x}",
            "size": 10_000_000 + (i % 500) * 1_000_000,
            "modified": 1_700_000_000 + i,
            "base_model": "Flux.1 D" if i % 2 == 0 else "SDXL 1.0",
            "model_type": "lora",
            "tags": ["anime" if i % 3 == 0 else "photo", f"tag{i % 200}"],
            "civitai": {"id": i * 2, "modelId": i // 2} if i % 10 else None,
            "from_civitai": bool(i % 10),
        }
        for i in range(n)
    ]


async def _build_service(n: int, update_service: Any = None) -> LoraService:
    cache = ModelCache(raw_data=_make_items(n), folders=[f"g{i}" for i in range(40)])
    for _ in range(8):
        await asyncio.sleep(0)
    await cache.get_sorted_data("name", "asc")
    settings = {"model_name_display": "model_name", "version_grouping": "model"}
    service = LoraService(scanner=_FakeScanner(cache), update_service=update_service)
    service.settings = settings
    service.filter_set = ModelFilterSet(settings)
    return service


async def _measure_p50_ms(fn, samples: int = 9) -> float:
    await fn()  # warmup
    times = []
    for _ in range(samples):
        t0 = time.perf_counter()
        await fn()
        times.append((time.perf_counter() - t0) * 1000)
    return statistics.median(times)


@pytest.mark.asyncio
async def test_home_and_deep_page_p50_at_200k() -> None:
    service = await _build_service(200_000)
    base = {"page_size": 60, "sort_by": "name:asc", "fuzzy": True, "recursive": True}

    home_p50 = await _measure_p50_ms(
        lambda: service.get_paginated_data(page=1, **base)
    )
    deep_p50 = await _measure_p50_ms(
        lambda: service.get_paginated_data(page=2500, **base)
    )

    page = await service.get_paginated_data(page=1, **base)
    assert page["total"] == 200_000
    assert len(page["items"]) == 60
    # Cached list must never carry per-request annotation fields on raw entries.
    assert all("update_available" not in it for it in service.scanner._cache.raw_data)
    assert home_p50 < 200.0, f"home page P50 regressed: {home_p50:.1f} ms"
    assert deep_p50 < 200.0, f"deep page P50 regressed: {deep_p50:.1f} ms"


@pytest.mark.asyncio
async def test_alternating_sorts_warm_lru_and_correctness() -> None:
    service = await _build_service(200_000)
    name_p = {"page": 1, "page_size": 60, "sort_by": "name:asc", "recursive": True}
    date_p = {"page": 1, "page_size": 60, "sort_by": "date:desc", "recursive": True}
    # Warm both orders in the LRU.
    await service.get_paginated_data(**name_p)
    await service.get_paginated_data(**date_p)

    times = []
    for i in range(12):
        p = name_p if i % 2 == 0 else date_p
        t0 = time.perf_counter()
        result = await service.get_paginated_data(**p)
        times.append((time.perf_counter() - t0) * 1000)
        assert result["total"] == 200_000
        assert len(result["items"]) == 60

    p50 = statistics.median(times)
    assert p50 < 100.0, f"alternating sort warm P50 regressed: {p50:.1f} ms"


@pytest.mark.asyncio
async def test_update_available_only_bulk_filter_without_cache_mutation() -> None:
    fake_update = _FakeBulkUpdateService(updated_ratio=10)
    service = await _build_service(50_000, update_service=fake_update)
    params = {
        "page": 1,
        "page_size": 60,
        "sort_by": "name:asc",
        "update_available_only": True,
        "recursive": True,
    }
    res = await service.get_paginated_data(**params)
    assert res["total"] > 0
    assert res["total"] < 50_000
    assert all(it.get("update_available") is True for it in res["items"])
    # Filtered original cache dicts must not be polluted with update_available flags.
    raw = service.scanner._cache.raw_data
    assert all("update_available" not in it for it in raw)
    # Home (non-update) pages still work normally after update prefiltering.
    normal = await service.get_paginated_data(page=1, page_size=60, sort_by="name:asc")
    assert normal["total"] == 50_000
