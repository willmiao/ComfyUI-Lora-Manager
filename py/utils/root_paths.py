"""Path identity and containment helpers for model roots.

ComfyUI hands its model folders over in whatever spelling the host uses --
``os.path.normpath()`` output, which is all backslashes on Windows -- while LoRA
Manager's own root lists and cached model paths are forward-slashed. Comparing
the two spellings as raw strings makes one directory look like two roots, so every
root identity check goes through :func:`normalize_root_identity` (issue #1146).
"""

from __future__ import annotations

import os
import posixpath
from collections.abc import Iterable


def normalize_root_identity(path: str) -> str:
    """Return the comparable identity of a model root path.

    Folds the separator style (``\\`` and ``/`` are both accepted as separators,
    because the host may spell a Windows path either way), redundant and trailing
    separators, and the case where the filesystem does not distinguish it: Windows
    compares whole paths case-insensitively, and every platform folds a drive
    letter (``E:`` == ``e:``). Symlinks are never resolved -- business paths stay
    business paths, matching the rest of the codebase.
    """

    if not isinstance(path, str):
        return ""
    candidate = path.strip()
    if not candidate:
        return ""

    normalized = posixpath.normpath(candidate.replace("\\", "/"))
    if os.name == "nt" or (len(normalized) >= 2 and normalized[1] == ":"):
        return normalized.lower()
    return normalized


def normalize_root_spelling(path: str) -> str:
    """Case-preserving counterpart of :func:`normalize_root_identity`.

    Same separator and redundancy folding, but keeps the original casing. Use it
    to slice a relative part out of a path with offsets computed from the
    identity -- the identity may have folded case, so slicing it directly would
    lose the on-disk spelling.
    """

    if not isinstance(path, str):
        return ""
    candidate = path.strip()
    if not candidate:
        return ""

    return posixpath.normpath(candidate.replace("\\", "/"))


def find_containing_root(path: str | None, roots: Iterable[str]) -> str | None:
    """Return the most specific configured root containing ``path``."""

    normalized_path = normalize_root_identity(path)
    if not normalized_path:
        return None

    best_root: str | None = None
    best_length = -1
    for root in roots:
        normalized_root = normalize_root_identity(root)
        if not normalized_root:
            continue
        if (
            is_same_or_child_path(normalized_path, normalized_root, separator="/")
            and len(normalized_root) > best_length
        ):
            best_root = root
            best_length = len(normalized_root)

    return best_root


def is_same_or_child_path(
    candidate: str,
    root: str,
    *,
    separator: str | None = None,
) -> bool:
    """Return ``True`` when ``candidate`` equals or lies below ``root``.

    Both arguments must already be normalized (absolute, without redundant
    components) in the same separator style; callers fold case with
    ``os.path.normcase`` where the platform needs it. ``separator`` defaults to
    ``os.sep`` and lets forward-slashed business paths use the same check.

    A filesystem root such as ``D:\\`` or ``/`` already ends with a separator,
    so appending another one would reject every path inside it.
    """

    if not candidate or not root:
        return False
    if candidate == root:
        return True

    sep = os.sep if separator is None else separator
    prefix = root if root.endswith(sep) else root + sep
    return candidate.startswith(prefix)
