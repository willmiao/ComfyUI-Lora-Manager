import json
import os
from typing import Any, cast

import numpy as np
import piexif  # pyright: ignore[reportMissingTypeStubs]
import pytest
from PIL import Image

from py.services.service_registry import ServiceRegistry
from py.nodes.save_image import SaveImageLM


class _DummyTensor:
    def __init__(self, array):
        self._array = array
        self.shape = array.shape

    def cpu(self):
        return self

    def numpy(self):
        return self._array


def _make_image():
    return _DummyTensor(
        np.array(
            [
                [[0.0, 0.1, 0.2], [0.3, 0.4, 0.5]],
                [[0.6, 0.7, 0.8], [0.9, 1.0, 0.0]],
            ],
            dtype="float32",
        )
    )


def _configure_save_paths(monkeypatch, tmp_path):
    monkeypatch.setattr("folder_paths.get_output_directory", lambda: str(tmp_path), raising=False)
    monkeypatch.setattr(
        "folder_paths.get_save_image_path",
        lambda *_args, **_kwargs: (str(tmp_path), "sample", 1, "", "sample"),
        raising=False,
    )


def _configure_metadata(monkeypatch, metadata_dict):
    monkeypatch.setattr("py.nodes.save_image.get_metadata", lambda: {"raw": "metadata"})
    monkeypatch.setattr(
        "py.nodes.save_image.MetadataProcessor.to_dict",
        lambda raw_metadata, node_id: metadata_dict,
    )


