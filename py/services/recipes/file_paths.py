from __future__ import annotations

import os

from .errors import RecipeValidationError


def require_recipe_image_path(file_path: str, recipes_dir: str | None) -> str:
    if not recipes_dir:
        raise RecipeValidationError("Recipes directory not found")

    # Keep the business path in its original casing; ``normcase`` lowercases on
    # Windows and must only feed the containment comparison, never the result.
    normalized = os.path.abspath(os.path.normpath(file_path))
    comparison_path = os.path.normcase(normalized)
    root = os.path.normcase(os.path.abspath(os.path.normpath(recipes_dir)))
    try:
        if os.path.commonpath((comparison_path, root)) == root:
            return normalized
    except ValueError:
        pass

    raise RecipeValidationError("Recipe image path is outside the recipes directory")
