"""Create Hook LoRA (LoraManager) — multi-LoRA hook node compatible with ComfyUI's built-in hook pipeline.

Produces ``("HOOKS",)`` output that chains seamlessly with downstream hook consumers
(ConditioningSetProperties, SetHookKeyframes, CombineHooks, SetClipHooks, etc.).
"""

from __future__ import annotations

import logging
import os

from ..utils.lora_stages import stage_keyframes, stages_are_flat, stages_from_row_config
from ..utils.utils import get_lora_info_absolute
from .utils import (
    FlexibleOptionalInputType,
    any_type,
    apply_lora_syntax_format,
    get_loras_list,
    validate_lora_entries,
)

logger = logging.getLogger(__name__)


class CreateHookLoraLM:
    NAME = "Create Hook LoRA (LoraManager)"
    CATEGORY = "Lora Manager/hooks"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "text": (
                    "AUTOCOMPLETE_TEXT_LORAS",
                    {
                        "placeholder": "Search LoRAs to add...",
                        "tooltip": (
                            "Search and select LoRAs. Each LoRA gets its own "
                            "model/clip strength and optional stage schedule. "
                            "Hooks chain with prev_hooks."
                        ),
                    },
                ),
                "loras": ("LORAS", {}),
            },
            "optional": FlexibleOptionalInputType(any_type),
        }

    @classmethod
    def VALIDATE_INPUTS(cls, loras=None):
        """Queue-time validation: reject missing local LoRAs before execution."""
        return validate_lora_entries({"loras": loras}) or True

    RETURN_TYPES = ("HOOKS", "STRING", "STRING")
    RETURN_NAMES = ("HOOKS", "trigger_words", "active_loras")
    FUNCTION = "create_hook"

    def create_hook(self, text: str, loras, **kwargs):
        """Create a HookGroup from the selected LoRAs, chained with prev_hooks.

        Each active LoRA from the widget is loaded and wrapped in a WeightHook
        via :func:`comfy.hooks.create_hook_lora`. Rows with a stage schedule
        attach native hook keyframes. All hooks are combined into a single group
        and returned alongside trigger words and a human-readable summary of
        the active LoRAs.
        """
        del text  # used by the frontend widget only

        # Lazy imports: comfy is not available in CI/test environment at module level
        import comfy.hooks  # pyright: ignore[reportMissingImports]  # noqa: C0415
        import comfy.utils  # pyright: ignore[reportMissingImports]  # noqa: C0415

        prev_hooks: comfy.hooks.HookGroup | None = kwargs.get("prev_hooks")

        hook_group = prev_hooks.clone() if prev_hooks is not None else comfy.hooks.HookGroup()

        all_trigger_words: list[str] = []
        active_loras: list[tuple[str, float, float]] = []

        for lora in get_loras_list({"loras": loras}):
            if not lora.get("active", False):
                continue

            lora_name = apply_lora_syntax_format(lora["name"])
            model_strength = float(lora["strength"])
            clip_strength = float(lora.get("clipStrength", model_strength))

            stage_schedule = None
            try:
                stage_schedule = stages_from_row_config(lora.get("stages"))
            except ValueError as exc:
                logger.warning(
                    "LoRA '%s' has an invalid stage schedule; using its steady strength: %s",
                    lora_name,
                    exc,
                )
            use_stages = stage_schedule is not None and not stages_are_flat(stage_schedule)
            if stage_schedule is not None and not use_stages:
                # A flat schedule replaces the row's saved static model
                # strength, matching the loader's flat-curve behavior.
                model_strength = stage_schedule[0][1]
            hook_model_strength = 1.0 if use_stages else model_strength

            # Skip useless no-op entries (no stages and both strengths zero).
            if not use_stages and model_strength == 0.0 and clip_strength == 0.0:
                continue

            lora_path, trigger_words = get_lora_info_absolute(lora_name)
            if not lora_path or not os.path.isfile(lora_path):
                logger.warning("LoRA '%s' not found — skipping", lora_name)
                continue

            try:
                lora_weights = comfy.utils.load_torch_file(lora_path, safe_load=True)
                lora_hooks = comfy.hooks.create_hook_lora(
                    lora=lora_weights,
                    strength_model=hook_model_strength,
                    strength_clip=clip_strength,
                )
                if use_stages:
                    keyframes = comfy.hooks.HookKeyframeGroup()
                    for start, strength, guarantee in stage_keyframes(stage_schedule):
                        keyframes.add(comfy.hooks.HookKeyframe(
                            strength=strength,
                            start_percent=start,
                            guarantee_steps=guarantee,
                        ))
                    lora_hooks.set_keyframes_on_hooks(keyframes)
            except Exception:
                logger.exception("Failed to load LoRA '%s' — skipping", lora_name)
                continue
            hook_group = hook_group.clone_and_combine(lora_hooks)

            active_loras.append((lora_name, hook_model_strength, clip_strength))
            all_trigger_words.extend(trigger_words)

        trigger_words_text = ", ".join(all_trigger_words) if all_trigger_words else ""

        # Format active LoRAs summary
        formatted_loras = []
        for name, model_s, clip_s in active_loras:
            if abs(model_s - clip_s) > 0.001:
                formatted_loras.append(
                    f"<lora:{name}:{model_s}:{clip_s}>"
                )
            else:
                formatted_loras.append(f"<lora:{name}:{model_s}>")
        active_loras_text = " ".join(formatted_loras)

        return (hook_group, trigger_words_text, active_loras_text)
