import asyncio
import importlib
import logging
import os

import comfy.sd  # pyright: ignore[reportMissingImports]
import comfy.utils  # pyright: ignore[reportMissingImports]

from ..utils.lora_block_weight import (
    has_active_lbw,
    load_lora_with_block_weights,
)
from ..utils.lora_compat import LoraCompatibilityError, prepare_lora
from ..utils.lora_curve import (
    CURVE_WRAPPER_KEY,
    LoraCurve,
    apply_curve_lora,
    keyframe_plan,
    schedule_from_row_config,
)
from ..utils.utils import get_lora_info_absolute
from .utils import (
    FlexibleOptionalInputType,
    any_type,
    apply_lora_syntax_format,
    detect_nunchaku_model_kind,
    extract_lora_name,
    get_anima_lora_remap_mode,
    get_loras_list,
    nunchaku_load_lora,
    parse_lora_syntax,
    validate_lora_entries,
)

logger = logging.getLogger(__name__)


def _get_nunchaku_load_qwen_loras():
    try:
        module = importlib.import_module(".nunchaku_qwen", __package__)
    except ImportError as exc:
        raise RuntimeError(
            "Qwen-Image LoRA loading requires the ComfyUI runtime with its torch dependency available."
        ) from exc
    return module.nunchaku_load_qwen_loras


def _collect_stack_entries(lora_stack):
    entries = []
    if not lora_stack:
        return entries

    for stack_entry in lora_stack:
        lora_path, model_strength, clip_strength = stack_entry[:3]
        lora_name = extract_lora_name(lora_path)
        absolute_lora_path, trigger_words = get_lora_info_absolute(
            lora_path if os.path.isabs(lora_path) else lora_name
        )
        entries.append({
            "name": lora_name,
            "absolute_path": absolute_lora_path,
            "input_path": lora_path,
            "model_strength": float(model_strength),
            "clip_strength": float(clip_strength),
            "lbw": None,
            # Lora Stacker appends the row's curve as a fourth element; older
            # three-element stacks simply have no curve.
            "curve": stack_entry[3] if len(stack_entry) > 3 else None,
            "trigger_words": trigger_words,
        })
    return entries


def _collect_widget_entries(loras):
    entries = []
    for lora in get_loras_list({"loras": loras}):
        if not lora.get("active", False):
            continue
        lora_name = apply_lora_syntax_format(lora["name"])
        model_strength = float(lora["strength"])
        clip_strength = float(lora.get("clipStrength", model_strength))
        lora_path, trigger_words = get_lora_info_absolute(lora_name)
        entries.append({
            "name": lora_name,
            "absolute_path": lora_path,
            "input_path": lora_path,
            "model_strength": model_strength,
            "clip_strength": clip_strength,
            "lbw": lora.get("lbw"),
            "curve": lora.get("curve"),
            "trigger_words": trigger_words,
        })
    return entries


def _format_loaded_loras(loaded_loras):
    formatted_loras = []
    for item in loaded_loras:
        if item["include_clip_strength"]:
            formatted_loras.append(
                f"<lora:{item['name']}:{item['model_strength']}:{item['clip_strength']}>"
            )
        else:
            formatted_loras.append(f"<lora:{item['name']}:{item['model_strength']}>")
    return " ".join(formatted_loras)


_TOAST_UNAVAILABLE = False


def _notify_lora_warning(summary: str, message: str) -> None:
    """Best-effort toast in the ComfyUI page; never affects LoRA loading."""

    global _TOAST_UNAVAILABLE
    if _TOAST_UNAVAILABLE:
        return

    try:
        from server import PromptServer  # pyright: ignore[reportMissingImports]

        loop = getattr(PromptServer.instance, "loop", None)
        if loop is None:
            _TOAST_UNAVAILABLE = True
            return
        from ..services.websocket_manager import ws_manager

        payload = {
            "type": "anima_lora_warning",
            "severity": "warn",
            "summary": summary,
            "message": message,
        }
        asyncio.run_coroutine_threadsafe(ws_manager.broadcast(payload), loop)
    except Exception:
        _TOAST_UNAVAILABLE = True
        logger.debug("LoRA Manager toast unavailable", exc_info=True)


