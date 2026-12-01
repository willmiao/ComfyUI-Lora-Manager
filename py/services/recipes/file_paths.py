from __future__ import annotations

import os

from .errors import RecipeValidationError


def require_recipe_image_path(file_path: str, recipes_dir: str | None) -> str:
    if not recipes_dir:
        raise RecipeValidationError("Recipes directory not found")

    normalized = os.path.normcase(os.path.abspath(os.path.normpath(file_path)))
    root = os.path.normcase(os.path.abspath(os.path.normpath(recipes_dir)))
    try:
        if os.path.commonpath((normalized, root)) == root:
            return normalized
    except ValueError:
        pass

    raise RecipeValidationError("Recipe image path is outside the recipes directory")
