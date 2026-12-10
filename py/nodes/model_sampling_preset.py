"""Resolve model sampling presets for fixed or dynamically selected models."""

from __future__ import annotations

import logging
from typing import Any, Optional

from ..services.sampling_preset_service import SamplingPresetService
from ..utils.utils import get_checkpoint_info_absolute, model_patcher_to_name
from .checkpoint_loader import CheckpointLoaderLM


logger = logging.getLogger(__name__)


class ModelSamplingPresetLM:
    NAME = "Model Sampling Preset (LoraManager)"
    CATEGORY = "Lora Manager/utils"
    DESCRIPTION = (
        "Resolve steps, CFG, sampler and scheduler for a checkpoint or diffusion "
        "model. Recommended and Custom are resolved again from the actual MODEL "
        "at execution and mirrored back to the widgets. Manual uses the current "
        "widget values without reading or writing presets."
    )

    @classmethod
    def INPUT_TYPES(cls) -> dict[str, Any]:
        import comfy.samplers  # pyright: ignore[reportMissingImports]

        return {
            "required": {
                "model": ("MODEL",),
                "preset": (
                    ["recommended", "custom", "manual"],
                    {
                        "default": "recommended",
                        "tooltip": (
                            "Recommended and Custom are resolved for the actual model "
                            "at execution. Manual uses the current widget values."
                        ),
                    },
                ),
                "steps": ("INT", {"default": 20, "min": 1, "max": 10000}),
                "cfg": (
                    "FLOAT",
                    {
                        "default": 7.0,
                        "min": 0.0,
                        "max": 100.0,
                        "step": 0.1,
                        "round": 0.01,
                    },
                ),
                "sampler_name": (comfy.samplers.KSampler.SAMPLERS, {"default": "euler"}),
                "scheduler": (comfy.samplers.KSampler.SCHEDULERS, {"default": "normal"}),
            },
            "hidden": {"id": "UNIQUE_ID"},
        }

    RETURN_TYPES = ("INT", "FLOAT", "*", "*")
    RETURN_NAMES = ("steps", "cfg", "sampler_name", "scheduler")
    OUTPUT_TOOLTIPS = (
        "Sampling steps for the current run.",
        "CFG scale for the current run.",
        "Sampler name for the current run.",
        "Scheduler for the current run.",
    )
    FUNCTION = "get_sampling_params"

    @classmethod
    def IS_CHANGED(
        cls,
        preset: str,
        steps: int,
        cfg: float,
        sampler_name: str,
        scheduler: str,
        **kwargs: Any,
    ) -> Any:
        if preset in ("recommended", "custom"):
            return float("NaN")
        return steps, float(cfg), sampler_name, scheduler

    @staticmethod
    def _send_update(
        node_id: Optional[str],
        *,
        preset: str,
        model_name: str,
        file_path: str,
        values: dict[str, Any],
        warnings: list[str],
    ) -> None:
        try:
            from server import PromptServer  # pyright: ignore[reportMissingImports]

            PromptServer.instance.send_sync(
                "lm_model_sampling_preset",
                {
                    "id": node_id,
                    "preset": preset,
                    "model_name": model_name,
                    "file_path": file_path,
                    "values": values,
                    "warnings": warnings,
                },
            )
        except Exception as exc:
            logger.debug("Unable to mirror sampling preset values to the UI: %s", exc)

    @staticmethod
    def _installed_value(
        value: Any, fallback: Any, options: Any, label: str
    ) -> tuple[Any, str]:
        """Pick a value that exists in this install, preferring the widget one.

        A missing name whose last path segment is installed is a category alias
        (RES4LYF exposes ``multistep/res_3m`` while its native registration is
        ``res_3m``), so resolve it before falling back to the widget value.
        """

        installed = list(options or ())
        if value in installed:
            return value, ""
        alias = (
            value.rsplit("/", 1)[-1]
            if isinstance(value, str) and "/" in value
            else ""
        )
        if alias and alias in installed:
            return (
                alias,
                f"{label} '{value}' is not installed; using '{alias}' (category alias)",
            )
        if fallback in installed:
            return fallback, f"{label} '{value}' is not installed; using '{fallback}'"
        replacement = installed[0] if installed else fallback
        return replacement, f"{label} '{value}' is not installed; using '{replacement}'"

    def get_sampling_params(
        self,
        model: Any,
        preset: str,
        steps: int,
        cfg: float,
        sampler_name: str,
        scheduler: str,
        id: Optional[str] = None,
    ) -> tuple[int, float, str, str]:
        fallback = {
            "steps": int(steps),
            "cfg": float(cfg),
            "sampler": sampler_name,
            "scheduler": scheduler,
        }
        if preset == "manual":
            return steps, float(cfg), sampler_name, scheduler
        if preset not in ("recommended", "custom"):
            raise ValueError(f"Unknown sampling preset: {preset}")

        values = dict(fallback)
        warnings = []
        model_name = model_patcher_to_name(model) or ""
        file_path = ""
        selected: dict[str, Any] = {}
        if not model_name:
            warnings.append("Could not recover the source model; using widget values")
        else:
            candidate_path, metadata = get_checkpoint_info_absolute(model_name)
            if metadata is None:
                warnings.append(
                    f"Model '{model_name}' is not indexed; using widget values"
                )
            else:
                file_path = candidate_path
                try:
                    response = CheckpointLoaderLM._run_async(
                        lambda: SamplingPresetService.get_presets_for_file(
                            file_path,
                            name=model_name,
                            sub_type=metadata.get("sub_type", "checkpoint"),
                        )
                    )
                    if preset == "custom":
                        selected = response.get("custom") or {}
                        if not selected:
                            warnings.append("No custom preset; using widget values")
                    else:
                        selected = response.get("recommended", {}).get("values") or {}
                        if not selected:
                            warnings.append(
                                "No example-image sampling metadata; using widget values"
                            )
                except Exception as exc:
                    logger.warning("Failed to resolve sampling preset for %s: %s", model_name, exc)
                    warnings.append(f"Preset lookup failed: {exc}")

        for field in ("steps", "cfg", "sampler", "scheduler"):
            if selected.get(field) is not None:
                values[field] = selected[field]

        import comfy.samplers  # pyright: ignore[reportMissingImports]

        samplers = list(getattr(comfy.samplers.KSampler, "SAMPLERS", ()))
        schedulers = list(getattr(comfy.samplers.KSampler, "SCHEDULERS", ()))
        values["sampler"], sampler_note = self._installed_value(
            values["sampler"], fallback["sampler"], samplers, "Sampler"
        )
        if sampler_note:
            warnings.append(sampler_note)
        values["scheduler"], scheduler_note = self._installed_value(
            values["scheduler"], fallback["scheduler"], schedulers, "Scheduler"
        )
        if scheduler_note:
            warnings.append(scheduler_note)

        output = (
            int(values["steps"]),
            float(values["cfg"]),
            values["sampler"],
            values["scheduler"],
        )
        self._send_update(
            id,
            preset=preset,
            model_name=model_name,
            file_path=file_path,
            values={
                "steps": output[0],
                "cfg": output[1],
                "sampler_name": output[2],
                "scheduler": output[3],
            },
            warnings=warnings,
        )
        return output
