from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import pytest


@pytest.fixture()
def repair_module():
    script_path = (
        Path(__file__).parent.parent / "scripts" / "repair_recipe_images.py"
    )
    spec = importlib.util.spec_from_file_location(
        "repair_recipe_images_test_module", script_path
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    yield module
    sys.modules.pop(spec.name, None)


def _write_recipe(directory: Path, recipe_id: str, **payload) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{recipe_id}.recipe.json"
    path.write_text(
        json.dumps({"id": recipe_id, **payload}, indent=4),
        encoding="utf-8",
    )
    return path


def test_repair_fixes_sibling_extension_and_found_elsewhere(tmp_path, repair_module):
    recipes_dir = tmp_path / "recipes"
    rapunzel = recipes_dir / "Civitai" / "Disney" / "Rapunzel"
    other = recipes_dir / "other"

    recipes_dir.mkdir(parents=True)
    (recipes_dir / "ok.webp").write_bytes(b"ok")
    _write_recipe(recipes_dir, "ok", file_path=str(recipes_dir / "ok.webp"))

    rapunzel.mkdir(parents=True)
    (rapunzel / "sib.webp").write_bytes(b"sib")
    _write_recipe(
        rapunzel,
        "sib",
        file_path="C:\\old\\sib.webp",
    )

    (rapunzel / "ext.png").write_bytes(b"ext")
    _write_recipe(
        rapunzel,
        "ext",
        file_path=str(rapunzel / "ext.webp"),
    )

    other.mkdir(parents=True)
    (other / "moved.webp").write_bytes(b"moved")
    _write_recipe(
        rapunzel,
        "moved",
        file_path=str(rapunzel / "moved.webp"),
    )

    _write_recipe(
        rapunzel,
        "gone",
        file_path=str(rapunzel / "gone.webp"),
        source_path="https://civitai.com/images/123",
    )

    findings = repair_module.inspect_recipes(str(recipes_dir), [])
    by_id = {finding.recipe_id: finding for finding in findings}

    assert by_id["ok"].status == "ok"
    assert by_id["sib"].status == "fix_sibling"
    assert by_id["ext"].status == "fix_extension"
    assert by_id["moved"].status == "found_elsewhere"
    assert by_id["gone"].status == "missing"

    for recipe_id in ("sib", "ext", "moved"):
        assert repair_module.apply_finding(by_id[recipe_id]) is True

    assert (rapunzel / "moved.webp").exists()
    for recipe_id, expected_name in (
        ("sib", "sib.webp"),
        ("ext", "ext.png"),
        ("moved", "moved.webp"),
    ):
        payload = json.loads(
            (rapunzel / f"{recipe_id}.recipe.json").read_text(encoding="utf-8")
        )
        assert Path(payload["file_path"]) == rapunzel / expected_name

    assert by_id["gone"].applied is False
    assert repair_module.apply_finding(by_id["gone"]) is False


def test_ambiguous_candidate_is_not_modified(tmp_path, repair_module):
    recipes_dir = tmp_path / "recipes"
    target = recipes_dir / "target"
    other = recipes_dir / "other"
    target.mkdir(parents=True)
    other.mkdir(parents=True)

    (other / "ambiguous.webp").write_bytes(b"a")
    (other / "ambiguous.png").write_bytes(b"b")
    json_path = _write_recipe(
        target,
        "ambiguous",
        file_path=str(target / "ambiguous.webp"),
    )

    findings = repair_module.inspect_recipes(str(recipes_dir), [])
    assert len(findings) == 1
    finding = findings[0]
    assert finding.status == "ambiguous"
    assert {candidate.name for candidate in finding.candidates} == {
        "ambiguous.webp",
        "ambiguous.png",
    }
    assert repair_module.apply_finding(finding) is False
    assert json.loads(json_path.read_text(encoding="utf-8"))["file_path"] == str(
        target / "ambiguous.webp"
    )


def test_remove_missing_moves_only_missing_json_to_outside_backup(
    tmp_path, repair_module
):
    recipes_dir = tmp_path / "recipes"
    folder = recipes_dir / "Disney"
    folder.mkdir(parents=True)

    missing_json = _write_recipe(
        folder,
        "missing",
        file_path=str(folder / "missing.webp"),
    )
    no_path_json = _write_recipe(folder, "no-path")

    findings = repair_module.inspect_recipes(str(recipes_dir), [])
    backup_dir = tmp_path / "backup"

    repair_module.validate_backup_dir(str(recipes_dir), str(backup_dir))
    with pytest.raises(ValueError):
        repair_module.validate_backup_dir(
            str(recipes_dir), str(recipes_dir / "backup")
        )

    moved, failed = repair_module.remove_missing_recipes(
        findings, str(recipes_dir), str(backup_dir)
    )

    assert (moved, failed) == (1, 0)
    assert not missing_json.exists()
    assert (backup_dir / "Disney" / "missing.recipe.json").exists()
    assert no_path_json.exists()

    by_id = {finding.recipe_id: finding for finding in findings}
    assert by_id["missing"].removed is True
    assert by_id["missing"].removed_to == str(
        backup_dir / "Disney" / "missing.recipe.json"
    )
    assert by_id["no-path"].removed is False
