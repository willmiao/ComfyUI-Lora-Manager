#!/usr/bin/env python3
"""
Find and repair recipes whose preview image is missing.

LoRA Manager stores each recipe as ``<id>.recipe.json`` with its preview
image (normally ``<id>.webp``) next to it. On scan it logs::

    Recipe image not found and no local sibling: F:\\...\\<id>.webp

when the image referenced by the JSON's ``file_path`` is gone and no
same-named image sits beside the JSON. This script reports every recipe whose
image is missing and can apply the fixes that do not require guessing:

* ``file_path`` points at a missing image, but an image with the same name
  sits beside the recipe JSON (the scanner's own "local sibling" repair).
* An image with the same filename stem but another media extension sits
  beside the JSON (or at the stored location).
* The image is found elsewhere under the recipes directory or a
  ``--search-root``; ``--apply`` copies it next to the JSON and points
  ``file_path`` at the copy.

Recipes whose image cannot be found anywhere are left untouched by default.
``--remove-missing`` moves their ``.recipe.json`` files into a backup folder
outside the recipes directory so LoRA Manager stops listing them; the backup
folder can be deleted once you are sure.

It never deletes recipe JSONs or model files. A running ComfyUI picks up the
repaired paths after the Recipes cache is refreshed.

Usage::

    # Report only (default)
    python scripts/repair_recipe_images.py

    # Also fix what can be fixed without guessing
    python scripts/repair_recipe_images.py --apply

    # Point at a specific library and search another folder for lost images
    python scripts/repair_recipe_images.py \\
        --recipes-dir "F:\\Ai\\Models\\recipes" \\
        --search-root "F:\\Ai\\Models" --apply

    # Save a report to send with a support request
    python scripts/repair_recipe_images.py --json-report recipe_images.json

    # After repairing what can be repaired, move recipe JSONs whose image is
    # still missing out of the recipes folder (a backup folder is created next
    # to it by default; pass --backup-dir to choose another location)
    python scripts/repair_recipe_images.py --apply --remove-missing

Exit code is ``0`` when nothing is left to fix and ``1`` when unresolved
problems remain (or ``--apply`` failed for an item).
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import stat
import sys
import tempfile
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, Sequence

from platformdirs import user_config_dir

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger(__name__)

APP_NAME = "ComfyUI-LoRA-Manager"

# Extensions LoRA Manager can store as a recipe preview.
MEDIA_EXTENSIONS = {
    ".webp",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".bmp",
    ".mp4",
    ".webm",
    ".mov",
}

# Directories that never hold recipe previews; skip them when searching.
SKIP_DIR_NAMES = {
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "$RECYCLE.BIN",
    "System Volume Information",
}


@dataclass
class Finding:
    """One recipe JSON and what the script found for its preview image."""

    json_path: Path
    recipe_id: str
    title: str
    status: str
    file_path: str
    candidates: list[Path] = field(default_factory=list)
    source_path: str = ""
    new_file_path: str = ""
    applied: bool = False
    removed: bool = False
    removed_to: str = ""
    error: str = ""


# ── settings / paths (same lookup as the other helper scripts) ───────────────


def _load_json(path: Path) -> dict[str, Any]:
    try:
        with path.open("r", encoding="utf-8") as handle:
            payload = json.load(handle)
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return {}
    return payload if isinstance(payload, dict) else {}


def resolve_settings_path() -> Path:
    repo_root = Path(__file__).parent.parent.resolve()
    portable = repo_root / "settings.json"
    if portable.exists():
        payload = _load_json(portable)
        if payload.get("use_portable_settings") is True:
            return portable
    return Path(user_config_dir(APP_NAME, appauthor=False)) / "settings.json"


def _expand_path(value: str) -> str:
    return os.path.abspath(
        os.path.normpath(os.path.expanduser(value.strip()))
    )


def _library_sources(settings: dict[str, Any]) -> list[dict[str, Any]]:
    """Return settings dicts to read library-scoped values from, active first."""

    sources: list[dict[str, Any]] = []
    active_name = settings.get("active_library") or "default"
    libraries = settings.get("libraries")
    if isinstance(libraries, dict):
        library = libraries.get(active_name)
        if isinstance(library, dict):
            sources.append(library)
    sources.append(settings)
    return sources


def _normalize_path_list(value: Any) -> list[str]:
    if isinstance(value, str):
        return [_expand_path(value)] if value.strip() else []
    if isinstance(value, list):
        return [
            _expand_path(item)
            for item in value
            if isinstance(item, str) and item.strip()
        ]
    return []


def resolve_recipes_dir(settings: dict[str, Any], override: str | None) -> str:
    """Resolve the recipes directory the way LoRA Manager does."""

    if override:
        return _expand_path(override)

    sources = _library_sources(settings)

    for source in sources:
        value = source.get("recipes_path")
        if isinstance(value, str) and value.strip():
            return _expand_path(value)

    for source in sources:
        folder_paths = source.get("folder_paths")
        if not isinstance(folder_paths, dict):
            continue
        lora_roots = _normalize_path_list(folder_paths.get("loras"))
        if lora_roots:
            first_root = sorted(lora_roots, key=str.casefold)[0]
            return os.path.abspath(os.path.join(first_root, "recipes"))

    for source in sources:
        value = source.get("default_lora_root")
        if isinstance(value, str) and value.strip():
            return os.path.abspath(
                os.path.join(_expand_path(value), "recipes")
            )

    return ""


# ── discovery ────────────────────────────────────────────────────────────────


def discover_recipe_jsons(recipes_dir: str) -> list[Path]:
    """Recursively find all ``*.recipe.json`` files under *recipes_dir*."""

    found: list[Path] = []
    for root, dirnames, filenames in os.walk(recipes_dir):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIR_NAMES)
        for filename in sorted(filenames):
            if filename.lower().endswith(".recipe.json"):
                found.append(Path(root) / filename)
    return found


class _DirectoryMediaIndex:
    """Cached per-directory listing of media files, keyed by name and stem."""

    def __init__(self) -> None:
        self._by_name: dict[str, list[Path]] = {}
        self._by_stem: dict[str, list[Path]] = {}

    def scan(self, directory: str) -> None:
        key = os.path.normcase(os.path.abspath(directory))
        if key in self._by_name:
            return
        names: dict[str, list[Path]] = {}
        stems: dict[str, list[Path]] = {}
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    if not entry.is_file():
                        continue
                    path = Path(entry.path)
                    if path.suffix.lower() not in MEDIA_EXTENSIONS:
                        continue
                    names.setdefault(path.name.lower(), []).append(path)
                    stems.setdefault(path.stem.lower(), []).append(path)
        except OSError:
            pass
        self._by_name[key] = names
        self._by_stem[key] = stems

    def by_name(self, directory: str, filename: str) -> list[Path]:
        self.scan(directory)
        key = os.path.normcase(os.path.abspath(directory))
        return self._by_name[key].get(filename.lower(), [])

    def by_stem(self, directory: str, stem: str) -> list[Path]:
        self.scan(directory)
        key = os.path.normcase(os.path.abspath(directory))
        return self._by_stem[key].get(stem.lower(), [])


def _dedupe_paths(paths: Iterable[Path]) -> list[Path]:
    seen: set[str] = set()
    result: list[Path] = []
    for path in paths:
        key = os.path.normcase(os.path.abspath(str(path)))
        if key in seen:
            continue
        seen.add(key)
        result.append(path)
    return result


def _basename_any_separator(path: str) -> str:
    """Return the final path component, accepting both / and \\ separators.

    Recipes can be shared between Windows and Linux installs, so a stored
    Windows path must still expose its image filename when this script runs
    somewhere else.
    """

    normalized = path.replace("\\", "/").rstrip("/")
    return normalized.rsplit("/", 1)[-1]


def _stored_dir_candidates(file_path: str) -> list[str]:
    """Directories that may hold the stored image on this machine."""

    candidates: list[str] = []
    for candidate in (
        os.path.dirname(file_path),
        os.path.dirname(file_path.replace("\\", "/")),
    ):
        if candidate and os.path.isdir(candidate):
            expanded = os.path.abspath(candidate)
            if expanded not in candidates:
                candidates.append(expanded)
    return candidates


def _find_in_search_roots(
    stems: set[str], roots: Sequence[str]
) -> dict[str, list[Path]]:
    """Walk *roots* and collect media files whose stem is in *stems*."""

    matches: dict[str, list[Path]] = {stem: [] for stem in stems}
    if not stems:
        return matches

    for root in roots:
        if not os.path.isdir(root):
            continue
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIR_NAMES]
            for filename in filenames:
                path = Path(dirpath) / filename
                if path.suffix.lower() not in MEDIA_EXTENSIONS:
                    continue
                stem = path.stem.lower()
                if stem in matches:
                    matches[stem].append(path)

    return {stem: _dedupe_paths(paths) for stem, paths in matches.items()}


# ── inspection / repair ──────────────────────────────────────────────────────


def inspect_recipes(
    recipes_dir: str,
    search_roots: Sequence[str],
) -> list[Finding]:
    """Inspect every recipe JSON and classify its preview image state."""

    media_index = _DirectoryMediaIndex()
    findings: list[Finding] = []
    pending_search: list[tuple[Finding, str]] = []

    for json_path in discover_recipe_jsons(recipes_dir):
        try:
            with json_path.open("r", encoding="utf-8") as handle:
                payload = json.load(handle)
        except Exception as exc:
            findings.append(
                Finding(
                    json_path=json_path,
                    recipe_id=json_path.name[: -len(".recipe.json")],
                    title="",
                    status="invalid_json",
                    file_path="",
                    error=str(exc),
                )
            )
            continue

        if not isinstance(payload, dict):
            findings.append(
                Finding(
                    json_path=json_path,
                    recipe_id=json_path.name[: -len(".recipe.json")],
                    title="",
                    status="invalid_json",
                    file_path="",
                    error="recipe JSON is not an object",
                )
            )
            continue

        recipe_id = str(payload.get("id") or json_path.name[: -len(".recipe.json")])
        title = str(payload.get("title") or "")
        source_path = str(payload.get("source_path") or "")
        file_path = payload.get("file_path")

        finding = Finding(
            json_path=json_path,
            recipe_id=recipe_id,
            title=title,
            status="ok",
            file_path=file_path if isinstance(file_path, str) else "",
            source_path=source_path,
        )

        if not isinstance(file_path, str) or not file_path.strip():
            finding.status = "no_file_path"
            findings.append(finding)
            continue

        if os.path.exists(file_path):
            findings.append(finding)
            continue

        json_dir = str(json_path.parent)
        stored_dirs = _stored_dir_candidates(file_path)
        stored_name = _basename_any_separator(file_path)
        stored_stem = os.path.splitext(stored_name)[0]

        exact = media_index.by_name(json_dir, stored_name)
        if len(exact) == 1:
            finding.status = "fix_sibling"
            finding.candidates = exact
            findings.append(finding)
            continue
        if len(exact) > 1:
            finding.status = "ambiguous"
            finding.candidates = exact
            findings.append(finding)
            continue

        nearby: list[Path] = []
        for directory in [json_dir, *stored_dirs]:
            nearby.extend(media_index.by_stem(directory, stored_stem))
        nearby = _dedupe_paths(nearby)
        if len(nearby) == 1:
            finding.status = "fix_extension"
            finding.candidates = nearby
            findings.append(finding)
            continue
        if len(nearby) > 1:
            finding.status = "ambiguous"
            finding.candidates = nearby
            findings.append(finding)
            continue

        finding.status = "missing"
        findings.append(finding)
        pending_search.append((finding, stored_stem))

    if pending_search:
        roots = [recipes_dir, *search_roots]
        match_map = _find_in_search_roots(
            {stem for _, stem in pending_search}, roots
        )
        for finding, stem in pending_search:
            candidates = match_map.get(stem, [])
            if len(candidates) == 1:
                finding.status = "found_elsewhere"
                finding.candidates = candidates
            elif len(candidates) > 1:
                finding.status = "ambiguous"
                finding.candidates = candidates

    return findings


def _write_recipe_json(
    json_path: Path,
    expected_old_file_path: str,
    new_file_path: str,
) -> None:
    """Atomically update only ``file_path`` in a recipe JSON."""

    with json_path.open("r", encoding="utf-8") as handle:
        payload = json.load(handle)

    if payload.get("file_path") != expected_old_file_path:
        raise ValueError("file_path changed since the scan; refusing to overwrite")

    payload["file_path"] = new_file_path

    original_mode = stat.S_IMODE(json_path.stat().st_mode)
    fd, tmp_name = tempfile.mkstemp(
        prefix=".recipe-repair-", suffix=".json", dir=str(json_path.parent)
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=4, ensure_ascii=False)
        os.chmod(tmp_name, original_mode)
        os.replace(tmp_name, json_path)
    except Exception:
        try:
            os.remove(tmp_name)
        except OSError:
            pass
        raise


def apply_finding(finding: Finding) -> bool:
    """Apply the fix for *finding*. Returns True when it was repaired."""

    if finding.status not in {
        "fix_sibling",
        "fix_extension",
        "found_elsewhere",
    }:
        return False

    if not finding.candidates:
        return False

    candidate = finding.candidates[0]
    json_dir = finding.json_path.parent

    try:
        if finding.status == "found_elsewhere":
            target = json_dir / candidate.name
            if os.path.exists(target):
                finding.error = (
                    f"cannot copy {candidate}: {target} already exists"
                )
                return False
            shutil.copy2(candidate, target)
            new_file_path = os.path.abspath(os.path.normpath(str(target)))
        else:
            new_file_path = os.path.abspath(os.path.normpath(str(candidate)))

        _write_recipe_json(
            finding.json_path,
            expected_old_file_path=finding.file_path,
            new_file_path=new_file_path,
        )
    except Exception as exc:
        finding.error = str(exc)
        return False

    finding.new_file_path = new_file_path
    finding.applied = True
    return True


def default_backup_dir(recipes_dir: str) -> str:
    """Return a timestamped backup folder beside the recipes directory."""

    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    return f"{os.path.normpath(recipes_dir)}_removed_missing_images_{stamp}"


def validate_backup_dir(recipes_dir: str, backup_dir: str) -> None:
    """Refuse a backup directory LoRA Manager would still scan."""

    recipes_key = os.path.normcase(os.path.abspath(recipes_dir))
    backup_key = os.path.normcase(os.path.abspath(backup_dir))
    try:
        common = os.path.commonpath([recipes_key, backup_key])
    except ValueError:
        # Windows: different drives have no common root, so it is outside.
        return
    if common == recipes_key:
        raise ValueError(
            "Backup directory must be outside the recipes directory: "
            f"{backup_dir}"
        )


def remove_missing_recipes(
    findings: Sequence[Finding],
    recipes_dir: str,
    backup_dir: str,
) -> tuple[int, int]:
    """Move recipe JSONs whose image is missing into *backup_dir*.

    Returns ``(moved, failed)``. Relative folder placement under the recipes
    directory is preserved so a removed recipe JSON stays easy to identify.
    """

    moved = 0
    failed = 0
    for finding in findings:
        if finding.status != "missing":
            continue
        try:
            relative_path = os.path.relpath(finding.json_path, recipes_dir)
            target_path = os.path.normpath(
                os.path.join(backup_dir, relative_path)
            )
            if os.path.exists(target_path):
                raise FileExistsError(
                    f"backup target already exists: {target_path}"
                )
            os.makedirs(os.path.dirname(target_path), exist_ok=True)
            shutil.move(str(finding.json_path), target_path)
        except Exception as exc:
            finding.error = str(exc)
            failed += 1
            continue

        finding.removed = True
        finding.removed_to = os.path.abspath(target_path)
        moved += 1
    return moved, failed


# ── reporting ────────────────────────────────────────────────────────────────


def _summary(findings: Sequence[Finding]) -> dict[str, int]:
    summary: dict[str, int] = {}
    for finding in findings:
        summary[finding.status] = summary.get(finding.status, 0) + 1
    return summary


FIXABLE = {"fix_sibling", "fix_extension", "found_elsewhere"}
UNRESOLVED = {"missing", "ambiguous", "no_file_path", "invalid_json"}


def print_findings(findings: Sequence[Finding]) -> None:
    for finding in findings:
        if finding.status == "ok":
            continue

        if finding.removed:
            logger.info(
                "[REMOVED] %s\n    moved to: %s",
                finding.json_path,
                finding.removed_to,
            )
        elif finding.status == "fix_sibling":
            action = "fixed" if finding.applied else "would fix"
            logger.info(
                "[SIBLING] %s\n    stored: %s\n    %s -> %s",
                finding.json_path,
                finding.file_path,
                action,
                finding.new_file_path or finding.candidates[0],
            )
        elif finding.status == "fix_extension":
            action = "fixed" if finding.applied else "would fix"
            logger.info(
                "[EXTENSION] %s\n    stored: %s\n    %s -> %s",
                finding.json_path,
                finding.file_path,
                action,
                finding.new_file_path or finding.candidates[0],
            )
        elif finding.status == "found_elsewhere":
            action = "copied" if finding.applied else "would copy"
            logger.info(
                "[FOUND] %s\n    stored: %s\n    %s %s next to the recipe JSON",
                finding.json_path,
                finding.file_path,
                action,
                finding.candidates[0],
            )
        elif finding.status == "ambiguous":
            logger.info(
                "[AMBIGUOUS] %s\n    stored: %s\n    candidates:",
                finding.json_path,
                finding.file_path,
            )
            for candidate in finding.candidates:
                logger.info("      %s", candidate)
        elif finding.status == "missing":
            can_reimport = bool(finding.source_path) and (
                finding.source_path.startswith(("http://", "https://"))
                or os.path.isfile(finding.source_path)
            )
            source_hint = (
                "yes (re-import from source can restore it)"
                if can_reimport
                else "no"
            )
            logger.info(
                "[MISSING] %s\n    stored: %s\n    source_path: %s",
                finding.json_path,
                finding.file_path,
                source_hint,
            )
        elif finding.status == "no_file_path":
            logger.info(
                "[NO FILE_PATH] %s\n    recipe JSON has no file_path; "
                "re-import or delete this recipe",
                finding.json_path,
            )
        elif finding.status == "invalid_json":
            logger.info(
                "[INVALID JSON] %s\n    %s",
                finding.json_path,
                finding.error,
            )

        if finding.error:
            logger.info("    error: %s", finding.error)


def write_json_report(
    path: str,
    settings_path: Path,
    recipes_dir: str,
    search_roots: Sequence[str],
    findings: Sequence[Finding],
) -> None:
    payload = {
        "settings_path": str(settings_path),
        "recipes_dir": recipes_dir,
        "search_roots": list(search_roots),
        "summary": _summary(findings),
        "findings": [
            {
                "json_path": str(finding.json_path),
                "recipe_id": finding.recipe_id,
                "title": finding.title,
                "status": finding.status,
                "file_path": finding.file_path,
                "candidates": [str(c) for c in finding.candidates],
                "new_file_path": finding.new_file_path,
                "applied": finding.applied,
                "removed": finding.removed,
                "removed_to": finding.removed_to,
                "source_path": finding.source_path,
                "error": finding.error,
            }
            for finding in findings
            if finding.status != "ok"
        ],
    }
    report_path = Path(path)
    if report_path.parent and not report_path.parent.exists():
        report_path.parent.mkdir(parents=True, exist_ok=True)
    with report_path.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
    logger.info("Report written to %s", report_path)


def prompt_user(count: int) -> bool:
    try:
        answer = input(
            f"\nRepair {count} recipe(s)? [y/N] "
        ).strip().lower()
    except (EOFError, KeyboardInterrupt):
        print()
        return False
    return answer in ("y", "yes")


def prompt_remove_missing(count: int, backup_dir: str) -> bool:
    try:
        answer = input(
            f"\nMove {count} recipe JSON(s) with missing images to "
            f"{backup_dir}? [y/N] "
        ).strip().lower()
    except (EOFError, KeyboardInterrupt):
        print()
        return False
    return answer in ("y", "yes")


# ── main ─────────────────────────────────────────────────────────────────────


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Find recipes whose preview image is missing and repair the ones "
            "that can be fixed without guessing."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Examples:\n"
            "  python scripts/repair_recipe_images.py\n"
            "  python scripts/repair_recipe_images.py --apply\n"
            "  python scripts/repair_recipe_images.py --apply --yes\n"
            "  python scripts/repair_recipe_images.py --search-root \"D:\\\\Recipes\" --apply\n"
            "  python scripts/repair_recipe_images.py --apply --remove-missing\n"
        ),
    )
    parser.add_argument(
        "--recipes-dir",
        help="Recipes storage directory (default: read from settings.json)",
    )
    parser.add_argument(
        "--search-root",
        action="append",
        default=[],
        help=(
            "Extra directory to search for missing images by filename "
            "(can be given multiple times). The recipes directory is always "
            "searched."
        ),
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help=(
            "Apply the safe fixes: rewrite file_path and copy images found "
            "in search roots next to their recipe JSON"
        ),
    )
    parser.add_argument(
        "--yes", "-y",
        action="store_true",
        help="Skip confirmation prompts (implies --apply)",
    )
    parser.add_argument(
        "--remove-missing",
        action="store_true",
        help=(
            "Move recipe JSON files whose preview image could not be found "
            "anywhere to a backup folder outside the recipes directory, so "
            "LoRA Manager stops listing them"
        ),
    )
    parser.add_argument(
        "--backup-dir",
        metavar="DIR",
        help=(
            "Where --remove-missing puts the recipe JSON files. Defaults to "
            "a timestamped folder beside the recipes directory. Must be "
            "outside the recipes directory."
        ),
    )
    parser.add_argument(
        "--json-report",
        metavar="PATH",
        help="Write a machine-readable report to PATH",
    )
    parser.add_argument(
        "-v", "--verbose",
        action="store_true",
        help="Enable debug-level logging",
    )
    args = parser.parse_args(argv)

    if args.verbose:
        logging.getLogger().setLevel(logging.DEBUG)
    if args.backup_dir and not args.remove_missing:
        parser.error("--backup-dir requires --remove-missing")

    settings_path = resolve_settings_path()
    settings = _load_json(settings_path)
    logger.info("Settings: %s (found: %s)", settings_path, settings_path.exists())

    recipes_dir = resolve_recipes_dir(settings, args.recipes_dir)
    if not recipes_dir:
        logger.error(
            "Could not determine the recipes directory. Make sure LoRA Manager "
            "has been started once, or pass --recipes-dir."
        )
        return 1
    if not os.path.isdir(recipes_dir):
        logger.error("Recipes directory not found: %s", recipes_dir)
        return 1

    search_roots = [
        _expand_path(root) for root in args.search_root if root.strip()
    ]
    logger.info("Recipes directory: %s", recipes_dir)
    for root in search_roots:
        if root != recipes_dir:
            logger.info("Search root: %s", root)

    findings = inspect_recipes(recipes_dir, search_roots)
    summary = _summary(findings)
    issues = [finding for finding in findings if finding.status != "ok"]
    fixable = [finding for finding in findings if finding.status in FIXABLE]
    unresolved = [finding for finding in findings if finding.status in UNRESOLVED]

    logger.info("")
    logger.info(
        "Checked %d recipe JSON(s): %d ok, %d fixable, %d unresolved.",
        len(findings),
        summary.get("ok", 0),
        len(fixable),
        len(unresolved),
    )
    if summary:
        logger.info(
            "Status counts: %s",
            ", ".join(f"{k}={v}" for k, v in sorted(summary.items())),
        )

    if not issues:
        logger.info("No missing recipe images found.")
        if args.json_report:
            write_json_report(
                args.json_report,
                settings_path,
                recipes_dir,
                search_roots,
                findings,
            )
        return 0

    logger.info("")
    print_findings(findings)

    apply_repairs = args.apply or args.yes
    if apply_repairs:
        if not fixable:
            logger.info("")
            logger.info("No path mismatches or relocated images to repair.")
        elif not args.yes and not prompt_user(len(fixable)):
            logger.info("Aborted.")
            return 0
        else:
            logger.info("")
            logger.info("Applying fixes...")
            fixed = 0
            failed = 0
            for finding in fixable:
                if apply_finding(finding):
                    fixed += 1
                else:
                    failed += 1
            if fixed or failed:
                logger.info("")
                print_findings(
                    [finding for finding in fixable if finding.applied]
                )
            logger.info("")
            logger.info("Repaired %d recipe(s), %d failed.", fixed, failed)
            if failed:
                logger.info("")
                print_findings(
                    [finding for finding in fixable if not finding.applied]
                )
            if fixed:
                logger.info(
                    "Refresh the Recipes cache in LoRA Manager (or restart "
                    "ComfyUI) to pick up the repaired paths."
                )
    elif fixable:
        logger.info("")
        logger.info(
            "Run with --apply to repair %d recipe(s) automatically.",
            len(fixable),
        )

    if args.remove_missing:
        missing_findings = [
            finding
            for finding in findings
            if finding.status == "missing" and not finding.removed
        ]
        backup_dir = (
            _expand_path(args.backup_dir)
            if args.backup_dir
            else default_backup_dir(recipes_dir)
        )
        try:
            validate_backup_dir(recipes_dir, backup_dir)
        except ValueError as exc:
            logger.error("%s", exc)
            return 1

        if not missing_findings:
            logger.info("")
            logger.info("No recipe JSONs with a missing preview image to remove.")
        elif args.yes or prompt_remove_missing(
            len(missing_findings), backup_dir
        ):
            moved, failed = remove_missing_recipes(
                missing_findings, recipes_dir, backup_dir
            )
            logger.info("")
            logger.info(
                "Moved %d recipe JSON(s) to %s (%d failed).",
                moved,
                backup_dir,
                failed,
            )
            if failed:
                print_findings(
                    [finding for finding in missing_findings if not finding.removed]
                )
            if moved:
                logger.info(
                    "Refresh the Recipes cache in LoRA Manager (or restart "
                    "ComfyUI) to drop the removed recipes from the UI. "
                    "Delete the backup folder once you are sure."
                )
        else:
            logger.info("")
            logger.info("Skipped removing recipe JSONs with missing images.")

    if not apply_repairs and not args.remove_missing:
        logger.info("")
        logger.info("[Dry-run mode] No files were modified.")
        if unresolved:
            logger.info(
                "%d recipe(s) need manual action: restore the image, "
                "re-import from source, or delete the recipe. Recipes with "
                "a missing image can be moved out with --remove-missing.",
                len(unresolved),
            )

    if args.json_report:
        write_json_report(
            args.json_report,
            settings_path,
            recipes_dir,
            search_roots,
            findings,
        )

    remaining = [
        finding
        for finding in findings
        if (finding.status in UNRESOLVED and not finding.removed)
        or (finding.status in FIXABLE and not finding.applied)
    ]
    if remaining:
        logger.info("")
        logger.info(
            "%d recipe(s) still need attention. Run the script again after "
            "fixing them.",
            len(remaining),
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
