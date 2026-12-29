from __future__ import annotations

import logging
import os
import threading
from collections import deque
from pathlib import Path
from typing import Any

DEFAULT_CAPACITY = 5000
DEFAULT_LIMIT = 500
MAX_LIMIT = 2000

LEVEL_WEIGHTS: dict[str, int] = {
    "DEBUG": 10,
    "INFO": 20,
    "WARNING": 30,
    "ERROR": 40,
    "CRITICAL": 50,
}

_PY_PACKAGE_DIR = Path(__file__).resolve().parent.parent
_LOGGER_NAME_PREFIXES = ("lora-manager", "lora_manager")
_LOG_PREFIX = "[LoRA-Manager] "

_ALLOWED_PATH_PREFIXES: tuple[str, ...] = tuple(
    dict.fromkeys(
        prefix
        for base in (
            os.path.normcase(str(_PY_PACKAGE_DIR)),
            os.path.normcase(os.path.abspath(str(_PY_PACKAGE_DIR))),
        )
        for prefix in (base + os.sep,)
    )
)


def _canonical_level(level: str | None) -> str | None:
    if not level:
        return None
    normalized = level.strip().upper()
    if normalized == "WARN":
        normalized = "WARNING"
    if normalized not in LEVEL_WEIGHTS:
        raise ValueError(f"Invalid log level: {level}")
    return normalized


def _is_lm_record(record: logging.LogRecord) -> bool:
    if record.name.startswith(_LOGGER_NAME_PREFIXES):
        return True
    pathname = getattr(record, "pathname", "") or ""
    if not pathname:
        return False
    normalized = os.path.normcase(os.path.abspath(pathname))
    return normalized.startswith(_ALLOWED_PATH_PREFIXES)


class RuntimeLogBuffer:
    """Thread-safe bounded ring buffer for LoRA Manager log records."""

    def __init__(self, capacity: int = DEFAULT_CAPACITY) -> None:
        self.capacity = max(1, int(capacity))
        self._entries: deque[dict[str, Any]] = deque(maxlen=self.capacity)
        self._next_id = 1
        self._lock = threading.Lock()

    def add(self, record: logging.LogRecord, formatted_message: str) -> dict[str, Any]:
        level = logging.getLevelName(record.levelno)
        if not isinstance(level, str) or level not in LEVEL_WEIGHTS:
            if record.levelno < 20:
                level = "DEBUG"
            elif record.levelno < 30:
                level = "INFO"
            elif record.levelno < 40:
                level = "WARNING"
            elif record.levelno < 50:
                level = "ERROR"
            else:
                level = "CRITICAL"

        message = formatted_message
        if message.startswith(_LOG_PREFIX):
            message = message[len(_LOG_PREFIX) :]

        source = record.name
        pathname = getattr(record, "pathname", "") or ""
        if pathname:
            try:
                rel = os.path.relpath(pathname, str(_PY_PACKAGE_DIR))
                if not rel.startswith("..") and rel != ".":
                    source = rel.replace(os.sep, "/")
            except ValueError:
                pass

        with self._lock:
            entry = {
                "id": self._next_id,
                "ts": float(record.created),
                "level": level,
                "logger": record.name,
                "source": source,
                "message": message,
            }
            self._next_id += 1
            self._entries.append(entry)
            return entry

    def clear(self) -> None:
        """Drop buffered entries without rewinding the monotonic id sequence."""
        with self._lock:
            self._entries.clear()

    def query(
        self,
        *,
        since: int = 0,
        level: str | None = None,
        q: str | None = None,
        limit: int = DEFAULT_LIMIT,
    ) -> dict[str, Any]:
        """Query buffered entries for tail or incremental polling.

        ``next_since`` is the cursor to pass on the next poll. When the client
        cursor fell behind evicted entries, ``reset`` is True and a fresh tail of
        up to ``limit`` matching entries is returned so the client replaces its
        list instead of rendering duplicates.
        """
        canonical_level = _canonical_level(level)
        min_weight = LEVEL_WEIGHTS[canonical_level] if canonical_level else 0
        needle = q.strip().lower() if q and q.strip() else None
        clamped_limit = max(1, min(int(limit), MAX_LIMIT))
        since_value = max(0, int(since))

        with self._lock:
            entries = list(self._entries)
            last_id = self._next_id - 1
            first_id = entries[0]["id"] if entries else 0
            total_buffered = len(entries)

        def matches(entry: dict[str, Any]) -> bool:
            if LEVEL_WEIGHTS.get(entry["level"], 0) < min_weight:
                return False
            if needle is None:
                return True
            return (
                needle in entry["message"].lower()
                or needle in entry["logger"].lower()
                or needle in entry["source"].lower()
            )

        if since_value <= 0:
            matched = [entry for entry in entries if matches(entry)]
            returned = matched[-clamped_limit:]
            return {
                "entries": returned,
                "next_since": last_id,
                "last_id": last_id,
                "first_id": first_id,
                "total_buffered": total_buffered,
                "capacity": self.capacity,
                "reset": False,
            }

        if first_id and since_value < first_id - 1:
            matched = [entry for entry in entries if matches(entry)]
            return {
                "entries": matched[-clamped_limit:],
                "next_since": last_id,
                "last_id": last_id,
                "first_id": first_id,
                "total_buffered": total_buffered,
                "capacity": self.capacity,
                "reset": True,
            }

        new_matches = [
            entry for entry in entries if entry["id"] > since_value and matches(entry)
        ]
        returned = new_matches[:clamped_limit]
        has_more = len(new_matches) > len(returned)
        next_since = (
            int(returned[-1]["id"])
            if has_more and returned
            else last_id
        )
        return {
            "entries": returned,
            "next_since": next_since,
            "last_id": last_id,
            "first_id": first_id,
            "total_buffered": total_buffered,
            "capacity": self.capacity,
            "reset": False,
        }


