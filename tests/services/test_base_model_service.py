import pytest

from py.services.base_model_service import BaseModelService
from py.services.lora_service import LoraService
from py.services.checkpoint_service import CheckpointService
from py.services.embedding_service import EmbeddingService
from py.services.model_query import (
    FilterCriteria,
    ModelCacheRepository,
    ModelFilterSet,
    SearchStrategy,
    SortParams,
)
from py.services.model_update_service import ModelUpdateRecord, ModelVersionRecord
from py.services.model_cache import ModelCache
from py.utils.models import BaseModelMetadata


class StubSettings:
    def __init__(self, values):
        self._values = dict(values)

    def get(self, key, default=None):
        return self._values.get(key, default)


class DummyService(BaseModelService):
    async def format_response(self, model_data):
        return model_data


class StubCacheScanner:
    def __init__(self, items):
        self.cache = ModelCache(raw_data=list(items), folders=[])
        self.backfill_calls = 0
        self.backfill_done = False

    async def get_cached_data(self):
        return self.cache

    async def ensure_published_at_backfill(self):
        if not self.backfill_done:
            self.backfill_calls += 1
            self.backfill_done = True


class StubRepository(ModelCacheRepository):
    def __init__(self, data):
        super().__init__(scanner=object())
        self._data = list(data)
        self.parse_sort_calls = []
        self.fetch_sorted_calls = []

    def parse_sort(self, sort_by):  # pyright: ignore[reportIncompatibleMethodOverride]
        params = ModelCacheRepository.parse_sort(sort_by)
        self.parse_sort_calls.append(sort_by)
        return params

    async def fetch_sorted(self, params):
        self.fetch_sorted_calls.append(params)
        return list(self._data)


class StubFilterSet(ModelFilterSet):
    def __init__(self, result):
        super().__init__(settings=StubSettings({}))
        self.result = list(result)
        self.calls = []

    def apply(self, data, criteria):
        self.calls.append((list(data), criteria))
        return list(self.result)


class StubSearchStrategy(SearchStrategy):
    def __init__(self, search_result):
        super().__init__()
        self.search_result = list(search_result)
        self.normalize_calls = []
        self.apply_calls = []

    def normalize_options(self, options):
        self.normalize_calls.append(options)
        normalized = {"recursive": True}
        if options:
            normalized.update(options)
        return normalized

    def apply(self, data, search_term, options, fuzzy=False):
        self.apply_calls.append((list(data), search_term, options, fuzzy))
        return list(self.search_result)


class StubUpdateService:
    def __init__(self, decisions, *, bulk_error: bool = False):
        self.decisions = dict(decisions)
        self.calls = []
        self.bulk_calls = []
        self.bulk_error = bulk_error

    async def has_updates_bulk(
        self, model_type, model_ids, hide_early_access: bool = False, hide_paid: bool = False
    ):
        self.bulk_calls.append((model_type, list(model_ids)))
        if self.bulk_error:
            raise RuntimeError("bulk failure")
        results = {}
        for model_id in model_ids:
            result = self.decisions.get(model_id, False)
            if isinstance(result, Exception):
                raise result
            results[model_id] = result
        return results

    async def has_update(
        self, model_type, model_id, hide_early_access: bool = False, hide_paid: bool = False
    ):
        self.calls.append((model_type, model_id))
        result = self.decisions.get(model_id, False)
        if isinstance(result, Exception):
            raise result
        return result


class StubUpdateServiceWithRecords(StubUpdateService):
    def __init__(self, records, *, bulk_error: bool = False):
        decisions = {
            model_id: record.has_update()
            for model_id, record in records.items()
        }
        super().__init__(decisions, bulk_error=bulk_error)
        self.records = dict(records)
        self.records_bulk_calls = []

    async def get_records_bulk(self, model_type, model_ids):
        self.records_bulk_calls.append((model_type, list(model_ids)))
        return {
            model_id: self.records[model_id]
            for model_id in model_ids
            if model_id in self.records
        }


@pytest.mark.asyncio
async def test_get_paginated_data_uses_injected_collaborators():
    data = [
        {"model_name": "Alpha", "folder": "root"},
        {"model_name": "Beta", "folder": "root"},
    ]
    repository = StubRepository(data)
    filter_set = StubFilterSet([{"model_name": "Filtered"}])
    search_strategy = StubSearchStrategy([{"model_name": "SearchResult"}])
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=5,
        sort_by="name:desc",
        folder="root",
        search="query",
        fuzzy_search=True,
        base_models=["base"],
        tags={"tag": "include"},
        search_options={"recursive": False},
        favorites_only=True,
    )

    assert repository.parse_sort_calls == ["name:desc"]
    assert repository.fetch_sorted_calls and isinstance(repository.fetch_sorted_calls[0], SortParams)
    sort_params = repository.fetch_sorted_calls[0]
    assert sort_params.key == "name" and sort_params.order == "desc"

    assert filter_set.calls, "FilterSet should be invoked"
    call_data, criteria = filter_set.calls[0]
    assert call_data == data
    assert criteria.folder == "root"
    assert criteria.base_models == ["base"]
    assert criteria.tags == {"tag": "include"}
    assert criteria.favorites_only is True
    assert criteria.search_options.get("recursive") is False

    assert search_strategy.normalize_calls == [{"recursive": False}, {"recursive": False}]
    assert search_strategy.apply_calls == [([{"model_name": "Filtered"}], "query", {"recursive": False}, True)]

    assert [item["model_name"] for item in response["items"]] == [
        entry["model_name"] for entry in search_strategy.search_result
    ]
    assert all("update_available" in item for item in response["items"])
    assert all(item["update_available"] is False for item in response["items"])
    assert response["total"] == len(search_strategy.search_result)
    assert response["page"] == 1
    assert response["page_size"] == 5


class FakeCache:
    def __init__(self, items):
        self.items = list(items)

    async def get_sorted_data(self, sort_key, order, seed=None):
        if sort_key == "name":
            data = sorted(self.items, key=lambda x: x["model_name"].lower())
            if order == "desc":
                data.reverse()
        else:
            data = list(self.items)
        return data


class FakeScanner:
    def __init__(self, cache):
        self._cache = cache

    async def get_cached_data(self, *_, **__):
        return self._cache


