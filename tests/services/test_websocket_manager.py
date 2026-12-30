from datetime import datetime, timedelta

import pytest

from py.services.websocket_manager import WebSocketManager


class DummyWebSocket:
    def __init__(self):
        self.messages = []
        self.closed = False

    async def send_json(self, data):
        if self.closed:
            raise RuntimeError("WebSocket closed")
        self.messages.append(data)


@pytest.fixture
def manager():
    return WebSocketManager()


async def test_broadcast_init_progress_replays_cached_payloads(manager):
    first_payload = {"pageType": "loras", "progress": 15}
    second_payload = {"scanner_type": "loras", "progress": 45}

    await manager.broadcast_init_progress(first_payload)
    await manager.broadcast_init_progress(second_payload)

    replay_socket = DummyWebSocket()
    await manager._send_cached_init_progress(replay_socket)

    assert replay_socket.messages == [
        {
            "pageType": "loras",
            "progress": 15,
            "stage": "processing",
            "details": "Processing...",
        },
        {
            "scanner_type": "loras",
            "progress": 45,
            "stage": "processing",
            "details": "Processing...",
        },
    ]


async def test_broadcast_init_progress_adds_defaults(manager):
    ws = DummyWebSocket()
    manager._init_websockets.add(ws)

    await manager.broadcast_init_progress({})

    assert ws.messages == [
        {
            "stage": "processing",
            "progress": 0,
            "details": "Processing...",
        }
    ]


async def test_broadcast_init_progress_caches_payload(manager):
    await manager.broadcast_init_progress({'pageType': 'loras', 'progress': 42})

    cached = manager._last_init_progress.get('page:loras')
    assert cached is not None
    assert cached['progress'] == 42
    assert cached['stage'] == 'processing'
    assert cached['details'] == 'Processing...'


async def test_send_cached_progress_to_new_client(manager):
    await manager.broadcast_init_progress({'pageType': 'loras', 'progress': 87})

    ws = DummyWebSocket()
    await manager._send_cached_init_progress(ws)

    assert ws.messages[-1]['progress'] == 87
    assert ws.messages[-1]['pageType'] == 'loras'


async def test_scan_started_is_broadcast_live_but_never_cached(manager):
    ws = DummyWebSocket()
    manager._init_websockets.add(ws)

    await manager.broadcast_init_progress({'stage': 'scan_started', 'progress': 0})

    assert ws.messages[-1]['stage'] == 'scan_started'
    assert manager.get_init_progress_snapshot() == {}

    late_ws = DummyWebSocket()
    await manager._send_cached_init_progress(late_ws)
    assert late_ws.messages == []

async def test_fetch_progress_cache_replays_active_and_recent_terminal_frames(manager):
    live = DummyWebSocket()
    manager._websockets.add(live)
    await manager.broadcast({
        'type': 'scan_progress',
        'status': 'started',
        'model_type': 'lora',
        'progress': 10,
    })
    await manager.broadcast({
        'type': 'example_images_progress',
        'status': 'completed',
        'processed': 4,
        'total': 4,
        'progress': 100,
    })
    await manager.broadcast({'status': 'error', 'error': 'unexpected metadata failure'})

    assert all('_replay' not in message for message in live.messages)

    replay = DummyWebSocket()
    await manager._send_cached_fetch_progress(replay)
    by_type = {message.get('type', 'metadata'): message for message in replay.messages}
    assert by_type['scan_progress']['_replay'] is True
    assert by_type['scan_progress']['progress'] == 10
    assert by_type['example_images_progress']['_replay'] is True
    assert by_type['metadata']['_replay'] is True
    assert by_type['metadata']['status'] == 'error'

    # A terminal snapshot expires from replay after the TTL; active snapshots stay available.
    manager._fetch_progress_cache['example_images']['updated_at'] -= manager.FETCH_PROGRESS_TERMINAL_TTL_SECONDS + 1
    manager._fetch_progress_cache['scan:lora']['updated_at'] -= 10_000
    replay_late = DummyWebSocket()
    await manager._send_cached_fetch_progress(replay_late)
    late_types = {message.get('type', 'metadata') for message in replay_late.messages}
    assert 'scan_progress' in late_types
    assert 'example_images_progress' not in late_types


async def test_fetch_progress_cache_records_without_connected_clients(manager):
    await manager.broadcast({
        'type': 'model_updates_progress',
        'status': 'processing',
        'task_id': 'updates-check-all',
        'model_type': 'lora',
        'processed': 2,
        'total': 5,
    })
    replay = DummyWebSocket()
    await manager._send_cached_fetch_progress(replay)
    assert len(replay.messages) == 1
    assert replay.messages[0]['task_id'] == 'updates-check-all'
    assert replay.messages[0]['_replay'] is True


