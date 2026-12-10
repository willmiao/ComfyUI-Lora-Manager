import sys
import types

import pytest

from py.nodes.model_sampling_preset import ModelSamplingPresetLM
from py.services.sampling_preset_service import SamplingPresetService


@pytest.fixture(autouse=True)
def samplers(monkeypatch):
    module = types.ModuleType("comfy.samplers")
    module.KSampler = types.SimpleNamespace(
        SAMPLERS=["euler", "euler_ancestral", "dpmpp_2m", "res_3m"],
        SCHEDULERS=["normal", "karras", "beta"],
    )
    monkeypatch.setitem(sys.modules, "comfy.samplers", module)
    monkeypatch.setattr(sys.modules["comfy"], "samplers", module, raising=False)
    return module.KSampler


def test_manual_uses_widget_snapshot_without_model_lookup(monkeypatch):
    monkeypatch.setattr(
        "py.nodes.model_sampling_preset.model_patcher_to_name",
        lambda _: pytest.fail("Manual must not resolve the model"),
    )
    monkeypatch.setattr(
        ModelSamplingPresetLM,
        "_send_update",
        staticmethod(lambda *args, **kwargs: pytest.fail("Manual must not mirror values")),
    )

    assert ModelSamplingPresetLM().get_sampling_params(
        object(), "manual", 17, 2.5, "euler", "normal", id="7"
    ) == (17, 2.5, "euler", "normal")


@pytest.fixture
def dynamic_model(monkeypatch):
    monkeypatch.setattr(
        "py.nodes.model_sampling_preset.model_patcher_to_name",
        lambda _: "folder/model.safetensors",
    )
    monkeypatch.setattr(
        "py.nodes.model_sampling_preset.get_checkpoint_info_absolute",
        lambda _: ("/models/folder/model.safetensors", {"sub_type": "checkpoint"}),
    )


async def fake_presets(file_path, **kwargs):
    return {
        "recommended": {
            "values": {
                "steps": 8,
                "cfg": 1.0,
                "sampler": "euler_ancestral",
                "scheduler": "beta",
            }
        },
        "custom": {
            "steps": 30,
            "cfg": 4.5,
            "sampler": "dpmpp_2m",
            "scheduler": "karras",
        },
    }


@pytest.mark.parametrize(
    "preset,expected",
    [
        ("recommended", (8, 1.0, "euler_ancestral", "beta")),
        ("custom", (30, 4.5, "dpmpp_2m", "karras")),
    ],
)
def test_dynamic_presets_use_actual_model_and_mirror_values(
    dynamic_model, monkeypatch, preset, expected
):
    monkeypatch.setattr(SamplingPresetService, "get_presets_for_file", fake_presets)
    events = []
    monkeypatch.setattr(
        ModelSamplingPresetLM,
        "_send_update",
        staticmethod(lambda node_id, **payload: events.append((node_id, payload))),
    )

    result = ModelSamplingPresetLM().get_sampling_params(
        object(), preset, 20, 7.0, "euler", "normal", id="7"
    )

    assert result == expected
    assert events[0][0] == "7"
    assert events[0][1]["file_path"] == "/models/folder/model.safetensors"
    assert events[0][1]["values"] == {
        "steps": expected[0],
        "cfg": expected[1],
        "sampler_name": expected[2],
        "scheduler": expected[3],
    }


async def incomplete_presets(file_path, **kwargs):
    return {
        "recommended": {"values": {"steps": 8, "sampler": "missing_sampler"}},
        "custom": None,
    }


def test_partial_and_unsupported_values_fall_back_per_field(dynamic_model, monkeypatch):
    monkeypatch.setattr(SamplingPresetService, "get_presets_for_file", incomplete_presets)
    monkeypatch.setattr(ModelSamplingPresetLM, "_send_update", staticmethod(lambda *args, **kwargs: None))

    assert ModelSamplingPresetLM().get_sampling_params(
        object(), "recommended", 20, 7.0, "euler", "normal", id="7"
    ) == (8, 7.0, "euler", "normal")


def test_dynamic_preset_declares_execution_invalidation():
    assert ModelSamplingPresetLM.IS_CHANGED(
        "recommended", 20, 7.0, "euler", "normal"
    ) != ModelSamplingPresetLM.IS_CHANGED("recommended", 20, 7.0, "euler", "normal")
    assert ModelSamplingPresetLM.IS_CHANGED("manual", 20, 7.0, "euler", "normal") == (
        20,
        7.0,
        "euler",
        "normal",
    )
    assert ModelSamplingPresetLM.IS_CHANGED("manual", 21, 7.0, "euler", "normal") != (
        20,
        7.0,
        "euler",
        "normal",
    )


def test_sampler_and_scheduler_outputs_accept_widget_inputs():
    assert ModelSamplingPresetLM.RETURN_TYPES == ("INT", "FLOAT", "*", "*")


def test_uninstalled_widget_values_fall_back_to_the_first_installed(dynamic_model, monkeypatch):
    monkeypatch.setattr(SamplingPresetService, "get_presets_for_file", incomplete_presets)
    events = []
    monkeypatch.setattr(
        ModelSamplingPresetLM,
        "_send_update",
        staticmethod(lambda node_id, **payload: events.append((node_id, payload))),
    )

    result = ModelSamplingPresetLM().get_sampling_params(
        object(), "recommended", 20, 7.0, "bogus_widget_sampler", "bogus_scheduler", id="7"
    )

    assert result == (8, 7.0, "euler", "normal")
    warnings = events[0][1]["warnings"]
    assert any("Sampler" in warning and "not installed" in warning for warning in warnings)
    assert any("Scheduler" in warning and "not installed" in warning for warning in warnings)


async def alias_presets(file_path, **kwargs):
    return {
        "recommended": {"values": {"sampler": "multistep/res_3m"}},
        "custom": None,
    }


def test_category_alias_is_resolved_before_the_widget_fallback(dynamic_model, monkeypatch):
    monkeypatch.setattr(SamplingPresetService, "get_presets_for_file", alias_presets)
    events = []
    monkeypatch.setattr(
        ModelSamplingPresetLM,
        "_send_update",
        staticmethod(lambda node_id, **payload: events.append((node_id, payload))),
    )

    result = ModelSamplingPresetLM().get_sampling_params(
        object(), "recommended", 20, 7.0, "euler", "normal", id="7"
    )

    assert result == (20, 7.0, "res_3m", "normal")
    warnings = events[0][1]["warnings"]
    assert any("category alias" in warning for warning in warnings)