@pytest.mark.asyncio
async def test_get_paginated_data_filters_and_searches_combination():
    items = [
        {
            "model_name": "Alpha",
            "file_name": "alpha.safetensors",
            "folder": "root/sub",
            "tags": ["tag1"],
            "base_model": "v1",
            "favorite": True,
            "preview_nsfw_level": 0,
        },
        {
            "model_name": "Beta",
            "file_name": "beta.safetensors",
            "folder": "root",
            "tags": ["tag2"],
            "base_model": "v2",
            "favorite": False,
            "preview_nsfw_level": 999,
        },
        {
            "model_name": "Gamma",
            "file_name": "gamma.safetensors",
            "folder": "root/sub2",
            "tags": ["tag1", "tag3"],
            "base_model": "v1",
            "favorite": True,
            "preview_nsfw_level": 0,
            "civitai": {"creator": {"username": "artist"}},
        },
    ]

    cache = FakeCache(items)
    scanner = FakeScanner(cache)
    settings = StubSettings({"show_only_sfw": True})

    service = DummyService(
        model_type="stub",
        scanner=scanner,
        metadata_class=BaseModelMetadata,
        cache_repository=ModelCacheRepository(scanner),
        filter_set=ModelFilterSet(settings),
        search_strategy=SearchStrategy(),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=1,
        sort_by="name:asc",
        folder="root",
        search="artist",
        base_models=["v1"],
        tags={"tag1": "include"},
        search_options={"creator": True, "tags": True},
        favorites_only=True,
    )

    assert len(response["items"]) == 1
    assert response["items"][0]["model_name"] == items[2]["model_name"]
    assert response["items"][0]["update_available"] is False
    assert response["total"] == 1
    assert response["page"] == 1
    assert response["page_size"] == 1
    assert response["total_pages"] == 1


class PassThroughFilterSet(ModelFilterSet):
    def __init__(self):
        super().__init__(settings=StubSettings({}))
        self.calls = []

    def apply(self, data, criteria):
        self.calls.append(criteria)
        return list(data)


class NoSearchStrategy(SearchStrategy):
    def __init__(self):
        super().__init__()
        self.normalize_calls = []
        self.apply_called = False

    def normalize_options(self, options):
        self.normalize_calls.append(options)
        return {"recursive": True}

    def apply(self, *args, **kwargs):
        self.apply_called = True
        pytest.fail("Search should not be invoked when no search term is provided")


@pytest.mark.asyncio
async def test_get_paginated_data_paginates_without_search():
    items = [
        {"model_name": name, "folder": "root"}
        for name in ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]
    ]

    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=2,
        page_size=2,
        sort_by="name:asc",
    )

    assert repository.parse_sort_calls == ["name:asc"]
    assert len(repository.fetch_sorted_calls) == 1
    assert filter_set.calls and filter_set.calls[0].favorites_only is False
    assert search_strategy.apply_called is False
    assert [item["model_name"] for item in response["items"]] == [
        entry["model_name"] for entry in items[2:4]
    ]
    assert all(item["update_available"] is False for item in response["items"])
    assert response["total"] == len(items)
    assert response["page"] == 2
    assert response["page_size"] == 2
    assert response["total_pages"] == 3


@pytest.mark.asyncio
async def test_get_paginated_data_filters_by_update_status():
    items = [
        {"model_name": "A", "civitai": {"modelId": 1}},
        {"model_name": "B", "civitai": {"modelId": 2}},
        {"model_name": "C", "civitai": {"modelId": 3}},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    update_service = StubUpdateService({1: True, 2: False, 3: True})
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
        update_service=update_service,  # pyright: ignore[reportArgumentType]
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=5,
        sort_by="name:asc",
        update_available_only=True,
    )

    assert update_service.bulk_calls == [("stub", [1, 2, 3])]
    assert update_service.calls == []
    assert [item["model_name"] for item in response["items"]] == ["A", "C"]
    assert all(item["update_available"] is True for item in response["items"])
    assert response["total"] == 2
    assert response["page"] == 1
    assert response["page_size"] == 5
    assert response["total_pages"] == 1


@pytest.mark.asyncio
async def test_get_paginated_data_has_update_without_service_returns_empty():
    items = [
        {"model_name": "A", "civitai": {"modelId": 1}},
        {"model_name": "B", "civitai": {"modelId": 2}},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        update_available_only=True,
    )

    assert response["items"] == []
    assert response["total"] == 0
    assert response["total_pages"] == 0


@pytest.mark.asyncio
async def test_get_paginated_data_skips_items_when_update_check_fails():
    items = [
        {"model_name": "A", "civitai": {"modelId": 1}},
        {"model_name": "B", "civitai": {"modelId": 2}},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    update_service = StubUpdateService({1: True, 2: RuntimeError("boom")})
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
        update_service=update_service,  # pyright: ignore[reportArgumentType]
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        update_available_only=True,
    )

    assert update_service.bulk_calls == [("stub", [1, 2])]
    assert update_service.calls == [("stub", 1), ("stub", 2)]
    assert [item["model_name"] for item in response["items"]] == ["A"]
    assert response["items"][0]["update_available"] is True


@pytest.mark.asyncio
async def test_get_paginated_data_annotates_update_flags_with_bulk_dedup():
    items = [
        {"model_name": "Alpha", "civitai": {"modelId": 7}},
        {"model_name": "Beta", "civitai": {"modelId": 7}},
        {"model_name": "Gamma", "civitai": {"modelId": 8}},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    update_service = StubUpdateService({7: True, 8: False})
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
        update_service=update_service,  # pyright: ignore[reportArgumentType]
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
    )

    assert update_service.bulk_calls == [("stub", [7, 8])]
    assert update_service.calls == []
    assert [item["update_available"] for item in response["items"]] == [True, True, False]
    assert response["total"] == 3
    assert response["total_pages"] == 1


@pytest.mark.asyncio
async def test_version_grouping_same_base_prefers_matching_base():
    items = [
        {
            "model_name": "Pony Version",
            "civitai": {"modelId": 1, "id": 10, "baseModel": "Pony"},
            "base_model": "Pony",
        },
        {
            "model_name": "Flux Version",
            "civitai": {"modelId": 1, "id": 20, "baseModel": "Flux 1.D"},
            "base_model": "Flux 1.D",
        },
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    record = ModelUpdateRecord(
        model_type="stub",
        model_id=1,
        versions=[
            ModelVersionRecord(
                version_id=10,
                name="Pony Local",
                base_model="Pony",
                released_at=None,
                size_bytes=None,
                preview_url=None,
                is_in_library=True,
                should_ignore=False,
                sort_index=0,
            ),
            ModelVersionRecord(
                version_id=20,
                name="Flux Local",
                base_model="Flux 1.D",
                released_at=None,
                size_bytes=None,
                preview_url=None,
                is_in_library=True,
                should_ignore=False,
                sort_index=1,
            ),
            ModelVersionRecord(
                version_id=30,
                name="Pony Remote",
                base_model="Pony",
                released_at=None,
                size_bytes=None,
                preview_url=None,
                is_in_library=False,
                should_ignore=False,
                sort_index=2,
            ),
            ModelVersionRecord(
                version_id=40,
                name="SDXL Remote",
                base_model="SDXL",
                released_at=None,
                size_bytes=None,
                preview_url=None,
                is_in_library=False,
                should_ignore=False,
                sort_index=3,
            ),
        ],
        last_checked_at=None,
        should_ignore_model=False,
    )
    update_service = StubUpdateServiceWithRecords({1: record})
    settings = StubSettings({"version_grouping": "same_base"})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
        update_service=update_service,  # pyright: ignore[reportArgumentType]
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
    )

    assert update_service.records_bulk_calls == [("stub", [1])]
    assert update_service.bulk_calls == []
    assert len(response["items"]) == 2
    flags = {item["model_name"]: item["update_available"] for item in response["items"]}
    assert flags["Pony Version"] is True
    assert flags["Flux Version"] is False


