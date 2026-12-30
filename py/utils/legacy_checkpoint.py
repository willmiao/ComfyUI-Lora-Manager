"""Detect pre-1.6 PyTorch checkpoints from their first bytes.

PyTorch 2.16 refuses to load the original (non-zip) ``torch.save`` format with
``weights_only=True``, which is how ComfyUI loads every pickle checkpoint.
Detection only compares the file header: nothing is unpickled, and torch is
not needed to inspect a file. Whether the warning applies depends on the
runtime (ComfyUI plugin mode on PyTorch 2.16+); see
:func:`legacy_format_warning_active`.
"""

from __future__ import annotations

import os
import re
from functools import lru_cache
from typing import Any, Mapping

from .constants import is_empty_placeholder_hash

#: Extensions ComfyUI loads through ``torch.load``.
PICKLE_EXTENSIONS = frozenset({".pt", ".pth", ".ckpt", ".bin", ".pt2", ".pkl"})

#: First PyTorch release that refuses non-zip checkpoints with ``weights_only=True``.
LEGACY_FORMAT_MIN_TORCH_VERSION = (2, 16)

#: A legacy file starts with the pickled magic number 0x1950A86A20F9469CFC6C:
#: the ``LONG1`` opcode, its length and the little-endian bytes. The two bytes
#: before it hold the pickle protocol, which varies.
_MAGIC_OPCODES = bytes.fromhex("8a0a6cfc9c46f9206aa850192e")

_SHA256_PATTERN = re.compile(r"[0-9a-f]{64}")


def get_source_sha256(model: Mapping[str, Any]) -> str:
    """Return the hash a converted model was published under, or ``""``.

    Takes a sidecar payload or a cache entry. Sidecars can come from anywhere,
    so anything but a real SHA256 is ignored.
    """

    value = model.get("source_sha256")
    if not isinstance(value, str):
        return ""
    value = value.strip().lower()
    if not _SHA256_PATTERN.fullmatch(value) or is_empty_placeholder_hash(value):
        return ""
    return value


def get_lookup_sha256(model: Mapping[str, Any]) -> str:
    """Return the hash that identifies ``model`` on CivitAI and similar sites."""

    value = get_source_sha256(model) or model.get("sha256")
    return value if isinstance(value, str) else ""


def is_legacy_checkpoint(file_path: str) -> bool:
    """Return whether ``file_path`` is a pre-1.6 (non-zip) torch checkpoint."""

    if os.path.splitext(file_path)[1].lower() not in PICKLE_EXTENSIONS:
        return False
    try:
        with open(file_path, "rb") as handle:
            head = handle.read(2 + len(_MAGIC_OPCODES))
    except OSError:
        return False
    return head[:1] == b"\x80" and head[2:] == _MAGIC_OPCODES


@lru_cache(maxsize=8192)
def is_legacy_checkpoint_cached(file_path: str, size: int) -> bool:
    """Memoised :func:`is_legacy_checkpoint` for list responses.

    ``size`` is part of the key so a file replaced in place is checked again.
    """

    del size
    return is_legacy_checkpoint(file_path)


@lru_cache(maxsize=1)
def get_torch_version() -> str | None:
    """Return the installed PyTorch version, or ``None`` when unavailable.

    ComfyUI plugin mode runs inside ComfyUI's Python process, where torch is
    already installed. Standalone mode does not load torch models, and
    :func:`legacy_format_warning_active` returns before calling this.
    """

    try:
        import torch  # pyright: ignore[reportMissingImports]
    except Exception:
        return None
    version = getattr(torch, "__version__", None)
    if not isinstance(version, str) or not version:
        version = getattr(getattr(torch, "version", None), "__version__", None)
    return version if isinstance(version, str) and version else None


def parse_torch_major_minor(version: str | None) -> tuple[int, int] | None:
    """Parse the leading major/minor numbers from a PyTorch version string."""

    if not isinstance(version, str):
        return None
    match = re.match(r"\s*(\d+)\.(\d+)", version)
    if not match:
        return None
    return int(match.group(1)), int(match.group(2))


def legacy_format_warning_active() -> bool:
    """Return whether this runtime refuses legacy non-zip torch checkpoints.

    Only ComfyUI plugin mode on PyTorch 2.16+ loads models through ComfyUI's
    ``weights_only=True`` path. Standalone mode does not load torch models, and
    older PyTorch releases still accept the legacy format, so neither mode
    should show the badge.
    """

    if os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1":
        return False
    parsed = parse_torch_major_minor(get_torch_version())
    return parsed is not None and parsed >= LEGACY_FORMAT_MIN_TORCH_VERSION
