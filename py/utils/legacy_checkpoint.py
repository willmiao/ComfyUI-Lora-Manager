"""Detect pre-1.6 PyTorch checkpoints from their first bytes.

PyTorch 2.16 refuses to load the original (non-zip) ``torch.save`` format with
``weights_only=True``, which is how ComfyUI loads every pickle checkpoint.
Detection only compares the file header: nothing is unpickled, and torch is
not needed.
"""

from __future__ import annotations

import os
from functools import lru_cache

#: Extensions ComfyUI loads through ``torch.load``.
PICKLE_EXTENSIONS = frozenset({".pt", ".pth", ".ckpt", ".bin", ".pt2", ".pkl"})

#: A legacy file starts with the pickled magic number 0x1950A86A20F9469CFC6C:
#: the ``LONG1`` opcode, its length and the little-endian bytes. The two bytes
#: before it hold the pickle protocol, which varies.
_MAGIC_OPCODES = bytes.fromhex("8a0a6cfc9c46f9206aa850192e")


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
