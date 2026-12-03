"""Helpers for keeping ComfyUI's periodic full GC cheap.

ComfyUI runs a full ``gc.collect()`` after every prompt, and the cost of that
collection scales with the number of GC-tracked objects in the process. LoRA
Manager keeps large long-lived caches in memory (one dict per model plus hash
indexes, recipe caches, the i18n trees), so on big libraries every post-prompt
collection walks hundreds of thousands of objects while holding the GIL,
freezing the whole server for seconds (issue #1147).

Freezing those objects once they are hydrated moves them into the permanent
generation, which the collector no longer scans. Incremental cache writes
(downloads, reconciles, metadata syncs) keep adding tracked objects after the
startup freeze, so they schedule a debounced re-freeze once the write burst
settles (issue #1161).

A freeze is only safe while the collector has nothing else left to reclaim.
ComfyUI's loaded models and a running prompt are built from reference cycles
(torch modules, ``ModelPatcher``, hooks), and a frozen cycle is never collected
again: once the node cache releases it, the weights and their CUDA buffers stay
mapped, which the next run reports as ``VRAM reservation failed`` (issue
#1242). Module namespaces participate in cycles too (a function's
``__globals__`` points back at the module dict), so freezing them makes
reference-counted native extensions such as nanobind report leaks at
interpreter shutdown that the final collection would otherwise have reclaimed
(issue #1236). Freezes are therefore gated on an idle prompt queue, on no
loaded models, and on an empty ComfyUI node cache: a cached ``MODEL`` keeps its
patcher and VBAR reservations alive even after ComfyUI unloads the weights from
VRAM, so "no models loaded" alone is not enough. The permanent generation is
released at exit so Python's finalization can still break the remaining
cycles.
"""

from __future__ import annotations

import atexit
import asyncio
import gc
import importlib
import logging
import os
import time
import weakref
from typing import Any, Optional

logger = logging.getLogger(__name__)

# Settle time before a post-rebuild re-freeze fires. Scanning and the tasks
# chained to it (persistence, enrichment, index builds) keep allocating
# short-lived objects right after a rebuild returns; freezing too early would
# move some of that transient garbage into the permanent generation, where it
# can never be collected.
_REFREEZE_DELAY_SECONDS = 10.0

# Upper bound on idle-guard reschedules. A server running prompts back-to-back
# for longer than this many settle delays simply skips the freeze; the next
# cache mutation schedules a fresh attempt.
_REFREEZE_MAX_RETRIES = 6

_pending_refreeze: Optional[asyncio.TimerHandle] = None


def _models_loaded() -> bool:
    """Return True when ComfyUI still has a model resident.

    A frozen model graph is never collected, so freezing while one is loaded
    pins its weights and CUDA buffers for the rest of the process (issue
    #1242). Standalone mode has no model manager, and state that cannot be
    inspected is reported as "nothing loaded" so a ComfyUI refactor cannot
    silently disable the freeze altogether.
    """
    if os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1":
        return False
    try:
        model_management = importlib.import_module("comfy.model_management")
    except Exception:
        return False

    loaded = getattr(model_management, "current_loaded_models", None)
    if not isinstance(loaded, (list, tuple)):
        return False
    try:
        # ``LoadedModel.model`` is a weakref: an entry whose patcher already
        # died holds no VRAM and must not block the freeze.
        return any(
            getattr(entry, "model", None) is not None for entry in loaded
        )
    except Exception:
        return True


_execution_cache: Optional[weakref.ref] = None


def note_execution_cache(caches: Any) -> None:
    """Remember the CacheSet of the prompt currently running.

    ComfyUI keeps every node output there, model loaders included, and a
    cached ``MODEL`` keeps its ``ModelPatcher`` and its VBAR reservations alive
    even after the weights are unloaded from VRAM. Freezing such a patcher
    makes it permanently uncollectable, so the node cache has to stay empty for
    a freeze to be safe (issue #1242).
    """
    global _execution_cache
    try:
        _execution_cache = weakref.ref(caches)
    except TypeError:
        # Not weak-referenceable: forget any stale handle rather than guessing.
        _execution_cache = None


def _execution_cache_populated() -> bool:
    """Return True when ComfyUI's node caches still hold anything.

    Both caches matter: ``outputs`` holds node return values (a cached
    ``MODEL`` keeps its patcher and VBAR reservations alive) and ``objects``
    holds the node instances, which often keep their own model references.
    Deliberately conservative, and the entries themselves cannot be inspected
    synchronously, so the freeze waits until the caches are cleared
    (``PromptExecutor.reset``) or replaced.
    """
    cache_ref = _execution_cache
    caches = cache_ref() if cache_ref is not None else None
    if caches is None:
        return False
    for attribute in ("outputs", "objects"):
        cache = getattr(caches, attribute, None)
        all_node_ids = getattr(cache, "all_node_ids", None)
        if not callable(all_node_ids):
            continue
        try:
            if all_node_ids():
                return True
        except Exception:
            return True
    return False


def _can_freeze_safely() -> bool:
    """Whether freezing now would leave the collector nothing left to reclaim."""
    return (
        _comfyui_queue_is_idle()
        and not _models_loaded()
        and not _execution_cache_populated()
    )