def _prepare_lora(lora, model, name, mode):
    """Run model-family compatibility adapters before ComfyUI loads the LoRA.

    ``warn`` loads an incompatible LoRA unchanged (ComfyUI's own behaviour) and
    ``skip`` leaves it out of this run; both warn loudly and keep the workflow
    running. Returns ``None`` when the row must be skipped.
    """
    try:
        prepared = prepare_lora(lora, model, name=name)
    except LoraCompatibilityError as exc:
        if mode == "skip":
            detail = f"Anima LoRA version mismatch; skipping this LoRA. {exc}"
            logger.warning("%s", detail)
            _notify_lora_warning("Anima LoRA skipped", detail)
            return None
        detail = (
            "Anima LoRA version mismatch; loading it unchanged, so results may be "
            f"unexpected. {exc}"
        )
        logger.warning("%s", detail)
        _notify_lora_warning("Anima LoRA loaded unchanged", detail)
        return lora
    except Exception:
        logger.exception(
            "LoRA compatibility preparation failed; loading %s unchanged", name
        )
        return lora

    if prepared.report:
        logger.info("%s", prepared.report)
    if prepared.warning:
        if mode == "skip":
            detail = f"Anima LoRA skipped: {prepared.warning}"
            logger.warning("%s", detail)
            _notify_lora_warning("Anima LoRA skipped", detail)
            return None
        logger.warning("%s", prepared.warning)
        _notify_lora_warning("Anima LoRA has no effect", prepared.warning)
    return prepared.state_dict


def _warn_duplicate_entries(lora_entries: list[dict]) -> None:
    """Warn when the same LoRA file appears more than once in one load call.

    Entries are still loaded exactly as provided; this only surfaces accidental
    double loads such as a stack plus its own derived text syntax.
    """
    entries_by_path: dict[str, list[dict]] = {}
    for entry in lora_entries:
        path = entry.get("absolute_path") or entry.get("input_path")
        if not path:
            continue
        key = os.path.normcase(os.path.abspath(path))
        entries_by_path.setdefault(key, []).append(entry)

    for entries in entries_by_path.values():
        if len(entries) < 2:
            continue
        strengths = ", ".join(
            f"{entry['model_strength']}/{entry['clip_strength']}" for entry in entries
        )
        logger.warning(
            "LoRA '%s' (%s) appears %d times in the same loader input "
            "(model/clip strengths: %s). All entries will be loaded as provided; "
            "if this is intentional, ignore this warning.",
            entries[0]["name"],
            entries[0].get("absolute_path") or entries[0].get("input_path"),
            len(entries),
            strengths,
        )


def _curve_enabled(entry):
    config = entry.get("curve")
    return config is True or (isinstance(config, dict) and config.get("enabled") is True)


def _row_curve_schedule(entry, nunchaku_model_kind):
    """The saved schedule for one row, or None when it keeps a steady strength."""
    if nunchaku_model_kind is not None or not _curve_enabled(entry):
        return None
    try:
        return schedule_from_row_config(entry.get("curve"))
    except ValueError as exc:
        logger.warning("LoRA '%s' has an invalid strength curve; using a steady strength: %s",
                       entry["name"], exc)
        return None


