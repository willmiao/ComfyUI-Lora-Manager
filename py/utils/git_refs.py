"""Lightweight, non-blocking readers for local git HEAD metadata.

GitPython's ``repo.head.commit`` / ``commit.committed_datetime`` and
``repo.is_dirty()`` spawn git processes that open packfiles (and on blobless
partial clones can fetch missing blobs over the network), costing hundreds of
milliseconds to seconds. Reading HEAD and ref files directly takes under a
millisecond and never touches the object database or network.
"""

from __future__ import annotations

import os
import re
from typing import Optional, Tuple

_FULL_SHA_RE = re.compile(r"^[0-9a-fA-F]{40}$")


def _resolve_git_dirs(repo_root: str) -> Optional[Tuple[str, str]]:
    """Return ``(git_dir, common_dir)`` for normal repos and linked worktrees."""
    dot_git = os.path.join(repo_root, ".git")
    if os.path.isdir(dot_git):
        git_dir = dot_git
    elif os.path.isfile(dot_git):
        try:
            with open(dot_git, "r", encoding="utf-8") as handle:
                first_line = handle.readline().strip()
        except OSError:
            return None
        if not first_line.startswith("gitdir:"):
            return None
        git_path = first_line.split(":", 1)[1].strip()
        git_dir = git_path if os.path.isabs(git_path) else os.path.join(repo_root, git_path)
        git_dir = os.path.normpath(git_dir)
    else:
        return None

    common_dir = git_dir
    commondir_file = os.path.join(git_dir, "commondir")
    if os.path.isfile(commondir_file):
        try:
            with open(commondir_file, "r", encoding="utf-8") as handle:
                common_rel = handle.read().strip()
            if common_rel:
                common_dir = os.path.normpath(os.path.join(git_dir, common_rel))
        except OSError:
            pass
    return git_dir, common_dir


def _is_safe_ref(ref: str) -> bool:
    return (
        ref.startswith("refs/")
        and "\\" not in ref
        and "\x00" not in ref
        and all(part not in ("", ".", "..") for part in ref.split("/"))
    )


def _read_loose_ref(ref_dir: str, ref: str) -> Optional[str]:
    path = os.path.join(ref_dir, *ref.split("/"))
    if not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as handle:
            value = handle.read().strip()
    except OSError:
        return None
    return value.lower() if _FULL_SHA_RE.match(value) else None


def _read_packed_ref(packed_refs_file: str, target_ref: str) -> Optional[str]:
    try:
        with open(packed_refs_file, "r", encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line or line.startswith("#") or line.startswith("^"):
                    continue
                parts = line.split(None, 1)
                if len(parts) != 2:
                    continue
                sha, ref = parts[0], parts[1].strip()
                if ref == target_ref and _FULL_SHA_RE.match(sha):
                    return sha.lower()
    except OSError:
        return None
    return None


def read_git_head(repo_root: str) -> Tuple[Optional[str], Optional[str]]:
    """Return ``(full_hex_sha, branch_name_or_None)`` for ``repo_root``.

    ``branch_name`` is ``None`` on a detached HEAD or non-branch ref, and may be
    returned even if the ref target object cannot be resolved. Returns
    ``(None, None)`` when ``.git`` metadata cannot be read directly.
    """
    dirs = _resolve_git_dirs(repo_root)
    if dirs is None:
        return None, None
    git_dir, common_dir = dirs

    try:
        with open(os.path.join(git_dir, "HEAD"), "r", encoding="utf-8") as handle:
            head = handle.read().strip()
    except OSError:
        return None, None

    if _FULL_SHA_RE.match(head):
        return head.lower(), None

    if head.startswith("ref:"):
        ref = head[4:].strip()
        if not _is_safe_ref(ref):
            return None, None
        branch = ref[len("refs/heads/"):] if ref.startswith("refs/heads/") else ref

        # Branch refs live in common_dir; per-worktree refs (e.g. refs/bisect/*)
        # live in git_dir, so try both.
        for ref_dir in dict.fromkeys((common_dir, git_dir)):
            sha = _read_loose_ref(ref_dir, ref)
            if sha:
                return sha, branch
        for git_meta_dir in dict.fromkeys((common_dir, git_dir)):
            sha = _read_packed_ref(
                os.path.join(git_meta_dir, "packed-refs"), ref
            )
            if sha:
                return sha, branch
        return None, branch

    return None, None