def test_save_image_defaults_to_writing_png_metadata(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    node.save_images([_make_image()], "ComfyUI", "png", id="node-1")

    image_path = tmp_path / "sample_00001_.png"
    with Image.open(image_path) as img:
        assert img.info["parameters"] == (
            "prompt text\nSeed: 123, engine: ComfyUI, Version: ComfyUI"
        )


def test_save_image_tags_png_with_civitai_engine(monkeypatch, tmp_path):
    """Civitai's upload path maps meta.engine to the image's Tools field, so the
    saved parameters must carry it under the lowercase key its parser reads."""
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    node.save_images([_make_image()], "ComfyUI", "png", id="node-1")

    image_path = tmp_path / "sample_00001_.png"
    with Image.open(image_path) as img:
        parameters = img.info["parameters"]

    assert "engine: ComfyUI" in parameters
    # Civitai's A1111 parser only unifies a fixed set of labels, so an
    # uppercase `Engine:` would be stored as an unrelated key.
    assert "Engine:" not in parameters


def test_save_image_writes_civitai_engine_into_jpeg_user_comment(
    monkeypatch, tmp_path
):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    node.save_images([_make_image()], "ComfyUI", "jpeg", id="node-1")

    exif_dict = piexif.load(str(tmp_path / "sample_00001_.jpg"))
    user_comment = exif_dict["Exif"][piexif.ExifIFD.UserComment]
    # b"UNICODE\0" + UTF-16BE, as written by save_images
    assert "engine: ComfyUI" in user_comment[8:].decode("utf-16be")


def test_civitai_engine_can_be_overridden_by_additional_data(monkeypatch, tmp_path):
    """The auto key is emitted before additional_data so a user-supplied
    `engine:` still wins: duplicate detail keys resolve last-one-wins."""
    _configure_save_paths(monkeypatch, tmp_path)
    node = SaveImageLM()

    parameters = node.format_metadata(
        {"prompt": "prompt text", "seed": 123, "additional_data": "engine: A1111"}
    )

    assert parameters.count("engine:") == 2
    assert parameters.index("engine: ComfyUI") < parameters.index("engine: A1111")


def _install_embedding_scanner(monkeypatch, entries, hash_lookup=None):
    """Register a fake embedding scanner so format_metadata can resolve locally."""

    class _Cache:
        def __init__(self, raw_data):
            self.raw_data = raw_data

    class _EmbeddingScanner:
        def __init__(self, raw_data, hashes):
            self._cache = _Cache(raw_data)
            self._hashes = hashes

        def get_hash_by_filename(self, filename):
            return self._hashes.get(filename)

    scanner = _EmbeddingScanner(entries, hash_lookup or {})
    monkeypatch.setitem(ServiceRegistry._services, "embedding_scanner", scanner)
    return scanner


def _embedding_entry(file_name, sha256, base_model="SD 1.5", **civitai):
    return {
        "file_name": file_name,
        "sha256": sha256,
        "base_model": base_model,
        "civitai": civitai,
    }


def _metadata_node(monkeypatch):
    """Build the node for metadata-only tests; output_dir is unused by them."""
    monkeypatch.setattr(
        "folder_paths.get_output_directory", lambda: "", raising=False
    )
    return SaveImageLM()


def test_metadata_records_embedding_by_version_id_without_hash(monkeypatch):
    _install_embedding_scanner(
        monkeypatch,
        [
            _embedding_entry(
                "EasyNegative",
                "ABCDEF0123456789",
                id=456,
                modelId=123,
                name="EasyNegative v2",
                model={"type": "TextualInversion"},
            )
        ],
    )

    parameters = _metadata_node(monkeypatch).format_metadata(
        {
            "prompt": "masterpiece, embedding:EasyNegative, 1girl",
            "negative_prompt": "embedding:badhandv4",
        }
    )

    # A known version id pins the exact resource, so no `embed:` hash is
    # emitted: Civitai would match the hash against every byte-identical
    # version and add a second row for the same model. The negative prompt's
    # embedding is not in the library, so it must not be recorded at all.
    assert "urn:air:sd1:embedding:civitai:123@456" in parameters
    assert '"embed:EasyNegative"' not in parameters
    assert '"embed:badhandv4"' not in parameters


def test_metadata_skips_embedding_missing_from_local_library(monkeypatch):
    _install_embedding_scanner(monkeypatch, [])

    parameters = _metadata_node(monkeypatch).format_metadata({"prompt": "embedding:NotLocal"})

    assert "embed:" not in parameters
    assert "Civitai resources" not in parameters


def test_metadata_writes_embedding_hash_without_civitai_metadata(monkeypatch):
    _install_embedding_scanner(
        monkeypatch,
        [_embedding_entry("LocalOnly", "0123456789abcdef", base_model="SDXL 1.0")],
    )

    parameters = _metadata_node(monkeypatch).format_metadata({"prompt": "embedding:LocalOnly"})

    assert '"embed:LocalOnly":"0123456789"' in parameters
    assert "Civitai resources" not in parameters


def test_metadata_falls_back_to_version_id_without_base_model(monkeypatch):
    _install_embedding_scanner(
        monkeypatch,
        [
            _embedding_entry(
                "NoBaseModel",
                "FEDCBA9876543210",
                base_model="",
                id=789,
                modelId=42,
                name="NoBaseModel v1",
            )
        ],
    )

    parameters = _metadata_node(monkeypatch).format_metadata({"prompt": "embedding:NoBaseModel"})

    assert '"type":"embedding"' in parameters
    assert '"modelVersionId":789' in parameters
    assert "urn:air:" not in parameters
    assert '"embed:NoBaseModel"' not in parameters


def test_metadata_does_not_build_air_for_unknown_base_model(monkeypatch):
    _install_embedding_scanner(
        monkeypatch,
        [
            _embedding_entry(
                "UnknownBase",
                "FEDCBA9876543210",
                base_model="Unknown",
                id=790,
                modelId=42,
            )
        ],
    )

    parameters = _metadata_node(monkeypatch).format_metadata(
        {"prompt": "embedding:UnknownBase"}
    )

    assert '"modelVersionId":790' in parameters
    assert "urn:air:" not in parameters
    assert '"embed:UnknownBase"' not in parameters


def test_metadata_dedupes_embedding_across_prompts(monkeypatch):
    _install_embedding_scanner(
        monkeypatch, [_embedding_entry("Dup", "ABCDEF0123456789")]
    )

    parameters = _metadata_node(monkeypatch).format_metadata(
        {"prompt": "embedding:Dup", "negative_prompt": "embedding:Dup"}
    )

    assert parameters.count('"embed:Dup"') == 1


def test_metadata_ignores_embedding_token_glued_to_a_word(monkeypatch):
    _install_embedding_scanner(
        monkeypatch, [_embedding_entry("foo", "ABCDEF0123456789")]
    )

    # ComfyUI splits on `embedding:` only after whitespace, so neither of these
    # tokens is loaded by the tokenizer and neither may be recorded.
    parameters = _metadata_node(monkeypatch).format_metadata(
        {"prompt": "myembedding:foo, a,embedding:foo"}
    )

    assert "embed:foo" not in parameters


def test_metadata_strips_embedding_extension_and_folder(monkeypatch):
    _install_embedding_scanner(
        monkeypatch, [_embedding_entry("foo", "ABCDEF0123456789")]
    )

    parameters = _metadata_node(monkeypatch).format_metadata(
        {"prompt": "embedding:styles/foo.safetensors"}
    )

    assert '"embed:foo":"ABCDEF0123"' in parameters


def test_save_image_skips_png_parameters_when_metadata_disabled_and_keeps_workflow(
    monkeypatch, tmp_path
):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    workflow = {"nodes": [{"id": 1}]}
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        embed_workflow=True,
        extra_pnginfo={"workflow": workflow},
        save_with_metadata=False,
    )

    image_path = tmp_path / "sample_00001_.png"
    with Image.open(image_path) as img:
        assert "parameters" not in img.info
        assert img.info["workflow"] == json.dumps(workflow)


