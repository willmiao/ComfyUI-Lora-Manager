"""LoRA loaders without a dedicated extractor, negatives derived from the positive, non-8x latents."""

from types import SimpleNamespace

import pytest

from py.metadata_collector import metadata_processor
from py.metadata_collector.constants import LORAS, MODELS, SIZE
from py.metadata_collector.metadata_processor import MetadataProcessor
from py.metadata_collector.node_extractors import BaseSamplerExtractor


def _record_loader(registry, class_type, inputs, return_types=("MODEL",)):
    registry.start_collection("prompt-lora")
    registry.set_current_prompt(SimpleNamespace(original_prompt={}))
    registry.record_node_execution(
        "lora", class_type, {k: [v] for k, v in inputs.items()}, None, return_types=return_types
    )
    return registry.get_metadata("prompt-lora")


@pytest.mark.parametrize(
    "strength_field", ["strength_model", "lora_model_strength", "lora_strength", "strength"]
)
def test_model_only_lora_loader_is_recorded(metadata_registry, strength_field):
    metadata = _record_loader(
        metadata_registry,
        "LoraLoaderModelOnly",
        {"model": object(), "lora_name": "styles/ink.safetensors", strength_field: 0.7},
    )
    assert metadata[LORAS]["lora"]["lora_list"] == [{"name": "ink", "strength": 0.7}]


def test_loader_with_checkpoint_and_lora_records_both(metadata_registry):
    metadata = _record_loader(
        metadata_registry,
        "SomeAllInOneLoader",
        {"ckpt_name": "base.safetensors", "lora_name": "ink.safetensors", "strength_model": 0.5},
        return_types=("MODEL", "CLIP", "VAE"),
    )
    assert metadata[MODELS]["lora"]["name"] == "base.safetensors"
    assert metadata[LORAS]["lora"]["lora_list"] == [{"name": "ink", "strength": 0.5}]


@pytest.mark.parametrize(
    ("lora_name", "return_types"),
    [("None", ("MODEL",)), ("ink.safetensors", ("STRING",))],
)
def test_unused_or_non_model_lora_name_is_ignored(metadata_registry, lora_name, return_types):
    metadata = _record_loader(
        metadata_registry, "SomeLoader", {"lora_name": lora_name}, return_types=return_types
    )
    assert "lora" not in metadata[LORAS]


@pytest.mark.parametrize("off", [{"switch": "Off"}, {"enabled": False}])
def test_switched_off_lora_loader_is_ignored(metadata_registry, off):
    metadata = _record_loader(metadata_registry, "SomeLoader", {"lora_name": "ink.safetensors", **off})
    assert "lora" not in metadata[LORAS]


def _encode(registry, node_id, text):
    conditioning = object()
    registry.record_node_execution(node_id, "CLIPTextEncode", {"text": [text]}, None)
    registry.update_node_execution(node_id, "CLIPTextEncode", [(conditioning,)])
    return conditioning


def test_zeroed_out_positive_is_not_a_negative_prompt(metadata_registry, monkeypatch):
    monkeypatch.setattr(metadata_processor, "standalone_mode", False)
    metadata_registry.start_collection("prompt-zero")
    metadata_registry.set_current_prompt(
        SimpleNamespace(
            original_prompt={
                "pos": {"class_type": "CLIPTextEncode", "inputs": {"text": "a red vase"}},
                "zero": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["pos", 0]}},
                "sampler": {
                    "class_type": "KSampler",
                    "inputs": {"positive": ["pos", 0], "negative": ["zero", 0]},
                },
            }
        )
    )
    positive, zeroed = _encode(metadata_registry, "pos", "a red vase"), object()
    metadata_registry.record_node_execution(
        "zero", "ConditioningZeroOut", {"conditioning": [positive]}, None, return_types=("CONDITIONING",)
    )
    metadata_registry.update_node_execution(
        "zero", "ConditioningZeroOut", [(zeroed,)], return_types=("CONDITIONING",)
    )
    metadata_registry.record_node_execution(
        "sampler", "KSampler", {"steps": [4], "positive": [positive], "negative": [zeroed]}, None
    )

    params = MetadataProcessor.extract_generation_params(metadata_registry.get_metadata("prompt-zero"))

    assert params["prompt"] == "a red vase"
    assert params["negative_prompt"] == ""


def test_zeroed_out_positive_through_cfg_guider(metadata_registry, monkeypatch):
    monkeypatch.setattr(metadata_processor, "standalone_mode", False)
    metadata_registry.start_collection("prompt-cfg-zero")
    metadata_registry.set_current_prompt(
        SimpleNamespace(
            original_prompt={
                "pos": {"class_type": "CLIPTextEncode", "inputs": {"text": "a red vase"}},
                "zero": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["pos", 0]}},
                "guider": {
                    "class_type": "CFGGuider",
                    "inputs": {"cfg": 1.0, "positive": ["pos", 0], "negative": ["zero", 0]},
                },
                "sampler": {"class_type": "SamplerCustomAdvanced", "inputs": {"guider": ["guider", 0]}},
            }
        )
    )
    _encode(metadata_registry, "pos", "a red vase")
    metadata_registry.record_node_execution(
        "sampler", "SamplerCustomAdvanced", {"noise": [SimpleNamespace(seed=1)]}, None
    )

    params = MetadataProcessor.extract_generation_params(metadata_registry.get_metadata("prompt-cfg-zero"))

    assert params["prompt"] == "a red vase"
    assert params["negative_prompt"] == ""


