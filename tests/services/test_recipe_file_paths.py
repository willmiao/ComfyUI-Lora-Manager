from __future__ import annotations

import pytest

from py.services.recipes.errors import RecipeValidationError
from py.services.recipes.file_paths import require_recipe_image_path


def test_recipe_image_path_accepts_business_path_inside_root(tmp_path):
    image_path = tmp_path / "nested" / "recipe.png"
    assert require_recipe_image_path(str(image_path), str(tmp_path)) == str(image_path)


def test_recipe_image_path_rejects_escape_and_absolute_external_path(tmp_path):
    for path in (tmp_path.parent / "secret.txt", tmp_path / ".." / "secret.txt"):
        with pytest.raises(RecipeValidationError, match="outside the recipes directory"):
            require_recipe_image_path(str(path), str(tmp_path))