def test_save_image_does_not_append_loras_to_prompt_by_default(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(
        monkeypatch,
        {"prompt": "prompt text", "seed": 123, "loras": "<lora:foo:0.7>"},
    )

    node = SaveImageLM()
    node.save_images([_make_image()], "ComfyUI", "png", id="node-1")

    image_path = tmp_path / "sample_00001_.png"
    with Image.open(image_path) as img:
        assert "<lora:" not in img.info["parameters"]
        assert img.info["parameters"] == (
            "prompt text\nSeed: 123, engine: ComfyUI, Version: ComfyUI"
        )


def test_save_image_appends_loras_to_prompt_when_enabled(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(
        monkeypatch,
        {"prompt": "prompt text", "seed": 123, "loras": "<lora:foo:0.7>"},
    )

    node = SaveImageLM()
    node.save_images(
        [_make_image()], "ComfyUI", "png", id="node-1", add_loras_to_prompt=True
    )

    image_path = tmp_path / "sample_00001_.png"
    with Image.open(image_path) as img:
        assert img.info["parameters"] == (
            "prompt text\n<lora:foo:0.7>\nSeed: 123, engine: ComfyUI, Version: ComfyUI"
        )


def test_save_image_applies_wired_metadata_overwrite(monkeypatch, tmp_path):
    """A metadata dict wired from a Metadata Overwrite node overrides the
    collected metadata for this Save node only."""
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "auto prompt", "seed": 123})

    node = SaveImageLM()
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        metadata={"prompt": "wired prompt", "model": "wired_model.safetensors"},
    )

    image_path = tmp_path / "sample_00001_.png"
    with Image.open(image_path) as img:
        parameters = img.info["parameters"]
    assert parameters.startswith("wired prompt")
    assert "Seed: 123" in parameters
    assert "Model: wired_model" in parameters


def test_save_image_skips_jpeg_metadata_when_disabled(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "jpeg",
        id="node-1",
        save_with_metadata=False,
    )

    image_path = tmp_path / "sample_00001_.jpg"
    exif_dict = piexif.load(str(image_path))
    exif_ifd = exif_dict.get("Exif", {}) or {}
    assert piexif.ExifIFD.UserComment not in exif_ifd


def test_save_image_skips_webp_metadata_when_disabled(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "webp",
        id="node-1",
        save_with_metadata=False,
    )

    image_path = tmp_path / "sample_00001_.webp"
    exif_dict = piexif.load(str(image_path))
    exif_ifd = exif_dict.get("Exif", {}) or {}
    assert piexif.ExifIFD.UserComment not in exif_ifd


