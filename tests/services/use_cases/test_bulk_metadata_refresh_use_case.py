"""Tests for BulkMetadataRefreshUseCase."""

from __future__ import annotations

import asyncio

import pytest
from types import SimpleNamespace
from typing import Any, Dict
from unittest.mock import AsyncMock, MagicMock, patch

from py.services.use_cases.bulk_metadata_refresh_use_case import (
    BulkMetadataRefreshUseCase,
    MetadataRefreshProgressReporter,
)
from py.utils import metadata_manager


class MockProgressReporter:
    """Mock progress reporter for testing."""

    def __init__(self):
        self.progress_calls = []

    async def on_progress(self, payload: Dict[str, Any]) -> None:
        self.progress_calls.append(payload)


@pytest.fixture
def mock_service():
    """Create a mock service with scanner."""
    scanner = MagicMock()
    scanner.get_cached_data = AsyncMock()
    scanner.reset_cancellation = MagicMock()
    scanner.is_cancelled = MagicMock(return_value=False)
    scanner.update_single_model_cache = AsyncMock(return_value=True)
    scanner.sync_cache_from_metadata = AsyncMock(return_value=True)
    scanner._sync_download_history = AsyncMock()
    scanner.calculate_hash_for_model = AsyncMock(return_value="calculated_hash_123")

    service = MagicMock()
    service.scanner = scanner
    service.model_type = "checkpoint"

    return service


@pytest.fixture
def mock_metadata_sync():
    """Create a mock metadata sync service."""
    sync = MagicMock()
    sync.fetch_and_update_model = AsyncMock(return_value=(True, None))
    sync.prefetch_civitai_versions = AsyncMock(return_value={})
    return sync


@pytest.fixture
def mock_settings():
    """Create mock settings service."""
    settings = MagicMock()
    settings.get = MagicMock(return_value=False)
    return settings


