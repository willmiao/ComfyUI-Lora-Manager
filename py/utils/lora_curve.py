"""LoRA strength curves: schedule math and the per-step model wrapper.

The point math and the bypass-hook runner are adapted from ComfyUI-AusBoss
(MIT License, Copyright (c) 2026 ausboss). The browser editor uses the same
monotone cubic in ``web/comfyui/lora_curve_math.js``, so what it draws is what
runs here.

The pure functions need no ComfyUI import. The runtime wrapper uses core's
bypass weight adapters: a curve row is added to each layer's result as the
layer runs instead of rewriting the model weights, which keeps fp8, fp8
scaled and int8 models working and needs no extra copy of the weights.
"""

from __future__ import annotations

import json
import math
from typing import Any

CURVE_SAMPLES = 101
MAX_POINTS = 32
DEFAULT_POINTS = "[[0, 1], [1, 1]]"
CURVE_WRAPPER_KEY = "lm_lora_curve"
# Core rebuilds hooked weights whenever a keyframe's strength changes. Two
# strengths closer than this are one keyframe: the extra rebuild is not worth
# the difference.
_KEYFRAME_STEP = 1e-4


def _number(value: Any, what: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"Strength curve: {what} must be a number, got {value!r}.") from None
    if not math.isfinite(number):
        raise ValueError(f"Strength curve: {what} must be a finite number.")
    return number


def parse_points(raw: Any) -> list[tuple[float, float]]:
    """Clean, sorted points that start at 0 and end at 1.

    Accepts the saved JSON text, a list of ``[where, value]`` pairs or
    ``{"x", "y"}`` objects. Both coordinates are held to 0..1; a later point
    at the same place wins. A curve that does not reach an end is carried
    flat to it; an empty value is a flat line at 1.
    """
    data = raw
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        data = json.loads(DEFAULT_POINTS)
    elif isinstance(raw, str):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Strength curve: the points are not valid JSON ({exc.msg}).") from None
    if not isinstance(data, list):
        raise ValueError("Strength curve: the points must be a list of [where, value] pairs.")
    if len(data) > MAX_POINTS:
        raise ValueError(f"Strength curve: at most {MAX_POINTS} points, got {len(data)}.")
    found: dict[float, float] = {}
    for index, entry in enumerate(data, start=1):
        if isinstance(entry, dict):
            entry = [entry.get("x"), entry.get("y")]
        if not isinstance(entry, (list, tuple)) or len(entry) != 2:
            raise ValueError(f"Strength curve: point {index} must be a [where, value] pair.")
        x = min(1.0, max(0.0, _number(entry[0], f"point {index}'s place")))
        y = min(1.0, max(0.0, _number(entry[1], f"point {index}'s value")))
        found[x] = y
    if not found:
        return [(0.0, 1.0), (1.0, 1.0)]
    points = sorted(found.items())
    if points[0][0] > 0.0:
        points.insert(0, (0.0, points[0][1]))
    if points[-1][0] < 1.0:
        points.append((1.0, points[-1][1]))
    return points


def _slopes(xs: list[float], ys: list[float]) -> list[float]:
    """Tangents that keep each piece between its two points (Fritsch-Carlson)."""
    count = len(xs)
    secants = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(count - 1)]
    slopes = [secants[0], *[0.0] * (count - 2), secants[-1]]
    for i in range(1, count - 1):
        before, after = secants[i - 1], secants[i]
        slopes[i] = 0.0 if before * after <= 0 else (before + after) / 2
    for i, secant in enumerate(secants):
        if secant == 0:
            slopes[i] = slopes[i + 1] = 0.0
            continue
        a, b = slopes[i] / secant, slopes[i + 1] / secant
        length = a * a + b * b
        if length > 9:
            scale = 3 / math.sqrt(length)
            slopes[i], slopes[i + 1] = scale * a * secant, scale * b * secant
    return slopes