def test_process_image_returns_passthrough_result_and_ui_images(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    images = [_make_image()]
    node = SaveImageLM()

    result = node.process_image(images, id="node-1")

    assert result["result"] == (images,)
    assert result["ui"] == {
        "images": [{"filename": "sample_00001_.png", "subfolder": "", "type": "output"}]
    }


def test_process_image_returns_empty_ui_images_when_save_fails(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    def _raise_save_error(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(Image.Image, "save", _raise_save_error)

    images = [_make_image()]
    node = SaveImageLM()

    result = node.process_image(images, id="node-1")

    assert result["result"] == (images,)
    assert result["ui"] == {"images": []}


def test_save_image_does_not_save_recipe_by_default(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    calls = []
    monkeypatch.setattr(
        SaveImageLM,
        "_save_image_as_recipe",
        lambda self, file_path, metadata_dict: calls.append((file_path, metadata_dict)),
    )

    node = SaveImageLM()
    node.save_images([_make_image()], "ComfyUI", "png", id="node-1")

    assert calls == []


def test_save_image_saves_recipe_when_enabled(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    metadata_dict = {"prompt": "prompt text", "seed": 123}
    _configure_metadata(monkeypatch, metadata_dict)

    calls = []
    monkeypatch.setattr(
        SaveImageLM,
        "_save_image_as_recipe",
        lambda self, file_path, metadata_dict: calls.append((file_path, metadata_dict)),
    )

    node = SaveImageLM()
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        save_as_recipe=True,
    )

    assert calls == [(str(tmp_path / "sample_00001_.png"), metadata_dict)]


def test_save_image_saves_recipe_for_each_successful_batch_image(monkeypatch, tmp_path):
    monkeypatch.setattr("folder_paths.get_output_directory", lambda: str(tmp_path), raising=False)
    monkeypatch.setattr(
        "folder_paths.get_save_image_path",
        lambda *_args, **_kwargs: (str(tmp_path), "sample", 7, "", "sample"),
        raising=False,
    )
    metadata_dict = {"prompt": "prompt text", "seed": 123}
    _configure_metadata(monkeypatch, metadata_dict)

    calls = []
    monkeypatch.setattr(
        SaveImageLM,
        "_save_image_as_recipe",
        lambda self, file_path, metadata_dict: calls.append((file_path, metadata_dict)),
    )

    node = SaveImageLM()
    node.save_images(
        [_make_image(), _make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        save_as_recipe=True,
    )

    assert calls == [
        (str(tmp_path / "sample_00007_.png"), metadata_dict),
        (str(tmp_path / "sample_00008_.png"), metadata_dict),
    ]


def test_save_image_does_not_save_recipe_when_image_save_fails(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    def _raise_save_error(*args, **kwargs):
        raise OSError("disk full")

    calls = []
    monkeypatch.setattr(Image.Image, "save", _raise_save_error)
    monkeypatch.setattr(
        SaveImageLM,
        "_save_image_as_recipe",
        lambda self, file_path, metadata_dict: calls.append((file_path, metadata_dict)),
    )

    node = SaveImageLM()
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        save_as_recipe=True,
    )

    assert calls == []


def test_process_image_keeps_image_result_when_recipe_save_fails(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    def _raise_recipe_error(*args, **kwargs):
        raise RuntimeError("recipe unavailable")

    monkeypatch.setattr(SaveImageLM, "_save_image_as_recipe", _raise_recipe_error)

    images = [_make_image()]
    node = SaveImageLM()

    result = node.process_image(images, id="node-1", save_as_recipe=True)

    assert result["result"] == (images,)
    assert result["ui"] == {
        "images": [{"filename": "sample_00001_.png", "subfolder": "", "type": "output"}]
    }


def test_save_image_as_recipe_writes_recipe_without_async_scanner_calls(
    monkeypatch, tmp_path
):
    _configure_save_paths(monkeypatch, tmp_path)
    source_image = tmp_path / "source.png"
    Image.new("RGB", (16, 16), color=(10, 20, 30)).save(source_image)
    recipes_dir = tmp_path / "recipes"

    class _Cache:
        def __init__(self, raw_data=None):
            self.raw_data = raw_data or []
            self.sorted_by_name = []
            self.sorted_by_date = []
            self.folders = []
            self.folder_tree = {}

    class _ModelScanner:
        def __init__(self, raw_data):
            self._cache = _Cache(raw_data)

    class _PersistentCache:
        def __init__(self):
            self.updates = []

        def update_recipe(self, recipe_data, json_path):
            self.updates.append((recipe_data, json_path))

    class _RecipeScanner:
        def __init__(self):
            self.recipes_dir = str(recipes_dir)
            self._cache = _Cache([])
            self._json_path_map = {}
            self._persistent_cache = _PersistentCache()
            self._lora_scanner = _ModelScanner(
                [
                    {
                        "file_name": "foo",
                        "sha256": "ABC123",
                        "base_model": "SDXL",
                        "civitai": {
                            "id": 456,
                            "name": "Foo v1",
                            "model": {"name": "Foo"},
                        },
                    }
                ]
            )
            self._checkpoint_scanner = _ModelScanner(
                [
                    {
                        "file_name": "model",
                        "sub_type": "diffusion_model",
                        "sha256": "DEF456",
                        "base_model": "Flux.1 D",
                        "file_path": "/models/unet/model.safetensors",
                    }
                ]
            )
            self.fts_updates = []

        def _update_folder_metadata(self, cache):
            cache.folders = [""]
            cache.folder_tree = {}

        def _update_fts_index_for_recipe(self, recipe_data, operation):
            self.fts_updates.append((recipe_data["id"], operation))

    scanner = _RecipeScanner()
    monkeypatch.setitem(ServiceRegistry._services, "recipe_scanner", scanner)

    node = SaveImageLM()
    node._save_image_as_recipe(
        str(source_image),
        {
            "prompt": "prompt text",
            "seed": 123,
            "checkpoint": "model.safetensors",
            "loras": "<lora:foo:0.7>",
        },
    )

    recipe_files = list(recipes_dir.glob("*.recipe.json"))
    preview_files = list(recipes_dir.glob("*.webp"))

    assert len(recipe_files) == 1
    assert len(preview_files) == 1
    assert len(scanner._cache.raw_data) == 1
    assert len(scanner._persistent_cache.updates) == 1

    recipe = json.loads(recipe_files[0].read_text(encoding="utf-8"))
    assert recipe["file_path"] == os.path.normpath(str(preview_files[0]))
    assert recipe["title"] == "foo-0.70"
    assert recipe["base_model"] == "SDXL"
    assert recipe["loras"][0]["hash"] == "abc123"
    assert recipe["loras"][0]["modelVersionId"] == 456
    assert recipe["gen_params"] == {"prompt": "prompt text", "seed": 123}
    assert recipe["checkpoint"]["type"] == "checkpoint"
    assert recipe["checkpoint"]["sub_type"] == "diffusion_model"
    assert scanner._json_path_map[recipe["id"]] == os.path.normpath(str(recipe_files[0]))
    assert scanner.fts_updates == [(recipe["id"], "add")]


def test_save_image_batch_without_counter_still_gets_unique_filenames(
    monkeypatch, tmp_path
):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    node.save_images(
        [_make_image(), _make_image(), _make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        add_counter_to_filename=False,
    )

    assert (tmp_path / "sample_00001_.png").exists()
    assert (tmp_path / "sample_00002_.png").exists()
    assert (tmp_path / "sample_00003_.png").exists()


def test_save_image_batch_with_batch_num_pattern_needs_no_counter(
    monkeypatch, tmp_path
):
    monkeypatch.setattr(
        "folder_paths.get_output_directory", lambda: str(tmp_path), raising=False
    )
    monkeypatch.setattr(
        "folder_paths.get_save_image_path",
        lambda prefix, *_args, **_kwargs: (str(tmp_path), prefix, 1, "", prefix),
        raising=False,
    )
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    node.save_images(
        [_make_image(), _make_image()],
        "sample_%batch_num%",
        "png",
        id="node-1",
        add_counter_to_filename=False,
    )

    assert (tmp_path / "sample_0.png").exists()
    assert (tmp_path / "sample_1.png").exists()


def test_save_image_single_image_without_counter_keeps_plain_filename(
    monkeypatch, tmp_path
):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    node = SaveImageLM()
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        add_counter_to_filename=False,
    )

    assert (tmp_path / "sample.png").exists()


def test_save_image_without_counter_does_not_overwrite_existing_file(
    monkeypatch, tmp_path
):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    existing = tmp_path / "sample.png"
    existing.write_bytes(b"original")

    node = SaveImageLM()
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        add_counter_to_filename=False,
    )

    assert existing.read_bytes() == b"original"
    assert (tmp_path / "sample_0001.png").exists()


def test_save_image_without_counter_skips_past_existing_suffixes(
    monkeypatch, tmp_path
):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "prompt text", "seed": 123})

    (tmp_path / "sample.png").write_bytes(b"original")
    (tmp_path / "sample_0001.png").write_bytes(b"also original")

    node = SaveImageLM()
    node.save_images(
        [_make_image()],
        "ComfyUI",
        "png",
        id="node-1",
        add_counter_to_filename=False,
    )

    assert (tmp_path / "sample.png").read_bytes() == b"original"
    assert (tmp_path / "sample_0001.png").read_bytes() == b"also original"
    assert (tmp_path / "sample_0002.png").exists()


# ---------------------------------------------------------------------------
# Tests for webp_method and jpeg_subsampling parameters
# ---------------------------------------------------------------------------

def _capture_save_kwargs(monkeypatch):
    """Monkeypatch Image.Image.save to capture kwargs while still saving to disk."""
    real_save = Image.Image.save
    captured_kwargs = {}

    def _fake_save(self, fp, *args, **kwargs):
        captured_kwargs.update(kwargs)
        return real_save(self, fp, *args, **kwargs)

    monkeypatch.setattr(Image.Image, "save", _fake_save)
    return captured_kwargs


def test_webp_method_default_passed_to_pillow_save(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "test", "seed": 1})
    captured = _capture_save_kwargs(monkeypatch)

    node = SaveImageLM()
    node.save_images([_make_image()], "ComfyUI", "webp", id="node-1")

    assert "method" in captured
    assert captured["method"] == 6


def test_webp_method_custom_value_passed_to_pillow_save(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "test", "seed": 1})
    captured = _capture_save_kwargs(monkeypatch)

    node = SaveImageLM()
    node.save_images(
        [_make_image()], "ComfyUI", "webp", id="node-1", webp_method=3
    )

    assert captured["method"] == 3


def test_jpeg_subsampling_default_passed_to_pillow_save(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "test", "seed": 1})
    captured = _capture_save_kwargs(monkeypatch)

    node = SaveImageLM()
    node.save_images([_make_image()], "ComfyUI", "jpeg", id="node-1")

    assert "subsampling" in captured
    assert captured["subsampling"] == 0