@pytest.fixture
def use_case(mock_service, mock_metadata_sync, mock_settings):
    """Create a BulkMetadataRefreshUseCase instance."""
    return BulkMetadataRefreshUseCase(
        service=mock_service,
        metadata_sync=mock_metadata_sync,
        settings_service=mock_settings,
    )


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_pending_hash_calculated_on_demand(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """Test that models with pending hash status get their hash calculated on demand."""
    mock_hydrate.return_value = None
    
    # Setup cache with a model that has pending hash
    pending_model = {
        "file_path": "/extra_ckpt/model.safetensors",
        "sha256": "",  # Empty hash
        "hash_status": "pending",
        "model_name": "Test Model",
        "folder": "extra_ckpt",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[pending_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    # Execute
    result = await use_case.execute()

    # Verify hash was calculated
    mock_service.scanner.calculate_hash_for_model.assert_called_once_with(
        "/extra_ckpt/model.safetensors"
    )

    # Hydration and hashing run on a queue copy, not the live cache entry.
    assert pending_model["sha256"] == ""
    assert pending_model["hash_status"] == "pending"

    mock_metadata_sync.fetch_and_update_model.assert_called_once()
    call_args = mock_metadata_sync.fetch_and_update_model.call_args[1]
    assert call_args["sha256"] == "calculated_hash_123"
    assert call_args["model_data"]["sha256"] == "calculated_hash_123"
    assert call_args["model_data"]["hash_status"] == "completed"

    assert result["success"] is True


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_skip_model_when_hash_calculation_fails(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """Test that models are skipped when hash calculation fails."""
    mock_hydrate.return_value = None
    
    # Setup model with pending hash
    pending_model = {
        "file_path": "/extra_ckpt/model.safetensors",
        "sha256": "",
        "hash_status": "pending",
        "model_name": "Test Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    # Make hash calculation fail
    mock_service.scanner.calculate_hash_for_model.return_value = None

    cache = SimpleNamespace(raw_data=[pending_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    # Execute
    result = await use_case.execute()

    # Verify hash was attempted
    mock_service.scanner.calculate_hash_for_model.assert_called_once()

    # Verify metadata sync was NOT called (model skipped)
    mock_metadata_sync.fetch_and_update_model.assert_not_called()

    # Verify result shows processed but no success
    assert result["success"] is True
    assert result["processed"] == 1
    assert result["updated"] == 0


@pytest.mark.asyncio
async def test_skip_model_when_scanner_does_not_support_lazy_hash(
    use_case, mock_service, mock_metadata_sync
):
    """Test that models are skipped when scanner doesn't support lazy hash calculation."""
    # Setup model with pending hash
    pending_model = {
        "file_path": "/models/model.safetensors",
        "sha256": "",
        "hash_status": "pending",
        "model_name": "Test Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    # Remove calculate_hash_for_model method (simulating LoRA scanner)
    del mock_service.scanner.calculate_hash_for_model

    cache = SimpleNamespace(raw_data=[pending_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    # Execute
    result = await use_case.execute()

    # Verify metadata sync was NOT called
    mock_metadata_sync.fetch_and_update_model.assert_not_called()

    assert result["success"] is True
    assert result["processed"] == 1
    assert result["updated"] == 0


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_normal_model_with_existing_hash_not_affected(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """Test that models with existing hash work normally."""
    mock_hydrate.return_value = None
    
    # Setup model with existing hash
    existing_model = {
        "file_path": "/models/model.safetensors",
        "sha256": "existing_hash_abc",
        "hash_status": "completed",
        "model_name": "Test Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[existing_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    # Execute
    result = await use_case.execute()

    # Verify hash calculation was NOT called
    assert not mock_service.scanner.calculate_hash_for_model.called

    # Verify metadata sync was called with existing hash
    mock_metadata_sync.fetch_and_update_model.assert_called_once()
    call_args = mock_metadata_sync.fetch_and_update_model.call_args[1]
    assert call_args["sha256"] == "existing_hash_abc"

    assert result["success"] is True
    assert result["updated"] == 1


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_mixed_models_some_pending_some_existing(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """Test handling of mixed models: some with pending hash, some with existing hash."""
    mock_hydrate.return_value = None
    
    pending_model = {
        "file_path": "/extra_ckpt/pending_model.safetensors",
        "sha256": "",
        "hash_status": "pending",
        "model_name": "Pending Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    existing_model = {
        "file_path": "/models/existing_model.safetensors",
        "sha256": "existing_hash_xyz",
        "hash_status": "completed",
        "model_name": "Existing Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[pending_model, existing_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    # Execute
    result = await use_case.execute()

    # Verify hash was calculated only for pending model
    mock_service.scanner.calculate_hash_for_model.assert_called_once_with(
        "/extra_ckpt/pending_model.safetensors"
    )

    # Verify metadata sync was called for both
    assert mock_metadata_sync.fetch_and_update_model.call_count == 2

    assert result["success"] is True
    assert result["processed"] == 2


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_progress_callback_receives_updates(mock_hydrate, use_case, mock_service):
    """Test that progress callback receives correct updates."""
    mock_hydrate.return_value = None
    
    model = {
        "file_path": "/models/model.safetensors",
        "sha256": "hash123",
        "model_name": "Test Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    reporter = MockProgressReporter()

    # Execute
    await use_case.execute(progress_callback=reporter)

    # Verify progress was reported
    assert len(reporter.progress_calls) >= 2

    # Check started status
    started_calls = [c for c in reporter.progress_calls if c["status"] == "started"]
    assert len(started_calls) == 1

    # Check completed status
    completed_calls = [c for c in reporter.progress_calls if c["status"] == "completed"]
    assert len(completed_calls) == 1
    assert completed_calls[0]["processed"] == 1
    assert completed_calls[0]["success"] == 1


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_respects_skip_metadata_refresh_flag(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """Test that models with skip_metadata_refresh=True are skipped."""
    mock_hydrate.return_value = None
    
    skip_model = {
        "file_path": "/models/skip_model.safetensors",
        "sha256": "hash123",
        "model_name": "Skip Model",
        "skip_metadata_refresh": True,
        "civitai": {},
    }

    normal_model = {
        "file_path": "/models/normal_model.safetensors",
        "sha256": "hash456",
        "model_name": "Normal Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[skip_model, normal_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    # Execute
    result = await use_case.execute()

    # Verify only normal model was processed
    assert mock_metadata_sync.fetch_and_update_model.call_count == 1
    call_args = mock_metadata_sync.fetch_and_update_model.call_args[1]
    assert call_args["file_path"] == "/models/normal_model.safetensors"

    assert result["processed"] == 1


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_respects_skip_paths(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """Test that models in skip paths are excluded."""
    mock_hydrate.return_value = None
    
    # Setup settings to skip certain paths
    use_case._settings.get = MagicMock(side_effect=lambda key, default=None: {
        "enable_metadata_archive_db": False,
        "metadata_refresh_skip_paths": ["skip_folder"],
    }.get(key, default))

    skip_path_model = {
        "file_path": "/models/skip_folder/model.safetensors",
        "sha256": "hash123",
        "model_name": "Skip Path Model",
        "folder": "skip_folder",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    normal_model = {
        "file_path": "/models/normal/model.safetensors",
        "sha256": "hash456",
        "model_name": "Normal Model",
        "folder": "normal",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[skip_path_model, normal_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    # Execute
    result = await use_case.execute()

    # Verify only normal model was processed
    assert mock_metadata_sync.fetch_and_update_model.call_count == 1
    call_args = mock_metadata_sync.fetch_and_update_model.call_args[1]
    assert "normal" in call_args["file_path"]

    assert result["processed"] == 1


@pytest.mark.asyncio
async def test_model_without_hash_skipped(use_case, mock_service, mock_metadata_sync):
    """Test that models without hash (and not pending) are skipped."""
    no_hash_model = {
        "file_path": "/models/no_hash_model.safetensors",
        "sha256": "",  # Empty but NOT pending
        "hash_status": "completed",  # Not pending
        "model_name": "No Hash Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[no_hash_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    # Execute
    result = await use_case.execute()

    # Verify metadata sync was NOT called
    mock_metadata_sync.fetch_and_update_model.assert_not_called()

    assert result["processed"] == 1
    assert result["updated"] == 0


def _offline_scanner_mock(scanner):
    """Point the scanner mock at one offline and one online root."""
    scanner.describe_model_roots = MagicMock(
        return_value=[
            {"path": "/mnt/offline_loras", "label": "offline_loras", "reachable": False, "available": False, "models": 1},
            {"path": "/models", "label": "models", "reachable": True, "available": True, "models": 1},
        ]
    )


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_fetch_skips_models_on_offline_root(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """Models under an unreachable root are excluded from the fetch queue."""
    mock_hydrate.return_value = None
    _offline_scanner_mock(mock_service.scanner)

    offline_model = {
        "file_path": "/mnt/offline_loras/model.safetensors",
        "sha256": "hash_offline",
        "model_name": "Offline Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }
    online_model = {
        "file_path": "/models/model.safetensors",
        "sha256": "hash_online",
        "model_name": "Online Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[offline_model, online_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    reporter = MockProgressReporter()
    result = await use_case.execute(progress_callback=reporter)

    # Only the online model is fetched
    mock_metadata_sync.fetch_and_update_model.assert_called_once()
    call_args = mock_metadata_sync.fetch_and_update_model.call_args[1]
    assert call_args["file_path"] == "/models/model.safetensors"

    assert result["success"] is True
    assert result["processed"] == 1
    assert result["offline_skipped"] == 1
    # The offline model still counts as excluded from the queue
    assert result["skipped_count"] == 1

    completed_calls = [c for c in reporter.progress_calls if c["status"] == "completed"]
    assert completed_calls[0]["offline_skipped"] == 1
    assert completed_calls[0]["offline_roots"] == [
        {"path": "/mnt/offline_loras", "label": "offline_loras"}
    ]


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_fetch_offline_filter_only_catches_offline_prefix(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """A sibling path that merely shares a prefix string is not excluded."""
    mock_hydrate.return_value = None
    _offline_scanner_mock(mock_service.scanner)

    # "/mnt/offline_loras_backup/..." must NOT match the "/mnt/offline_loras/" prefix
    sibling_model = {
        "file_path": "/mnt/offline_loras_backup/model.safetensors",
        "sha256": "hash_sibling",
        "model_name": "Sibling Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[sibling_model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    result = await use_case.execute()

    mock_metadata_sync.fetch_and_update_model.assert_called_once()
    assert result["offline_skipped"] == 0


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_fetch_proceeds_unfiltered_without_root_description(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """Scanners without describe_model_roots keep the previous behaviour."""
    mock_hydrate.return_value = None
    del mock_service.scanner.describe_model_roots

    model = {
        "file_path": "/mnt/offline_loras/model.safetensors",
        "sha256": "hash123",
        "model_name": "Test Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    result = await use_case.execute()

    mock_metadata_sync.fetch_and_update_model.assert_called_once()
    assert result["offline_skipped"] == 0


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_fetch_proceeds_unfiltered_when_root_description_fails(mock_hydrate, use_case, mock_service, mock_metadata_sync):
    """A failing describe_model_roots must not break the fetch."""
    mock_hydrate.return_value = None
    mock_service.scanner.describe_model_roots = MagicMock(side_effect=RuntimeError("boom"))

    model = {
        "file_path": "/models/model.safetensors",
        "sha256": "hash123",
        "model_name": "Test Model",
        "civitai": {},
        "from_civitai": False,
        "civitai_deleted": False,
    }

    cache = SimpleNamespace(raw_data=[model], resort=AsyncMock())
    mock_service.scanner.get_cached_data.return_value = cache

    result = await use_case.execute()

    mock_metadata_sync.fetch_and_update_model.assert_called_once()
    assert result["success"] is True
    assert result["offline_skipped"] == 0


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_prefetch_filters_hashes_and_deep_copies_shared_versions(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    mock_hydrate.return_value = None
    use_case._settings.get = MagicMock(side_effect=lambda key, default=None: {
        "bulk_refresh_batch_prefetch": True,
        "bulk_refresh_concurrency": 1,
    }.get(key, default))
    sha = "a" * 64
    missing_sha = "d" * 64
    models = [
        {
            "file_path": f"/models/{index}.safetensors",
            "sha256": hash_value,
            "model_name": f"Model {index}",
            "civitai": {},
        }
        for index, hash_value in enumerate((sha, sha, "not-a-sha256", missing_sha))
    ]
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=models, resort=AsyncMock()
    )
    mock_metadata_sync.prefetch_civitai_versions.return_value = (
        {sha: {"model": {"name": "Remote"}, "files": []}},
        {sha},
        True,
    )
    received = []
    received_names = []

    async def fetch(**kwargs):
        received.append(kwargs)
        prefetched = kwargs["prefetched_metadata"]
        received_names.append(prefetched["model"]["name"] if prefetched else None)
        if prefetched is not None:
            prefetched["model"]["name"] = "Mutated"
        return True, None

    mock_metadata_sync.fetch_and_update_model.side_effect = fetch

    result = await use_case.execute()

    assert result["success"] is True
    mock_metadata_sync.prefetch_civitai_versions.assert_awaited_once_with(
        [sha, sha, missing_sha]
    )
    assert received[0]["prefetched_metadata"] is not received[1]["prefetched_metadata"]
    assert received_names == ["Remote", "Remote", None, None]
    assert received[2]["prefetched_metadata"] is None
    # The batch confirmed the fourth hash is not on CivitAI: the per-model
    # by-hash request is skipped for it.
    assert received[3]["known_civitai_miss"] is True
    assert received[0]["known_civitai_miss"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize("known", [True, False])
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_prefetch_asks_for_the_original_hash_of_converted_models(
    mock_hydrate, use_case, mock_service, mock_metadata_sync, known
):
    mock_hydrate.return_value = None
    use_case._settings.get = MagicMock(side_effect=lambda key, default=None: {
        "bulk_refresh_batch_prefetch": True,
    }.get(key, default))
    source = "a" * 64
    model = {
        "file_path": "/models/up.safetensors",
        "sha256": "b" * 64,
        "source_sha256": source,
        "model_name": "Upscaler",
        "civitai": {},
    }
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=[model], resort=AsyncMock()
    )
    remote = {"model": {"name": "Remote"}, "files": []}
    mock_metadata_sync.prefetch_civitai_versions.return_value = (
        ({source: remote}, {source}, True) if known else ({}, set(), True)
    )

    await use_case.execute()

    mock_metadata_sync.prefetch_civitai_versions.assert_awaited_once_with([source])
    kwargs = mock_metadata_sync.fetch_and_update_model.await_args.kwargs
    assert kwargs["prefetched_metadata"] == (remote if known else None)
    assert kwargs["known_civitai_miss"] is not known


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_cache_update_uses_targeted_sync_and_single_row_history(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    async def hydrate(payload):
        payload["model_name"] = "Hydrated"

    mock_hydrate.side_effect = hydrate
    use_case._settings.get = MagicMock(side_effect=lambda key, default=None: {
        "bulk_refresh_batch_prefetch": False,
        "bulk_refresh_concurrency": 1,
    }.get(key, default))
    cached_model = {
        "file_path": "/models/model.safetensors",
        "sha256": "b" * 64,
        "model_name": "Cached",
        "civitai": {},
    }
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=[cached_model], resort=AsyncMock()
    )

    async def fetch(**kwargs):
        metadata = dict(kwargs["model_data"])
        metadata["civitai"] = {"id": 123, "modelId": 456}
        await kwargs["update_cache_func"](
            kwargs["file_path"], kwargs["file_path"], metadata
        )
        return True, None

    mock_metadata_sync.fetch_and_update_model.side_effect = fetch

    result = await use_case.execute()

    assert result["success"] is True
    assert cached_model["model_name"] == "Cached"
    mock_service.scanner.sync_cache_from_metadata.assert_awaited_once()
    mock_service.scanner.update_single_model_cache.assert_not_awaited()
    history_call = mock_service.scanner._sync_download_history.await_args
    assert history_call.args[0][0]["civitai"]["id"] == 123
    assert history_call.kwargs == {"source": "scan"}


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_concurrency_is_bounded_and_progress_is_monotonic(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    mock_hydrate.return_value = None
    use_case._settings.get = MagicMock(side_effect=lambda key, default=None: {
        "bulk_refresh_batch_prefetch": False,
        "bulk_refresh_concurrency": 4,
    }.get(key, default))
    models = [
        {
            "file_path": f"/models/{index}.safetensors",
            "sha256": f"{index:064x}",
            "model_name": f"Model {index}",
            "civitai": {},
        }
        for index in range(8)
    ]
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=models, resort=AsyncMock()
    )
    active = 0
    max_active = 0
    cache_active = 0
    max_cache_active = 0

    async def sync_cache(*args):
        nonlocal cache_active, max_cache_active
        cache_active += 1
        max_cache_active = max(max_cache_active, cache_active)
        await asyncio.sleep(0.001)
        cache_active -= 1
        return True

    mock_service.scanner.sync_cache_from_metadata.side_effect = sync_cache

    async def fetch(**kwargs):
        nonlocal active, max_active
        active += 1
        max_active = max(max_active, active)
        await asyncio.sleep(0.01)
        await kwargs["update_cache_func"](
            kwargs["file_path"], kwargs["file_path"], kwargs["model_data"]
        )
        active -= 1
        return True, None

    mock_metadata_sync.fetch_and_update_model.side_effect = fetch

    class DelayedReporter:
        def __init__(self):
            self.calls = []

        async def on_progress(self, payload):
            if payload["status"] == "processing":
                await asyncio.sleep(0.001)
            self.calls.append(payload)

    reporter = DelayedReporter()
    result = await use_case.execute(progress_callback=reporter)

    assert result["processed"] == 8
    assert max_active == 4
    assert max_cache_active == 1
    handled = [
        payload["handled"]
        for payload in reporter.calls
        if payload["status"] == "processing"
    ]
    assert handled == sorted(handled)
    assert handled[-1] == 8


@pytest.mark.asyncio
async def test_cancelled_refresh_does_not_start_prefetch(
    use_case, mock_service, mock_metadata_sync
):
    use_case._settings.get = MagicMock(side_effect=lambda key, default=None: {
        "bulk_refresh_batch_prefetch": True,
    }.get(key, default))
    mock_service.scanner.is_cancelled.return_value = True
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=[{
            "file_path": "/models/model.safetensors",
            "sha256": "c" * 64,
            "model_name": "Model",
            "civitai": {},
        }],
        resort=AsyncMock(),
    )

    result = await use_case.execute()

    assert result["success"] is False
    assert result["message"] == "Operation cancelled"
    mock_metadata_sync.prefetch_civitai_versions.assert_not_awaited()
    mock_metadata_sync.fetch_and_update_model.assert_not_awaited()


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_consecutive_rate_limits_abort_refresh(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    mock_hydrate.return_value = None
    use_case._settings.get = MagicMock(side_effect=lambda key, default=None: {
        "bulk_refresh_batch_prefetch": False,
        "bulk_refresh_concurrency": 1,
    }.get(key, default))
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=[
            {
                "file_path": f"/models/{index}.safetensors",
                "sha256": f"{index:064x}",
                "model_name": f"Model {index}",
                "civitai": {},
            }
            for index in range(5)
        ],
        resort=AsyncMock(),
    )
    mock_metadata_sync.fetch_and_update_model.return_value = (False, "Rate limited")

    result = await use_case.execute()

    assert result["success"] is False
    assert result["processed"] == 3
    assert result["failure_count"] == 3
    assert "2 models skipped" in result["message"]


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_cache_update_failure_is_isolated_to_current_model(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    mock_hydrate.return_value = None
    use_case._settings.get = MagicMock(side_effect=lambda key, default=None: {
        "bulk_refresh_batch_prefetch": False,
        "bulk_refresh_concurrency": 1,
    }.get(key, default))
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=[
            {
                "file_path": f"/models/{index}.safetensors",
                "sha256": f"{index:064x}",
                "model_name": f"Model {index}",
                "civitai": {},
            }
            for index in range(2)
        ],
        resort=AsyncMock(),
    )
    mock_service.scanner.sync_cache_from_metadata.side_effect = [
        True, RuntimeError("SQLite unavailable")
    ]

    async def fetch(**kwargs):
        await kwargs["update_cache_func"](
            kwargs["file_path"], kwargs["file_path"], kwargs["model_data"]
        )
        return True, None

    mock_metadata_sync.fetch_and_update_model.side_effect = fetch

    result = await use_case.execute()

    assert result["processed"] == 2
    assert result["updated"] == 1
    assert result["failure_count"] == 1
    assert mock_service.scanner.sync_cache_from_metadata.await_count == 2


def _models(count: int) -> list[dict[str, Any]]:
    return [
        {
            "file_path": f"/models/{index}.safetensors",
            "sha256": f"{index:064x}",
            "model_name": f"Model {index}",
            "civitai": {},
        }
        for index in range(count)
    ]


def _single_worker_settings(use_case) -> None:
    use_case._settings.get = MagicMock(
        side_effect=lambda key, default=None: {
            "bulk_refresh_batch_prefetch": False,
            "bulk_refresh_concurrency": 1,
        }.get(key, default)
    )


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_provider_cooldown_defers_models_without_failing(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    """A CivArchive cooldown must not fail models or abort the refresh."""
    mock_hydrate.return_value = None
    _single_worker_settings(use_case)
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=_models(4), resort=AsyncMock()
    )
    mock_metadata_sync.fetch_and_update_model.return_value = (
        False,
        "Provider cooling down: civarchive_api",
    )

    result = await use_case.execute()

    assert result["success"] is True
    assert result["processed"] == 4
    assert result["failure_count"] == 0
    assert result["deferred_count"] == 4
    assert result["skipped_count"] == 4
    assert result["not_processed"] == 0


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_civarchive_rate_limit_does_not_abort(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    """Only a CivitAI throttle aborts; a CivArchive one defers the misses."""
    mock_hydrate.return_value = None
    _single_worker_settings(use_case)
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=_models(5), resort=AsyncMock()
    )
    mock_metadata_sync.fetch_and_update_model.return_value = (
        False,
        "Error fetching metadata: Rate limited by civarchive_api (file=x, sha256=y)",
    )

    result = await use_case.execute()

    assert result["success"] is True
    assert result["processed"] == 5
    assert result["failure_count"] == 0
    assert result["deferred_count"] == 5
    assert result["not_processed"] == 0


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_civitai_rate_limit_aborts_and_reports_not_processed(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    mock_hydrate.return_value = None
    _single_worker_settings(use_case)
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=_models(5), resort=AsyncMock()
    )
    mock_metadata_sync.fetch_and_update_model.return_value = (
        False,
        "Error fetching metadata: Rate limited by civitai_api (file=x, sha256=y)",
    )

    result = await use_case.execute()

    assert result["success"] is False
    assert result["processed"] == 3
    assert result["failure_count"] == 3
    assert result["not_processed"] == 2
    assert result["deferred_count"] == 0
    assert "2 models skipped" in result["message"]


@pytest.mark.asyncio
@patch.object(metadata_manager.MetadataManager, "hydrate_model_data")
async def test_incomplete_prefetch_does_not_claim_misses(
    mock_hydrate, use_case, mock_service, mock_metadata_sync
):
    mock_hydrate.return_value = None
    use_case._settings.get = MagicMock(
        side_effect=lambda key, default=None: {
            "bulk_refresh_batch_prefetch": True,
            "bulk_refresh_concurrency": 1,
        }.get(key, default)
    )
    mock_service.scanner.get_cached_data.return_value = SimpleNamespace(
        raw_data=_models(1), resort=AsyncMock()
    )
    mock_metadata_sync.prefetch_civitai_versions.return_value = ({}, set(), False)
    received: list[dict[str, Any]] = []

    async def fetch(**kwargs):
        received.append(kwargs)
        return True, None

    mock_metadata_sync.fetch_and_update_model.side_effect = fetch

    result = await use_case.execute()

    assert result["success"] is True
    assert received[0]["known_civitai_miss"] is False