@pytest.mark.asyncio
async def test_version_grouping_same_base_honors_latest_local_version():
    items = [
        {
            "model_name": "Pony v0.1",
            "civitai": {"modelId": 1, "id": 101, "baseModel": "Pony"},
            "base_model": "Pony",
        },
        {
            "model_name": "Pony v0.3",
            "civitai": {"modelId": 1, "id": 103, "baseModel": "Pony"},
            "base_model": "Pony",
        },
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    record = ModelUpdateRecord(
        model_type="stub",
        model_id=1,
        versions=[
            ModelVersionRecord(
                version_id=101,
                name="Old Pony",
                base_model="Pony",
                released_at=None,
                size_bytes=None,
                preview_url=None,
                is_in_library=True,
                should_ignore=False,
                sort_index=0,
            ),
            ModelVersionRecord(
                version_id=102,
                name="Pony Remote",
                base_model="Pony",
                released_at=None,
                size_bytes=None,
                preview_url=None,
                is_in_library=False,
                should_ignore=False,
                sort_index=1,
            ),
            ModelVersionRecord(
                version_id=103,
                name="Middle Pony",
                base_model="Pony",
                released_at=None,
                size_bytes=None,
                preview_url=None,
                is_in_library=True,
                should_ignore=False,
                sort_index=2,
            ),
            ModelVersionRecord(
                version_id=104,
                name="Latest Pony",
                base_model="Pony",
                released_at=None,
                size_bytes=None,
                preview_url=None,
                is_in_library=True,
                should_ignore=False,
                sort_index=3,
            ),
        ],
        last_checked_at=None,
        should_ignore_model=False,
    )
    update_service = StubUpdateServiceWithRecords({1: record})
    settings = StubSettings({"version_grouping": "same_base"})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
        update_service=update_service,  # pyright: ignore[reportArgumentType]
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
    )

    assert update_service.records_bulk_calls == [("stub", [1])]
    flags = {item["model_name"]: item["update_available"] for item in response["items"]}
    assert flags["Pony v0.1"] is False
    assert flags["Pony v0.3"] is False


@pytest.mark.asyncio
async def test_get_paginated_data_filters_update_available_only():
    items = [
        {"model_name": "Alpha", "civitai": {"modelId": 101}},
        {"model_name": "Beta", "civitai": {"modelId": 102}},
        {"model_name": "Gamma", "civitai": {"modelId": 103}},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    update_service = StubUpdateService({101: True, 102: False, 103: True})
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
        update_service=update_service,  # pyright: ignore[reportArgumentType]
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=5,
        sort_by="name:asc",
        update_available_only=True,
    )

    assert update_service.bulk_calls == [("stub", [101, 102, 103])]
    assert update_service.calls == []
    assert [item["model_name"] for item in response["items"]] == ["Alpha", "Gamma"]
    assert all(item["update_available"] is True for item in response["items"])
    assert response["total"] == 2
    assert response["total_pages"] == 1


@pytest.mark.asyncio
async def test_get_paginated_data_update_available_only_without_update_service():
    items = [
        {"model_name": "Alpha", "civitai": {"modelId": 201}},
        {"model_name": "Beta", "civitai": {"modelId": 202}},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
        update_service=None,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        update_available_only=True,
    )

    assert response["items"] == []
    assert response["total"] == 0
    assert response["total_pages"] == 0


@pytest.mark.asyncio
async def test_get_paginated_data_group_by_model_dedup():
    """group_by_model deduplicates items sharing the same civitai modelId,
    keeping only the item with the highest version (civitai.id)."""
    items = [
        # Two versions of the same model (modelId=1)
        {"model_name": "SameModel", "folder": "root", "civitai": {"modelId": 1, "id": 100}},
        {"model_name": "SameModel", "folder": "root", "civitai": {"modelId": 1, "id": 200}},
        # Another model with two versions
        {"model_name": "AnotherModel", "folder": "root", "civitai": {"modelId": 2, "id": 50}},
        {"model_name": "AnotherModel", "folder": "root", "civitai": {"modelId": 2, "id": 99}},
        # A standalone item with no civitai metadata (no modelId)
        {"model_name": "Standalone", "folder": "root"},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
    )

    # With group_by_model=True — modelId=1 keeps id=200, modelId=2 keeps id=99
    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        group_by_model=True,
    )

    names = {item["model_name"] for item in response["items"]}
    assert names == {"SameModel", "AnotherModel", "Standalone"}
    assert response["total"] == 3
    # Verify the kept items have the highest version id
    for item in response["items"]:
        if item.get("civitai", {}).get("modelId") == 1:
            assert item["civitai"]["id"] == 200
            # version_count should reflect total versions for this model
            assert item.get("version_count") == 2, f"Expected version_count=2, got {item.get('version_count')}"
        elif item.get("civitai", {}).get("modelId") == 2:
            assert item["civitai"]["id"] == 99
            assert item.get("version_count") == 2, f"Expected version_count=2, got {item.get('version_count')}"
        else:
            # Standalone item should NOT have version_count
            assert "version_count" not in item, f"Standalone should not have version_count"

    # With group_by_model=False (default) — all 5 items pass through
    response_all = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
    )

    assert response_all["total"] == 5


