#!/usr/bin/env python3
"""Report pending i18n keys (``[TODO: Translate]`` placeholders) per locale.

Usage:
    python scripts/i18n_pending_report.py
    python scripts/i18n_pending_report.py --locale zh-CN
    python scripts/i18n_pending_report.py --all
    python scripts/i18n_pending_report.py --json
    python scripts/i18n_pending_report.py --fail-on-pending

By default this prints a short summary (pending counts, with community-maintained
locales marked as expected). Use ``--locale`` for one locale's pending keys with
their English source, or ``--all`` for the union across maintained locales.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
DEFAULT_LOCALES_DIR = ROOT_DIR / "locales"

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from sync_translation_keys import COMMUNITY_MAINTAINED_LOCALES, TODO_PREFIX  # noqa: E402

MAINTAINED_LOCALE_ORDER = ("zh-CN", "zh-TW", "ja", "ko", "fr", "de", "es", "ru")
REFERENCE_LOCALE = "en"


def load_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def flatten(data: Dict[str, Any], prefix: str = "") -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key, value in data.items():
        full_key = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            out.update(flatten(value, full_key))
        else:
            out[full_key] = value
    return out


def is_pending(value: Any) -> bool:
    return isinstance(value, str) and value.startswith(TODO_PREFIX)


def locale_sort_key(locale: str, maintained: set[str]) -> tuple[int, int, str]:
    if locale in MAINTAINED_LOCALE_ORDER:
        return (0, MAINTAINED_LOCALE_ORDER.index(locale), locale)
    if locale in maintained:
        return (1, 0, locale)
    return (2, 0, locale)


def analyze_locales(locales_dir: Path) -> Dict[str, Any]:
    english = flatten(load_json(locales_dir / f"{REFERENCE_LOCALE}.json"))
    files = sorted(locales_dir.glob("*.json"))
    locale_codes = [path.stem for path in files if path.stem != REFERENCE_LOCALE]
    community = set(COMMUNITY_MAINTAINED_LOCALES)
    maintained = {code for code in locale_codes if code not in community}

    per_locale: Dict[str, Dict[str, Any]] = {}
    for code in sorted(locale_codes, key=lambda item: locale_sort_key(item, maintained)):
        flat = flatten(load_json(locales_dir / f"{code}.json"))
        pending_keys = sorted(key for key, value in flat.items() if is_pending(value))
        per_locale[code] = {
            "pending_keys": pending_keys,
            "maintained": code in maintained,
        }

    return {
        "locales_dir": str(locales_dir),
        "english": english,
        "maintained_locales": sorted(maintained, key=lambda code: locale_sort_key(code, maintained)),
        "community_maintained_locales": sorted(
            (code for code in locale_codes if code in community),
            key=lambda code: locale_sort_key(code, maintained),
        ),
        "locales": per_locale,
    }


def build_details(
    analysis: Dict[str, Any],
    selected_locales: List[str],
    include_all: bool,
) -> Dict[str, Any]:
    en = analysis["english"]
    locales = analysis["locales"]
    details: Dict[str, Any] = {}

    for code in selected_locales:
        keys = locales[code]["pending_keys"]
        details[code] = {key: en.get(key) for key in keys}

    if include_all:
        union: Dict[str, Dict[str, Any]] = {}
        for code in analysis["maintained_locales"]:
            for key in locales[code]["pending_keys"]:
                entry = union.setdefault(key, {"en": en.get(key), "locales": []})
                entry["locales"].append(code)
        details["all"] = {"pending_keys": union}

    return details


def render_json(
    analysis: Dict[str, Any],
    selected_locales: List[str],
    include_all: bool,
) -> str:
    counts = {
        code: {
            "pending": len(info["pending_keys"]),
            "maintained": info["maintained"],
        }
        for code, info in analysis["locales"].items()
    }
    payload: Dict[str, Any] = {
        "locales_dir": analysis["locales_dir"],
        "maintained_locales": analysis["maintained_locales"],
        "community_maintained_locales": analysis["community_maintained_locales"],
        "counts": counts,
        "maintained_pending_total": sum(
            len(analysis["locales"][code]["pending_keys"])
            for code in analysis["maintained_locales"]
        ),
        "community_pending_total": sum(
            len(analysis["locales"][code]["pending_keys"])
            for code in analysis["community_maintained_locales"]
        ),
    }
    if selected_locales or include_all:
        payload["details"] = build_details(analysis, selected_locales, include_all)
    return json.dumps(payload, ensure_ascii=False, indent=2) + "\n"


def render_text(
    analysis: Dict[str, Any],
    selected_locales: List[str],
    include_all: bool,
) -> str:
    lines: List[str] = [
        "Translation pending report",
        f"Locales directory: {analysis['locales_dir']}",
        "",
        f"{'locale':<8} {'pending':>7}  status",
        f"{'-' * 6} {'-' * 7}  {'-' * 21}",
    ]
    for code, info in analysis["locales"].items():
        status = "maintained" if info["maintained"] else "community (not translated)"
        lines.append(f"{code:<8} {len(info['pending_keys']):>7}  {status}")

    maintained_total = sum(
        len(analysis["locales"][code]["pending_keys"])
        for code in analysis["maintained_locales"]
    )
    community_total = sum(
        len(analysis["locales"][code]["pending_keys"])
        for code in analysis["community_maintained_locales"]
    )
    lines.extend([
        "",
        f"Maintained pending total: {maintained_total}",
        f"Community-maintained pending total: {community_total} (expected; rendered in English)",
    ])

    details = build_details(analysis, selected_locales, include_all)

    for code in selected_locales:
        entries = details[code]
        lines.extend(["", f"Pending keys in {code} ({len(entries)}):"])
        if not entries:
            lines.append("  (none)")
        for key, english in entries.items():
            lines.append(f"  {key} = {english}")

    if include_all:
        entries = details["all"]["pending_keys"]
        lines.extend(["", f"Pending keys across maintained locales ({len(entries)}):"])
        if not entries:
            lines.append("  (none)")
        for key, entry in entries.items():
            lines.append(f"  {key} = {entry['en']}")
            lines.append(f"    pending in: {', '.join(entry['locales'])}")

    if not selected_locales and not include_all:
        lines.extend([
            "",
            "Use --locale <code> for one locale's pending keys, or --all for the union across maintained locales.",
        ])

    return "\n".join(lines) + "\n"


def resolve_selected_locales(
    analysis: Dict[str, Any],
    requested: Iterable[str],
) -> List[str]:
    selected: List[str] = []
    known = set(analysis["locales"])
    for raw in requested:
        code = raw.strip()
        if code == "maintained":
            codes = list(analysis["maintained_locales"])
        else:
            if code not in known:
                raise ValueError(
                    f"Unknown locale '{code}'. Available: {', '.join(analysis['locales'])}"
                )
            codes = [code]
        for item in codes:
            if item not in selected:
                selected.append(item)
    return selected


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Report pending [TODO: Translate] keys per locale.",
    )
    parser.add_argument(
        "--locales-dir",
        default=str(DEFAULT_LOCALES_DIR),
        help="Path to the locales directory (default: <repo>/locales)",
    )
    parser.add_argument(
        "--locale",
        action="append",
        default=[],
        metavar="CODE",
        help="List pending keys (with English source) for this locale; repeatable; "
        "use 'maintained' for all maintained locales",
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="List the union of pending keys across maintained locales",
    )
    parser.add_argument("--json", action="store_true", help="Emit JSON instead of text")
    parser.add_argument(
        "--output",
        metavar="PATH",
        help="Write the report to PATH (UTF-8) instead of stdout",
    )
    parser.add_argument(
        "--fail-on-pending",
        action="store_true",
        help="Exit 1 when any maintained locale has pending keys (community locales excluded)",
    )
    args = parser.parse_args(argv)

    locales_dir = Path(args.locales_dir).resolve()
    if not (locales_dir / f"{REFERENCE_LOCALE}.json").is_file():
        print(f"ERROR: {locales_dir / (REFERENCE_LOCALE + '.json')} not found", file=sys.stderr)
        return 2

    analysis = analyze_locales(locales_dir)
    try:
        selected_locales = resolve_selected_locales(analysis, args.locale)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    if args.json:
        output = render_json(analysis, selected_locales, args.all)
    else:
        output = render_text(analysis, selected_locales, args.all)

    if args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(output, encoding="utf-8", newline="\n")
    else:
        # Keep Unicode translations intact even when the console encoding is GBK.
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except Exception:
            pass
        sys.stdout.write(output)

    maintained_total = sum(
        len(analysis["locales"][code]["pending_keys"])
        for code in analysis["maintained_locales"]
    )
    if args.fail_on_pending and maintained_total > 0:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
