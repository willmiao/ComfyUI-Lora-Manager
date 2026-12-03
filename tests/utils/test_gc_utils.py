from __future__ import annotations

import asyncio
import logging
import sys
from types import SimpleNamespace
from typing import Any

import pytest

from py.utils import gc_utils
from py.utils.gc_utils import (
    freeze_long_lived_objects,
    schedule_refreeze,
    schedule_refreeze_after_rebuild,
)


@pytest.fixture(autouse=True)
def reset_pending_refreeze(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("LORA_MANAGER_STANDALONE", "1")
    monkeypatch.setattr(gc_utils, "_pending_refreeze", None)
    monkeypatch.setattr(gc_utils, "_execution_cache", None)


def test_freeze_disabled_in_comfyui_plugin_mode(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("LORA_MANAGER_STANDALONE")
    calls: list[str] = []
    monkeypatch.setattr("gc.collect", lambda: calls.append("collect") or 0)
    monkeypatch.setattr("gc.freeze", lambda: calls.append("freeze"))

    assert freeze_long_lived_objects("test") is False

    assert calls == []


def test_schedule_refreeze_disabled_in_comfyui_plugin_mode(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("LORA_MANAGER_STANDALONE")

    schedule_refreeze("test", delay=0)

    assert gc_utils._pending_refreeze is None


def test_freeze_collects_then_freezes(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []
    monkeypatch.setattr("gc.collect", lambda: calls.append("collect") or 0)
    monkeypatch.setattr("gc.freeze", lambda: calls.append("freeze"))

    assert freeze_long_lived_objects("test") is True

    assert calls == ["collect", "freeze"]


def test_freeze_logs_collected_count(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr("gc.collect", lambda: 42)
    monkeypatch.setattr("gc.freeze", lambda: None)

    with caplog.at_level(logging.DEBUG, logger="py.utils.gc_utils"):
        freeze_long_lived_objects("cache initialization")

    assert "cache initialization" in caplog.text
    assert "42" in caplog.text


def test_freeze_swallows_failures(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def boom() -> int:
        raise RuntimeError("gc unavailable")

    monkeypatch.setattr("gc.collect", boom)

    with caplog.at_level(logging.WARNING, logger="py.utils.gc_utils"):
        freeze_long_lived_objects("cache initialization")

    assert "failed to freeze" in caplog.text


def test_freeze_skipped_while_prompt_running(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []
    monkeypatch.setattr("gc.collect", lambda: calls.append("collect") or 0)
    monkeypatch.setattr("gc.freeze", lambda: calls.append("freeze"))
    monkeypatch.setattr(gc_utils, "_comfyui_queue_is_idle", lambda: False)

    assert freeze_long_lived_objects("test") is False

    assert calls == []


def test_freeze_skipped_while_models_loaded(monkeypatch: pytest.MonkeyPatch) -> None:
    """A resident model graph must never enter the permanent generation.

    ComfyUI keeps models loaded between prompts, so freezing then would pin
    their cyclic torch/ModelPatcher graph and its CUDA buffers for good
    (issue #1242).
    """
    calls: list[str] = []
    monkeypatch.setattr("gc.collect", lambda: calls.append("collect") or 0)
    monkeypatch.setattr("gc.freeze", lambda: calls.append("freeze"))
    monkeypatch.setattr(gc_utils, "_comfyui_queue_is_idle", lambda: True)
    monkeypatch.setattr(gc_utils, "_models_loaded", lambda: True)

    assert freeze_long_lived_objects("test") is False

    assert calls == []


def _install_model_management(monkeypatch: pytest.MonkeyPatch, loaded: Any) -> None:
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    monkeypatch.setitem(
        sys.modules,
        "comfy.model_management",
        SimpleNamespace(current_loaded_models=loaded),
    )


def test_models_loaded_detects_live_entry(monkeypatch: pytest.MonkeyPatch) -> None:
    _install_model_management(monkeypatch, [SimpleNamespace(model=object())])

    assert gc_utils._models_loaded() is True


def test_models_loaded_ignores_dead_entry(monkeypatch: pytest.MonkeyPatch) -> None:
    """A ``LoadedModel`` whose weakref target died holds no VRAM."""
    _install_model_management(monkeypatch, [SimpleNamespace(model=None)])

    assert gc_utils._models_loaded() is False


def test_models_loaded_without_model_manager(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    monkeypatch.setitem(sys.modules, "comfy.model_management", None)

    assert gc_utils._models_loaded() is False


def test_models_loaded_treats_unreadable_state_as_loaded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _UnreadableList(list):
        def __iter__(self):  # noqa: D105 - test double
            raise RuntimeError("mutated concurrently")

    _install_model_management(monkeypatch, _UnreadableList())

    assert gc_utils._models_loaded() is True


class _FakeNodeCache:
    """Minimal stand-in for ComfyUI's ``CacheSet.outputs``."""

    def __init__(self, node_ids: list[str]) -> None:
        self._node_ids = node_ids

    def all_node_ids(self) -> list[str]:
        return list(self._node_ids)


class _FakeCaches:
    def __init__(self, node_ids: list[str], object_ids: list[str] | None = None) -> None:
        self.outputs = _FakeNodeCache(node_ids)
        self.objects = _FakeNodeCache(object_ids or [])


def test_node_cache_populated_checks_node_objects() -> None:
    caches = _FakeCaches([], object_ids=["5"])
    gc_utils.note_execution_cache(caches)

    assert gc_utils._execution_cache_populated() is True


def test_node_cache_populated_detects_cached_outputs() -> None:
    caches = _FakeCaches(["3"])
    gc_utils.note_execution_cache(caches)

    assert gc_utils._execution_cache_populated() is True

    gc_utils.note_execution_cache(_FakeCaches([]))

    assert gc_utils._execution_cache_populated() is False


def test_node_cache_populated_ignores_collected_cache() -> None:
    caches = _FakeCaches(["3"])
    gc_utils.note_execution_cache(caches)
    assert gc_utils._execution_cache_populated() is True

    del caches

    assert gc_utils._execution_cache_populated() is False


def test_node_cache_populated_treats_errors_as_populated() -> None:
    class _BrokenNodeCache:
        def all_node_ids(self):
            raise RuntimeError("cache busy")

    class _BrokenCaches:
        def __init__(self) -> None:
            self.outputs = _BrokenNodeCache()

    caches = _BrokenCaches()
    gc_utils.note_execution_cache(caches)

    assert gc_utils._execution_cache_populated() is True


def test_note_execution_cache_forgets_unweakrefable_value() -> None:
    caches = _FakeCaches(["3"])
    gc_utils.note_execution_cache(caches)
    assert gc_utils._execution_cache_populated() is True

    gc_utils.note_execution_cache("not a cache")

    assert gc_utils._execution_cache_populated() is False


def test_freeze_skipped_while_node_cache_populated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A cached MODEL keeps its patcher and VBARs alive, so freezing is wrong.

    ComfyUI can unload the weights from VRAM while the node cache still holds
    the MODEL output, which is exactly the state in issue #1242's second
    census.
    """
    calls: list[str] = []
    monkeypatch.setattr("gc.collect", lambda: calls.append("collect") or 0)
    monkeypatch.setattr("gc.freeze", lambda: calls.append("freeze"))
    monkeypatch.setattr(gc_utils, "_comfyui_queue_is_idle", lambda: True)
    monkeypatch.setattr(gc_utils, "_models_loaded", lambda: False)
    caches = _FakeCaches(["7"])
    gc_utils.note_execution_cache(caches)

    assert freeze_long_lived_objects("metadata sync") is False

    assert calls == []


def test_unfreeze_at_exit_disabled_in_comfyui_plugin_mode(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("LORA_MANAGER_STANDALONE")
    calls: list[str] = []
    monkeypatch.setattr("gc.unfreeze", lambda: calls.append("unfreeze"))

    gc_utils._unfreeze_at_exit()

    assert calls == []


def test_unfreeze_at_exit_releases_permanent_generation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []
    monkeypatch.setattr("gc.get_freeze_count", lambda: 12)
    monkeypatch.setattr("gc.unfreeze", lambda: calls.append("unfreeze"))

    gc_utils._unfreeze_at_exit()

    assert calls == ["unfreeze"]


def test_unfreeze_at_exit_is_noop_without_frozen_objects(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []
    monkeypatch.setattr("gc.get_freeze_count", lambda: 0)
    monkeypatch.setattr("gc.unfreeze", lambda: calls.append("unfreeze"))

    gc_utils._unfreeze_at_exit()

    assert calls == []


def test_schedule_refreeze_is_noop_without_running_loop() -> None:
    schedule_refreeze_after_rebuild("test", delay=0.01)

    assert gc_utils._pending_refreeze is None


async def test_schedule_refreeze_fires_after_delay(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fired: list[str] = []
    monkeypatch.setattr(
        gc_utils, "freeze_long_lived_objects", lambda reason: fired.append(reason)
    )

    schedule_refreeze_after_rebuild("rebuild", delay=0.01)
    assert fired == []

    await asyncio.sleep(0.1)

    assert fired == ["rebuild"]


async def test_schedule_refreeze_debounces(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fired: list[str] = []
    monkeypatch.setattr(
        gc_utils, "freeze_long_lived_objects", lambda reason: fired.append(reason)
    )

    schedule_refreeze_after_rebuild("first", delay=0.05)
    schedule_refreeze_after_rebuild("second", delay=0.05)
    await asyncio.sleep(0.2)

    assert fired == ["second"]


async def test_schedule_refreeze_waits_for_idle_queue(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fired: list[str] = []
    monkeypatch.setattr(
        gc_utils, "freeze_long_lived_objects", lambda reason: fired.append(reason)
    )
    idle = {"value": False}
    monkeypatch.setattr(
        gc_utils, "_comfyui_queue_is_idle", lambda: idle["value"]
    )

    schedule_refreeze("download", delay=0.02)
    await asyncio.sleep(0.07)
    assert fired == []

    idle["value"] = True
    await asyncio.sleep(0.1)

    assert fired == ["download"]


async def test_schedule_refreeze_gives_up_after_max_retries(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    fired: list[str] = []
    monkeypatch.setattr(
        gc_utils, "freeze_long_lived_objects", lambda reason: fired.append(reason)
    )
    monkeypatch.setattr(gc_utils, "_comfyui_queue_is_idle", lambda: False)

    with caplog.at_level(logging.DEBUG, logger="py.utils.gc_utils"):
        schedule_refreeze("download", delay=0.01, _retries_left=2)
        await asyncio.sleep(0.2)

    assert fired == []
    assert "skipped GC re-freeze" in caplog.text


async def test_schedule_refreeze_waits_for_models_to_unload(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A loaded model defers the re-freeze even when the queue is idle."""
    fired: list[str] = []
    monkeypatch.setattr(
        gc_utils, "freeze_long_lived_objects", lambda reason: fired.append(reason)
    )
    monkeypatch.setattr(gc_utils, "_comfyui_queue_is_idle", lambda: True)
    loaded = {"value": True}
    monkeypatch.setattr(gc_utils, "_models_loaded", lambda: loaded["value"])

    schedule_refreeze("metadata sync", delay=0.02)
    await asyncio.sleep(0.07)
    assert fired == []

    loaded["value"] = False
    await asyncio.sleep(0.1)

    assert fired == ["metadata sync"]
