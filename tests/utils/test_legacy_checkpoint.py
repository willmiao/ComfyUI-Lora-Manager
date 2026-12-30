"""Tests for header-based detection of pre-1.6 torch checkpoints."""

from __future__ import annotations

import pickle
import zipfile
from pathlib import Path

import pytest

from py.services.base_model_service import BaseModelService
from py.utils.legacy_checkpoint import is_legacy_checkpoint, is_legacy_checkpoint_cached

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


@pytest.mark.asyncio
async def test_service_flags_legacy_entries_only(tmp_path):
    for path, expected in (
        (write_legacy(tmp_path / "old.pth"), True),
        (write_zip(tmp_path / "new.pth"), False),
        (tmp_path / "gone.pth", False),
    ):
        size = path.stat().st_size if path.exists() else 0
        entry = {"file_path": str(path), "size": size}
        assert await BaseModelService.is_legacy_format(entry) is expected
    assert await BaseModelService.is_legacy_format({}) is False
