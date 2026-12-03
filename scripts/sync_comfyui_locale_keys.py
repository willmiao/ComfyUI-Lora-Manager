#!/usr/bin/env python3
"""Keep `locales/en/main.json` in sync with the `t()` calls in `web/comfyui`.

The ComfyUI extension passes the English source text at every call site
(`t("key", "English")`). Those literal pairs are the authoritative English
catalog for the JavaScript layer; this script folds them into
`locales/en/main.json` under `loraManager`, next to the host-read sections
(`settingsCategories`, `contextMenu`).

Keys that cannot be extracted statically (a variable key, e.g. the label table
in `loras_widget_menu.js`) are preserved from the existing file, so the script
only adds or updates literal keys.

Usage:
    python scripts/sync_comfyui_locale_keys.py           # rewrite the catalog
    python scripts/sync_comfyui_locale_keys.py --check   # fail when stale
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict

ROOT_DIR = Path(__file__).resolve().parents[1]
WEB_DIR = ROOT_DIR / "web" / "comfyui"
CATALOG = ROOT_DIR / "locales" / "en" / "main.json"

# Deliberately limited to a single-line string/string pair: those are the calls
# that can be extracted unambiguously. Anything else is authored by hand.
CALL = re.compile(
    r'\bt\(\s*"(?P<key>(?:[^"\\]|\\.)*)"\s*,\s*"(?P<fallback>(?:[^"\\]|\\.)*)"'
)


def _literal(value: str) -> str:
    return json.loads(f'"{value}"')


def collect_calls() -> Dict[str, str]:
    calls: Dict[str, str] = {}
    for path in sorted(WEB_DIR.glob("*.js")):
        source = path.read_text(encoding="utf-8")
        for match in CALL.finditer(source):
            key = _literal(match.group("key"))
            fallback = _literal(match.group("fallback"))
            previous = calls.get(key)
            if previous is not None and previous != fallback:
                raise SystemExit(
                    f"{path.name}: t({key!r}) uses two different English "
                    f"fallbacks: {previous!r} and {fallback!r}"
                )
            calls[key] = fallback
    return calls


def nest(flat: Dict[str, str]) -> Dict[str, Any]:
    root: Dict[str, Any] = {}
    for key, value in sorted(flat.items()):
        parts = key.split(".")
        node = root
        for part in parts[:-1]:
            node = node.setdefault(part, {})
            if not isinstance(node, dict):
                raise SystemExit(f"key path collision at {key!r}")
        node[parts[-1]] = value
    return root


def flatten(messages: Dict[str, Any], prefix: str = "") -> Dict[str, str]:
    flat: Dict[str, str] = {}
    for key, value in messages.items():
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            flat.update(flatten(value, path))
        else:
            flat[path] = value
    return flat


def build() -> Dict[str, Any]:
    current = json.loads(CATALOG.read_text(encoding="utf-8"))
    messages = flatten(current.get("loraManager", {}))
    calls = collect_calls()

    for key, fallback in calls.items():
        existing = messages.get(key)
        if existing is not None and existing != fallback:
            raise SystemExit(
                f"locales/en/main.json has {key!r} = {existing!r}, "
                f"but the call site says {fallback!r}"
            )
        messages[key] = fallback

    return {
        "loraManager": nest(messages),
        "settingsCategories": current.get("settingsCategories", {}),
        "contextMenu": current.get("contextMenu", {}),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="do not write; exit non-zero when the catalog is stale",
    )
    args = parser.parse_args()

    document = build()
    rendered = json.dumps(document, ensure_ascii=False, indent=2) + "\n"
    if args.check:
        if CATALOG.read_text(encoding="utf-8") != rendered:
            print(
                "locales/en/main.json is stale; run "
                "`python scripts/sync_comfyui_locale_keys.py`",
                file=sys.stderr,
            )
            return 1
        print("locales/en/main.json is up to date")
        return 0

    CATALOG.write_text(rendered, encoding="utf-8")
    print(f"wrote {CATALOG.relative_to(ROOT_DIR)} ({len(flatten(document['loraManager']))} keys)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