@pytest.mark.asyncio
async def test_group_by_model_base_filter_prefers_matching_version():
    """Issue #1210: with version_grouping=any the grouped card must survive a
    base-model filter when *any* local version matches, and the matching
    version must become the card's representative."""
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "base_model": "MiniMax H3",
            "civitai": {"modelId": 1890652, "id": 3220778, "baseModel": "MiniMax H3"},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "base_model": "LTXV 2.3",
            "civitai": {"modelId": 1890652, "id": 3153430, "baseModel": "LTXV 2.3"},
        },
    ]
    settings = StubSettings({"version_grouping": "any"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        group_by_model=True,
        base_models=["LTXV 2.3"],
    )

    assert response["total"] == 1
    item = response["items"][0]
    assert item["base_model"] == "LTXV 2.3"
    assert item["civitai"]["id"] == 3153430
    # The card still stands for the whole model, so the badge keeps its count.
    assert item["version_count"] == 2


@pytest.mark.asyncio
async def test_group_by_model_base_filter_drops_group_without_match():
    """A group with no local version for the filtered base model stays hidden."""
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "base_model": "MiniMax H3",
            "civitai": {"modelId": 1890652, "id": 3220778},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "base_model": "LTXV 2.3",
            "civitai": {"modelId": 1890652, "id": 3153430},
        },
    ]
    settings = StubSettings({"version_grouping": "any"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        group_by_model=True,
        base_models=["SDXL 1.0"],
    )

    assert response["items"] == []
    assert response["total"] == 0


@pytest.mark.asyncio
async def test_group_by_model_base_filter_same_base_mode_unchanged():
    """same_base grouping already yields one card per base model: filtering by
    that base model returns the card with its per-base version count."""
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "base_model": "MiniMax H3",
            "civitai": {"modelId": 1890652, "id": 3220778},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "base_model": "LTXV 2.3",
            "civitai": {"modelId": 1890652, "id": 3153430},
        },
    ]
    settings = StubSettings({"version_grouping": "same_base"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        group_by_model=True,
        base_models=["LTXV 2.3"],
    )

    assert response["total"] == 1
    item = response["items"][0]
    assert item["base_model"] == "LTXV 2.3"
    assert item["version_count"] == 1


@pytest.mark.parametrize("strategy_value", [" Same_Base ", "SAME_BASE", "", None])
@pytest.mark.asyncio
async def test_version_grouping_value_is_normalized(strategy_value):
    """Grouping must interpret the stored strategy like the update-badge scope:
    trimmed, case-insensitive, falling back to the default for garbage values."""
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "base_model": "MiniMax H3",
            "civitai": {"modelId": 1890652, "id": 3220778},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "base_model": "LTXV 2.3",
            "civitai": {"modelId": 1890652, "id": 3153430},
        },
    ]
    settings = StubSettings({"version_grouping": strategy_value})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        group_by_model=True,
    )

    assert {item["base_model"] for item in response["items"]} == {
        "MiniMax H3",
        "LTXV 2.3",
    }


