import os

import pytest

from py.nodes.create_hook_lora import CreateHookLoraLM


class FakeKeyframe:
    def __init__(self, strength, start_percent=0.0, guarantee_steps=1):
        self.strength = strength
        self.start_percent = start_percent
        self.guarantee_steps = guarantee_steps


class FakeKeyframeGroup:
    def __init__(self):
        self.keyframes = []

    def add(self, keyframe):
        self.keyframes.append(keyframe)


class FakeHook:
    def __init__(self, strength_model, strength_clip):
        self.strength_model = strength_model
        self.strength_clip = strength_clip
        self.weights = None
        self.keyframes = None


class FakeHookGroup:
    def __init__(self, hooks=None):
        self.hooks = list(hooks or [])

    def clone(self):
        return FakeHookGroup(self.hooks)

    def clone_and_combine(self, other):
        if other is None:
            return self.clone()
        return FakeHookGroup(self.hooks + list(other.hooks))

    def set_keyframes_on_hooks(self, keyframes):
        for hook in self.hooks:
            hook.keyframes = keyframes


@pytest.fixture
def native_hooks(monkeypatch, tmp_path):
    import comfy
    import comfy.hooks as hooks_module

    monkeypatch.setattr(comfy, "hooks", hooks_module, raising=False)
    lora_path = tmp_path / "stage.safetensors"
    lora_path.write_bytes(b"{}")
    calls = []

    def create_hook_lora(lora, strength_model, strength_clip):
        calls.append({
            "lora": lora,
            "strength_model": strength_model,
            "strength_clip": strength_clip,
        })
        return FakeHookGroup([FakeHook(strength_model, strength_clip)])

    monkeypatch.setattr(hooks_module, "HookGroup", FakeHookGroup, raising=False)
    monkeypatch.setattr(hooks_module, "HookKeyframeGroup", FakeKeyframeGroup, raising=False)
    monkeypatch.setattr(hooks_module, "HookKeyframe", FakeKeyframe, raising=False)
    monkeypatch.setattr(hooks_module, "create_hook_lora", create_hook_lora, raising=False)
    monkeypatch.setattr("comfy.utils.load_torch_file", lambda path, safe_load=True: {"lora": {}})
    monkeypatch.setattr(
        "py.nodes.create_hook_lora.get_lora_info_absolute",
        lambda name: (str(lora_path), ["trigger"]),
    )
    return calls


def row(**overrides):
    value = {
        "active": True,
        "name": "stage.safetensors",
        "strength": 0.5,
        "clipStrength": 0.5,
    }
    value.update(overrides)
    return value


def test_stage_rows_create_native_keyframes(native_hooks):
    node = CreateHookLoraLM()
    stage = {"enabled": True, "points": [[0, 0.0], [0.4, 1.0], [0.7, 0.3]]}

    hooks, trigger_words, active_loras = node.create_hook(
        "",
        {"__value__": [row(strength=0.2, clipStrength=0.1, stages=stage)]},
    )

    assert len(native_hooks) == 1
    assert native_hooks[0]["strength_model"] == 1.0
    assert native_hooks[0]["strength_clip"] == 0.1
    assert len(hooks.hooks) == 1
    keyframes = hooks.hooks[0].keyframes.keyframes
    assert [(keyframe.start_percent, keyframe.strength, keyframe.guarantee_steps)
            for keyframe in keyframes] == [
        (0.0, 0.0, 1),
        (0.4, 1.0, 0),
        (0.7, 0.3, 0),
    ]
    assert trigger_words == "trigger"
    assert "<lora:stage.safetensors:1.0:0.1>" in active_loras


def test_flat_stages_replace_the_static_model_strength(native_hooks):
    node = CreateHookLoraLM()
    stage = {"enabled": True, "points": [[0, 0.25], [0.5, 0.25]]}

    hooks, _, active_loras = node.create_hook(
        "",
        {"__value__": [row(strength=0.9, clipStrength=0.8, stages=stage)]},
    )

    assert native_hooks[0]["strength_model"] == 0.25
    assert native_hooks[0]["strength_clip"] == 0.8
    assert hooks.hooks[0].keyframes is None
    assert "<lora:stage.safetensors:0.25:0.8>" in active_loras


def test_missing_or_disabled_stages_keep_static_strength(native_hooks):
    node = CreateHookLoraLM()
    hooks, _, _ = node.create_hook(
        "",
        {"__value__": [
            row(strength=0.6, clipStrength=0.4),
            row(
                name="disabled.safetensors",
                strength=0.7,
                clipStrength=0.7,
                stages={"enabled": False, "points": [[0, 0], [0.5, 1]]},
            ),
        ]},
    )

    assert [call["strength_model"] for call in native_hooks] == [0.6, 0.7]
    assert all(hook.keyframes is None for hook in hooks.hooks)


def test_invalid_stages_fall_back_to_static_strength(native_hooks, monkeypatch):
    warnings = []
    monkeypatch.setattr(
        "py.nodes.create_hook_lora.logger.warning",
        lambda message, *args: warnings.append(message % args),
    )
    node = CreateHookLoraLM()
    hooks, _, _ = node.create_hook(
        "",
        {"__value__": [row(strength=0.5, stages={"enabled": True, "points": "not json"})]},
    )

    assert native_hooks[0]["strength_model"] == 0.5
    assert hooks.hooks[0].keyframes is None
    assert any("invalid stage schedule" in message for message in warnings)


def test_previous_hooks_are_combined_with_new_native_hooks(native_hooks):
    node = CreateHookLoraLM()
    previous = FakeHookGroup([FakeHook(0.3, 0.3)])
    stage = {"enabled": True, "points": [[0, 0.0], [0.5, 1.0]]}

    hooks, _, _ = node.create_hook(
        "",
        {"__value__": [row(stages=stage)]},
        prev_hooks=previous,
    )

    assert [hook.strength_model for hook in hooks.hooks] == [0.3, 1.0]
    assert hooks.hooks[0].keyframes is None
    assert hooks.hooks[1].keyframes is not None
