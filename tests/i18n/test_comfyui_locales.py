"""ComfyUI-side localization catalogs and `t()` key usage.

The ComfyUI extension keeps its own translation tree under ``locales/<lang>/``
(the layout ComfyUI's ``/api/i18n`` endpoint reads). English is the source
language: every ``t("key", "English")`` call in ``web/comfyui`` must resolve to
the same English text in ``locales/en/main.json``, so a stale key or a renamed
fallback is caught here instead of silently rendering a raw key at runtime.
"""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path
from typing import Any, Dict, Iterable

import pytest

ROOT_DIR = Path(__file__).resolve().parents[2]
LOCALES_DIR = ROOT_DIR / "locales"
WEB_DIR = ROOT_DIR / "web" / "comfyui"

LOCALE_FILES = ("main.json", "nodeDefs.json", "settings.json", "commands.json")

T_CALL = re.compile(
    r'\bt\(\s*"(?P<key>(?:[^"\\]|\\.)*)"\s*,\s*"(?P<fallback>(?:[^"\\]|\\.)*)"',
    re.DOTALL,
)


def _load(path: Path) -> Dict[str, Any]:
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def _literal(value: str) -> str:
    return json.loads(f'"{value}"')


def _comfy_locale_dirs() -> Iterable[Path]:
    return sorted(
        path
        for path in LOCALES_DIR.iterdir()
        if path.is_dir()
        and any((path / name).exists() for name in LOCALE_FILES)
    )


def _flatten(messages: Dict[str, Any], prefix: str = "") -> Dict[str, str]:
    flat: Dict[str, str] = {}
    for key, value in messages.items():
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            flat.update(_flatten(value, path))
        else:
            flat[path] = value
    return flat


def _t_calls() -> Dict[str, str]:
    calls: Dict[str, str] = {}
    for path in sorted(WEB_DIR.glob("*.js")):
        source = path.read_text(encoding="utf-8")
        for match in T_CALL.finditer(source):
            key = _literal(match.group("key"))
            fallback = _literal(match.group("fallback"))
            previous = calls.get(key)
            assert previous is None or previous == fallback, (
                f"{path.name}: t({key!r}) uses two different English fallbacks: "
                f"{previous!r} and {fallback!r}"
            )
            calls[key] = fallback
    return calls


def test_english_catalogs_are_valid_json() -> None:
    for name in LOCALE_FILES:
        data = _load(LOCALES_DIR / "en" / name)
        assert isinstance(data, dict) and data, f"locales/en/{name} is empty"


def test_t_keys_exist_in_english_catalog() -> None:
    catalog = _flatten(_load(LOCALES_DIR / "en" / "main.json")["loraManager"])
    missing = []
    mismatched = []
    for key, fallback in _t_calls().items():
        if key not in catalog:
            missing.append(key)
        elif catalog[key] != fallback:
            mismatched.append((key, catalog[key], fallback))

    assert not missing, f"missing keys in locales/en/main.json: {sorted(missing)}"
    assert not mismatched, f"English text drifted from the call site: {mismatched}"


def test_english_catalog_has_no_placeholders() -> None:
    # English is the source language; a placeholder there would mean the sync
    # scripts wrote into the reference tree.
    offenders = []
    for name in LOCALE_FILES:
        for key, value in _flatten(_load(LOCALES_DIR / "en" / name)).items():
            if "[TODO: Translate]" in str(value):
                offenders.append(f"en/{name}:{key}")
    assert not offenders, f"English catalog contains translation placeholders: {offenders}"


def test_settings_keys_are_normalized_ids() -> None:
    settings = _load(LOCALES_DIR / "en" / "settings.json")
    dotted = [key for key in settings if "." in key]
    assert not dotted, f"settings.json keys must replace dots with underscores: {dotted}"


def _node_names() -> set[str]:
    names: set[str] = set()
    for path in sorted((ROOT_DIR / "py" / "nodes").glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for cls in (node for node in tree.body if isinstance(node, ast.ClassDef)):
            for stmt in cls.body:
                if not isinstance(stmt, ast.Assign):
                    continue
                for target in stmt.targets:
                    if (
                        isinstance(target, ast.Name)
                        and target.id == "NAME"
                        and isinstance(stmt.value, ast.Constant)
                        and isinstance(stmt.value.value, str)
                    ):
                        names.add(stmt.value.value)
    return names


def test_node_defs_cover_every_discovered_node_identity() -> None:
    node_defs = _load(LOCALES_DIR / "en" / "nodeDefs.json")
    assert all("display_name" in entry for entry in node_defs.values())

    names = _node_names()
    assert names, "no node NAME constants found under py/nodes"
    missing = sorted(names - set(node_defs))
    stale = sorted(set(node_defs) - names)
    assert not missing, f"locales/en/nodeDefs.json is missing nodes: {missing}"
    assert not stale, f"locales/en/nodeDefs.json has stale node entries: {stale}"


@pytest.mark.parametrize("locale_dir", list(_comfy_locale_dirs()))
def test_comfy_locales_match_english_structure(locale_dir: Path) -> None:
    # `sync_comfyui_translations.py` keeps every locale structurally identical
    # to English (untranslated leaves become `[TODO: Translate]`), so a missing
    # or extra key means the sync script was not run.
    if locale_dir.name == "en":
        return
    for name in LOCALE_FILES:
        reference = _flatten(_load(LOCALES_DIR / "en" / name))
        translated = _flatten(_load(locale_dir / name))
        missing = sorted(set(reference) - set(translated))
        extra = sorted(set(translated) - set(reference))
        assert not missing, f"{locale_dir.name}/{name} is missing keys: {missing}"
        assert not extra, f"{locale_dir.name}/{name} has keys absent from English: {extra}"