@pytest.mark.asyncio
async def test_group_by_model_search_matches_alternate_version():
    """Issue #1210 follow-up: a grouped card must stay findable by any local
    version's file name, and the matching version becomes the card."""
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "file_name": "lora-MMH3-Huge_Breasts_v1.0.safetensors",
            "base_model": "MiniMax H3",
            "civitai": {"modelId": 1890652, "id": 3220778},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "file_name": "lora-BigSloppyTits_LTXV2.3_v3.0.safetensors",
            "base_model": "LTXV 2.3",
            "civitai": {"modelId": 1890652, "id": 3153430},
        },
    ]
    settings = StubSettings({"version_grouping": "any"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        search="BigSloppyTits",
        group_by_model=True,
    )

    assert response["total"] == 1
    item = response["items"][0]
    assert item["file_name"] == "lora-BigSloppyTits_LTXV2.3_v3.0.safetensors"
    assert item["version_count"] == 2


@pytest.mark.asyncio
async def test_group_by_model_search_matches_alternate_version_hash():
    """Hash search is version-specific, so it must reach alternates too."""
    alt_hash = "b" * 64
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "file_name": "lora-MMH3-Huge_Breasts_v1.0.safetensors",
            "base_model": "MiniMax H3",
            "sha256": "a" * 64,
            "civitai": {"modelId": 1890652, "id": 3220778},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "file_name": "lora-BigSloppyTits_LTXV2.3_v3.0.safetensors",
            "base_model": "LTXV 2.3",
            "sha256": alt_hash,
            "civitai": {"modelId": 1890652, "id": 3153430},
        },
    ]
    settings = StubSettings({"version_grouping": "any"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        search=alt_hash,
        group_by_model=True,
    )

    assert response["total"] == 1
    assert response["items"][0]["sha256"] == alt_hash


@pytest.mark.asyncio
async def test_group_by_model_search_respects_search_options():
    """The pre-group search pass uses the same options as the regular pass, so
    a term confined to the file name stays filtered out when filename search is
    disabled."""
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "file_name": "lora-MMH3-Huge_Breasts_v1.0.safetensors",
            "base_model": "MiniMax H3",
            "civitai": {"modelId": 1890652, "id": 3220778},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "file_name": "lora-BigSloppyTits_LTXV2.3_v3.0.safetensors",
            "base_model": "LTXV 2.3",
            "civitai": {"modelId": 1890652, "id": 3153430},
        },
    ]
    settings = StubSettings({"version_grouping": "any"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        search="BigSloppyTits",
        search_options={"filename": False, "modelname": True},
        group_by_model=True,
    )

    assert response["items"] == []
    assert response["total"] == 0


@pytest.mark.asyncio
async def test_group_by_model_search_and_base_filter_must_both_match():
    """Group-aware filters are ANDed: the representative must satisfy the
    search term *and* the base-model filter, so a group that only has one
    version per criterion is not returned."""
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "file_name": "lora-MMH3-Huge_Breasts_v1.0.safetensors",
            "base_model": "MiniMax H3",
            "civitai": {"modelId": 1890652, "id": 3220778},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "file_name": "lora-BigSloppyTits_LTXV2.3_v3.0.safetensors",
            "base_model": "LTXV 2.3",
            "civitai": {"modelId": 1890652, "id": 3153430},
        },
    ]
    settings = StubSettings({"version_grouping": "any"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        search="MiniMax",
        base_models=["LTXV 2.3"],
        group_by_model=True,
    )

    assert response["items"] == []
    assert response["total"] == 0


@pytest.mark.asyncio
async def test_group_by_model_search_same_base_mode_unchanged():
    """same_base grouping already isolates the versions: searching an alternate
    file name returns that version's own card."""
    items = [
        {
            "model_name": "Huge Breasts (MiniMax)",
            "file_name": "lora-MMH3-Huge_Breasts_v1.0.safetensors",
            "base_model": "MiniMax H3",
            "civitai": {"modelId": 1890652, "id": 3220778},
        },
        {
            "model_name": "Huge Breasts (LTXV)",
            "file_name": "lora-BigSloppyTits_LTXV2.3_v3.0.safetensors",
            "base_model": "LTXV 2.3",
            "civitai": {"modelId": 1890652, "id": 3153430},
        },
    ]
    settings = StubSettings({"version_grouping": "same_base"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        search="BigSloppyTits",
        group_by_model=True,
    )

    assert response["total"] == 1
    item = response["items"][0]
    assert item["base_model"] == "LTXV 2.3"
    assert item["version_count"] == 1


@pytest.mark.asyncio
async def test_get_paginated_data_versions_count_non_grouped_desc():
    """Non-grouped, versions_count:desc — groups by model, sorts by count desc,
    within-group by version id desc, then flattens."""
    items = [
        # modelId=1 has 3 versions
        {"model_name": "ModelA", "folder": "root", "civitai": {"modelId": 1, "id": 300}},
        {"model_name": "ModelA", "folder": "root", "civitai": {"modelId": 1, "id": 200}},
        {"model_name": "ModelA", "folder": "root", "civitai": {"modelId": 1, "id": 100}},
        # modelId=2 has 2 versions
        {"model_name": "ModelB", "folder": "root", "civitai": {"modelId": 2, "id": 99}},
        {"model_name": "ModelB", "folder": "root", "civitai": {"modelId": 2, "id": 50}},
        # modelId=3 has 1 version
        {"model_name": "ModelC", "folder": "root", "civitai": {"modelId": 3, "id": 1}},
        # standalone (no modelId)
        {"model_name": "Standalone", "folder": "root"},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1, page_size=10, sort_by="versions_count:desc",
    )

    ids = [item["civitai"]["id"] for item in response["items"] if "civitai" in item and "id" in item["civitai"]]
    # modelId=1 (3 versions): id descending → 300, 200, 100
    # modelId=2 (2 versions): id descending → 99, 50
    # modelId=3 (1 version) → 1
    assert ids == [300, 200, 100, 99, 50, 1], f"Unexpected order: {ids}"
    assert response["total"] == 7


@pytest.mark.asyncio
async def test_get_paginated_data_versions_count_non_grouped_asc():
    """Non-grouped, versions_count:asc — groups by model, sorts by count asc,
    then flattens."""
    items = [
        # modelId=1 has 3 versions
        {"model_name": "ModelA", "folder": "root", "civitai": {"modelId": 1, "id": 300}},
        {"model_name": "ModelA", "folder": "root", "civitai": {"modelId": 1, "id": 200}},
        {"model_name": "ModelA", "folder": "root", "civitai": {"modelId": 1, "id": 100}},
        # modelId=2 has 2 versions
        {"model_name": "ModelB", "folder": "root", "civitai": {"modelId": 2, "id": 99}},
        {"model_name": "ModelB", "folder": "root", "civitai": {"modelId": 2, "id": 50}},
        # modelId=3 has 1 version
        {"model_name": "ModelC", "folder": "root", "civitai": {"modelId": 3, "id": 1}},
        # standalone (no modelId)
        {"model_name": "Standalone", "folder": "root"},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1, page_size=10, sort_by="versions_count:asc",
    )

    ids = [item["civitai"]["id"] for item in response["items"] if "civitai" in item and "id" in item["civitai"]]
    # modelId=3 (1 version) → 1
    # modelId=2 (2 versions): id descending → 99, 50
    # modelId=1 (3 versions): id descending → 300, 200, 100
    assert ids == [1, 99, 50, 300, 200, 100], f"Unexpected order: {ids}"
    assert response["total"] == 7


@pytest.mark.asyncio
async def test_get_paginated_data_versions_count_non_grouped_same_base():
    """Non-grouped, versions_count with version_grouping=same_base —
    models with same modelId but different base_model are separate groups."""
    items = [
        # modelId=1, base_model="sd15" — 2 versions
        {"model_name": "ModelA", "folder": "root", "base_model": "sd15", "civitai": {"modelId": 1, "id": 200}},
        {"model_name": "ModelA", "folder": "root", "base_model": "sd15", "civitai": {"modelId": 1, "id": 100}},
        # modelId=1, base_model="sdxl" — 3 versions
        {"model_name": "ModelA", "folder": "root", "base_model": "sdxl", "civitai": {"modelId": 1, "id": 30}},
        {"model_name": "ModelA", "folder": "root", "base_model": "sdxl", "civitai": {"modelId": 1, "id": 20}},
        {"model_name": "ModelA", "folder": "root", "base_model": "sdxl", "civitai": {"modelId": 1, "id": 10}},
        # modelId=2, base_model="sd15" — 1 version
        {"model_name": "ModelB", "folder": "root", "base_model": "sd15", "civitai": {"modelId": 2, "id": 1}},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    settings = StubSettings({"version_grouping": "same_base"})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1, page_size=10, sort_by="versions_count:desc",
    )

    ids = [item["civitai"]["id"] for item in response["items"] if "civitai" in item and "id" in item["civitai"]]
    # (1, "sdxl") — 3 versions: 30, 20, 10
    # (1, "sd15") — 2 versions: 200, 100
    # (2, "sd15") — 1 version: 1
    assert ids == [30, 20, 10, 200, 100, 1], f"Unexpected order: {ids}"
    assert response["total"] == 6


async def test_get_paginated_data_filters_by_civitai_model_id():
    """civitai_model_id filter returns only items matching the given modelId,
    and bypasses group_by_model dedup so all versions appear."""
    items = [
        # Two versions of modelId=1
        {"model_name": "Model1_v1", "folder": "root", "civitai": {"modelId": 1, "id": 100}},
        {"model_name": "Model1_v2", "folder": "root", "civitai": {"modelId": 1, "id": 200}},
        # One version of modelId=2
        {"model_name": "Model2", "folder": "root", "civitai": {"modelId": 2, "id": 50}},
        # Standalone (no civitai data)
        {"model_name": "Standalone", "folder": "root"},
    ]
    repository = StubRepository(items)
    filter_set = PassThroughFilterSet()
    search_strategy = NoSearchStrategy()
    settings = StubSettings({})

    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=repository,
        filter_set=filter_set,
        search_strategy=search_strategy,
        settings_provider=settings,
    )

    # Filter by modelId=1 — both versions should appear
    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        civitai_model_id=1,
    )

    names = {item["model_name"] for item in response["items"]}
    assert names == {"Model1_v1", "Model1_v2"}
    assert response["total"] == 2

    # Filter by modelId=2 — single version
    response2 = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        civitai_model_id=2,
    )

    assert response2["total"] == 1
    assert response2["items"][0]["model_name"] == "Model2"

    # civitai_model_id + group_by_model=True — still shows all versions (no dedup)
    response_dedup = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="name:asc",
        civitai_model_id=1,
        group_by_model=True,
    )

    assert response_dedup["total"] == 2
    # Verify both versions are present (dedup was skipped)
    version_ids = {item["civitai"]["id"] for item in response_dedup["items"]}
    assert version_ids == {100, 200}


