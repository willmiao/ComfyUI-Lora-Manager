"""Tests for the standalone E2E server launcher helper."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import ModuleType


def _load_start_server() -> ModuleType:
    path = Path(__file__).resolve().parents[2] / "scripts" / "e2e" / "start_server.py"
    spec = importlib.util.spec_from_file_location("e2e_start_server", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_process_alive_treats_windows_stale_pid_errors_as_dead(monkeypatch) -> None:
    module = _load_start_server()

    def raise_windows_stale_pid(pid: int, sig: int) -> None:
        try:
            raise OSError(22, "The parameter is incorrect")
        except OSError as exc:
            raise SystemError("kill failed") from exc

    monkeypatch.setattr(module.os, "kill", raise_windows_stale_pid)
    assert module.process_alive(424242) is False

    def raise_oserror(pid: int, sig: int) -> None:
        raise OSError(22, "The parameter is incorrect")

    monkeypatch.setattr(module.os, "kill", raise_oserror)
    assert module.process_alive(424242) is False


def test_process_alive_keeps_permission_errors_as_alive(monkeypatch) -> None:
    module = _load_start_server()

    def raise_permission(pid: int, sig: int) -> None:
        raise PermissionError("not ours")

    monkeypatch.setattr(module.os, "kill", raise_permission)
    assert module.process_alive(424242) is True
