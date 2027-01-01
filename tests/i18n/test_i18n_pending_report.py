"""Tests for ``scripts/i18n_pending_report.py``."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict

ROOT_DIR = Path(__file__).resolve().parents[2]
SCRIPT = ROOT_DIR / "scripts" / "i18n_pending_report.py"


def write_json(path: Path, payload: Dict[str, Any], indent: int) -> None:
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=indent) + "\n",
        encoding="utf-8",
        newline="\n",
    )


def make_locales(tmp_path: Path, locales: Dict[str, Dict[str, Any]]) -> Path:
    locales_dir = tmp_path / "locales"
    locales_dir.mkdir()
    for code, payload in locales.items():
        write_json(locales_dir / f"{code}.json", payload, 2 if code == "en" else 4)
    return locales_dir


def run_report(
    locales_dir: Path,
    *args: str,
    env_extra: Dict[str, str] | None = None,
) -> subprocess.CompletedProcess[bytes]:
    env = {**os.environ, **(env_extra or {})}
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--locales-dir", str(locales_dir), *args],
        env=env,
        capture_output=True,
        check=False,
    )


def test_summary_and_json_counts(tmp_path: Path) -> None:
    locales_dir = make_locales(
        tmp_path,
        {
            "en": {"a": "A", "b": "B", "nest": {"c": "C"}},
            "fr": {"a": "[TODO: Translate] A", "b": "B", "nest": {"c": "C"}},
            "de": {"a": "A", "b": "B", "nest": {"c": "[TODO: Translate] C"}},
            "he": {"a": "[TODO: Translate] A", "b": "B", "nest": {"c": "C"}},
        },
    )

    result = run_report(locales_dir, "--json")
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")
    payload = json.loads(result.stdout.decode("utf-8"))
    assert payload["counts"]["fr"] == {"pending": 1, "maintained": True}
    assert payload["counts"]["de"] == {"pending": 1, "maintained": True}
    assert payload["counts"]["he"] == {"pending": 1, "maintained": False}
    assert payload["maintained_pending_total"] == 2
    assert payload["community_pending_total"] == 1

    summary = run_report(locales_dir, env_extra={"PYTHONIOENCODING": "gbk"})
    assert summary.returncode == 0
    assert summary.stderr == b""
    text = summary.stdout.decode("ascii")
    assert "Maintained pending total: 2" in text
    assert "Community-maintained pending total: 1" in text


def test_locale_details_include_english_source(tmp_path: Path) -> None:
    locales_dir = make_locales(
        tmp_path,
        {
            "en": {"a": "A", "nest": {"c": "Nested C"}},
            "fr": {"a": "[TODO: Translate] A", "nest": {"c": "[TODO: Translate] Nested C"}},
        },
    )

    result = run_report(locales_dir, "--locale", "fr")
    assert result.returncode == 0
    text = result.stdout.decode("utf-8")
    assert "Pending keys in fr (2):" in text
    assert "a = A" in text
    assert "nest.c = Nested C" in text

    invalid = run_report(locales_dir, "--locale", "xx")
    assert invalid.returncode == 2
    assert b"Unknown locale" in invalid.stderr


def test_fail_on_pending_only_counts_maintained_locales(tmp_path: Path) -> None:
    locales_dir = make_locales(
        tmp_path,
        {
            "en": {"a": "A"},
            "fr": {"a": "A"},
            "he": {"a": "[TODO: Translate] A"},
        },
    )
    community_only = run_report(locales_dir, "--fail-on-pending")
    assert community_only.returncode == 0

    write_json(locales_dir / "fr.json", {"a": "[TODO: Translate] A"}, 4)
    maintained_pending = run_report(locales_dir, "--fail-on-pending")
    assert maintained_pending.returncode == 1


def test_all_union_lists_pending_locales(tmp_path: Path) -> None:
    locales_dir = make_locales(
        tmp_path,
        {
            "en": {"a": "A", "b": "B", "nest": {"c": "Nested C"}},
            "fr": {"a": "[TODO: Translate] A", "b": "B", "nest": {"c": "Nested C"}},
            "de": {"a": "[TODO: Translate] A", "b": "B", "nest": {"c": "[TODO: Translate] Nested C"}},
            "he": {"a": "[TODO: Translate] A", "b": "B", "nest": {"c": "Nested C"}},
        },
    )

    result = run_report(locales_dir, "--all", "--json")
    assert result.returncode == 0
    payload = json.loads(result.stdout.decode("utf-8"))
    union = payload["details"]["all"]["pending_keys"]
    assert union["a"] == {"en": "A", "locales": ["fr", "de"]}
    assert union["nest.c"] == {"en": "Nested C", "locales": ["de"]}

    text = run_report(locales_dir, "--all").stdout.decode("utf-8")
    assert "Pending keys across maintained locales (2):" in text
    assert "pending in: fr, de" in text