def test_basic_guider_has_no_negative_prompt(metadata_registry, monkeypatch):
    monkeypatch.setattr(metadata_processor, "standalone_mode", False)
    metadata_registry.start_collection("prompt-guider")
    metadata_registry.set_current_prompt(
        SimpleNamespace(
            original_prompt={
                "pos": {"class_type": "CLIPTextEncode", "inputs": {"text": "a red vase"}},
                "guider": {"class_type": "BasicGuider", "inputs": {"conditioning": ["pos", 0]}},
                "sampler": {"class_type": "SamplerCustomAdvanced", "inputs": {"guider": ["guider", 0]}},
            }
        )
    )
    _encode(metadata_registry, "pos", "a red vase")
    metadata_registry.record_node_execution(
        "sampler", "SamplerCustomAdvanced", {"noise": [SimpleNamespace(seed=1)]}, None
    )

    params = MetadataProcessor.extract_generation_params(metadata_registry.get_metadata("prompt-guider"))

    assert params["prompt"] == "a red vase"
    assert params["negative_prompt"] == ""


def _model(ratio):
    return SimpleNamespace(
        model=SimpleNamespace(latent_format=SimpleNamespace(spacial_downscale_ratio=ratio))
    )


@pytest.mark.parametrize(
    ("latent_extra", "inputs"),
    [
        ({}, {"model": _model(16)}),
        ({}, {"guider": SimpleNamespace(model_patcher=_model(16))}),
        # ComfyUI rescales an 8x empty latent for a 16x model, so the latent's own ratio wins.
        ({"downscale_ratio_spacial": 16}, {"model": _model(8)}),
    ],
)
def test_size_uses_the_real_latent_ratio(latent_extra, inputs):
    latent = {"samples": SimpleNamespace(shape=(1, 128, 157, 105)), **latent_extra}
    metadata: dict = {}
    BaseSamplerExtractor.extract_latent_dimensions("1", {"latent_image": latent, **inputs}, metadata)
    assert (metadata[SIZE]["1"]["width"], metadata[SIZE]["1"]["height"]) == (1680, 2512)


def test_clip_only_lora_loader_is_recorded(metadata_registry):
    metadata = _record_loader(
        metadata_registry,
        "UC_LoraLoaderCLIPOnly",
        {"clip": object(), "lora_name": "ink.safetensors", "strength_clip": 0.6},
        return_types=("CLIP",),
    )
    assert metadata[LORAS]["lora"]["lora_list"] == [{"name": "ink", "strength": 0.6}]


def test_lora_split_over_model_and_clip_loaders_is_listed_once(metadata_registry):
    metadata_registry.start_collection("prompt-split")
    metadata_registry.set_current_prompt(SimpleNamespace(original_prompt={}))
    for node_id, name, strength, return_types in (
        ("clip", "ink.safetensors", {"strength_clip": [0.4]}, ("CLIP",)),
        ("model", "ink.safetensors", {"strength_model": [0.9]}, ("MODEL",)),
        ("clip2", "film.safetensors", {"strength_clip": [0.5]}, ("CLIP",)),
    ):
        metadata_registry.record_node_execution(
            node_id, "SomeLoader", {"lora_name": [name], **strength}, None, return_types=return_types
        )

    loras = metadata_registry.get_metadata("prompt-split")[LORAS]

    assert [lora for info in loras.values() for lora in info["lora_list"]] == [
        {"name": "ink", "strength": 0.9},
        {"name": "film", "strength": 0.5},
    ]


def test_rgthree_lora_loader_stack_is_recorded(metadata_registry):
    metadata = _record_loader(
        metadata_registry,
        "RgthreeLoraLoaderStack",
        {
            "lora_01": "styles/ink.safetensors", "strength_01": 0.7,
            "lora_02": "None", "strength_02": 1.0,
            "lora_03": "film.safetensors", "strength_03": 0,
            "lora_04": "grain.safetensors", "strength_04": -0.5,
        },
        return_types=("MODEL", "CLIP"),
    )
    assert metadata[LORAS]["lora"]["lora_list"] == [
        {"name": "ink", "strength": 0.7},
        {"name": "grain", "strength": -0.5},
    ]


@pytest.mark.parametrize("class_type", ["applyLoraStack", "LoRAOptimizerSimple"])
def test_applied_lora_stack_is_recorded(metadata_registry, class_type):
    stack = [
        ("styles/ink.safetensors", 0.7, 0.7),
        ("None", 1.0, 1.0),
        {"name": "film.safetensors", "strength": 0.5},
    ]
    metadata = _record_loader(metadata_registry, class_type, {"lora_stack": stack})
    assert metadata[LORAS]["lora"]["lora_list"] == [
        {"name": "ink", "strength": 0.7},
        {"name": "film", "strength": 0.5},
    ]


def test_unconnected_lora_stack_is_ignored(metadata_registry):
    metadata = _record_loader(metadata_registry, "applyLoraStack", {"lora_stack": None})
    assert "lora" not in metadata[LORAS]
