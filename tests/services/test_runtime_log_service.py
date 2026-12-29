from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from py.services.model_file_service import AutoOrganizeResult
from py.services.runtime_log_service import (
    RuntimeLogBuffer,
    RuntimeLogHandler,
    reset_runtime_log_capture_for_tests,
    setup_runtime_log_capture,
)
from py.services.use_cases.filename_template_use_case import FilenameTemplateUseCase


def _record(
    message: str,
    *,
    level: int = logging.INFO,
    name: str = "py.services.demo",
    pathname: str | None = None,
    exc_info: Any = None,
) -> logging.LogRecord:
    path = pathname or str(Path(__file__).resolve().parents[2] / "py" / "services" / "demo.py")
    return logging.LogRecord(name, level, path, 10, message, None, exc_info)


def test_handler_captures_only_lm_records_and_strips_prefix() -> None:
    buffer = RuntimeLogBuffer(capacity=10)
    handler = RuntimeLogHandler(buffer)

    handler.handle(_record("[LoRA-Manager] model renamed"))
    handler.handle(_record("external comfy log", name="comfyui", pathname="C:/ComfyUI/main.py"))
    handler.handle(
        _record("custom standalone", name="lora-manager-standalone", pathname="C:/other/standalone.py")
    )

    result = buffer.query()
    assert [entry["message"] for entry in result["entries"]] == [
        "model renamed",
        "custom standalone",
    ]
    assert result["entries"][0]["source"] == "services/demo.py"


def test_handler_formats_traceback_into_message() -> None:
    buffer = RuntimeLogBuffer(capacity=10)
    handler = RuntimeLogHandler(buffer)
    try:
        raise ValueError("permission denied")
    except ValueError:
        import sys

        handler.handle(
            _record("rename failed", level=logging.ERROR, exc_info=sys.exc_info())
        )

    entry = buffer.query()["entries"][0]
    assert entry["level"] == "ERROR"
    assert "ValueError: permission denied" in entry["message"]
    assert "Traceback" in entry["message"]


def test_query_incremental_levels_search_and_pagination() -> None:
    buffer = RuntimeLogBuffer(capacity=100)
    for idx in range(1, 11):
        level = logging.ERROR if idx % 3 == 0 else logging.INFO
        buffer.add(_record(f"event-{idx} Alpha", level=level), f"event-{idx} Alpha")

    # since=0 returns the latest `limit` matches (tail) and moves cursor to head.
    first = buffer.query(since=0, level="WARNING", limit=2)
    assert [e["message"] for e in first["entries"]] == ["event-6 Alpha", "event-9 Alpha"]
    assert first["next_since"] == first["last_id"]
    assert first["reset"] is False

    # Forward pagination from an explicit older cursor drains without loss.
    first = buffer.query(since=1, level="WARNING", limit=2)
    assert [e["message"] for e in first["entries"]] == ["event-3 Alpha", "event-6 Alpha"]
    assert first["next_since"] == first["entries"][-1]["id"]

    # Drain remaining page via next_since cursor.
    second = buffer.query(since=first["next_since"], level="WARNING", limit=2)
    assert [e["message"] for e in second["entries"]] == ["event-9 Alpha"]

    # Incremental poll with search term returns only new matches and advances cursor.
    cursor = second["next_since"]
    buffer.add(_record("event-11 Beta", level=logging.ERROR), "event-11 Beta")
    buffer.add(_record("event-12 Alpha", level=logging.INFO), "event-12 Alpha")
    polled = buffer.query(since=cursor, q="beta")
    assert [e["message"] for e in polled["entries"]] == ["event-11 Beta"]
    assert polled["next_since"] == polled["last_id"]

    # Normalization of WARN alias and invalid level.
    assert len(buffer.query(level="warn")["entries"]) == 4
    with pytest.raises(ValueError):
        buffer.query(level="verbose")


def test_query_reports_reset_when_cursor_was_evicted() -> None:
    buffer = RuntimeLogBuffer(capacity=5)
    for idx in range(10):
        buffer.add(_record(f"line {idx}"), f"line {idx}")

    evicted = buffer.query(since=2)
    assert evicted["reset"] is True
    assert [e["message"] for e in evicted["entries"]] == [
        "line 5",
        "line 6",
        "line 7",
        "line 8",
        "line 9",
    ]

    # A valid incremental cursor after eviction has no reset flag.
    fresh = buffer.query(since=evicted["next_since"])
    assert fresh["entries"] == []
    assert fresh["reset"] is False


def test_global_capture_setup_is_idempotent_and_teardown_detaches() -> None:
    reset_runtime_log_capture_for_tests()
    buffer1 = setup_runtime_log_capture()
    buffer2 = setup_runtime_log_capture()
    assert buffer1 is buffer2

    logger = logging.getLogger("lora-manager-test-capture")
    old_level = logger.level
    logger.setLevel(logging.INFO)
    try:
        logger.warning("captured via root logger")
    finally:
        logger.setLevel(old_level)

    entries = buffer1.query(q="captured via root logger")["entries"]
    assert len(entries) == 1
    reset_runtime_log_capture_for_tests()
    assert not any(
        isinstance(h, RuntimeLogHandler) for h in logging.getLogger().handlers
    )


@pytest.mark.asyncio
async def test_filename_template_process_model_logs_conflicts_and_empty_skips(
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import py.services.use_cases.filename_template_use_case as ft_module

    monkeypatch.setattr(
        ft_module, "calculate_filename_for_model", lambda model, mtype: "Alpha-1"
    )
    class FailingLifecycle:
        async def rename_model(self, **kwargs: Any) -> None:
            raise ValueError("Target name already exists: Alpha-1.safetensors")

    use_case = FilenameTemplateUseCase(
        scanner=SimpleNamespace(),
        lifecycle_service=FailingLifecycle(),
        lock_provider=SimpleNamespace(),
        model_type="lora",
        metadata_loader=lambda _p: asyncio.sleep(0, result={}),
    )

    conflict_result = AutoOrganizeResult()
    with caplog.at_level(logging.INFO, logger="py.services.use_cases.filename_template_use_case"):
        await use_case._process_model(
            {
                "model_name": "Alpha",
                "file_path": "C:/models/Alpha.safetensors",
                "sha256": "abcdef0123456789",
            },
            "{model_name}",
            conflict_result,
        )
    assert conflict_result.failure_count == 1
    assert any(
        "Filename template failed for Alpha" in record.getMessage()
        and "Target name already exists" in record.getMessage()
        for record in caplog.records
    )

    caplog.clear()
    skip_result = AutoOrganizeResult()
    with caplog.at_level(logging.INFO, logger="py.services.use_cases.filename_template_use_case"):
        await use_case._process_model(
            {
                "model_name": "NeverRenamed",
                "file_path": "C:/models/NeverRenamed.safetensors",
            },
            "",  # empty template = revert; no original_file_name recorded
            skip_result,
        )
    assert skip_result.skipped_count == 1
    assert any(
        "no original_file_name recorded" in record.getMessage()
        for record in caplog.records
    )

    caplog.clear()
    dry_result = AutoOrganizeResult()
    dry_result.dry_run = True
    with caplog.at_level(logging.INFO, logger="py.services.use_cases.filename_template_use_case"):
        await use_case._process_model(
            {
                "model_name": "NeverRenamedDry",
                "file_path": "C:/models/NeverRenamedDry.safetensors",
            },
            "",
            dry_result,
            dry_run=True,
        )
    assert not [r for r in caplog.records if r.levelno >= logging.INFO]
