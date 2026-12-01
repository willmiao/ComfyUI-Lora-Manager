import sys
import types

import pytest

from py.nodes.lora_loader import LoraLoaderLM, _row_curve_schedule
from py.nodes.lora_stacker import LoraStackerLM
from py.utils import lora_curve as lora_curve_module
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


def test_legacy_boolean_curve_keeps_row_strength(monkeypatch):
    loader = LoraLoaderLM()
    monkeypatch.setattr(
        "py.nodes.lora_loader.get_lora_info_absolute",
        lambda name: (f"/abs/{name}.safetensors", []),
    )
    monkeypatch.setattr("comfy.utils.load_torch_file", lambda path, safe_load=True: {})
    monkeypatch.setattr("py.nodes.lora_loader.get_anima_lora_remap_enabled", lambda: False)
    strengths = []
    monkeypatch.setattr(
        "comfy.sd.load_lora_for_models",
        lambda model, clip, lora, model_strength, clip_strength: (
            strengths.append((model_strength, clip_strength)) or (model, clip)
        ),
    )

    loader.load_loras(
        _Model(),
        "",
        loras={"__value__": [{
            "active": True,
            "name": "legacy",
            "strength": 0.3,
            "clipStrength": 0.2,
            "curve": True,
        }]},
    )

    assert strengths == [(0.3, 0.2)]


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


def test_sliced_adapter_uses_curve_bypass(monkeypatch):
    class Tensor:
        def __init__(self, values):
            self.values = [list(row) for row in values]
            self.dtype = "float32"

        def clone(self):
            return Tensor(self.values)

        def narrow(self, dimension, start, length):
            assert dimension == 1
            target = self

            class Slice:
                def add_(self, other):
                    for row_index, row in enumerate(other.values):
                        for column, value in enumerate(row):
                            target.values[row_index][start + column] += value
                    return target

            return Slice()

        def tolist(self):
            return [list(row) for row in self.values]

    def zeros(shape, dtype=None):
        return Tensor([[0.0] * shape[1] for _ in range(shape[0])])

    def full(shape, value, dtype=None):
        return Tensor([[float(value)] * shape[1] for _ in range(shape[0])])

    torch = types.SimpleNamespace(zeros=zeros, full=full)

    class AdapterBase:
        def __init__(self):
            self.multiplier = 1.0

        def h(self, x, base_out):
            return torch.full((1, 2), self.multiplier, dtype=x.dtype)

        def g(self, value):
            return value

        def bypass_forward(self, original, x, *args, **kwargs):
            return self.g(original(x, *args, **kwargs) + self.h(x, None))

    class Adapter(AdapterBase):
        pass

    class BypassForwardHook:
        def __init__(self, module, adapter, multiplier=1.0):
            self.module = module
            self.adapter = adapter
            self.multiplier = multiplier
            self.adapter.multiplier = multiplier
            self.original_forward = None

        def inject(self):
            self.original_forward = self.module.forward
            self.module.forward = self._bypass_forward

        def eject(self):
            self.module.forward = self.original_forward
            self.original_forward = None

        def _bypass_forward(self, x, *args, **kwargs):
            base_out = self.original_forward(x, *args, **kwargs)
            return self.adapter.g(base_out + self.adapter.h(x, base_out))

    class Injection:
        def __init__(self, inject, eject):
            self.inject = inject
            self.eject = eject

    adapter = Adapter()
    fake_lora = types.SimpleNamespace(
        model_lora_keys_unet=lambda model, key_map: key_map,
        load_lora=lambda converted, key_map, log_missing=False: {
            ("fused.weight", (0, 2, 2)): adapter,
        },
    )
    monkeypatch.setattr("comfy.lora", fake_lora, raising=False)
    monkeypatch.setattr("comfy.lora_convert", types.SimpleNamespace(convert_lora=lambda value: value), raising=False)
    fake_bypass = types.SimpleNamespace(BypassForwardHook=BypassForwardHook)
    fake_weight_adapter = types.SimpleNamespace(
        WeightAdapterBase=AdapterBase,
        bypass=fake_bypass,
        __path__=[],
    )
    monkeypatch.setattr("comfy.weight_adapter", fake_weight_adapter, raising=False)
    monkeypatch.setitem(sys.modules, "comfy.weight_adapter", fake_weight_adapter)
    monkeypatch.setitem(sys.modules, "comfy.weight_adapter.bypass", fake_bypass)
    monkeypatch.setattr("comfy.patcher_extension", types.SimpleNamespace(
        PatcherInjection=Injection,
    ), raising=False)
    monkeypatch.setitem(sys.modules, "comfy.patcher_extension", types.SimpleNamespace(
        PatcherInjection=Injection,
    ))
    monkeypatch.setattr(lora_curve_module, "_CURVE_HOOK", None)

    module = types.SimpleNamespace(weight=object())
    module.forward = lambda x: torch.zeros((1, 6), dtype=x.dtype)
    container = types.SimpleNamespace(
        state_dict=lambda: {"fused.weight": object()},
        get_submodule=lambda layer: module,
    )
    model = types.SimpleNamespace(model=container, injections={})
    model.clone = lambda: model
    model.add_patches = lambda patches, strength: None
    model.set_injections = lambda key, injections: model.injections.__setitem__(key, injections)
    follower = types.SimpleNamespace(rows=[])

    model, _, hook_count = lora_curve_module.apply_curve_lora(
        model, None, {}, 0.75, 0.2, follower,
    )

    assert hook_count == 1
    assert follower.rows == [(0.75, adapter)]
    model.injections["lm_lora_curve_0"][0].inject(model)
    output = module.forward(torch.zeros((1, 6)))
    assert output.tolist() == [[0.0, 0.0, 0.75, 0.75, 0.0, 0.0]]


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