def test_model_filter_set_handles_include_and_exclude_tag_filters():
    settings = StubSettings({})
    filter_set = ModelFilterSet(settings)
    data = [
        {"model_name": "StyleOnly", "tags": ["style"]},
        {"model_name": "StyleAnime", "tags": ["style", "anime"]},
        {"model_name": "AnimeOnly", "tags": ["anime"]},
    ]

    criteria = FilterCriteria(tags={"style": "include", "anime": "exclude"})
    result = filter_set.apply(data, criteria)

    assert [item["model_name"] for item in result] == ["StyleOnly"]


def test_model_filter_set_supports_legacy_tag_arrays():
    settings = StubSettings({})
    filter_set = ModelFilterSet(settings)
    data = [
        {"model_name": "StyleOnly", "tags": ["style"]},
        {"model_name": "StyleAnime", "tags": ["style", "anime"]},
        {"model_name": "AnimeOnly", "tags": ["anime"]},
    ]

    criteria = FilterCriteria(tags=["style"])  # pyright: ignore[reportArgumentType]
    result = filter_set.apply(data, criteria)

    assert [item["model_name"] for item in result] == ["StyleOnly", "StyleAnime"]


def test_model_filter_set_filters_by_model_types():
    settings = StubSettings({})
    filter_set = ModelFilterSet(settings)
    data = [
        {"model_name": "LoConModel", "civitai": {"model": {"type": "LoCon"}}},
        {"model_name": "LoRaModel", "civitai": {"model": {"type": "LoRa"}}},
    ]

    criteria = FilterCriteria(model_types=["locon"])
    result = filter_set.apply(data, criteria)

    assert [item["model_name"] for item in result] == ["LoConModel"]


def test_model_filter_set_defaults_missing_model_type_to_lora():
    settings = StubSettings({})
    filter_set = ModelFilterSet(settings)
    data = [
        {"model_name": "DefaultModel"},
        {"model_name": "CheckpointModel", "civitai": {"model": {"type": "checkpoint"}}},
    ]

    criteria = FilterCriteria(model_types=["lora"])
    result = filter_set.apply(data, criteria)

    assert [item["model_name"] for item in result] == ["DefaultModel"]


@pytest.mark.asyncio
async def test_get_model_types_counts_and_limits():
    raw_data = [
        {"civitai": {"model": {"type": "LoRa"}}},
        {"model_type": "LoRa"},
        {"civitai": {"model": {"type": "LoCon"}}},
        {},
    ]

    class CacheStub:
        def __init__(self, raw_data):
            self.raw_data = raw_data

    class ScannerStub:
        def __init__(self, cache):
            self._cache = cache

        async def get_cached_data(self, *_, **__):
            return self._cache

    cache = CacheStub(raw_data)
    scanner = ScannerStub(cache)
    service = DummyService(
        model_type="stub",
        scanner=scanner,
        metadata_class=BaseModelMetadata,
    )

    types = await service.get_model_types(limit=1)

    assert types == [{"type": "lora", "count": 3}]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "service_cls, extra_fields",
    [
        (LoraService, {"usage_tips": "tips"}),
        (CheckpointService, {"model_type": "checkpoint"}),
        (EmbeddingService, {"model_type": "embedding"}),
    ],
)
async def test_format_response_includes_update_flag(service_cls, extra_fields):
    service = service_cls(scanner=object())
    payload = {
        "model_name": "Demo",
        "file_name": "demo.safetensors",
        "folder": "root",
        "file_path": "root/demo.safetensors",
        **extra_fields,
    }
    payload["update_available"] = True

    formatted = await service.format_response(payload)

    assert "update_available" in formatted
    assert formatted["update_available"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "service_cls, extra_fields",
    [
        (LoraService, {"usage_tips": "tips"}),
        (CheckpointService, {"model_type": "checkpoint"}),
        (EmbeddingService, {"model_type": "embedding"}),
    ],
)
async def test_format_response_defaults_update_flag_false(service_cls, extra_fields):
    service = service_cls(scanner=object())
    payload = {
        "model_name": "Demo",
        "file_name": "demo.safetensors",
        "folder": "root",
        "file_path": "root/demo.safetensors",
        **extra_fields,
    }

    formatted = await service.format_response(payload)

    assert "update_available" in formatted
    assert formatted["update_available"] is False


@pytest.mark.asyncio
async def test_get_model_civitai_url_uses_default_host():
    raw_data = [
        {
            "file_name": "demo.safetensors",
            "civitai": {"modelId": 123, "id": 456},
        }
    ]

    class CacheStub:
        def __init__(self, raw_data):
            self.raw_data = raw_data

    class ScannerStub:
        def __init__(self, cache):
            self._cache = cache

        async def get_cached_data(self, *_, **__):
            return self._cache

    service = DummyService(
        model_type="stub",
        scanner=ScannerStub(CacheStub(raw_data)),
        metadata_class=BaseModelMetadata,
        settings_provider=StubSettings({}),
    )

    result = await service.get_model_civitai_url("demo.safetensors")

    assert result == {
        "civitai_url": "https://civitai.com/models/123?modelVersionId=456",
        "model_id": "123",
        "version_id": "456",
    }


@pytest.mark.asyncio
async def test_get_model_civitai_url_uses_configured_host():
    raw_data = [
        {
            "file_name": "demo.safetensors",
            "civitai": {"modelId": 123, "id": 456},
        }
    ]

    class CacheStub:
        def __init__(self, raw_data):
            self.raw_data = raw_data

    class ScannerStub:
        def __init__(self, cache):
            self._cache = cache

        async def get_cached_data(self, *_, **__):
            return self._cache

    service = DummyService(
        model_type="stub",
        scanner=ScannerStub(CacheStub(raw_data)),
        metadata_class=BaseModelMetadata,
        settings_provider=StubSettings({"civitai_host": "civitai.red"}),
    )

    result = await service.get_model_civitai_url("demo.safetensors")

    assert result == {
        "civitai_url": "https://civitai.red/models/123?modelVersionId=456",
        "model_id": "123",
        "version_id": "456",
    }


@pytest.mark.asyncio
async def test_get_model_civitai_url_falls_back_when_host_setting_is_not_a_string():
    raw_data = [
        {
            "file_name": "demo.safetensors",
            "civitai": {"modelId": 123, "id": 456},
        }
    ]

    class CacheStub:
        def __init__(self, raw_data):
            self.raw_data = raw_data

    class ScannerStub:
        def __init__(self, cache):
            self._cache = cache

        async def get_cached_data(self, *_, **__):
            return self._cache

    service = DummyService(
        model_type="stub",
        scanner=ScannerStub(CacheStub(raw_data)),
        metadata_class=BaseModelMetadata,
        settings_provider=StubSettings({"civitai_host": True}),
    )

    result = await service.get_model_civitai_url("demo.safetensors")

    assert result == {
        "civitai_url": "https://civitai.com/models/123?modelVersionId=456",
        "model_id": "123",
        "version_id": "456",
    }


