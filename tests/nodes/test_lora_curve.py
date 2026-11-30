import sys
import types

import pytest

from py.nodes.lora_loader import LoraLoaderLM, _row_curve_schedule
from py.nodes.lora_stacker import LoraStackerLM
from py.utils.lora_curve import build_schedule, keyframe_plan, schedule_from_row_config


class _Container:
    def __init__(self, diffusion_model):
        self.diffusion_model = diffusion_model


class _Model:
    def __init__(self):
        self.model = _Container(object())
        self.wrappers = {}

    def clone(self):
        return self

    def add_wrapper_with_key(self, wrapper_type, key, wrapper):
        self.wrappers[key] = wrapper


def test_points_are_sorted_clamped_and_reach_both_ends():
    schedule = build_schedule("[[0.5, 2], [0.2, -1]]")
    assert schedule[0] == 0.0
    assert schedule[-1] == 1.0
    assert keyframe_plan([0.5] * 101) == [(0.0, 0.5)]


def test_row_config_off_and_legacy_boolean():
    assert schedule_from_row_config(None) is None
    assert schedule_from_row_config({"enabled": False, "points": "[[0, 1], [1, 0]]"}) is None
    # Old workflows stored a plain true: a flat curve at the row's own strength.
    assert schedule_from_row_config(True) == [1.0] * 101


def test_row_config_uses_its_own_points_and_bounds():
    schedule = schedule_from_row_config({
        "enabled": True,
        "points": "[[0, 1], [1, 0]]",
        "low": 0.25,
        "high": 0.75,
    })
    assert len(schedule) == 101
    assert schedule[0] == 0.75
    assert schedule[-1] == 0.25


def test_invalid_row_config_is_reported():
    with pytest.raises(ValueError):
        schedule_from_row_config({"enabled": True, "points": "not json"})


def test_flat_row_curve_needs_no_follower():
    schedule = _row_curve_schedule(
        {"name": "demo", "curve": {"enabled": True, "low": 0.5, "high": 0.5}}, None
    )
    assert keyframe_plan(schedule) == [(0.0, 0.5)]


def test_disabled_row_curve_keeps_strength():
    assert _row_curve_schedule(
        {"name": "demo", "curve": {"enabled": False}}, None
    ) is None


@pytest.mark.parametrize("low,high,expected", [(0.5, 0.5, 0.5), (1.0, 1.0, 1.0)])
def test_flat_curve_scales_only_its_row(monkeypatch, low, high, expected):
    loader = LoraLoaderLM()
    monkeypatch.setattr(
        "py.nodes.lora_loader.get_lora_info_absolute",
        lambda name: (f"/abs/{name}.safetensors", [f"{name}_trigger"]),
    )
    monkeypatch.setattr("comfy.utils.load_torch_file", lambda path, safe_load=True: {})
    monkeypatch.setattr("py.nodes.lora_loader.get_anima_lora_remap_enabled", lambda: False)

    strengths = []

    def load(model, clip, lora, model_strength, clip_strength):
        strengths.append((model_strength, clip_strength))
        return model, clip

    monkeypatch.setattr("comfy.sd.load_lora_for_models", load)
    loader.load_loras(
        _Model(),
        "",
        loras={"__value__": [
            {"active": True, "name": "first", "strength": 0.3,
             "curve": {"enabled": True, "low": low, "high": high}},
            {"active": True, "name": "second", "strength": 0.25, "curve": {"enabled": False}},
        ]},
    )
    # Model strength comes from the curve; CLIP stays at its row value.
    assert strengths == [(expected, 0.3), (0.25, 0.25)]


def test_two_rows_get_independent_wrappers(monkeypatch):
    model = _Model()
    monkeypatch.setitem(sys.modules, "comfy.patcher_extension", types.SimpleNamespace(
        WrappersMP=types.SimpleNamespace(APPLY_MODEL="apply_model")
    ))
    monkeypatch.setattr(
        "py.nodes.lora_loader.get_lora_info_absolute",
        lambda name: (f"/abs/{name}.safetensors", []),
    )
    monkeypatch.setattr("comfy.utils.load_torch_file", lambda path, safe_load=True: {})
    monkeypatch.setattr("py.nodes.lora_loader.get_anima_lora_remap_enabled", lambda: False)
    monkeypatch.setattr("comfy.sd.load_lora_for_models", lambda m, c, *args: (m, c))

    followers = []
    model_strengths = []

    class FakeFollower:
        def __init__(self, schedule):
            self.plan = keyframe_plan(schedule)
            self.rows = [(1.0, object())]

    def apply_curve(model, clip, lora, model_strength, clip_strength, follower, lbw=None):
        followers.append(follower)
        model_strengths.append(model_strength)
        return model, clip, 1

    monkeypatch.setattr("py.nodes.lora_loader.LoraCurve", FakeFollower)
    monkeypatch.setattr("py.nodes.lora_loader.apply_curve_lora", apply_curve)

    LoraLoaderLM().load_loras(
        model,
        "",
        loras={"__value__": [
            {"active": True, "name": "fade-out", "strength": 0.8,
             "curve": {"enabled": True, "points": "[[0, 1], [1, 0]]"}},
            {"active": True, "name": "fade-in", "strength": 0.5,
             "curve": {"enabled": True, "points": "[[0, 0], [1, 1]]"}},
        ]},
    )
    assert len(followers) == 2
    assert followers[0].plan[0][1] == 1.0
    assert followers[1].plan[0][1] == 0.0
    # The saved static strengths (0.8 / 0.5) are hidden and not used.
    assert model_strengths == [1.0, 1.0]
    assert sorted(model.wrappers) == ["lm_lora_curve_0", "lm_lora_curve_1"]


def test_stacker_carries_row_curve_as_fourth_element(monkeypatch):
    monkeypatch.setattr(
        "py.nodes.lora_stacker.get_lora_info",
        lambda name: (f"/abs/{name}.safetensors", []),
    )
    curve = {"enabled": True, "points": "[[0, 1], [1, 0]]", "low": 0.0, "high": 1.0}
    stack, _, _ = LoraStackerLM().stack_loras(
        "",
        {"__value__": [
            {"active": True, "name": "on", "strength": 0.8, "curve": curve},
            {"active": True, "name": "off", "strength": 0.5, "curve": {"enabled": False}},
        ]},
    )
    assert len(stack[0]) == 4
    assert stack[0][3] == curve
    assert len(stack[1]) == 3
