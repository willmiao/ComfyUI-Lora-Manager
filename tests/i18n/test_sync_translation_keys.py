"""Tests for ``scripts/sync_translation_keys.py``.

The script keeps every ``locales/<lang>.json`` structurally identical to
``en.json``. New keys become ``[TODO: Translate] <English>`` placeholders,
existing translations are preserved, obsolete keys are dropped, and a
placeholder whose English source was reworded is refreshed so the runtime
fallback never shows stale copy.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from types import ModuleType
from typing import Any, Dict

ROOT_DIR = Path(__file__).resolve().parents[2]
SCRIPT = ROOT_DIR / "scripts" / "sync_translation_keys.py"


def load_script() -> ModuleType:
    spec = importlib.util.spec_from_file_location("sync_translation_keys", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write_json(path: Path, payload: Dict[str, Any], indent: int) -> None:
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=indent) + "\n",
        encoding="utf-8",
    )


def synchronize(
    tmp_path: Path,
    english: Dict[str, Any],
    hebrew: Dict[str, Any],
    *,
    dry_run: bool = False,
) -> Dict[str, Any]:
    locales = tmp_path / "locales"
    locales.mkdir()
    write_json(locales / "en.json", english, 2)
    write_json(locales / "he.json", hebrew, 4)

    synchronizer = load_script().TranslationKeySynchronizer(str(locales))
    synchronizer.target_locales = ["he"]
    assert synchronizer.synchronize_all(dry_run=dry_run) is True

    return json.loads((locales / "he.json").read_text(encoding="utf-8"))


def test_new_keys_become_translation_placeholders(tmp_path: Path) -> None:
    result = synchronize(
        tmp_path,
        {"keep": "Keep", "new": "New label"},
        {"keep": "שמור"},
    )

    assert result["keep"] == "שמור"
    assert result["new"] == "[TODO: Translate] New label"


def test_placeholder_is_rewritten_when_the_english_source_changes(tmp_path: Path) -> None:
    result = synchronize(
        tmp_path,
        {"key": "Revised English"},
        {"key": "[TODO: Translate] Old English"},
    )

    assert result["key"] == "[TODO: Translate] Revised English"


def test_translated_values_are_never_rewritten_by_the_sync(tmp_path: Path) -> None:
    result = synchronize(
        tmp_path,
        {"key": "Revised English"},
        {"key": "תרגום קיים"},
    )

    assert result["key"] == "תרגום קיים"


def test_obsolete_keys_are_removed(tmp_path: Path) -> None:
    result = synchronize(
        tmp_path,
        {"key": "Key"},
        {"key": "מפתח", "old": "ישן"},
    )

    assert result == {"key": "מפתח"}


def test_output_keeps_the_translated_locale_layout(tmp_path: Path) -> None:
    synchronize(tmp_path, {"a": {"b": "B"}}, {"a": {"b": "ב"}})

    raw = (tmp_path / "locales" / "he.json").read_text(encoding="utf-8")
    canonical = (
        json.dumps({"a": {"b": "ב"}}, ensure_ascii=False, indent=4) + "\n"
    )
    assert raw == canonical


def test_dry_run_reports_without_writing(tmp_path: Path) -> None:
    result = synchronize(
        tmp_path,
        {"new": "New"},
        {},
        dry_run=True,
    )

    assert result == {}


def test_community_maintained_locales_are_part_of_the_sync_targets() -> None:
    """A locale added to the community list must also be structurally synced."""

    module = load_script()
    targets = set(module.TranslationKeySynchronizer(".").target_locales)

    assert set(module.COMMUNITY_MAINTAINED_LOCALES) <= targets
