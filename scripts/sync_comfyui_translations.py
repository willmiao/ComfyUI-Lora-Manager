#!/usr/bin/env python3
"""Synchronize the ComfyUI extension translation tree from ``locales/en``.

This is the ComfyUI-side counterpart of ``sync_translation_keys.py``. It keeps
the four files ComfyUI reads from a custom node:

    locales/<lang>/{main,nodeDefs,settings,commands}.json

structurally identical to English. New keys are filled with
``[TODO: Translate] <English>`` and keys that no longer exist in English are
removed. The marker is deliberately rendered as-is by both ComfyUI (settings,
node definitions, commands, context-menu keys) and the extension's own
``web/comfyui/i18n.js`` — the same development workflow the LoRA Manager web UI
uses while a language is incomplete.

English is the source language and is never rewritten here; keep it in sync
with the code via ``sync_comfyui_locale_keys.py``. Synced files use two-space
indentation, matching ``locales/en``.

Usage:
    python scripts/sync_comfyui_translations.py                  # all locales
    python scripts/sync_comfyui_translations.py --locale zh      # one; creates it
    python scripts/sync_comfyui_translations.py --check          # CI: no writes
    python scripts/sync_comfyui_translations.py --dry-run        # report only
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, Set, Tuple

ROOT_DIR = Path(__file__).resolve().parents[1]
DEFAULT_LOCALES_DIR = ROOT_DIR / "locales"
REFERENCE_LOCALE = "en"
LOCALE_FILES = ("main.json", "nodeDefs.json", "settings.json", "commands.json")
TODO_PREFIX = "[TODO: Translate] "


def load(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {}
    with path.open(encoding="utf-8") as handle:
        data = json.load(handle)
    if not isinstance(data, dict):
        raise SystemExit(f"{path} must contain a JSON object")
    return data


def merge(reference: Any, target: Any) -> Tuple[Any, int, int]:
    """Merge ``reference`` into ``target``.

    Returns ``(merged, added, removed)`` where ``added`` counts new or
    placeholder leaves and ``removed`` counts keys that only exist in the
    target. Existing translated values are preserved.
    """
    if isinstance(reference, dict):
        source = target if isinstance(target, dict) else {}
        merged: Dict[str, Any] = {}
        added = removed = 0
        for key, ref_value in reference.items():
            if key in source:
                value, child_added, child_removed = merge(ref_value, source[key])
            else:
                value, child_added, child_removed = merge(ref_value, None)
            merged[key] = value
            added += child_added
            removed += child_removed
        removed += len([key for key in source if key not in reference])
        return merged, added, removed

    if isinstance(target, str):
        stripped = target.strip()
        if not stripped:
            return TODO_PREFIX + str(reference), 1, 0
        if stripped.startswith(TODO_PREFIX):
            expected = TODO_PREFIX + str(reference)
            # Refresh a placeholder whose English source changed.
            return expected, int(target != expected), 0
        return target, 0, 0

    return TODO_PREFIX + str(reference), 1, 0


def count_placeholders(value: Any) -> int:
    if isinstance(value, dict):
        return sum(count_placeholders(item) for item in value.values())
    if isinstance(value, str) and value.startswith(TODO_PREFIX):
        return 1
    return 0


def discover_locales(locales_dir: Path) -> list[str]:
    found: list[str] = []
    for path in sorted(locales_dir.iterdir()):
        if not path.is_dir() or path.name == REFERENCE_LOCALE:
            continue
        if any((path / name).exists() for name in LOCALE_FILES):
            found.append(path.name)
    return found


def sync_locale(
    locales_dir: Path,
    locale: str,
    *,
    check: bool,
    dry_run: bool,
    verbose: bool,
) -> Tuple[bool, Set[str]]:
    """Sync one locale. Returns ``(changed, missing_files)``."""
    locale_dir = locales_dir / locale
    if check and not locale_dir.is_dir():
        print(f"{locale}: missing locale directory {locale_dir}")
        return True, set(LOCALE_FILES)

    changed = False
    missing_files: Set[str] = set()
    for name in LOCALE_FILES:
        reference_path = locales_dir / REFERENCE_LOCALE / name
        if not reference_path.exists():
            raise SystemExit(f"reference file missing: {reference_path}")

        reference = load(reference_path)
        target_path = locale_dir / name
        target = load(target_path)
        if not target_path.exists():
            missing_files.add(name)

        merged, added, removed = merge(reference, target)
        file_changed = merged != target or not target_path.exists()
        changed = changed or file_changed

        if not file_changed:
            if verbose:
                print(f"{locale}/{name}: up to date")
            continue

        print(
            f"{locale}/{name}: +{added} added, -{removed} removed"
            + (" (would write)" if check or dry_run else "")
        )
        if check or dry_run:
            continue
        locale_dir.mkdir(parents=True, exist_ok=True)
        target_path.write_text(
            json.dumps(merged, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    return changed, missing_files


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--locales-dir",
        type=Path,
        default=DEFAULT_LOCALES_DIR,
        help=f"locales directory (default: {DEFAULT_LOCALES_DIR})",
    )
    parser.add_argument(
        "--locale",
        action="append",
        dest="locales",
        metavar="LANG",
        help="sync only this locale (repeatable); creates it when missing",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="do not write; exit non-zero when a locale is out of sync",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="report changes without writing",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="with --check, also fail while [TODO: Translate] placeholders remain",
    )
    parser.add_argument("--verbose", "-v", action="store_true")
    args = parser.parse_args()

    locales_dir: Path = args.locales_dir
    if not (locales_dir / REFERENCE_LOCALE).is_dir():
        print(f"missing reference tree: {locales_dir / REFERENCE_LOCALE}", file=sys.stderr)
        return 1

    targets: Iterable[str]
    if args.locales:
        targets = [name for name in args.locales if name != REFERENCE_LOCALE]
    else:
        targets = discover_locales(locales_dir)

    if not targets:
        print("no translated locales found; use --locale <lang> to scaffold one")
        return 0

    any_changed = False
    for locale in targets:
        changed, _ = sync_locale(
            locales_dir,
            locale,
            check=args.check,
            dry_run=args.dry_run,
            verbose=args.verbose,
        )
        any_changed = any_changed or changed

    if args.check and any_changed:
        print(
            "translation tree is out of sync; run "
            "`python scripts/sync_comfyui_translations.py`",
            file=sys.stderr,
        )
        return 1

    if args.check and args.strict:
        pending = []
        for locale in targets:
            for name in LOCALE_FILES:
                path = locales_dir / locale / name
                if not path.exists():
                    continue
                remaining = count_placeholders(load(path))
                if remaining:
                    pending.append((locale, name, remaining))
        if pending:
            for locale, name, remaining in pending:
                print(f"{locale}/{name}: {remaining} untranslated entries")
            print("locale tree still contains [TODO: Translate] entries", file=sys.stderr)
            return 1

    if not any_changed:
        print("all ComfyUI translation files are up to date")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