class RuntimeLogHandler(logging.Handler):
    """Root logger handler that retains only LoRA Manager records."""

    def __init__(self, buffer: RuntimeLogBuffer) -> None:
        super().__init__(level=logging.DEBUG)
        self.setFormatter(logging.Formatter("%(message)s"))
        self._buffer = buffer

    def emit(self, record: logging.LogRecord) -> None:
        try:
            if _is_lm_record(record):
                self._buffer.add(record, self.format(record))
        except Exception:
            # Logging handlers must never raise into application code or recurse.
            pass


_capture_lock = threading.Lock()
_buffer: RuntimeLogBuffer | None = None
_handler: RuntimeLogHandler | None = None


def get_runtime_log_buffer() -> RuntimeLogBuffer:
    """Return the shared buffer, creating it without attaching a handler."""
    global _buffer
    with _capture_lock:
        if _buffer is None:
            _buffer = RuntimeLogBuffer()
        return _buffer


def setup_runtime_log_capture() -> RuntimeLogBuffer:
    """Attach the LM log handler to the root logger once per process."""
    global _buffer, _handler
    with _capture_lock:
        if _buffer is None:
            _buffer = RuntimeLogBuffer()
        root_logger = logging.getLogger()
        if root_logger.level > logging.INFO:
            root_logger.setLevel(logging.INFO)
        if _handler is None or _handler not in root_logger.handlers:
            if _handler is None:
                _handler = RuntimeLogHandler(_buffer)
            root_logger.addHandler(_handler)
        return _buffer


def teardown_runtime_log_capture() -> None:
    """Detach the root logger handler while keeping the buffer available."""
    global _buffer, _handler
    with _capture_lock:
        root_logger = logging.getLogger()
        if _handler is not None:
            try:
                root_logger.removeHandler(_handler)
            except ValueError:
                pass
            try:
                _handler.close()
            except Exception:
                pass
        _handler = None


def reset_runtime_log_capture_for_tests() -> None:
    """Detach the global handler and drop buffered state between tests."""
    global _buffer
    teardown_runtime_log_capture()
    with _capture_lock:
        _buffer = None