def _apply_entries(model, clip, lora_entries, nunchaku_model_kind):
    _warn_duplicate_entries(lora_entries)
    loaded_loras = []
    all_trigger_words = []

    if nunchaku_model_kind is not None and any(_curve_enabled(entry) for entry in lora_entries):
        logger.warning("Strength curves are not supported on Nunchaku models; applying a steady strength instead")

    schedules = [_row_curve_schedule(entry, nunchaku_model_kind) for entry in lora_entries]
    curves = []
    for entry, schedule in zip(lora_entries, schedules):
        if schedule is None:
            curves.append(None)
            continue
        plan = keyframe_plan(schedule)
        if entry.get("curve") is True:
            curves.append((entry["model_strength"], None))
        elif len(plan) == 1:
            # A flat curve replaces the static strength: the row's saved
            # model strength is hidden in the UI and no longer applied.
            curves.append((plan[0][1], None))
        else:
            curves.append((1.0, LoraCurve(schedule)))
    effective_entries = []
    for entry, curve in zip(lora_entries, curves):
        effective_entries.append(
            {**entry, "model_strength": curve[0]} if curve is not None else entry
        )
    lora_entries = effective_entries

    if nunchaku_model_kind == "qwen_image":
        if any(has_active_lbw(entry.get("lbw")) for entry in lora_entries):
            raise ValueError("LBW is not supported with Nunchaku Qwen-Image models")
        nunchaku_load_qwen_loras = _get_nunchaku_load_qwen_loras()
        qwen_lora_configs = []
        for entry in lora_entries:
            qwen_lora_configs.append((entry["absolute_path"], entry["model_strength"]))
            loaded_loras.append({
                "name": entry["name"],
                "model_strength": entry["model_strength"],
                "clip_strength": entry["model_strength"],
                "include_clip_strength": False,
            })
            all_trigger_words.extend(entry["trigger_words"])
        if qwen_lora_configs:
            model = nunchaku_load_qwen_loras(model, qwen_lora_configs)
        return model, clip, loaded_loras, all_trigger_words

    anima_remap_mode = get_anima_lora_remap_mode()

    followers = []
    for index, (entry, curve) in enumerate(zip(lora_entries, curves)):
        follower = curve[1] if curve is not None else None
        lbw_enabled = has_active_lbw(entry.get("lbw"))
        if nunchaku_model_kind == "flux":
            if lbw_enabled:
                raise ValueError("LBW is not supported with Nunchaku FLUX models")
            model = nunchaku_load_lora(model, entry["input_path"], entry["model_strength"])
        else:
            lora = comfy.utils.load_torch_file(entry["absolute_path"], safe_load=True)
            if anima_remap_mode != "off":
                lora = _prepare_lora(lora, model, entry["name"], anima_remap_mode)
                if lora is None:
                    # The row was skipped on purpose: no patch, no trigger words
                    # and no entry in the loaded_loras output.
                    continue
            if follower is not None:
                model, clip, _ = apply_curve_lora(
                    model,
                    clip,
                    lora,
                    entry["model_strength"],
                    entry["clip_strength"],
                    follower,
                    entry.get("lbw"),
                )
                if follower.rows:
                    followers.append((f"{CURVE_WRAPPER_KEY}_{index}", follower))
            elif lbw_enabled:
                model, clip = load_lora_with_block_weights(
                    model,
                    clip,
                    lora,
                    entry["model_strength"],
                    entry["clip_strength"],
                    entry["lbw"],
                )
            else:
                model, clip = comfy.sd.load_lora_for_models(
                    model,
                    clip,
                    lora,
                    entry["model_strength"],
                    entry["clip_strength"],
                )

        include_clip_strength = nunchaku_model_kind is None and abs(entry["model_strength"] - entry["clip_strength"]) > 0.001
        loaded_loras.append({
            "name": entry["name"],
            "model_strength": entry["model_strength"],
            "clip_strength": entry["clip_strength"],
            "include_clip_strength": include_clip_strength,
        })
        all_trigger_words.extend(entry["trigger_words"])

    if followers:
        from comfy import patcher_extension  # pyright: ignore[reportMissingImports]  # noqa: C0415

        model = model.clone()
        for key, follower in followers:
            # Each row has its own schedule, so each one needs its own wrapper.
            model.add_wrapper_with_key(patcher_extension.WrappersMP.APPLY_MODEL, key, follower)

    return model, clip, loaded_loras, all_trigger_words