def curve_values(points: list[tuple[float, float]], places: list[float]) -> list[float]:
    """The curve's value (0..1) at each place (0..1)."""
    xs = [x for x, _ in points]
    ys = [y for _, y in points]
    if len(points) < 2:
        return [ys[0] if ys else 1.0 for _ in places]
    slopes = _slopes(xs, ys)
    out = []
    piece = 0
    for place in places:
        place = min(1.0, max(0.0, float(place)))
        piece = 0
        while piece < len(xs) - 2 and place > xs[piece + 1]:
            piece += 1
        width = xs[piece + 1] - xs[piece]
        t = (place - xs[piece]) / width
        t2, t3 = t * t, t * t * t
        value = ((2 * t3 - 3 * t2 + 1) * ys[piece]
                 + (t3 - 2 * t2 + t) * width * slopes[piece]
                 + (-2 * t3 + 3 * t2) * ys[piece + 1]
                 + (t3 - t2) * width * slopes[piece + 1])
        out.append(min(1.0, max(0.0, value)))
    return out


def build_schedule(points: Any, low: float = 0.0, high: float = 1.0,
                   count: int = CURVE_SAMPLES) -> list[float]:
    """The curve as ``count`` evenly spread values, its 0 at ``low`` and its 1 at ``high``."""
    low = _number(low, "Bottom")
    high = _number(high, "Top")
    places = [i / (count - 1) for i in range(count)]
    return [low + (high - low) * y for y in curve_values(parse_points(points), places)]


def schedule_from_row_config(config: Any) -> list[float] | None:
    """A row's saved curve as a schedule, or None when the row keeps a steady strength.

    Old workflows stored a plain ``true``; those rows run at their own strength
    with a flat curve. Invalid points raise ValueError so the caller can warn
    and leave that row at a steady strength.
    """
    if config is True:
        return build_schedule(DEFAULT_POINTS)
    if not isinstance(config, dict) or config.get("enabled") is not True:
        return None
    points = config.get("points", DEFAULT_POINTS)
    low = config.get("low", 0.0)
    high = config.get("high", 1.0)
    return build_schedule(points, low=low, high=high)


def schedule_at(values: list[float], place: float) -> float:
    """The schedule's value at ``place`` (0 = start, 1 = end), read between samples."""
    if not values:
        return 1.0
    if len(values) == 1:
        return float(values[0])
    spot = min(1.0, max(0.0, float(place))) * (len(values) - 1)
    left = min(int(spot), len(values) - 2)
    t = spot - left
    return float(values[left] * (1 - t) + values[left + 1] * t)


def keyframe_plan(values: list[float], count: int = CURVE_SAMPLES) -> list[tuple[float, float]]:
    """(start percent, strength) pairs for the step-by-step reader."""
    plan: list[tuple[float, float]] = []
    for i in range(count):
        percent = i / (count - 1)
        strength = round(schedule_at(values, percent), 4)
        if plan and abs(plan[-1][1] - strength) < _KEYFRAME_STEP:
            continue
        plan.append((percent, strength))
    return plan


def noise_plan(plan: list[tuple[float, float]], percent_to_sigma) -> list[tuple[float, float]]:
    """The plan with each start place turned into the model's noise level."""
    return [(float(percent_to_sigma(percent)), strength) for percent, strength in plan]


def strength_at_noise(starts: list[tuple[float, float]], sigma: float, first: bool = False) -> float:
    """The curve's strength at this step's noise level.

    Noise falls as the run goes on, so the step takes the last keyframe whose
    start the run has reached. The first step always takes the first keyframe.
    """
    if not starts:
        return 1.0
    strength = starts[0][1]
    if first:
        return strength
    for start, value in starts[1:]:
        if start >= sigma:
            strength = value
        else:
            break
    return strength


