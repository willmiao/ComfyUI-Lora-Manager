"""Tests for header-based detection of pre-1.6 torch checkpoints."""

from __future__ import annotations

import pickle
import zipfile
from pathlib import Path

import pytest

from py.services.base_model_service import BaseModelService
from py.utils.legacy_checkpoint import (
    is_legacy_checkpoint,
    is_legacy_checkpoint_cached,
    legacy_format_warning_active,
)

MAGIC = 0x1950A86A20F9469CFC6C


def write_legacy(path: Path, protocol: int = 2) -> Path:
    """Write the leading pickles of the original ``torch.save`` format."""
    with open(path, "wb") as handle:
        for item in (MAGIC, 1001, {"little_endian": True}, {}, []):
            pickle.dump(item, handle, protocol)
    return path


def write_zip(path: Path) -> Path:
    """Write an archive laid out like the current ``torch.save`` format."""
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("archive/data.pkl", pickle.dumps({}, 2))
        archive.writestr("archive/version", "3\n")
    return path


@pytest.mark.parametrize("name", ["m.pth", "m.pt", "m.ckpt", "m.bin", "M.PTH"])
def test_non_zip_checkpoint_is_legacy(tmp_path, name):
    assert is_legacy_checkpoint(str(write_legacy(tmp_path / name)))


def test_other_pickle_protocol_is_legacy(tmp_path):
    assert is_legacy_checkpoint(str(write_legacy(tmp_path / "m.pth", protocol=3)))


def test_zip_checkpoint_is_not_legacy(tmp_path):
    assert not is_legacy_checkpoint(str(write_zip(tmp_path / "m.pth")))


@pytest.mark.parametrize(
    "content", [b"", b"\x80\x02", b"<!DOCTYPE html>", pickle.dumps({"w": 1}, 2)]
)
def test_unrelated_content_is_not_legacy(tmp_path, content):
    path = tmp_path / "m.pth"
    path.write_bytes(content)
    assert not is_legacy_checkpoint(str(path))


def test_other_extensions_and_missing_files_are_not_legacy(tmp_path):
    assert not is_legacy_checkpoint(str(write_legacy(tmp_path / "m.safetensors")))
    assert not is_legacy_checkpoint(str(tmp_path / "missing.pth"))


def test_cached_result_is_refreshed_when_the_size_changes(tmp_path):
    path = write_legacy(tmp_path / "m.pth")
    assert is_legacy_checkpoint_cached(str(path), path.stat().st_size)
    write_zip(path)
    assert not is_legacy_checkpoint_cached(str(path), path.stat().st_size)


@pytest.mark.parametrize(
    ("version", "expected"),
    [
        ("2.16.0", True),
        ("2.16.0+cu128", True),
        ("2.16.0a0+git1234", True),
        ("2.17.1", True),
        ("3.0.0", True),
        ("2.15.1", False),
        ("2.9.0+rocm10.2.0", False),
        ("1.13.1", False),
        ("", False),
        (None, False),
        ("unknown", False),
    ],
)
def test_warning_follows_torch_version(monkeypatch, version, expected):
    monkeypatch.delenv("LORA_MANAGER_STANDALONE", raising=False)
    monkeypatch.setattr("py.utils.legacy_checkpoint.get_torch_version", lambda: version)
    assert legacy_format_warning_active() is expected


def test_warning_is_hidden_in_standalone_mode(monkeypatch):
    monkeypatch.setenv("LORA_MANAGER_STANDALONE", "1")
    monkeypatch.setattr("py.utils.legacy_checkpoint.get_torch_version", lambda: "2.16.0")
    assert legacy_format_warning_active() is False


@pytest.mark.asyncio
async def test_service_flags_legacy_entries_only(tmp_path, monkeypatch):
    monkeypatch.setattr("py.services.base_model_service.legacy_format_warning_active", lambda: True)
    for path, expected in (
        (write_legacy(tmp_path / "old.pth"), True),
        (write_zip(tmp_path / "new.pth"), False),
        (tmp_path / "gone.pth", False),
    ):
        size = path.stat().st_size if path.exists() else 0
        entry = {"file_path": str(path), "size": size}
        assert await BaseModelService.is_legacy_format(entry) is expected
    assert await BaseModelService.is_legacy_format({}) is False


@pytest.mark.asyncio
async def test_service_hides_flag_when_warning_does_not_apply(tmp_path, monkeypatch):
    path = write_legacy(tmp_path / "old.pth")
    monkeypatch.setattr("py.services.base_model_service.legacy_format_warning_active", lambda: False)
    entry = {"file_path": str(path), "size": path.stat().st_size}
    assert await BaseModelService.is_legacy_format(entry) is False
