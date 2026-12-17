"""Tests for py.utils.recipes_paths."""

from __future__ import annotations

import os
from pathlib import Path

from py.utils import recipes_paths


def test_guard_matches_filesystem_root(tmp_path, monkeypatch):
    recipes_dir = tmp_path / "loras" / "recipes"
    key = os.path.normcase(os.path.abspath(str(recipes_dir)))
    monkeypatch.setattr(
        recipes_paths, "normalized_recipes_dir_key", lambda: key
    )

    assert recipes_paths.path_is_or_contains_recipes_dir(
        str(Path(tmp_path.anchor))
    )
