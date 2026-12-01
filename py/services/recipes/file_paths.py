from __future__ import annotations

import os

from .errors import RecipeValidationError


def require_recipe_image_path(file_path: str, recipes_dir: str | None) -> str:
    if not recipes_dir:
        raise RecipeValidationError("Recipes directory not found")

    normalized = os.path.abspath(os.path.normpath(file_path))
    root = os.path.abspath(os.path.normpath(recipes_dir))
    if os.path.normcase(normalized).startswith(os.path.normcase(root) + os.sep):
        return normalized

    raise RecipeValidationError("Recipe image path is outside the recipes directory")