def test_jpeg_subsampling_custom_value_passed_to_pillow_save(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "test", "seed": 1})
    captured = _capture_save_kwargs(monkeypatch)

    node = SaveImageLM()
    node.save_images(
        [_make_image()], "ComfyUI", "jpeg", id="node-1", jpeg_subsampling=1
    )

    assert captured["subsampling"] == 1


class TestParameterDefaultConsistency:
    """Verify defaults match across INPUT_TYPES, save_images(), and process_image()."""

    def test_webp_method_defaults_are_consistent(self):
        input_types = SaveImageLM.INPUT_TYPES()
        optional = input_types["optional"]

        widget_spec = cast(Any, optional["webp_method"])
        assert widget_spec[1]["default"] == 6
        save_defaults = cast(tuple[Any, ...], SaveImageLM.save_images.__defaults__ or ())
        process_defaults = cast(tuple[Any, ...], SaveImageLM.process_image.__defaults__ or ())
        assert save_defaults[5] == 6  # positional: webp_method=6 is at index 5
        assert process_defaults[7] == 6

    def test_jpeg_subsampling_defaults_are_consistent(self):
        input_types = SaveImageLM.INPUT_TYPES()
        optional = input_types["optional"]

        widget_spec = cast(Any, optional["jpeg_subsampling"])
        assert widget_spec[1]["default"] == 0
        save_defaults = cast(tuple[Any, ...], SaveImageLM.save_images.__defaults__ or ())
        process_defaults = cast(tuple[Any, ...], SaveImageLM.process_image.__defaults__ or ())
        assert save_defaults[6] == 0
        assert process_defaults[8] == 0

    def test_add_loras_to_prompt_defaults_are_consistent(self):
        input_types = SaveImageLM.INPUT_TYPES()
        optional = input_types["optional"]

        widget_spec = cast(Any, optional["add_loras_to_prompt"])
        assert widget_spec[1]["default"] is False
        save_defaults = cast(tuple[Any, ...], SaveImageLM.save_images.__defaults__ or ())
        process_defaults = cast(tuple[Any, ...], SaveImageLM.process_image.__defaults__ or ())
        assert save_defaults[-1] is False
        assert process_defaults[-1] is False


