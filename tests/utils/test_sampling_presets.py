import math

import pytest

from py.utils.models import CheckpointMetadata, LoraMetadata
from py.utils.sampling_presets import (
    infer_recommended_preset,
    map_sampler_name,
    merge_preset_values,
    read_custom_preset,
    read_overrides,
    validate_custom_preset,
    validate_overrides,
)


def image(steps=None, cfg=None, sampler=None, scheduler=None):
    return {
        "meta": {
            "steps": steps,
            "cfgScale": cfg,
            "sampler": sampler,
            "scheduler": scheduler,
        }
    }


def test_sampler_aliases_and_scheduler_suffix():
    assert map_sampler_name("Euler a") == ("euler_ancestral", None)
    assert map_sampler_name("DPM++ 2M Karras") == ("dpmpp_2m", "karras")
    assert map_sampler_name("DPM++ 2M SDE Karras") == ("dpmpp_2m_sde", "karras")
    assert map_sampler_name("UniPC") == ("uni_pc", None)


def test_infers_per_field_modes_and_explicit_scheduler():
    result = infer_recommended_preset([
        image(8, 1, "ER SDE"),
        image(8, 1, "DPM++ 2M Karras"),
        image(12, 3.5, "Euler", "simple"),
    ])

    assert result["values"] == {
        "steps": 8,
        "cfg": 1.0,
        "sampler": "er_sde",
        "scheduler": "karras",
    }
    assert result["example_count"] == 3
    assert result["examples_with_metadata"] == 3
    assert result["status"] == "available"
    assert result["field_sources"]["steps"] == {"votes": 2, "total": 3}


def test_sampler_suffix_supplies_scheduler():
    result = infer_recommended_preset([image(30, 6, "DPM++ 2M Karras")])
    assert result["values"]["scheduler"] == "karras"


def test_ignores_invalid_values_and_keeps_zero_cfg():
    result = infer_recommended_preset([
        image(0, 0, "Euler"),
        {"meta": None},
        {},
        image("12", "0", "Euler"),
    ])
    assert result["values"] == {"steps": 12, "cfg": 0.0, "sampler": "euler"}


def test_no_examples_returns_empty_recommendation():
    assert infer_recommended_preset(None) == {
        "values": {},
        "status": "no_examples",
        "example_count": 0,
        "examples_with_metadata": 0,
        "field_sources": {},
    }


def test_examples_without_sampling_params_have_a_distinct_status():
    result = infer_recommended_preset([{"meta": None}, {"meta": {"prompt": "test"}}])
    assert result["status"] == "no_sampling_metadata"
    assert result["example_count"] == 2
    assert result["examples_with_metadata"] == 1


def test_partial_recommendation_has_a_distinct_status():
    result = infer_recommended_preset([image(8, 1, "Euler")])
    assert result["status"] == "partial"


def test_custom_preset_is_canonicalized():
    assert validate_custom_preset({
        "steps": "8",
        "cfg": "1.5",
        "sampler": "DPM++ 2M Karras",
        "scheduler": "SGM Uniform",
    }) == {
        "steps": 8,
        "cfg": 1.5,
        "sampler": "dpmpp_2m",
        "scheduler": "sgm_uniform",
    }


@pytest.mark.parametrize("value", [0, -1, 1.5, True, math.inf])
def test_custom_steps_must_be_a_positive_finite_integer(value):
    with pytest.raises(ValueError):
        validate_custom_preset({
            "steps": value,
            "cfg": 1,
            "sampler": "euler",
            "scheduler": "normal",
        })


def test_custom_preset_requires_all_fields():
    with pytest.raises(ValueError, match="Missing preset fields"):
        validate_custom_preset({"steps": 8})


def test_read_custom_preset_tolerates_missing_or_invalid_sidecar_data():
    assert read_custom_preset({}) is None
    assert read_custom_preset({"sampling_presets": {"custom": {"steps": -1}}}) is None


def test_checkpoint_fields_do_not_reuse_lora_known_field_cache():
    payload = {
        "file_name": "model",
        "model_name": "Model",
        "file_path": "/models/model.safetensors",
        "size": 1,
        "modified": 1.0,
        "sha256": "a" * 64,
        "base_model": "SDXL 1.0",
        "preview_url": "",
        "sampling_presets": {"custom": {"steps": 8}},
    }
    LoraMetadata.from_dict(payload)
    metadata = CheckpointMetadata.from_dict(payload)

    assert metadata.to_dict()["sampling_presets"] == payload["sampling_presets"]


def test_overrides_accept_partial_fields_and_canonicalize_names():
    assert validate_overrides({
        "steps": "8",
        "sampler": "DPM++ 2M",
        "scheduler": "SGM Uniform",
    }) == {"steps": 8, "sampler": "dpmpp_2m", "scheduler": "sgm_uniform"}


def test_overrides_treat_none_as_removal_and_ignore_it():
    assert validate_overrides({"steps": None}) == {}
    assert validate_overrides({}) == {}


@pytest.mark.parametrize("value", [{"unknown": 1}, {"steps": 0}, {"cfg": -1}, {"sampler": ""}])
def test_overrides_reject_invalid_payloads(value):
    with pytest.raises(ValueError):
        validate_overrides(value)


def test_overrides_must_be_an_object():
    with pytest.raises(ValueError):
        validate_overrides([("steps", 8)])


def test_read_overrides_tolerates_missing_or_invalid_sidecar_data():
    assert read_overrides({}) == {}
    assert read_overrides({"sampling_presets": {"overrides": {"steps": -1}}}) == {}
    assert read_overrides({"sampling_presets": {"overrides": {"cfg": 4.5}}}) == {"cfg": 4.5}


def test_merge_preset_values_lets_overrides_win_per_field():
    assert merge_preset_values(
        {"steps": 20, "cfg": 4.5, "sampler": "euler"},
        {"steps": 30, "scheduler": "beta"},
    ) == {"steps": 30, "cfg": 4.5, "sampler": "euler", "scheduler": "beta"}