def freeze_long_lived_objects(reason: str) -> bool:
    """Move all currently tracked objects into the permanent generation.

    Returns ``False``, without touching the heap, when a prompt is running, a
    model is still resident, or ComfyUI's node cache still holds outputs:
    freezing those object graphs makes them permanently uncollectable (see the
    module docstring). Runs a full collection first so only reachable objects
    are frozen. Best-effort: failures are logged, never raised.
    """
    if not _can_freeze_safely():
        logger.debug(
            "LoRA Manager: skipped GC freeze after %s; prompt queue busy, "
            "models still loaded, or node cache not cleared",
            reason,
        )
        return False

    try:
        debug_logging = logger.isEnabledFor(logging.DEBUG)
        started = time.perf_counter()
        tracked_before = len(gc.get_objects()) if debug_logging else 0
        collected = gc.collect()
        # The collection above can take seconds on a big library; a prompt may
        # have started (or a model loaded) while it ran.
        if not _can_freeze_safely():
            logger.debug(
                "LoRA Manager: skipped GC freeze after %s; prompt queue busy, "
                "models still loaded, or node cache not cleared",
                reason,
            )
            return False
        gc.freeze()
        elapsed = time.perf_counter() - started
        if debug_logging:
            logger.debug(
                "LoRA Manager: froze GC-tracked objects after %s "
                "(%d unreachable collected in %.2fs; %d objects tracked before collect)",
                reason,
                collected,
                elapsed,
                tracked_before,
            )
        return True
    except Exception:  # pragma: no cover - defensive guard
        logger.warning(
            "LoRA Manager: failed to freeze GC-tracked objects after %s",
            reason,
            exc_info=True,
        )
        return False


def _unfreeze_at_exit() -> None:
    """Release the permanent generation before the interpreter finalizes.

    Extensions that check for leaked instances after Python has fully shut
    down (nanobind ones such as triton) see frozen cycles that the final
    collection can no longer break (issue #1236). Unfreezing is enough here:
    the frozen objects are still reachable from ``sys.modules`` at this point,
    so the module teardown that follows drops the references and Python's
    final collection reclaims what is left.
    """
    try:
        if gc.get_freeze_count():
            gc.unfreeze()
    except Exception:  # pragma: no cover - shutdown path must never raise
        pass


atexit.register(_unfreeze_at_exit)


def _comfyui_queue_is_idle() -> bool:
    """Return True when no prompt is queued or running (or cannot be checked).

    Re-freezing while a prompt executes would move the prompt's transient
    object graph (model tensors included) into the permanent generation,
    where cyclic garbage can never be reclaimed — so scheduled re-freezes
    wait for an idle queue. Standalone mode has no prompt queue and is always
    idle. When the queue state cannot be determined (imports unavailable, or
    the queue does not report an integer count), assume idle and let
    :func:`_models_loaded` decide whether a model is still resident.
    """
    if os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1":
        return True
    try:
        from server import PromptServer  # ComfyUI host module

        instance = getattr(PromptServer, "instance", None)
        queue = getattr(instance, "prompt_queue", None)
        if queue is None:
            return True
        remaining = queue.get_tasks_remaining()
        if not isinstance(remaining, int):
            return True
        return remaining == 0
    except Exception:
        return True


def schedule_refreeze(
    reason: str,
    delay: float = _REFREEZE_DELAY_SECONDS,
    _retries_left: int = _REFREEZE_MAX_RETRIES,
) -> None:
    """Schedule a debounced, idle-guarded re-freeze for after a cache change.

    Cache rebuilds and incremental writes (downloads, reconciles, metadata
    syncs) replace or extend the frozen cache with freshly allocated objects,
    which are GC-tracked again, so ComfyUI's post-prompt gc.collect() gets
    expensive once more. Re-freezing after a short settle delay moves the new
    objects into the permanent generation. Debounced: only the last schedule
    wins. When the timer fires while ComfyUI still has prompts queued or
    running, a model still resident, or node outputs still cached, it
    reschedules instead of freezing an execution graph that could never be
    reclaimed (bounded by ``_REFREEZE_MAX_RETRIES``). No-op when no event loop
    is running.
    """
    global _pending_refreeze
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    if _pending_refreeze is not None:
        _pending_refreeze.cancel()

    def _fire() -> None:
        global _pending_refreeze
        _pending_refreeze = None
        if _can_freeze_safely():
            freeze_long_lived_objects(reason)
        elif _retries_left > 0:
            schedule_refreeze(reason, delay, _retries_left - 1)
        else:
            logger.debug(
                "LoRA Manager: skipped GC re-freeze after %s; prompt queue "
                "stayed busy, models stayed loaded, or the node cache stayed "
                "populated",
                reason,
            )

    _pending_refreeze = loop.call_later(delay, _fire)


def schedule_refreeze_after_rebuild(
    reason: str, delay: float = _REFREEZE_DELAY_SECONDS
) -> None:
    """Schedule a debounced re-freeze for after a cache rebuild settles.

    Thin wrapper kept for the original rebuild call sites; equivalent to
    :func:`schedule_refreeze`.
    """
    schedule_refreeze(reason, delay)