async def test_broadcast_download_progress_tracks_state(manager):
    ws = DummyWebSocket()
    download_id = "abc"
    manager._download_websockets[download_id] = ws

    await manager.broadcast_download_progress(
        download_id,
        {
            "progress": 55,
            "bytes_downloaded": 512,
            "total_bytes": 1024,
            "bytes_per_second": 128.0,
        },
    )

    assert ws.messages == [
        {
            "progress": 55,
            "bytes_downloaded": 512,
            "total_bytes": 1024,
            "bytes_per_second": 128.0,
        }
    ]
    stored = manager.get_download_progress(download_id)
    assert stored["progress"] == 55
    assert stored["bytes_downloaded"] == 512
    assert stored["total_bytes"] == 1024
    assert stored["bytes_per_second"] == 128.0


async def test_broadcast_download_progress_to_multiple_updates(manager):
    ws = DummyWebSocket()
    download_id = "batch"
    manager._download_websockets[download_id] = ws

    await manager.broadcast_download_progress(download_id, {"progress": 10})
    await manager.broadcast_download_progress(download_id, {"progress": 75})

    assert ws.messages == [{"progress": 10}, {"progress": 75}]
    assert manager.get_download_progress(download_id)["progress"] == 75


async def test_broadcast_download_progress_missing_socket(manager):
    await manager.broadcast_download_progress("missing", {"progress": 30})
    # Progress should be stored even without a live websocket
    missing = manager.get_download_progress("missing")
    assert missing["progress"] == 30
    assert "bytes_downloaded" not in missing


async def test_auto_organize_progress_helpers(manager):
    payload = {"status": "processing", "progress": 10}
    await manager.broadcast_auto_organize_progress(payload)

    assert manager.get_auto_organize_progress() == payload
    assert manager.is_auto_organize_running() is True

    manager.cleanup_auto_organize_progress()
    assert manager.get_auto_organize_progress() is None
    assert manager.is_auto_organize_running() is False


async def test_broadcast_auto_organize_progress_notifies_all_clients(manager):
    ws_primary = DummyWebSocket()
    ws_secondary = DummyWebSocket()
    manager._websockets.update({ws_primary, ws_secondary})

    payload = {"status": "started", "progress": 5}
    await manager.broadcast_auto_organize_progress(payload)

    assert ws_primary.messages == [payload]
    assert ws_secondary.messages == [payload]


def test_cleanup_old_downloads(manager):
    now = datetime.now()
    manager._download_progress = {
        "recent": {"progress": 10, "timestamp": now},
        "stale": {"progress": 100, "timestamp": now - timedelta(hours=48)},
    }

    manager.cleanup_old_downloads(max_age_hours=24)

    assert "stale" not in manager._download_progress
    assert "recent" in manager._download_progress


def test_generate_download_id(manager):
    download_id = manager.generate_download_id()
    assert isinstance(download_id, str)
    assert download_id


# --- Recipe rematch progress channel ---


async def test_broadcast_recipe_rematch_progress_stores_and_broadcasts(manager, monkeypatch):
    payload = {"status": "started", "total": 3}
    broadcast_calls = []

    async def fake_broadcast(data):
        broadcast_calls.append(data)

    monkeypatch.setattr(manager, "broadcast", fake_broadcast)

    await manager.broadcast_recipe_rematch_progress(payload)

    assert broadcast_calls == [{"type": "recipe_rematch_progress", **payload}]
    assert manager.get_recipe_rematch_progress() == payload


async def test_get_recipe_rematch_progress_returns_stored(manager):
    assert manager.get_recipe_rematch_progress() is None

    payload = {"status": "processing", "current": 2, "total": 5}
    await manager.broadcast_recipe_rematch_progress(payload)

    assert manager.get_recipe_rematch_progress() == payload


@pytest.mark.parametrize(
    "status,should_clear",
    [
        ("started", False),
        ("processing", False),
        ("completed", True),
        ("cancelled", True),
        ("error", True),
    ],
)
async def test_cleanup_recipe_rematch_progress_only_on_terminal(manager, status, should_clear):
    await manager.broadcast_recipe_rematch_progress({"status": status})

    manager.cleanup_recipe_rematch_progress()

    if should_clear:
        assert manager.get_recipe_rematch_progress() is None
    else:
        assert manager.get_recipe_rematch_progress() == {"status": status}


async def test_is_recipe_rematch_running_false_without_progress(manager):
    assert manager.is_recipe_rematch_running() is False


@pytest.mark.parametrize(
    "status,expected",
    [
        ("started", True),
        ("processing", True),
        ("completed", False),
        ("cancelled", False),
        ("error", False),
    ],
)
async def test_is_recipe_rematch_running_by_status(manager, status, expected):
    await manager.broadcast_recipe_rematch_progress({"status": status})

    assert manager.is_recipe_rematch_running() is expected


async def test_rematch_progress_channel_updates_and_cleans_up(manager):
    # Rematch progress is stored and reported as running while processing.
    await manager.broadcast_recipe_rematch_progress({"status": "processing", "current": 1})
    assert manager.is_recipe_rematch_running() is True
    assert manager.get_recipe_rematch_progress() == {"status": "processing", "current": 1}

    # Finished states clear on cleanup.
    await manager.broadcast_recipe_rematch_progress({"status": "completed"})
    manager.cleanup_recipe_rematch_progress()
    assert manager.get_recipe_rematch_progress() is None
    assert manager.is_recipe_rematch_running() is False