class LoraCurve:
    """Moves the curve rows' strength from step to step."""

    def __init__(self, curve: list[float]):
        self.plan = keyframe_plan(curve)
        # (strength, adapter) pairs: with block weights each adapter carries
        # its own share of the row strength.
        self.rows: list[tuple[float, Any]] = []
        self._starts = None
        self._sampling = None

    def add_row(self, strength: float, adapters: list):
        for adapter in adapters:
            self.rows.append((strength, adapter))

    def set_strength(self, value: float):
        for strength, adapter in self.rows:
            adapter.multiplier = strength * value

    def strength_for(self, model_sampling, sigma, first: bool) -> float:
        """The curve at this step. ``sigma`` is the step's noise level as a tensor."""
        import torch  # pyright: ignore[reportMissingImports]  # noqa: C0415

        dtype = getattr(sigma, "dtype", torch.float64)
        if self._starts is None or self._sampling != (model_sampling, dtype):
            # Core compares keyframe starts with the step's noise level in the
            # step's own number type, so round the starts the same way.
            self._starts = [
                (torch.tensor(start, dtype=dtype).item(), value)
                for start, value in noise_plan(self.plan, model_sampling.percent_to_sigma)
            ]
            self._sampling = (model_sampling, dtype)
        level = float(sigma.flatten()[0]) if hasattr(sigma, "flatten") else float(sigma)
        return strength_at_noise(self._starts, level, first)

    def __call__(self, executor, x, t, c_concat, c_crossattn, control, transformer_options, **kwargs):
        level = float(t.flatten()[0]) if hasattr(t, "flatten") else float(t)
        sigmas = (transformer_options or {}).get("sample_sigmas")
        first = sigmas is not None and len(sigmas) > 0 and level >= float(sigmas.max())
        self.set_strength(self.strength_for(executor.class_obj.model_sampling, t, first))
        return executor(x, t, c_concat, c_crossattn, control, transformer_options, **kwargs)


_CURVE_HOOK = None


def _curve_hook_class():
    """Core's bypass wrapper, safe to take off in any order.

    Two curve rows on one layer stack two wrappers, and core takes them off in
    the order it put them on. A wrapper here only passes the layer through
    once it is no longer on top of another one.
    """
    global _CURVE_HOOK
    if _CURVE_HOOK is None:
        import comfy.weight_adapter.bypass as bypass  # pyright: ignore[reportMissingImports]  # noqa: C0415

        class CurveHook(bypass.BypassForwardHook):
            active = False

            def __init__(self, module, adapter, multiplier=1.0, offset=None):
                super().__init__(module, adapter, multiplier=multiplier)
                self.offset = offset

            def _bypass_forward(self, x, *args, **kwargs):
                if not self.active:
                    return self.original_forward(x, *args, **kwargs)
                if self.offset is None:
                    return super()._bypass_forward(x, *args, **kwargs)
                base_out = self.original_forward(x, *args, **kwargs)
                sliced_out = self.adapter.h(x, base_out)
                result = base_out.clone()
                result.narrow(self.offset[0] + 1, self.offset[1], self.offset[2]).add_(sliced_out)
                return self.adapter.g(result)

            def put_on(self):
                if self.original_forward is None:
                    self.inject()
                self.active = True

            def take_off(self):
                self.active = False
                module = self.module
                while True:
                    top = getattr(module.forward, "__self__", None)
                    if not isinstance(top, CurveHook) or top.active or top.original_forward is None:
                        return
                    top.eject()

        _CURVE_HOOK = CurveHook
    return _CURVE_HOOK