class TestSourceGroupKey:
    """Tests for _extract_group_key (CivitAI id, then site-native source identity)."""

    def test_group_key_civitai_only(self):
        """CivitAI modelId returned as int."""
        item = {"civitai": {"modelId": 123}}
        assert BaseModelService._extract_group_key(item) == 123

    def test_group_key_hf_only(self):
        """HF-linked items never group: a repository is not a model identity."""
        item = {"hf_url": "https://huggingface.co/user/repo"}
        assert BaseModelService._extract_group_key(item) is None

    def test_group_key_civitai_preferred(self):
        """CivitAI modelId takes precedence over any source identity."""
        item = {
            "civitai": {"modelId": 456},
            "source_url": "https://tensor.art/models/789",
        }
        assert BaseModelService._extract_group_key(item) == 456

    def test_group_key_neither(self):
        """No CivitAI or groupable source returns None."""
        assert BaseModelService._extract_group_key({}) is None
        assert BaseModelService._extract_group_key({"some": "data"}) is None

    def test_group_key_civitai_none_model_id(self):
        """civitai.modelId=None falls through to the source identity."""
        item = {
            "civitai": {"modelId": None},
            "source_url": "https://tensor.art/models/789",
        }
        assert BaseModelService._extract_group_key(item) == "ta:789"

    def test_group_key_modelscope_uses_published_model_id(self):
        """ModelScope groups under ms:<modelId> once enrichment recorded it."""
        item = {
            "source_platform": "modelscope",
            "source_url": "https://modelscope.cn/models/u/r",
            "source_model_id": "555",
        }
        assert BaseModelService._extract_group_key(item) == "ms:555"

    def test_group_key_modelscope_unenriched_stays_standalone(self):
        """Without source_model_id there is no key — never repo-level grouping."""
        item = {
            "source_platform": "modelscope",
            "source_url": "https://modelscope.cn/models/u/r",
        }
        assert BaseModelService._extract_group_key(item) is None

    def test_group_key_modelscope_identity_crosses_repos(self):
        """Same published-model id groups across repos; same repo does not."""

        def ms_item(repo, model_id):
            return {
                "source_platform": "modelscope",
                "source_url": f"https://modelscope.cn/models/{repo}",
                "source_model_id": model_id,
            }

        assert BaseModelService._extract_group_key(
            ms_item("alice/collection", "555")
        ) == BaseModelService._extract_group_key(ms_item("bob/mirror", "555"))
        assert BaseModelService._extract_group_key(
            ms_item("alice/collection", "555")
        ) != BaseModelService._extract_group_key(ms_item("alice/collection", "777"))


class TestApplyHashFilters:
    """_apply_hash_filters matches items by SHA256 or non-empty AutoV3."""

    def _make_service(self):
        return DummyService(model_type="stub", scanner=object(), metadata_class=BaseModelMetadata)

    @pytest.mark.asyncio
    async def test_matches_item_by_autov3(self):
        service = self._make_service()
        data = [
            {"file_path": "/m/one.safetensors", "sha256": "a" * 64, "autov3": "abcdef123456"},
            {"file_path": "/m/two.safetensors", "sha256": "b" * 64, "autov3": ""},
        ]

        result = await service._apply_hash_filters(data, {"single_hash": "ABCDEF123456"})

        assert [item["file_path"] for item in result] == ["/m/one.safetensors"]

    @pytest.mark.asyncio
    async def test_matches_item_by_sha256(self):
        service = self._make_service()
        data = [
            {"file_path": "/m/one.safetensors", "sha256": "a" * 64, "autov3": ""},
        ]

        result = await service._apply_hash_filters(data, {"single_hash": "A" * 64})

        assert [item["file_path"] for item in result] == ["/m/one.safetensors"]

    @pytest.mark.asyncio
    async def test_empty_or_absent_autov3_never_matches(self):
        service = self._make_service()
        data = [
            {"file_path": "/m/one.safetensors", "sha256": "a" * 64, "autov3": ""},
            {"file_path": "/m/two.safetensors", "sha256": "b" * 64},
        ]

        result = await service._apply_hash_filters(data, {"single_hash": "cdef123456ab"})

        assert result == []

    @pytest.mark.asyncio
    async def test_multiple_hashes_match_autov3_and_sha256(self):
        service = self._make_service()
        data = [
            {"file_path": "/m/one.safetensors", "sha256": "a" * 64, "autov3": "abcdef123456"},
            {"file_path": "/m/two.safetensors", "sha256": "b" * 64, "autov3": ""},
        ]

        result = await service._apply_hash_filters(
            data, {"multiple_hashes": ["abcdef123456", "c" * 64]}
        )

        assert [item["file_path"] for item in result] == ["/m/one.safetensors"]

    @pytest.mark.asyncio
    async def test_no_hash_filters_returns_data_unchanged(self):
        service = self._make_service()
        data = [
            {"file_path": "/m/one.safetensors", "sha256": "a" * 64, "autov3": "abcdef123456"},
        ]

        result = await service._apply_hash_filters(data, {})

        assert result == data


class FolderTreeCache:
    def __init__(self, folders):
        self.folders = list(folders)


class FolderTreeScanner:
    def __init__(self, cache, all_folders=None):
        self._cache = cache
        self._all_folders = list(all_folders) if all_folders is not None else None

    async def get_cached_data(self, *_, **__):
        return self._cache

    async def get_all_folders(self):
        if self._all_folders is None:
            raise AssertionError("get_all_folders should not be called")
        return list(self._all_folders)

    def get_model_roots(self):
        return ["/models/loras"]


def _make_folder_tree_service(folders, all_folders=None):
    cache = FolderTreeCache(folders)
    scanner = FolderTreeScanner(cache, all_folders)
    settings = StubSettings({})
    return DummyService(
        model_type="stub",
        scanner=scanner,
        metadata_class=BaseModelMetadata,
        cache_repository=ModelCacheRepository(scanner),
        filter_set=ModelFilterSet(settings),
        search_strategy=SearchStrategy(),
        settings_provider=settings,
    )


@pytest.mark.asyncio
async def test_get_unified_folder_tree_defaults_to_models_only_folders():
    service = _make_folder_tree_service(["a/b"])

    tree = await service.get_unified_folder_tree()

    assert tree == {"a": {"b": {}}}


@pytest.mark.asyncio
async def test_get_unified_folder_tree_include_empty_uses_live_enumeration():
    service = _make_folder_tree_service(["a/b"], ["a/b", "empty", "empty/dir"])

    tree = await service.get_unified_folder_tree(include_empty=True)

    assert tree == {"a": {"b": {}}, "empty": {"dir": {}}}