def test_widget_order_matches_saved_workflows():
    """Workflows store widget values by position, so this order must not change.

    Append new widgets at the end. Anything else also needs an entry in
    LEGACY_WIDGET_ORDER in web/comfyui/save_image_extra_output.js.
    """
    inputs = SaveImageLM.INPUT_TYPES()
    order = [
        name
        for section in ("required", "optional")
        for name, spec in inputs[section].items()
        if isinstance(spec[0], (list, tuple)) or spec[0] in ("STRING", "INT", "FLOAT", "BOOLEAN")
    ]
    assert order == [
        "filename_prefix",
        "file_format",
        "lossless_webp",
        "quality",
        "webp_method",
        "jpeg_subsampling",
        "embed_workflow",
        "save_with_metadata",
        "add_loras_to_prompt",
        "add_counter_to_filename",
        "save_as_recipe",
    ]


def test_png_does_not_pass_webp_method_or_jpeg_subsampling(monkeypatch, tmp_path):
    _configure_save_paths(monkeypatch, tmp_path)
    _configure_metadata(monkeypatch, {"prompt": "test", "seed": 1})
    captured = _capture_save_kwargs(monkeypatch)

    node = SaveImageLM()
    node.save_images([_make_image()], "ComfyUI", "png", id="node-1")

    assert "method" not in captured
    assert "subsampling" not in captured


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        # A dot in the name is not an extension.
        ("detail_v1.5", "v1.5"),
        ("detail_v1.5.safetensors", "v1.5"),
        ("detail_v1", "v1"),
        # The folder tells same-named files apart, whatever the separator.
        ("flux/style", "flux"),
        ("flux\\style.safetensors", "flux"),
        ("sdxl/style", "sdxl"),
        ("style", "root"),
        # A folder that is not in the library still finds the file by name.
        ("moved/detail_v1.5", "v1.5"),
        # Leading "./", outer slashes and surrounding spaces are noise.
        ("./flux/style.safetensors", "flux"),
        ("././flux\\style.safetensors", "flux"),
        (" /flux/style/ ", "flux"),
        ("./detail_v1.5", "v1.5"),
        ("unknown", None),
    ],
)
def test_cached_model_lookup_picks_the_named_file(name, expected):
    from types import SimpleNamespace

    raw_data = [
        {"file_name": "detail_v1", "folder": "", "id": "v1"},
        {"file_name": "detail_v1.5", "folder": "", "id": "v1.5"},
        {"file_name": "style", "folder": "sdxl", "id": "sdxl"},
        {"file_name": "style", "folder": "flux", "id": "flux"},
        {"file_name": "style", "folder": "", "id": "root"},
    ]
    scanner = SimpleNamespace(_cache=SimpleNamespace(raw_data=raw_data))

    model = SaveImageLM._get_cached_model_by_name(scanner, name)

    assert (model and model["id"]) == expected


