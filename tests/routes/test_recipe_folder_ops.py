"""Tests for recipe folder deletion and forgetting endpoints."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Dict, Optional

import pytest

from py.routes.handlers.recipe_handlers import RecipeQueryHandler
from py.utils import recipes_paths


async def _noop() -> None:
    return None


class FakeRequest:
    def __init__(
        self,
        data: Optional[Dict[str, Any]] = None,
        *,
        method: str = "POST",
        query: Optional[Dict[str, str]] = None,
    ) -> None:
        self._data = data
        self.method = method
        self.query = query or {}

    async def json(self) -> Dict[str, Any]:
        if isinstance(self._data, Exception):
            raise self._data
        return self._data or {}


class FakeScanner:
    def __init__(self) -> None:
        self.refresh_calls: list[bool] = []

    async def get_cached_data(self, force_refresh: bool = False):
        self.refresh_calls.append(force_refresh)
        return None


def _payload(response) -> Dict[str, Any]:
    assert response.text is not None
    return json.loads(response.text)


def _make_handler(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> tuple[RecipeQueryHandler, FakeScanner, Path]:
    recipes_root = tmp_path / "recipes"
    recipes_root.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(recipes_paths, "get_effective_recipes_dir", lambda: str(recipes_root))
    scanner = FakeScanner()
    handler = RecipeQueryHandler(
        ensure_dependencies_ready=_noop,
        recipe_scanner_getter=lambda: scanner,
        format_recipe_file_url=lambda value: value,
        logger=logging.getLogger(__name__),
    )
    return handler, scanner, recipes_root


@pytest.mark.asyncio
async def test_delete_folder_dry_run_reports_empty_folder(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    handler, scanner, recipes_root = _make_handler(monkeypatch, tmp_path)
    empty = recipes_root / "Empty"
    empty.mkdir()

    response = await handler.delete_folder(
        FakeRequest({"folder_path": str(empty), "dry_run": True})  # pyright: ignore[reportArgumentType]
    )
    payload = _payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert payload["recipe_count"] == 0
    assert payload["file_count"] == 0
    assert payload["restorable"] is True
    assert empty.exists()
    assert scanner.refresh_calls == []


@pytest.mark.asyncio
async def test_delete_folder_refuses_non_empty_recipe_folder(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    handler, scanner, recipes_root = _make_handler(monkeypatch, tmp_path)
    folder = recipes_root / "Pack"
    folder.mkdir()
    (folder / "one.recipe.json").write_text("{}", encoding="utf-8")
    (folder / "preview.png").write_bytes(b"x")

    response = await handler.delete_folder(
        FakeRequest({"folder_path": str(folder), "dry_run": False})  # pyright: ignore[reportArgumentType]
    )
    payload = _payload(response)

    assert response.status == 409
    assert payload["success"] is False
    assert payload["code"] == "not_empty"
    assert payload["recipe_count"] == 1
    assert payload["manifest"]["recipe_count"] == 1
    assert payload["manifest"]["file_count"] == 1
    assert folder.exists()
    assert scanner.refresh_calls == []


@pytest.mark.asyncio
async def test_delete_folder_removes_empty_folder_and_refreshes_cache(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    handler, scanner, recipes_root = _make_handler(monkeypatch, tmp_path)
    nested = recipes_root / "Nested" / "Leaf"
    nested.mkdir(parents=True)

    response = await handler.delete_folder(
        FakeRequest({"folder_path": str(nested), "dry_run": False})  # pyright: ignore[reportArgumentType]
    )
    payload = _payload(response)

    assert response.status == 200
    assert payload["success"] is True
    assert not nested.exists()
    assert nested.parent.exists()
    assert scanner.refresh_calls == [True]


@pytest.mark.asyncio
async def test_delete_folder_protects_recipe_root(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    handler, _scanner, recipes_root = _make_handler(monkeypatch, tmp_path)

    response = await handler.delete_folder(
        FakeRequest({"folder_path": str(recipes_root), "dry_run": True})  # pyright: ignore[reportArgumentType]
    )
    payload = _payload(response)

    assert response.status == 400
    assert payload["code"] == "protected"
    assert recipes_root.exists()


@pytest.mark.asyncio
async def test_delete_folder_rejects_path_outside_root(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    handler, _scanner, _recipes_root = _make_handler(monkeypatch, tmp_path)
    outside = tmp_path / "outside"
    outside.mkdir()

    response = await handler.delete_folder(
        FakeRequest({"folder_path": str(outside), "dry_run": True})  # pyright: ignore[reportArgumentType]
    )
    payload = _payload(response)

    assert response.status == 400
    assert payload["code"] == "unresolved"
    assert outside.exists()


@pytest.mark.asyncio
async def test_delete_folder_missing_folder_dry_run_and_forget(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    handler, scanner, recipes_root = _make_handler(monkeypatch, tmp_path)
    missing = recipes_root / "Gone"

    dry_response = await handler.delete_folder(
        FakeRequest({"folder_path": str(missing), "dry_run": True})  # pyright: ignore[reportArgumentType]
    )
    dry_payload = _payload(dry_response)
    assert dry_response.status == 404
    assert dry_payload["code"] == "missing"
    assert scanner.refresh_calls == []

    real_response = await handler.delete_folder(
        FakeRequest({"folder_path": str(missing), "dry_run": False})  # pyright: ignore[reportArgumentType]
    )
    real_payload = _payload(real_response)
    assert real_response.status == 200
    assert real_payload["success"] is True
    assert real_payload["code"] == "missing"
    assert real_payload["already_missing"] is True
    assert scanner.refresh_calls == [True]


@pytest.mark.asyncio
async def test_forget_folder_rejects_existing_directory(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    handler, scanner, recipes_root = _make_handler(monkeypatch, tmp_path)
    (recipes_root / "StillHere").mkdir()

    response = await handler.forget_folder(
        FakeRequest({"folder": "StillHere"})  # pyright: ignore[reportArgumentType]
    )
    payload = _payload(response)

    assert response.status == 409
    assert payload["code"] == "exists"
    assert scanner.refresh_calls == []


@pytest.mark.asyncio
async def test_forget_folder_clears_missing_folder_cache(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    handler, scanner, _recipes_root = _make_handler(monkeypatch, tmp_path)

    response = await handler.forget_folder(
        FakeRequest({"folder": "Gone/Sub"})  # pyright: ignore[reportArgumentType]
    )
    payload = _payload(response)

    assert response.status == 200
    assert payload == {"success": True, "folder": "Gone/Sub"}
    assert scanner.refresh_calls == [True]