class LoraLoaderLM:
    NAME = "Lora Loader (LoraManager)"
    CATEGORY = "Lora Manager/loaders"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("MODEL",),
                "text": ("AUTOCOMPLETE_TEXT_LORAS", {
                    "placeholder": "Search LoRAs to add...",
                    "tooltip": "Format: <lora:lora_name:strength> separated by spaces or punctuation",
                }),
                "loras": ("LORAS", {}),
            },
            "optional": FlexibleOptionalInputType(any_type),
        }

    @classmethod
    def VALIDATE_INPUTS(cls, loras=None):
        """Queue-time validation: reject missing local LoRAs before execution."""
        return validate_lora_entries({"loras": loras}) or True

    RETURN_TYPES = ("MODEL", "CLIP", "STRING", "STRING")
    RETURN_NAMES = ("MODEL", "CLIP", "trigger_words", "loaded_loras")
    FUNCTION = "load_loras"

    def load_loras(self, model, text, loras, **kwargs):
        """Loads multiple LoRAs based on the widget input and lora_stack."""
        del text
        clip = kwargs.get("clip", None)
        lora_entries = _collect_stack_entries(kwargs.get("lora_stack", None))
        lora_entries.extend(_collect_widget_entries(loras))

        nunchaku_model_kind = detect_nunchaku_model_kind(model)
        if nunchaku_model_kind == "flux":
            logger.info("Detected Nunchaku Flux model")
        elif nunchaku_model_kind == "qwen_image":
            logger.info("Detected Nunchaku Qwen-Image model")

        model, clip, loaded_loras, all_trigger_words = _apply_entries(
            model, clip, lora_entries, nunchaku_model_kind,
        )
        trigger_words_text = ", ".join(all_trigger_words) if all_trigger_words else ""
        formatted_loras_text = _format_loaded_loras(loaded_loras)
        return (model, clip, trigger_words_text, formatted_loras_text)


class LoraTextLoaderLM:
    NAME = "LoRA Text Loader (LoraManager)"
    CATEGORY = "Lora Manager/loaders"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("MODEL",),
                "lora_syntax": ("STRING", {
                    "forceInput": True,
                    "tooltip": "Format: <lora:lora_name:strength> separated by spaces or punctuation",
                }),
            },
            "optional": {
                "clip": ("CLIP",),
                "lora_stack": ("LORA_STACK",),
            },
        }

    RETURN_TYPES = ("MODEL", "CLIP", "STRING", "STRING")
    RETURN_NAMES = ("MODEL", "CLIP", "trigger_words", "loaded_loras")
    FUNCTION = "load_loras_from_text"

    def load_loras_from_text(self, model, lora_syntax, clip=None, lora_stack=None):
        """Load LoRAs based on text syntax input."""
        lora_entries = _collect_stack_entries(lora_stack)
        for lora in parse_lora_syntax(lora_syntax):
            lora_path, trigger_words = get_lora_info_absolute(lora["name"])
            lora_entries.append({
                "name": lora["name"],
                "absolute_path": lora_path,
                "input_path": lora_path,
                "model_strength": lora["model_strength"],
                "clip_strength": lora["clip_strength"],
                "lbw": lora.get("lbw"),
                "trigger_words": trigger_words,
            })

        nunchaku_model_kind = detect_nunchaku_model_kind(model)
        if nunchaku_model_kind == "flux":
            logger.info("Detected Nunchaku Flux model")
        elif nunchaku_model_kind == "qwen_image":
            logger.info("Detected Nunchaku Qwen-Image model")

        model, clip, loaded_loras, all_trigger_words = _apply_entries(model, clip, lora_entries, nunchaku_model_kind)
        trigger_words_text = ", ".join(all_trigger_words) if all_trigger_words else ""
        formatted_loras_text = _format_loaded_loras(loaded_loras)
        return (model, clip, trigger_words_text, formatted_loras_text)
