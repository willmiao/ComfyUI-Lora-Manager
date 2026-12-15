"""Stage schedules for native ComfyUI hook LoRA.

A stage schedule is a list of ``(start_percent, strength)`` pairs. Each stage
holds its strength until the next stage starts; the final stage runs to the end
of sampling. This mirrors ComfyUI's stepwise hook keyframes, so the hook node
can build a ``HookKeyframeGroup`` directly instead of sampling a dense curve.
"""

from __future__ import annotations

import json
import math
from typing import Any

MAX_STAGES = 32
DEFAULT_STAGES = ((0.0, 1.0), (0.5, 1.0))
STAGE_STRENGTH_MIN = -10.0
STAGE_STRENGTH_MAX = 10.0


def _number(value: Any, what: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"Stage schedule: {what} must be a number, got {value!r}.") from None
    if not math.isfinite(number):
        raise ValueError(f"Stage schedule: {what} must be a finite number.")
    return number


def _clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


def parse_stages(raw: Any) -> list[tuple[float, float]]:
    """Clean, sorted stages with a 0% start and a final stage below 100%.

    Accepts the saved JSON text, a list of ``[where, strength]`` pairs or
    ``{"start", "strength"}`` / ``{"x", "y"}`` objects. A later stage at the
    same place wins. A schedule that does not start at 0 carries its first
    strength back to 0. Stages at 100% are dropped because the sampler never
    evaluates a model call at sigma 0; the previous stage therefore runs to the
    end. An empty value keeps the default flat schedule.
    """
    data = raw
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        data = [list(point) for point in DEFAULT_STAGES]
    elif isinstance(raw, str):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Stage schedule: the points are not valid JSON ({exc.msg}).") from None
    if not isinstance(data, list):
        raise ValueError("Stage schedule: the points must be a list of [start, strength] pairs.")

    found: dict[float, float] = {}
    for index, entry in enumerate(data, start=1):
        if isinstance(entry, dict):
            start = entry.get("start", entry.get("start_percent", entry.get("x")))
            strength = entry.get("strength", entry.get("y"))
        elif isinstance(entry, (list, tuple)) and len(entry) == 2:
            start, strength = entry
        else:
            raise ValueError(f"Stage schedule: stage {index} must be a [start, strength] pair.")
        place = _clamp(_number(start, f"stage {index}'s start"), 0.0, 1.0)
        value = _clamp(
            _number(strength, f"stage {index}'s strength"),
            STAGE_STRENGTH_MIN,
            STAGE_STRENGTH_MAX,
        )
        # A stage at 100% has no model call to attach to; drop it instead of
        # pretending it can change the result.
        if place >= 1.0:
            continue
        found[place] = value

    if not found:
        raise ValueError("Stage schedule: at least one stage must start before 100%.")
    if len(found) > MAX_STAGES:
        raise ValueError(f"Stage schedule: at most {MAX_STAGES} stages, got {len(found)}.")

    points = sorted(found.items())
    if points[0][0] > 0.0:
        points.insert(0, (0.0, points[0][1]))
    return points


def stages_from_row_config(config: Any) -> list[tuple[float, float]] | None:
    """A row's saved stages, or None when the row keeps a steady strength."""
    if not isinstance(config, dict) or config.get("enabled") is not True:
        return None
    raw = config.get("points", config.get("stages"))
    if raw is None or raw == "" or raw == []:
        return None
    return parse_stages(raw)


def stages_are_flat(stages: list[tuple[float, float]]) -> bool:
    """True when every stage has the same strength (no switch is needed)."""
    if len(stages) <= 1:
        return True
    first = stages[0][1]
    return all(math.isclose(strength, first, abs_tol=1e-9) for _, strength in stages)


def stage_keyframes(stages: list[tuple[float, float]]) -> list[tuple[float, float, int]]:
    """``(start_percent, strength, guarantee_steps)`` for HookKeyframe construction.

    The first stage holds for at least one step, like ComfyUI's generated
    keyframe nodes. The rest are free to jump to the latest applied stage when
    a sampling step crosses several boundaries.
    """
    return [
        (start, strength, 1 if index == 0 else 0)
        for index, (start, strength) in enumerate(stages)
    ]
