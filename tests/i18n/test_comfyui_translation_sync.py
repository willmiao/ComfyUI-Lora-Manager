"""Tests for the ComfyUI translation sync script.

The script mirrors ``sync_translation_keys.py`` for the tree ComfyUI reads:
``locales/<lang>/{main,nodeDefs,settings,commands}.json``. It fills new keys
with ``[TODO: Translate] <English>`` and drops obsolete ones.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict

import pytest

ROOT_DIR = Path(__file__).resolve().parents[2]
SCRIPT = ROOT_DIR / "scripts" / "sync_comfyui_translations.py"


def write_json(path: Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def make_tree(tmp_path: Path) -> Path:
    locales = tmp_path / "locales"
    en = locales / "en"
    write_json(en / "main.json", {
        "loraManager": {"greeting": "Hello"},
        "settingsCategories": {"Cat": "Cat"},
        "contextMenu": {"Menu Item": "Menu Item"},
    })
    write_json(en / "nodeDefs.json", {"Node": {"display_name": "Node"}})
    write_json(en / "settings.json", {"setting_key": {"name": "Name"}})
    write_json(en / "commands.json", {"Command_Id": {"label": "Label"}})
    return locales


def run_sync(locales: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--locales-dir", str(locales), *args],
        capture_output=True,
        text=True,
        check=False,
    )


def load(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def test_scaffolds_a_new_locale_with_translation_todos(tmp_path: Path) -> None:
    locales = make_tree(tmp_path)

    result = run_sync(locales, "--locale", "zh")
    assert result.returncode == 0, result.stderr

    assert (locales / "zh" / "main.json").exists()
    assert (locales / "zh" / "nodeDefs.json").exists()
    assert (locales / "zh" / "settings.json").exists()
    assert (locales / "zh" / "commands.json").exists()

    main = load(locales / "zh" / "main.json")
    assert main["loraManager"]["greeting"] == "[TODO: Translate] Hello"
    assert main["settingsCategories"]["Cat"] == "[TODO: Translate] Cat"
    assert main["contextMenu"]["Menu Item"] == "[TODO: Translate] Menu Item"
    assert load(locales / "zh" / "settings.json")["setting_key"]["name"] == "[TODO: Translate] Name"
    assert (locales / "zh" / "main.json").read_text(encoding="utf-8").endswith("\n")


def test_preserves_translations_and_removes_obsolete_keys(tmp_path: Path) -> None:
    locales = make_tree(tmp_path)
    write_json(locales / "zh" / "main.json", {
        "loraManager": {"greeting": "你好", "old_key": "旧文案"},
    })

    result = run_sync(locales, "--locale", "zh")
    assert result.returncode == 0, result.stderr

    main = load(locales / "zh" / "main.json")
    assert main["loraManager"]["greeting"] == "你好"
    assert "old_key" not in main["loraManager"]
    assert main["settingsCategories"]["Cat"] == "[TODO: Translate] Cat"

    node_defs = load(locales / "zh" / "nodeDefs.json")
    assert node_defs["Node"]["display_name"] == "[TODO: Translate] Node"


def test_refreshes_a_placeholder_whose_english_changed(tmp_path: Path) -> None:
    locales = make_tree(tmp_path)
    write_json(locales / "zh" / "main.json", {
        "loraManager": {"greeting": "[TODO: Translate] Old greeting"},
        "settingsCategories": {"Cat": "类别"},
        "contextMenu": {"Menu Item": "菜单项"},
    })

    result = run_sync(locales, "--locale", "zh")
    assert result.returncode == 0, result.stderr

    main = load(locales / "zh" / "main.json")
    assert main["loraManager"]["greeting"] == "[TODO: Translate] Hello"
    # Real translations are preserved; change detection stays a manual step,
    # matching the web UI pipeline.
    assert main["settingsCategories"]["Cat"] == "类别"


def test_check_mode_reports_out_of_sync_without_writing(tmp_path: Path) -> None:
    locales = make_tree(tmp_path)
    write_json(locales / "zh" / "main.json", {"loraManager": {"greeting": "你好"}})
    before = (locales / "zh" / "main.json").read_text(encoding="utf-8")

    result = run_sync(locales, "--locale", "zh", "--check")
    assert result.returncode == 1
    assert "out of sync" in result.stderr
    assert (locales / "zh" / "main.json").read_text(encoding="utf-8") == before
    assert not (locales / "zh" / "nodeDefs.json").exists()

    assert run_sync(locales, "--locale", "zh").returncode == 0
    assert run_sync(locales, "--locale", "zh", "--check").returncode == 0


def test_check_mode_reports_a_missing_locale_directory(tmp_path: Path) -> None:
    locales = make_tree(tmp_path)

    result = run_sync(locales, "--locale", "fr", "--check")
    assert result.returncode == 1
    assert not (locales / "fr").exists()


def test_dry_run_does_not_create_files(tmp_path: Path) -> None:
    locales = make_tree(tmp_path)

    result = run_sync(locales, "--locale", "zh", "--dry-run")
    assert result.returncode == 0
    assert not (locales / "zh").exists()


def test_without_locales_reports_nothing_to_do(tmp_path: Path) -> None:
    locales = make_tree(tmp_path)

    result = run_sync(locales)
    assert result.returncode == 0
    assert "no translated locales" in result.stdout


def _translate_all(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _translate_all(item) for key, item in value.items()}
    if isinstance(value, str) and value.startswith("[TODO: Translate] "):
        return value[len("[TODO: Translate] "):]
    return value


def test_strict_check_reports_remaining_placeholders(tmp_path: Path) -> None:
    locales = make_tree(tmp_path)
    run_sync(locales, "--locale", "zh")

    result = run_sync(locales, "--locale", "zh", "--check", "--strict")
    assert result.returncode == 1
    assert "untranslated entries" in result.stdout

    for name in ("main.json", "nodeDefs.json", "settings.json", "commands.json"):
        path = locales / "zh" / name
        write_json(path, _translate_all(load(path)))

    result = run_sync(locales, "--locale", "zh", "--check", "--strict")
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("file_name", ["main.json", "nodeDefs.json", "settings.json", "commands.json"])
def test_scaffolded_files_use_two_space_indent(tmp_path: Path, file_name: str) -> None:
    locales = make_tree(tmp_path)
    run_sync(locales, "--locale", "zh")

    text = (locales / "zh" / file_name).read_text(encoding="utf-8")
    assert '\n  "' in text or text.startswith('{\n  "')