def test_cached_model_lookup_case_tiers(monkeypatch):
    from types import SimpleNamespace

    raw_data = [
        {"file_name": "Style", "folder": "Flux", "id": "upper"},
        {"file_name": "style", "folder": "flux", "id": "exact"},
    ]
    scanner = SimpleNamespace(_cache=SimpleNamespace(raw_data=raw_data))

    # Exact casing wins even when a differently-cased entry comes first.
    monkeypatch.setattr("py.nodes.save_image._CASE_INSENSITIVE_PATHS", True)
    model = SaveImageLM._get_cached_model_by_name(scanner, "flux/style")
    assert model["id"] == "exact"

    # On case-insensitive platforms, case-only folder/name differences match
    # before falling back to a same-basename entry in another folder.
    model = SaveImageLM._get_cached_model_by_name(scanner, "FLUX/STYLE")
    assert model["id"] == "upper"

    fallback_scanner = SimpleNamespace(
        _cache=SimpleNamespace(
            raw_data=[{"file_name": "style", "folder": "flux", "id": "flux"}]
        )
    )
    model = SaveImageLM._get_cached_model_by_name(fallback_scanner, "other/style")
    assert model["id"] == "flux"

    # On case-sensitive platforms (Linux), case-only differences are distinct.
    monkeypatch.setattr("py.nodes.save_image._CASE_INSENSITIVE_PATHS", False)
    assert (
        SaveImageLM._get_cached_model_by_name(fallback_scanner, "flux/STYLE") is None
    )
    model = SaveImageLM._get_cached_model_by_name(fallback_scanner, "FLUX/style")
    assert model["id"] == "flux"  # basename fallback remains case-sensitive


def test_uncached_model_hash_lookup_keeps_dots_in_the_name(monkeypatch):
    from types import SimpleNamespace
    from py.services.model_hash_index import ModelHashIndex

    index = ModelHashIndex()
    index.add_entry("1" * 64, "D:/loras/detail_v1.safetensors")
    index.add_entry("2" * 64, "D:/loras/detail_v1.5.safetensors")

    monkeypatch.setattr("folder_paths.get_output_directory", lambda: "", raising=False)
    scanner = SimpleNamespace(
        _cache=SimpleNamespace(raw_data=[]),
        get_hash_by_filename=index.get_hash_by_filename,
    )
    monkeypatch.setattr(
        ServiceRegistry, "get_service_sync", lambda _name: scanner
    )

    node = SaveImageLM()
    hash_plain, _, _ = node._resolve_model_cache_entry(
        "lora_scanner", "detail_v1.5"
    )
    hash_ext, _, _ = node._resolve_model_cache_entry(
        "lora_scanner", "detail_v1.5.safetensors"
    )

    assert hash_plain == "2" * 64
    assert hash_ext == "2" * 64


def test_uncached_model_hash_fallback_is_basename_only(monkeypatch):
    """Pin real ModelHashIndex semantics: get_hash_by_filename keys by basename
    stem only, so folder disambiguation comes from cache hits, not this fallback.
    """
    from types import SimpleNamespace
    from py.services.model_hash_index import ModelHashIndex

    index = ModelHashIndex()
    index.add_entry("a" * 64, "D:/ckpt/sdxl/model.safetensors")
    index.add_entry("b" * 64, "D:/ckpt/pony/model.safetensors")

    monkeypatch.setattr("folder_paths.get_output_directory", lambda: "", raising=False)
    scanner = SimpleNamespace(
        _cache=SimpleNamespace(raw_data=[]),
        get_hash_by_filename=index.get_hash_by_filename,
    )
    monkeypatch.setattr(
        ServiceRegistry, "get_service_sync", lambda _name: scanner
    )

    hash_val, _, _ = SaveImageLM()._resolve_model_cache_entry(
        "checkpoint_scanner", "pony/model.safetensors"
    )

    assert hash_val == "b" * 64  # last-indexed basename stem, folder ignored