def apply_curve_lora(model, clip, lora, strength_model, strength_clip, follower, lbw=None):
    """Apply one curve row. Returns the number of low-rank parts that will move.

    The CLIP half is applied once at its row strength. Block weights, when
    active, divide both halves per block before the curve multiplier is used.
    """
    import comfy.lora  # pyright: ignore[reportMissingImports]  # noqa: C0415
    import comfy.lora_convert  # pyright: ignore[reportMissingImports]  # noqa: C0415
    import comfy.patcher_extension  # pyright: ignore[reportMissingImports]  # noqa: C0415
    import comfy.weight_adapter  # pyright: ignore[reportMissingImports]  # noqa: C0415

    from .lora_block_weight import _ratio_for_key

    weights = {}
    if lbw:
        from .lora_block_weight import normalize_lbw_config

        weights = normalize_lbw_config(lbw)["weights"]

    def ratio_for(key):
        return _ratio_for_key(key, weights) if weights else 1.0

    converted = comfy.lora_convert.convert_lora(lora)
    model_map = comfy.lora.model_lora_keys_unet(model.model, {})
    loaded_model = comfy.lora.load_lora(converted, model_map, log_missing=False)

    model_keys = set(model.model.state_dict().keys())
    hook_class = _curve_hook_class()
    hooks = []
    adapters = []
    steady_by_ratio: dict[float, dict] = {}
    for key, part in loaded_model.items():
        ratio = ratio_for(key)
        if ratio == 0.0:
            continue
        if isinstance(part, comfy.weight_adapter.WeightAdapterBase):
            target_key = key[0] if isinstance(key, tuple) else key
            offset = key[1] if isinstance(key, tuple) and len(key) > 1 else None
            function = key[2] if isinstance(key, tuple) and len(key) > 2 else None
            if offset is not None:
                if not isinstance(offset, tuple) or len(offset) != 3 or offset[0] != 0:
                    raise ValueError(
                        f"Strength curves only support output-channel slices for LoRA targets: {target_key}"
                    )
                adapter_type = type(part)
                base_type = comfy.weight_adapter.WeightAdapterBase
                if (function is not None
                        or adapter_type.bypass_forward is not base_type.bypass_forward
                        or adapter_type.g is not base_type.g):
                    raise ValueError(
                        f"Strength curves do not support this sliced LoRA adapter target: {target_key}"
                    )
            if isinstance(target_key, str) and target_key in model_keys:
                layer = target_key[:-len(".weight")] if target_key.endswith(".weight") else target_key
                try:
                    module = model.model.get_submodule(layer)
                except AttributeError:
                    module = None
                if module is not None and getattr(module, "weight", None) is not None:
                    hooks.append(hook_class(
                        module,
                        part,
                        multiplier=strength_model * ratio,
                        offset=offset,
                    ))
                    adapters.append((strength_model * ratio, part))
                    continue
        steady_by_ratio.setdefault(ratio, {})[key] = part

    model = model.clone()
    for ratio, patches in steady_by_ratio.items():
        if patches:
            model.add_patches(patches, strength_model * ratio)

    if hooks:
        def put_on(patcher, hooks=hooks):
            for hook in hooks:
                hook.put_on()

        def take_off(patcher, hooks=hooks):
            for hook in hooks:
                hook.take_off()

        # Unique across chained loaders: a second loader must not replace the
        # first one's hooks.
        taken = sum(
            1 for key in getattr(model, "injections", {})
            if key.startswith(f"{CURVE_WRAPPER_KEY}_")
        )
        model.set_injections(
            f"{CURVE_WRAPPER_KEY}_{taken}",
            [comfy.patcher_extension.PatcherInjection(inject=put_on, eject=take_off)],
        )
        follower.rows.extend(adapters)

    if clip is not None:
        clip_map = comfy.lora.model_lora_keys_clip(clip.cond_stage_model, {})
        loaded_clip = comfy.lora.load_lora(converted, clip_map, log_missing=False)
        clip = clip.clone()
        by_ratio: dict[float, dict] = {}
        for key, part in loaded_clip.items():
            ratio = ratio_for(key)
            if ratio != 0.0:
                by_ratio.setdefault(ratio, {})[key] = part
        for ratio, patches in by_ratio.items():
            if patches:
                clip.add_patches(patches, strength_clip * ratio)

    return model, clip, len(hooks)
