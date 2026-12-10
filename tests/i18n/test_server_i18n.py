"""Server-side locale loading and ``[TODO: Translate]`` fallback.

Templates are rendered on the server, so a placeholder that reaches
``ServerI18nManager`` would be painted into the first HTML response and the
client-side loader could never fix it. The marker is therefore stripped when a
locale file is loaded, leaving the embedded English source.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict

from py.services.server_i18n import ServerI18nManager, strip_todo_placeholders


def manager_for(tmp_path: Path, payload: Dict[str, Any]) -> ServerI18nManager:
    path = tmp_path / "zz.json"
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")

    manager = ServerI18nManager()
    manager._load_locale_file(str(tmp_path), "zz.json", "zz")
    manager.set_locale("zz")
    return manager


def test_loaded_locale_exposes_english_instead_of_the_marker(tmp_path: Path) -> None:
    manager = manager_for(
        tmp_path,
        {
            "common": {
                "save": "[TODO: Translate] Save",
                "cancel": "ביטול",
            }
        },
    )

    assert manager.get_translation("common.save") == "Save"
    assert manager.get_translation("common.cancel") == "ביטול"


def test_interpolation_still_works_after_stripping(tmp_path: Path) -> None:
    manager = manager_for(
        tmp_path,
        {"toast": {"deleted": "[TODO: Translate] Deleted {count} item(s)"}},
    )

    assert manager.get_translation("toast.deleted", {"count": 3}) == "Deleted 3 item(s)"


def test_strip_helper_walks_nested_structures() -> None:
    payload = {
        "a": {"b": "[TODO: Translate] Hello", "c": ["[TODO: Translate] One", "Two"]},
        "count": 2,
        "empty": None,
    }

    assert strip_todo_placeholders(payload) == {
        "a": {"b": "Hello", "c": ["One", "Two"]},
        "count": 2,
        "empty": None,
    }