def test_get_checkpoint_hash_uses_cache_before_hash_index(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr("folder_paths.get_output_directory", lambda: "", raising=False)
    scanner = SimpleNamespace(
        _cache=SimpleNamespace(
            raw_data=[
                {"file_name": "model", "folder": "sdxl", "sha256": "3" * 64},
                {"file_name": "model", "folder": "pony", "sha256": "4" * 64},
                {"file_name": "detail_v1", "folder": "", "sha256": "1" * 64},
                {"file_name": "detail_v1.5", "folder": "", "sha256": "2" * 64},
            ]
        ),
        get_hash_by_filename=lambda _name: "9" * 64,
    )
    monkeypatch.setattr(
        ServiceRegistry,
        "get_service_sync",
        lambda name: scanner if name == "checkpoint_scanner" else None,
    )

    node = SaveImageLM()
    assert node.get_checkpoint_hash("pony/model.safetensors") == "4" * 64
    assert node.get_checkpoint_hash("detail_v1.5") == "2" * 64
    assert node.get_checkpoint_hash("") is None


def test_uncached_recipe_checkpoint_fallback_keeps_dots_and_scanner(monkeypatch):
    from types import SimpleNamespace
    from py.services.model_hash_index import ModelHashIndex

    monkeypatch.setattr("folder_paths.get_output_directory", lambda: "", raising=False)
    index = ModelHashIndex()
    index.add_entry("1" * 64, "D:/ckpt/detail_v1.safetensors")
    index.add_entry("2" * 64, "D:/ckpt/detail_v1.5.safetensors")
    checkpoint_scanner = SimpleNamespace(
        _cache=SimpleNamespace(raw_data=[]),
        get_hash_by_filename=index.get_hash_by_filename,
    )
    recipe_scanner = SimpleNamespace(_checkpoint_scanner=checkpoint_scanner)

    def _unexpected_registry_lookup(_name):
        raise AssertionError(
            "recipe fallback should query recipe_scanner's checkpoint scanner"
        )

    monkeypatch.setattr(
        ServiceRegistry, "get_service_sync", _unexpected_registry_lookup
    )
    node = SaveImageLM()
    entry = node._build_recipe_checkpoint(
        recipe_scanner, "  ./pony/detail_v1.5  "
    )

    assert entry == {
        "type": "checkpoint",
        "name": "./pony/detail_v1.5",
        "file_name": "detail_v1.5",
        "hash": "2" * 64,
    }

    # Without a scanner on recipe_scanner, fall back to the registered service.
    monkeypatch.setattr(
        ServiceRegistry, "get_service_sync", lambda _name: checkpoint_scanner
    )
    entry = node._build_recipe_checkpoint(
        SimpleNamespace(_checkpoint_scanner=None), "detail_v1.5.safetensors"
    )
    assert entry["file_name"] == "detail_v1.5"
    assert entry["hash"] == "2" * 64


def test_saved_metadata_hashes_the_models_that_were_used(monkeypatch):
    from types import SimpleNamespace

    def library(*entries):
        raw_data = [
            {"file_name": name, "folder": folder, "sha256": sha256}
            for name, folder, sha256 in entries
        ]
        return SimpleNamespace(_cache=SimpleNamespace(raw_data=raw_data))

    scanners = {
        "lora_scanner": library(("detail_v1", "", "1" * 64), ("detail_v1.5", "", "2" * 64)),
        "checkpoint_scanner": library(("model", "sdxl", "3" * 64), ("model", "pony", "4" * 64)),
    }
    monkeypatch.setattr("folder_paths.get_output_directory", lambda: "", raising=False)
    monkeypatch.setattr(ServiceRegistry, "get_service_sync", scanners.get)

    text = SaveImageLM().format_metadata(
        {"checkpoint": "pony/model.safetensors", "loras": "<lora:detail_v1.5:0.8>"}
    )

    assert f"Model hash: {'4' * 10}" in text
    assert "2" * 10 in text
    assert "1" * 10 not in text


def test_recipe_builder_excludes_lbw():
    from types import SimpleNamespace

    holder = SimpleNamespace(_get_cached_model_by_name=lambda _scanner, _name: None)
    scanner = SimpleNamespace(_lora_scanner=None)
    matches, loras, _ = SaveImageLM._build_recipe_loras(
        holder,
        scanner,
        "<lora:demo:0.8:0.6:LBW=IN04=0.5>",
    )

    assert matches == [("demo", 0.8)]
    assert loras[0]["strength"] == 0.8
    assert "lbw" not in loras[0]


def test_build_recipe_checkpoint_sub_type_fallbacks():
    from types import SimpleNamespace

    scanner = SimpleNamespace(_checkpoint_scanner=None)

    for cached_sub_type, expected in (
        ("diffusion_model", "diffusion_model"),
        ("checkpoint", "checkpoint"),
        (None, "checkpoint"),
    ):
        model = {
            "file_name": "krea2",
            "sha256": "ABC",
            "file_path": "/models/krea2.safetensors",
        }
        if cached_sub_type is not None:
            model["sub_type"] = cached_sub_type
        node_lookup = SimpleNamespace(
            _get_cached_model_by_name=lambda _s, _n, m=model: m
        )
        entry = SaveImageLM._build_recipe_checkpoint(
            node_lookup, scanner, "krea2.safetensors"
        )
        assert entry["type"] == "checkpoint"
        assert entry["sub_type"] == expected


@pytest.mark.parametrize(
    ("pattern", "loras", "expected"),
    [
        ("%loras%", "<lora:ink:0.7> <lora:film grain:1.0>", "ink+film grain"),
        ("%loras%", "<lora:styles/ink:0.7> <lora:ink:0.3>", "ink"),
        ("%loras:5%", "<lora:ink:0.7> <lora:film:1.0>", "ink+f"),
        ("x_%loras%", "", "x_"),
        ("x_%loras%", None, "x_"),
    ],
)
def test_format_filename_loras_token(monkeypatch, pattern, loras, expected):
    monkeypatch.setattr("folder_paths.get_output_directory", lambda: "", raising=False)
    assert SaveImageLM().format_filename(pattern, {"loras": loras}) == expected