@pytest.mark.asyncio
async def test_get_folder_tree_include_empty_uses_live_enumeration():
    service = _make_folder_tree_service(["a/b"], ["a/b", "empty"])

    default_tree = await service.get_folder_tree("/models/loras")
    include_empty_tree = await service.get_folder_tree(
        "/models/loras", include_empty=True
    )

    assert default_tree == {"a": {"b": {}}}
    assert include_empty_tree == {"a": {"b": {}}, "empty": {}}


@pytest.mark.asyncio
async def test_published_sort_triggers_one_backfill_before_full_pagination():
    items = [
        {
            "model_name": name,
            "file_name": name,
            "file_path": f"/models/{name}.safetensors",
            "folder": "root",
            "civitai": {"publishedAt": published_at} if published_at else {},
        }
        for name, published_at in [
            ("Oldest", "2023-01-01T00:00:00Z"),
            ("Newest", "2025-01-01T00:00:00Z"),
            ("Middle", "2024-01-01T00:00:00Z"),
            ("Missing", None),
            ("Invalid", "bad-date"),
        ]
    ]
    scanner = StubCacheScanner(items)
    service = DummyService(
        model_type="stub",
        scanner=scanner,
        metadata_class=BaseModelMetadata,
        cache_repository=ModelCacheRepository(scanner),
        filter_set=PassThroughFilterSet(),
        search_strategy=NoSearchStrategy(),
        settings_provider=StubSettings({}),
    )

    await service.get_paginated_data(page=1, page_size=10, sort_by="name:asc")
    assert scanner.backfill_calls == 0

    names = []
    for page in (1, 2, 3):
        response = await service.get_paginated_data(
            page=page,
            page_size=2,
            sort_by="published:desc",
        )
        names.extend(item["model_name"] for item in response["items"])

    assert names == ["Newest", "Middle", "Oldest", "Missing", "Invalid"]
    assert scanner.backfill_calls == 1


@pytest.mark.asyncio
async def test_grouped_published_sort_uses_the_visible_representative():
    items = [
        {
            "model_name": "Model A",
            "file_name": "a-v1",
            "file_path": "/models/a-v1.safetensors",
            "folder": "root",
            "civitai": {"modelId": 1, "id": 100, "publishedAt": "2020-01-01T00:00:00Z"},
        },
        {
            "model_name": "Model B",
            "file_name": "b-v1",
            "file_path": "/models/b-v1.safetensors",
            "folder": "root",
            "civitai": {"modelId": 2, "id": 100, "publishedAt": "2021-01-01T00:00:00Z"},
        },
        {
            "model_name": "Model A",
            "file_name": "a-v2",
            "file_path": "/models/a-v2.safetensors",
            "folder": "root",
            "civitai": {"modelId": 1, "id": 200},
        },
        {
            "model_name": "Model B",
            "file_name": "b-v2",
            "file_path": "/models/b-v2.safetensors",
            "folder": "root",
            "civitai": {"modelId": 2, "id": 200, "publishedAt": "2022-01-01T00:00:00Z"},
        },
    ]
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=StubSettings({"version_grouping": "any"}),
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="published:desc",
        group_by_model=True,
    )

    assert [item["civitai"]["modelId"] for item in response["items"]] == [2, 1]
    assert response["items"][0]["file_name"] == "b-v2"
    assert response["items"][1]["file_name"] == "a-v2"


@pytest.mark.asyncio
async def test_tag_order_sort_combines_with_filters_before_pagination():
    items = [
        {
            "model_name": name,
            "file_name": name,
            "file_path": f"/models/{name}.safetensors",
            "folder": "root",
            "tags": tags,
        }
        for name, tags in [
            ("Untagged", ["keep"]),
            ("Good 10", ["keep", "good"]),
            ("Excellent", ["keep", "excellent"]),
            ("Good 2", ["keep", "good"]),
            ("Filtered", ["excellent"]),
        ]
    ]
    settings = StubSettings({"tag_sort_order": "excellent, good"})
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        filter_set=ModelFilterSet(settings),
        settings_provider=settings,
    )

    first_page = await service.get_paginated_data(
        page=1,
        page_size=2,
        sort_by="tag_order:asc",
        tags={"keep": "include"},
    )
    second_page = await service.get_paginated_data(
        page=2,
        page_size=2,
        sort_by="tag_order:asc",
        tags={"keep": "include"},
    )

    assert [item["model_name"] for item in first_page["items"]] == [
        "Excellent",
        "Good 2",
    ]
    assert [item["model_name"] for item in second_page["items"]] == [
        "Good 10",
        "Untagged",
    ]
    assert first_page["total"] == 4


@pytest.mark.asyncio
async def test_grouped_tag_order_sort_uses_the_visible_representative():
    items = [
        {
            "model_name": "Model A",
            "file_name": "a-v1",
            "file_path": "/models/a-v1.safetensors",
            "folder": "root",
            "tags": ["excellent"],
            "civitai": {"modelId": 1, "id": 100},
        },
        {
            "model_name": "Model A",
            "file_name": "a-v2",
            "file_path": "/models/a-v2.safetensors",
            "folder": "root",
            "tags": ["untested"],
            "civitai": {"modelId": 1, "id": 200},
        },
        {
            "model_name": "Model B",
            "file_name": "b-v2",
            "file_path": "/models/b-v2.safetensors",
            "folder": "root",
            "tags": ["good"],
            "civitai": {"modelId": 2, "id": 200},
        },
    ]
    settings = StubSettings(
        {"tag_sort_order": "excellent, good, untested", "version_grouping": "any"}
    )
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        settings_provider=settings,
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=10,
        sort_by="tag_order:asc",
        group_by_model=True,
    )

    assert [item["file_name"] for item in response["items"]] == ["b-v2", "a-v2"]


@pytest.mark.asyncio
async def test_get_paginated_data_paths_only_returns_all_filtered_paths():
    items = [
        {"model_name": name, "file_path": path}
        for name, path in [
            ("Alpha", "/models/alpha.safetensors"),
            ("Beta", "/models/beta.safetensors"),
            ("Gamma", "/models/gamma.safetensors"),
        ]
    ]
    service = DummyService(
        model_type="stub",
        scanner=object(),
        metadata_class=BaseModelMetadata,
        cache_repository=StubRepository(items),
        filter_set=PassThroughFilterSet(),
        search_strategy=NoSearchStrategy(),
        settings_provider=StubSettings({}),
    )

    response = await service.get_paginated_data(
        page=1,
        page_size=1,
        sort_by="name:asc",
        paths_only=True,
    )

    assert response["paths"] == [item["file_path"] for item in items]
    assert response["total"] == len(items)
    assert response["items"] == []
