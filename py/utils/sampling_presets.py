"""Sampling preset normalization and example-image inference."""

from __future__ import annotations

import math
import re
from collections import Counter
from typing import Any, Iterable, Mapping, Optional


SAMPLING_FIELDS = ("steps", "cfg", "sampler", "scheduler")

_SAMPLER_ALIASES = {
    "euler a": "euler_ancestral",
    "euler ancestral": "euler_ancestral",
    "dpm2": "dpm_2",
    "dpm2 a": "dpm_2_ancestral",
    "dpmpp 2s a": "dpmpp_2s_ancestral",
    "dpmpp 2m sde gpu": "dpmpp_2m_sde_gpu",
    "dpmpp 3m sde gpu": "dpmpp_3m_sde_gpu",
    "unipc": "uni_pc",
}
_SCHEDULER_SUFFIXES = (
    "sgm uniform",
    "exponential",
    "karras",
    "simple",
    "normal",
    "beta",
)


def _normalize_name(value: str) -> str:
    return " ".join(
        value.strip().lower().replace("++", "pp").replace("_", " ").split()
    )


def map_sampler_name(value: str) -> tuple[str, Optional[str]]:
    """Map a Civitai/A1111 sampler to ComfyUI and extract a scheduler suffix."""

    text = _normalize_name(value)
    scheduler = None
    for suffix in _SCHEDULER_SUFFIXES:
        if text.endswith(" " + suffix):
            text = text[: -len(suffix) - 1]
            scheduler = suffix.replace(" ", "_")
            break
    sampler = _SAMPLER_ALIASES.get(text, re.sub(r"[\s-]+", "_", text))
    return sampler, scheduler


def _steps_value(value: Any) -> Optional[int]:
    if isinstance(value, bool) or value in (None, ""):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if not math.isfinite(number) or number < 1 or not number.is_integer():
        return None
    return int(number)


def _cfg_value(value: Any) -> Optional[float]:
    if isinstance(value, bool) or value in (None, ""):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if not math.isfinite(number) or number < 0:
        return None
    return number


def _scheduler_value(value: Any) -> Optional[str]:
    if not isinstance(value, str) or not value.strip():
        return None
    return _normalize_name(value).replace(" ", "_")


def _mode(values: Iterable[Any]) -> tuple[Any, int, int]:
    candidates = [value for value in values if value is not None]
    if not candidates:
        return None, 0, 0
    value, votes = Counter(candidates).most_common(1)[0]
    return value, votes, len(candidates)


def infer_recommended_preset(images: Any) -> dict[str, Any]:
    """Infer each field independently from the most common example value."""

    steps = []
    cfg = []
    samplers = []
    schedulers = []
    example_count = 0
    examples_with_metadata = 0
    for image in images if isinstance(images, list) else []:
        if not isinstance(image, Mapping):
            continue
        example_count += 1
        meta = image.get("meta")
        if not isinstance(meta, Mapping):
            continue
        examples_with_metadata += 1
        steps.append(_steps_value(meta.get("steps")))
        cfg.append(_cfg_value(meta.get("cfgScale")))
        named_scheduler = None
        if isinstance(meta.get("sampler"), str) and meta["sampler"].strip():
            sampler, named_scheduler = map_sampler_name(meta["sampler"])
            samplers.append(sampler or None)
        else:
            samplers.append(None)
        schedulers.append(_scheduler_value(meta.get("scheduler")) or named_scheduler)

    values: dict[str, Any] = {}
    field_sources: dict[str, Any] = {}
    for field, candidates in (
        ("steps", steps),
        ("cfg", cfg),
        ("sampler", samplers),
        ("scheduler", schedulers),
    ):
        value, votes, total = _mode(candidates)
        if value is not None:
            values[field] = value
            field_sources[field] = {"votes": votes, "total": total}

    if not values:
        status = "no_examples" if example_count == 0 else "no_sampling_metadata"
    elif len(values) < len(SAMPLING_FIELDS):
        status = "partial"
    else:
        status = "available"
    return {
        "values": values,
        "status": status,
        "example_count": example_count,
        "examples_with_metadata": examples_with_metadata,
        "field_sources": field_sources,
    }


def validate_custom_preset(value: Any) -> dict[str, Any]:
    """Return a complete canonical custom preset or raise ValueError."""

    if not isinstance(value, Mapping):
        raise ValueError("preset must be an object")
    unknown = set(value) - set(SAMPLING_FIELDS)
    if unknown:
        raise ValueError(f"Unknown preset fields: {', '.join(sorted(unknown))}")
    missing = [field for field in SAMPLING_FIELDS if field not in value]
    if missing:
        raise ValueError(f"Missing preset fields: {', '.join(missing)}")

    steps = _steps_value(value.get("steps"))
    if steps is None:
        raise ValueError("steps must be a positive integer")
    cfg = _cfg_value(value.get("cfg"))
    if cfg is None:
        raise ValueError("cfg must be a finite number greater than or equal to 0")
    if not isinstance(value.get("sampler"), str) or not value["sampler"].strip():
        raise ValueError("sampler must be a non-empty string")
    scheduler = _scheduler_value(value.get("scheduler"))
    if scheduler is None:
        raise ValueError("scheduler must be a non-empty string")

    sampler, _ = map_sampler_name(value["sampler"])
    if not sampler:
        raise ValueError("sampler must be a non-empty string")
    return {
        "steps": steps,
        "cfg": cfg,
        "sampler": sampler,
        "scheduler": scheduler,
    }


def read_custom_preset(metadata: Mapping[str, Any]) -> Optional[dict[str, Any]]:
    """Read a valid custom preset without making old sidecars fatal."""

    container = metadata.get("sampling_presets")
    if not isinstance(container, Mapping):
        return None
    try:
        return validate_custom_preset(container.get("custom"))
    except (TypeError, ValueError):
        return None
