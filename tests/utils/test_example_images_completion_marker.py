"""Completion markers that gate the example-folder skip guard."""

from __future__ import annotations

from py.utils import example_images_download_manager as download_module
from py.utils.example_images_paths import (
    clear_example_completion_marker,
    has_completion_marker,
    mark_example_folder_complete,
)


def test_marker_requires_media_and_is_not_counted_as_a_file(tmp_path):
    model_dir = tmp_path / ("a" * 64)
    model_dir.mkdir()

    assert mark_example_folder_complete(str(model_dir)) is False
    assert has_completion_marker(str(model_dir)) is False

    (model_dir / "image_0.png").write_text("data", encoding="utf-8")
    assert mark_example_folder_complete(str(model_dir), media_count=1) is True
    assert has_completion_marker(str(model_dir)) is True
    assert download_module._model_directory_has_files(str(model_dir)) is True

    # A marker alone must never make the folder look populated again.
    (model_dir / "image_0.png").unlink()
    assert download_module._model_directory_has_files(str(model_dir)) is False

    clear_example_completion_marker(str(model_dir))
    assert has_completion_marker(str(model_dir)) is False


def test_folder_index_requires_a_marker(tmp_path):
    model_hash = "b" * 64
    model_dir = tmp_path / model_hash
    model_dir.mkdir()
    (model_dir / "image_0.png").write_text("data", encoding="utf-8")

    index = download_module._build_example_folder_index(str(tmp_path))
    assert index[model_hash] is False

    assert mark_example_folder_complete(str(model_dir), media_count=1) is True
    index = download_module._build_example_folder_index(str(tmp_path))
    assert index[model_hash] is True


def test_pending_check_uses_bulk_states_for_processed_models(monkeypatch, tmp_path):
    model_hash = "c" * 64
    model_dir = tmp_path / model_hash
    model_dir.mkdir()
    (model_dir / "image_0.png").write_text("data", encoding="utf-8")
    assert mark_example_folder_complete(str(model_dir), media_count=1) is True

    original_build_states = download_module._build_example_folder_states
    build_calls = []

    def recording_build_states(output_dir):
        build_calls.append(output_dir)
        return original_build_states(output_dir)

    def unexpected_folder_lookup(*_args):
        raise AssertionError("Processed models should use the bulk folder states")

    monkeypatch.setattr(download_module, "_BULK_LOOKUP_THRESHOLD", 0)
    monkeypatch.setattr(
        download_module, "_build_example_folder_states", recording_build_states
    )
    monkeypatch.setattr(
        download_module.ExampleImagePathResolver,
        "get_model_folder",
        unexpected_folder_lookup,
    )

    pending = download_module._find_pending_example_models(
        [(model_hash, "model")], {model_hash}, set(), str(tmp_path), "default"
    )

    assert pending == set()
    assert build_calls == [str(tmp_path)]
