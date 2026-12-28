import json
import os
import re

from .constants import MODELS, PROMPTS, SAMPLING, LORAS, SIZE, IMAGES, IS_SAMPLER, OVERWRITE
from .overwrite_utils import collect_overwrite_params
from ..nodes.utils import parse_lora_syntax


def _store_checkpoint_metadata(metadata, node_id, model_name):
    """Store checkpoint model information when available."""
    if not model_name:
        return
    metadata.setdefault(MODELS, {})
    metadata[MODELS][node_id] = {
        "name": model_name,
        "type": "checkpoint",
        "node_id": node_id
    }


class NodeMetadataExtractor:
    """Base class for node-specific metadata extraction"""
    
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        """Extract metadata from node inputs/outputs"""
        pass
        
    @staticmethod
    def update(node_id, outputs, metadata):
        """Update metadata with node outputs after execution"""
        pass
        
class GenericNodeExtractor(NodeMetadataExtractor):
    """Fallback extractor with type-signature-based detection.

    When a node is not in the NODE_EXTRACTORS registry, the hook layer
    passes ``return_types`` from ``obj.RETURN_TYPES``:

    * ``MODEL`` output: common input fields (ckpt_name, unet_name, etc.)
      are checked for a model file name and stored as checkpoint metadata.
      The output type must be exactly ``MODEL`` so auxiliary model types
      (``UPSCALE_MODEL``, ``MODEL_PATCH``, ...) are not mistaken for the
      diffusion model.
    * ``MODEL`` or ``CLIP`` output: a ``lora_name`` input is stored as LoRA
      metadata.
    * ``CONDITIONING`` output: common text input fields are checked for
      prompt text, and conditioning inputs are tracked through transforms.
    """

    # Input field names that carry a model path in loader-style nodes.
    _MODEL_NAME_FIELDS = (
        "ckpt_name", "unet_name", "model_path", "model_name", "gguf_name",
    )

    # Extensions used by checkpoint_scanner.py — only record values that look
    # like real model filenames to avoid capturing unrelated string fields.
    _MODEL_EXTENSIONS = {
        ".ckpt", ".pt", ".pt2", ".bin", ".pth", ".safetensors", ".pkl", ".sft", ".gguf",
    }

    # Input field names that may carry prompt text in encoder-style nodes.
    _TEXT_FIELDS = ("text", "clip_l", "t5xxl", "prompt", "positive", "negative")

    # Output type a diffusion-model loader declares. Matching by substring
    # instead also accepted UPSCALE_MODEL, MODEL_PATCH, STYLE_MODEL and
    # LORA_MODEL: "Load Upscale Model" (model_name + .pth/.safetensors) was
    # recorded as a checkpoint, so when the primary-model trace dead-ended,
    # find_primary_checkpoint's first-entry fallback put the upscaler's name
    # into %model% and the "Model:" metadata field.
    _MODEL_OUTPUT_TYPE = "MODEL"

    @staticmethod
    def _output_types(return_types):
        """Normalize RETURN_TYPES to a tuple of strings, tolerating odd values."""
        if not return_types:
            return ()
        if isinstance(return_types, str):
            return (return_types,)
        try:
            return tuple(str(t) for t in return_types)
        except TypeError:
            return ()

    @staticmethod
    def extract(node_id, inputs, outputs, metadata, return_types=None):
        if return_types is None:
            return

        output_types = GenericNodeExtractor._output_types(return_types)

        # LoRA loader detection
        # Single-LoRA loaders such as the core LoraLoaderModelOnly. Skip the
        # "None" option and the off switch some packs offer.
        has_model_output = GenericNodeExtractor._MODEL_OUTPUT_TYPE in output_types
        if has_model_output or "CLIP" in output_types:
            lora_off = inputs.get("switch") == "Off" or inputs.get("enabled") is False
            lora_name = inputs.get("lora_name")
            if not lora_off and isinstance(lora_name, str) and lora_name.lower().endswith(
                tuple(GenericNodeExtractor._MODEL_EXTENSIONS)
            ):
                LoraLoaderExtractor.extract(node_id, inputs, outputs, metadata)
                if not has_model_output:
                    metadata[LORAS][node_id]["clip_only"] = True

        # — MODEL loader detection (checkpoint / UNET / GGUF) —
        if has_model_output:
            for field in GenericNodeExtractor._MODEL_NAME_FIELDS:
                val = inputs.get(field)
                if val and isinstance(val, str) and val.strip():
                    name = val.strip()
                    if not any(name.lower().endswith(ext) for ext in GenericNodeExtractor._MODEL_EXTENSIONS):
                        continue
                    _store_checkpoint_metadata(metadata, node_id, name)
                    return

        # — CONDITIONING encoder / transform detection —
        if any("CONDITIONING" in t for t in output_types):
            text = None
            for field in GenericNodeExtractor._TEXT_FIELDS:
                val = inputs.get(field)
                if val and isinstance(val, str) and val.strip():
                    text = val.strip()
                    break

            input_conditionings = _collect_conditioning_inputs(inputs)
            if text or input_conditionings:
                prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
                if text:
                    prompt_metadata["text"] = text
                if input_conditionings:
                    prompt_metadata["orig_conditionings"] = input_conditionings

    @staticmethod
    def update(node_id, outputs, metadata, return_types=None):
        if return_types is None:
            return
        if not any(
            "CONDITIONING" in t
            for t in GenericNodeExtractor._output_types(return_types)
        ):
            return
        if node_id not in metadata.get(PROMPTS, {}):
            return
        output_tuple = _first_output_tuple(outputs)
        if not output_tuple or len(output_tuple) < 1:
            return

        conditioning_index = _first_conditioning_index(return_types)
        if conditioning_index is None or len(output_tuple) <= conditioning_index:
            return

        output_conditioning = output_tuple[conditioning_index]
        if output_conditioning is None:
            return

        prompt_metadata = metadata[PROMPTS][node_id]
        prompt_metadata["conditioning"] = output_conditioning
        _record_conditioning_source(
            metadata,
            node_id,
            output_conditioning,
            prompt_metadata.get("orig_conditionings", []),
        )

class CheckpointLoaderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "ckpt_name" not in inputs:
            return
            
        model_name = inputs.get("ckpt_name")
        _store_checkpoint_metadata(metadata, node_id, model_name)


class NunchakuFluxDiTLoaderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "model_path" not in inputs:
            return

        model_name = inputs.get("model_path")
        _store_checkpoint_metadata(metadata, node_id, model_name)


class NunchakuQwenImageDiTLoaderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "model_name" not in inputs:
            return

        model_name = inputs.get("model_name")
        _store_checkpoint_metadata(metadata, node_id, model_name)

class GGUFLoaderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "gguf_name" not in inputs:
            return

        model_name = inputs.get("gguf_name")
        _store_checkpoint_metadata(metadata, node_id, model_name)


class KJNodesModelLoaderExtractor(NodeMetadataExtractor):
    """Extract metadata from KJNodes loaders that expose `model_name`."""

    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "model_name" not in inputs:
            return

        model_name = inputs.get("model_name")
        _store_checkpoint_metadata(metadata, node_id, model_name)

class TSCCheckpointLoaderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "ckpt_name" not in inputs:
            return
            
        model_name = inputs.get("ckpt_name")
        _store_checkpoint_metadata(metadata, node_id, model_name)

        # For loader node has lora_stack input, like Efficient Loader from Efficient Nodes
        active_loras = []
        
        # Process lora_stack if available
        if "lora_stack" in inputs:
            lora_stack = inputs.get("lora_stack", [])
            for lora_path, model_strength, clip_strength in lora_stack:
                # Extract lora name from path (following the format in lora_loader.py)
                lora_name = os.path.splitext(os.path.basename(lora_path))[0]
                active_loras.append({
                    "name": lora_name,
                    "strength": model_strength
                })
        
        if active_loras:
            metadata[LORAS][node_id] = {
                "lora_list": active_loras,
                "node_id": node_id
            }
        
        # Extract positive and negative prompt text if available
        positive_text = inputs.get("positive", "")
        negative_text = inputs.get("negative", "")
        
        if positive_text or negative_text:
            if node_id not in metadata[PROMPTS]:
                metadata[PROMPTS][node_id] = {"node_id": node_id}
            
            # Store both positive and negative text
            metadata[PROMPTS][node_id]["positive_text"] = positive_text
            metadata[PROMPTS][node_id]["negative_text"] = negative_text
            
    @staticmethod
    def update(node_id, outputs, metadata):
        # Handle conditioning outputs from TSC_EfficientLoader
        # outputs is a list with [(model, positive_encoded, negative_encoded, {"samples":latent}, vae, clip, dependencies,)]
        if outputs and isinstance(outputs, list) and len(outputs) > 0:
            first_output = outputs[0]
            if isinstance(first_output, tuple) and len(first_output) >= 3:
                positive_conditioning = first_output[1]
                negative_conditioning = first_output[2]
                
                # Save both conditioning objects in metadata
                if node_id not in metadata[PROMPTS]:
                    metadata[PROMPTS][node_id] = {"node_id": node_id}
                    
                metadata[PROMPTS][node_id]["positive_encoded"] = positive_conditioning
                metadata[PROMPTS][node_id]["negative_encoded"] = negative_conditioning


class EasyComfyLoaderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        if "ckpt_name" in inputs:
            _store_checkpoint_metadata(metadata, node_id, inputs["ckpt_name"])

        # Only extract from optional_lora_stack — skip the single lora_name to
        # avoid double-counting LoRAs that come through the LORA_STACK path.
        active_loras = []
        optional_lora_stack = inputs.get("optional_lora_stack")
        if optional_lora_stack is not None and isinstance(optional_lora_stack, (list, tuple)):
            for item in optional_lora_stack:
                if isinstance(item, (list, tuple)) and len(item) >= 2:
                    lora_path = item[0]
                    model_strength = item[1]
                    lora_name = os.path.splitext(os.path.basename(lora_path))[0]
                    active_loras.append({
                        "name": lora_name,
                        "strength": model_strength
                    })

        if active_loras:
            metadata[LORAS][node_id] = {
                "lora_list": active_loras,
                "node_id": node_id
            }

        positive_text = inputs.get("positive", "")
        negative_text = inputs.get("negative", "")

        if positive_text or negative_text:
            if node_id not in metadata[PROMPTS]:
                metadata[PROMPTS][node_id] = {"node_id": node_id}
            metadata[PROMPTS][node_id]["positive_text"] = positive_text
            metadata[PROMPTS][node_id]["negative_text"] = negative_text

        if "clip_skip" in inputs:
            clip_skip = inputs["clip_skip"]
            if node_id not in metadata[SAMPLING]:
                metadata[SAMPLING][node_id] = {"parameters": {}, "node_id": node_id}
            metadata[SAMPLING][node_id]["parameters"]["clip_skip"] = clip_skip

        width = inputs.get("empty_latent_width")
        height = inputs.get("empty_latent_height")
        if width is not None and height is not None:
            if SIZE not in metadata:
                metadata[SIZE] = {}
            metadata[SIZE][node_id] = {
                "width": int(width),
                "height": int(height),
                "node_id": node_id
            }

    @staticmethod
    def update(node_id, outputs, metadata):
        # outputs: [(pipe_dict, model, vae), ...]
        if not outputs or not isinstance(outputs, list) or len(outputs) == 0:
            return
        first_output = outputs[0]
        if not isinstance(first_output, tuple) or len(first_output) < 1:
            return
        pipe = first_output[0]
        if not isinstance(pipe, dict):
            return

        positive_conditioning = pipe.get("positive")
        negative_conditioning = pipe.get("negative")

        if positive_conditioning is not None or negative_conditioning is not None:
            if node_id not in metadata[PROMPTS]:
                metadata[PROMPTS][node_id] = {"node_id": node_id}
            if positive_conditioning is not None:
                metadata[PROMPTS][node_id]["positive_encoded"] = positive_conditioning
            if negative_conditioning is not None:
                metadata[PROMPTS][node_id]["negative_encoded"] = negative_conditioning


class EasyPreSamplingExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        sampling_params = {}
        for key in ("steps", "cfg", "sampler_name", "scheduler", "denoise", "seed"):
            if key in inputs:
                sampling_params[key] = inputs[key]

        metadata[SAMPLING][node_id] = {
            "parameters": sampling_params,
            "node_id": node_id,
            IS_SAMPLER: True
        }


class EasySeedExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "seed" not in inputs:
            return

        metadata[SAMPLING][node_id] = {
            "parameters": {"seed": inputs["seed"]},
            "node_id": node_id,
            IS_SAMPLER: False
        }


class CLIPTextEncodeExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "text" not in inputs:
            return
            
        text = inputs.get("text", "")
        metadata[PROMPTS][node_id] = {
            "text": text,
            "node_id": node_id
        }

    @staticmethod
    def update(node_id, outputs, metadata):
        if outputs and isinstance(outputs, list) and len(outputs) > 0:
            if isinstance(outputs[0], tuple) and len(outputs[0]) > 0:
                conditioning = outputs[0][0]
                metadata[PROMPTS][node_id]["conditioning"] = conditioning


class PromptLMExtractor(CLIPTextEncodeExtractor):
    """Extractor for PromptLM (Prompt (LoraManager)).

    The node expands wildcards and prepends trigger words at runtime, and
    returns the expanded prompt as its second output. Capture that output in
    place of the raw widget text so saved metadata and recipes record the
    prompt actually used for the generation.
    """

    @staticmethod
    def update(node_id, outputs, metadata):
        CLIPTextEncodeExtractor.update(node_id, outputs, metadata)

        output_tuple = _first_output_tuple(outputs)
        if not output_tuple or len(output_tuple) < 2:
            return
        expanded_text = output_tuple[1]
        if not isinstance(expanded_text, str):
            return
        if node_id in metadata.get(PROMPTS, {}):
            metadata[PROMPTS][node_id]["text"] = expanded_text


class MyOriginalWaifuTextExtractor(NodeMetadataExtractor):
    """Extractor for ComfyUI-MyOriginalWaifu TextProvider nodes."""

    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        positive_text = inputs.get("positive", "")
        negative_text = inputs.get("negative", "")

        if positive_text or negative_text:
            metadata[PROMPTS][node_id] = {
                "positive_text": positive_text,
                "negative_text": negative_text,
                "node_id": node_id,
            }

    @staticmethod
    def update(node_id, outputs, metadata):
        output_tuple = _first_output_tuple(outputs)
        if not output_tuple or len(output_tuple) < 2:
            return

        prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
        prompt_metadata["positive_text"] = output_tuple[0]
        prompt_metadata["negative_text"] = output_tuple[1]


class MyOriginalWaifuClipExtractor(NodeMetadataExtractor):
    """Extractor for ComfyUI-MyOriginalWaifu ClipProvider nodes."""

    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        positive_text = inputs.get("positive", "")
        negative_text = inputs.get("negative", "")

        if positive_text or negative_text:
            metadata[PROMPTS][node_id] = {
                "positive_text": positive_text,
                "negative_text": negative_text,
                "node_id": node_id,
            }

    @staticmethod
    def update(node_id, outputs, metadata):
        output_tuple = _first_output_tuple(outputs)
        if not output_tuple or len(output_tuple) < 2:
            return

        prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
        prompt_metadata["positive_encoded"] = output_tuple[0]
        prompt_metadata["negative_encoded"] = output_tuple[1]


def _ensure_prompt_metadata(metadata, node_id):
    if node_id not in metadata[PROMPTS]:
        metadata[PROMPTS][node_id] = {"node_id": node_id}
    return metadata[PROMPTS][node_id]


def _first_output_tuple(outputs):
    if not outputs or not isinstance(outputs, list) or len(outputs) == 0:
        return None
    first_output = outputs[0]
    if isinstance(first_output, tuple):
        return first_output
    return None


def _first_conditioning_index(return_types):
    """Return the index of the first CONDITIONING output slot, or None."""
    if not return_types:
        return None
    for index, return_type in enumerate(return_types):
        if "CONDITIONING" in str(return_type):
            return index
    return None


def _collect_conditioning_inputs(inputs):
    """Collect conditioning object inputs (``conditioning*`` keys).

    Primitive values (None, str, int, float, bool) are excluded so scalar
    fields like ``conditioning_strength`` are not mistaken for conditioning
    objects during provenance tracking.
    """
    if not inputs:
        return []
    return [
        value
        for input_name, value in inputs.items()
        if input_name.startswith("conditioning")
        and value is not None
        and not isinstance(value, (str, int, float, bool))
    ]


def _record_conditioning_source(
    metadata, node_id, output_conditioning, input_conditionings
):
    if output_conditioning is None:
        return

    sources = [
        conditioning for conditioning in input_conditionings if conditioning is not None
    ]
    if not sources:
        return

    # Identity-preserving selectors return one of their inputs unchanged:
    # only that input contributed to the output, so record it alone instead
    # of treating every input as a combination source.
    for conditioning in sources:
        if id(conditioning) == id(output_conditioning):
            sources = [conditioning]
            break

    prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
    prompt_metadata.setdefault("conditioning_sources", []).append(
        {
            "output": output_conditioning,
            "inputs": sources,
        }
    )


def _get_variable_name(inputs):
    for key in ("key", "name", "variable_name", "tag", "text"):
        value = inputs.get(key)
        if isinstance(value, str) and value:
            return value
    return None


def _get_node_variable_name(metadata, node_id, inputs):
    variable_name = _get_variable_name(inputs)
    if variable_name:
        return variable_name

    prompt = metadata.get("current_prompt")
    original_prompt = getattr(prompt, "original_prompt", None)
    if not original_prompt or node_id not in original_prompt:
        return None

    node_data = original_prompt[node_id]
    variable_name = _get_variable_name(node_data.get("inputs", {}))
    if variable_name:
        return variable_name

    widgets_values = node_data.get("widgets_values", [])
    if widgets_values and isinstance(widgets_values[0], str):
        return widgets_values[0]

    return None


class ControlNetApplyAdvancedExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
        if inputs.get("positive") is not None:
            prompt_metadata["orig_pos_cond"] = inputs["positive"]
        if inputs.get("negative") is not None:
            prompt_metadata["orig_neg_cond"] = inputs["negative"]

    @staticmethod
    def update(node_id, outputs, metadata):
        output_tuple = _first_output_tuple(outputs)
        if not output_tuple:
            return

        prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
        positive_input = prompt_metadata.get("orig_pos_cond")
        negative_input = prompt_metadata.get("orig_neg_cond")

        if len(output_tuple) >= 1:
            prompt_metadata["positive_encoded"] = output_tuple[0]
            _record_conditioning_source(
                metadata, node_id, output_tuple[0], [positive_input]
            )
        if len(output_tuple) >= 2:
            prompt_metadata["negative_encoded"] = output_tuple[1]
            _record_conditioning_source(
                metadata, node_id, output_tuple[1], [negative_input]
            )


class ConditioningCombineExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        input_conditionings = _collect_conditioning_inputs(inputs)

        if input_conditionings:
            prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
            prompt_metadata["orig_conditionings"] = input_conditionings

    @staticmethod
    def update(node_id, outputs, metadata):
        output_tuple = _first_output_tuple(outputs)
        if not output_tuple or len(output_tuple) < 1:
            return

        prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
        output_conditioning = output_tuple[0]
        prompt_metadata["conditioning"] = output_conditioning
        _record_conditioning_source(
            metadata,
            node_id,
            output_conditioning,
            prompt_metadata.get("orig_conditionings", []),
        )


def _get_model_link_source(metadata, node_id):
    """Return the upstream node id feeding this node's MODEL input link."""
    prompt = metadata.get("current_prompt")
    original_prompt = getattr(prompt, "original_prompt", None)
    if not original_prompt or node_id not in original_prompt:
        return None
    node_inputs = original_prompt[node_id].get("inputs", {})
    for key in ("MODEL", "model"):
        link = node_inputs.get(key)
        if isinstance(link, list) and link:
            return str(link[0])
    return None


class SetNodeExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        variable_name = _get_node_variable_name(metadata, node_id, inputs)

        # Record MODEL passthrough as a variable reference so trace_model_path
        # can follow the matching GetNode back to the real loader — Set/Get
        # links are virtual and absent from the API prompt.
        if variable_name:
            source_node_id = _get_model_link_source(metadata, node_id)
            if source_node_id is not None:
                metadata.setdefault(MODELS, {})[node_id] = {
                    "type": "model_variable",
                    "variable_name": variable_name,
                    "source_node_id": source_node_id,
                    "node_id": node_id,
                }

        conditioning = inputs.get("CONDITIONING")
        if conditioning is None:
            conditioning = inputs.get("conditioning")
        if conditioning is None:
            return

        prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
        prompt_metadata["conditioning"] = conditioning
        if variable_name:
            prompt_metadata["variable_name"] = variable_name
            metadata[PROMPTS].setdefault("__conditioning_variables__", {})[
                variable_name
            ] = conditioning


class GetNodeExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        variable_name = _get_node_variable_name(metadata, node_id, inputs or {})
        if variable_name:
            prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
            prompt_metadata["variable_name"] = variable_name

    @staticmethod
    def update(node_id, outputs, metadata):
        output_tuple = _first_output_tuple(outputs)
        if not output_tuple or len(output_tuple) < 1:
            return

        prompt_metadata = _ensure_prompt_metadata(metadata, node_id)
        output_conditioning = output_tuple[0]
        prompt_metadata["conditioning"] = output_conditioning

        variable_name = prompt_metadata.get("variable_name")
        if not variable_name:
            return

        input_conditioning = metadata[PROMPTS].get("__conditioning_variables__", {}).get(
            variable_name
        )
        _record_conditioning_source(
            metadata, node_id, output_conditioning, [input_conditioning]
        )

# Base Sampler Extractor to reduce code redundancy
class BaseSamplerExtractor(NodeMetadataExtractor):
    """Base extractor for sampler nodes with common functionality"""
    @staticmethod
    def extract_sampling_params(node_id, inputs, metadata, param_keys):
        """Extract sampling parameters from inputs"""
        sampling_params = {}
        for key in param_keys:
            if key in inputs:
                sampling_params[key] = inputs[key]
                
        metadata[SAMPLING][node_id] = {
            "parameters": sampling_params,
            "node_id": node_id,
            IS_SAMPLER: True  # Add sampler flag
        }
    
    @staticmethod
    def extract_conditioning(node_id, inputs, metadata):
        """Extract conditioning objects from inputs"""
        # Store the conditioning objects directly in metadata for later matching
        pos_conditioning = inputs.get("positive", None)
        neg_conditioning = inputs.get("negative", None)

        # Save conditioning objects in metadata for later matching
        if pos_conditioning is not None or neg_conditioning is not None:
            if node_id not in metadata[PROMPTS]:
                metadata[PROMPTS][node_id] = {"node_id": node_id}
            
            metadata[PROMPTS][node_id]["pos_conditioning"] = pos_conditioning
            metadata[PROMPTS][node_id]["neg_conditioning"] = neg_conditioning
    
    @staticmethod
    def extract_latent_dimensions(node_id, inputs, metadata):
        """Extract dimensions from latent image"""
        # Extract latent image dimensions if available
        if "latent_image" in inputs and inputs["latent_image"] is not None:
            latent = inputs["latent_image"]
            if isinstance(latent, dict) and "samples" in latent:
                # Extract dimensions from latent tensor
                samples = latent["samples"]
                if hasattr(samples, "shape") and len(samples.shape) >= 4:
                    # Image latents are [batch, channels, height/ratio, width/ratio];
                    # video latents insert a frame axis but keep the spatial pair last,
                    # so read the trailing dims. 3D audio latents have no pixel size.
                    # The ratio is 8 for most models but 16 for Flux.2 and 32 for LTXV.
                    # An empty latent may state its own; otherwise the model knows it.
                    patcher = inputs.get("model") or getattr(inputs.get("guider"), "model_patcher", None)
                    latent_format = getattr(getattr(patcher, "model", None), "latent_format", None)
                    ratio = (
                        latent.get("downscale_ratio_spacial")
                        or getattr(latent_format, "spacial_downscale_ratio", None)
                        or 8
                    )
                    height = int(samples.shape[-2] * ratio)
                    width = int(samples.shape[-1] * ratio)
                    
                    if SIZE not in metadata:
                        metadata[SIZE] = {}
                        
                    metadata[SIZE][node_id] = {
                        "width": width,
                        "height": height,
                        "node_id": node_id
                    }
        
class SamplerExtractor(BaseSamplerExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
            
        # Extract common sampling parameters
        BaseSamplerExtractor.extract_sampling_params(
            node_id, inputs, metadata, 
            ["seed", "steps", "cfg", "sampler_name", "scheduler", "denoise"]
        )
        
        # Extract conditioning objects
        BaseSamplerExtractor.extract_conditioning(node_id, inputs, metadata)
        
        # Extract latent dimensions
        BaseSamplerExtractor.extract_latent_dimensions(node_id, inputs, metadata)

class KSamplerAdvancedExtractor(BaseSamplerExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
            
        # Extract common sampling parameters
        BaseSamplerExtractor.extract_sampling_params(
            node_id, inputs, metadata, 
            ["noise_seed", "steps", "cfg", "sampler_name", "scheduler", "add_noise"]
        )
        
        # Extract conditioning objects
        BaseSamplerExtractor.extract_conditioning(node_id, inputs, metadata)
        
        # Extract latent dimensions
        BaseSamplerExtractor.extract_latent_dimensions(node_id, inputs, metadata)

class KSamplerBasicPipeExtractor(BaseSamplerExtractor):
    """Extractor for KSamplerBasicPipe and KSampler_inspire_pipe nodes"""
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
            
        # Extract common sampling parameters
        BaseSamplerExtractor.extract_sampling_params(
            node_id, inputs, metadata, 
            ["seed", "steps", "cfg", "sampler_name", "scheduler", "denoise"]
        )
        
        # Extract conditioning objects from basic_pipe
        if "basic_pipe" in inputs and inputs["basic_pipe"] is not None:
            basic_pipe = inputs["basic_pipe"]
            # Typically, basic_pipe structure is (model, clip, vae, positive, negative)
            if isinstance(basic_pipe, tuple) and len(basic_pipe) >= 5:
                pos_conditioning = basic_pipe[3]  # positive is at index 3
                neg_conditioning = basic_pipe[4]  # negative is at index 4
                
                # Save conditioning objects in metadata
                if node_id not in metadata[PROMPTS]:
                    metadata[PROMPTS][node_id] = {"node_id": node_id}
                
                metadata[PROMPTS][node_id]["pos_conditioning"] = pos_conditioning
                metadata[PROMPTS][node_id]["neg_conditioning"] = neg_conditioning
        
        # Extract latent dimensions
        BaseSamplerExtractor.extract_latent_dimensions(node_id, inputs, metadata)

class KSamplerAdvancedBasicPipeExtractor(BaseSamplerExtractor):
    """Extractor for KSamplerAdvancedBasicPipe nodes"""
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
            
        # Extract common sampling parameters
        BaseSamplerExtractor.extract_sampling_params(
            node_id, inputs, metadata, 
            ["noise_seed", "steps", "cfg", "sampler_name", "scheduler", "add_noise"]
        )
        
        # Extract conditioning objects from basic_pipe
        if "basic_pipe" in inputs and inputs["basic_pipe"] is not None:
            basic_pipe = inputs["basic_pipe"]
            # Typically, basic_pipe structure is (model, clip, vae, positive, negative)
            if isinstance(basic_pipe, tuple) and len(basic_pipe) >= 5:
                pos_conditioning = basic_pipe[3]  # positive is at index 3
                neg_conditioning = basic_pipe[4]  # negative is at index 4
                
                # Save conditioning objects in metadata
                if node_id not in metadata[PROMPTS]:
                    metadata[PROMPTS][node_id] = {"node_id": node_id}
                
                metadata[PROMPTS][node_id]["pos_conditioning"] = pos_conditioning
                metadata[PROMPTS][node_id]["neg_conditioning"] = neg_conditioning
        
        # Extract latent dimensions
        BaseSamplerExtractor.extract_latent_dimensions(node_id, inputs, metadata)

class TSCSamplerBaseExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        # Store vae_decode setting for later use in update
        if inputs and "vae_decode" in inputs:
            if SAMPLING not in metadata:
                metadata[SAMPLING] = {}
                
            if node_id not in metadata[SAMPLING]:
                metadata[SAMPLING][node_id] = {"parameters": {}, "node_id": node_id}
                
            # Store the vae_decode setting
            metadata[SAMPLING][node_id]["vae_decode"] = inputs["vae_decode"]

    @staticmethod
    def update(node_id, outputs, metadata):
        # Check if vae_decode was set to "true"
        should_save_image = True
        if SAMPLING in metadata and node_id in metadata[SAMPLING]:
            vae_decode = metadata[SAMPLING][node_id].get("vae_decode")
            if vae_decode is not None:
                should_save_image = (vae_decode == "true")
        
        # Skip image saving if vae_decode isn't "true"
        if not should_save_image:
            return
        
        # Ensure IMAGES category exists
        if IMAGES not in metadata:
            metadata[IMAGES] = {}
        
        # Extract output_images from the TSC sampler format
        # outputs = [{"ui": {"images": preview_images}, "result": result}]
        # where result = (original_model, original_positive, original_negative, latent_list, optional_vae, output_images,)
        if outputs and isinstance(outputs, list) and len(outputs) > 0:
            # Get the first item in the list
            output_item = outputs[0]
            if isinstance(output_item, dict) and "result" in output_item:
                result = output_item["result"]
                if isinstance(result, tuple) and len(result) >= 6:
                    # The output_images is the last element in the result tuple
                    output_images = (result[5],)
                    
                    # Save image data under node ID index to be captured by caching mechanism
                    metadata[IMAGES][node_id] = {
                    "node_id": node_id,
                    "image": output_images
                    }
                    
                    # Only set first_decode if it hasn't been recorded yet
                    if "first_decode" not in metadata[IMAGES]:
                        metadata[IMAGES]["first_decode"] = metadata[IMAGES][node_id]

class TSCKSamplerExtractor(SamplerExtractor, TSCSamplerBaseExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        # Call parent extract methods
        SamplerExtractor.extract(node_id, inputs, outputs, metadata)
        TSCSamplerBaseExtractor.extract(node_id, inputs, outputs, metadata)

    # Update method is inherited from TSCSamplerBaseExtractor


class TSCKSamplerAdvancedExtractor(KSamplerAdvancedExtractor, TSCSamplerBaseExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        # Call parent extract methods
        KSamplerAdvancedExtractor.extract(node_id, inputs, outputs, metadata)
        TSCSamplerBaseExtractor.extract(node_id, inputs, outputs, metadata)

    # Update method is inherited from TSCSamplerBaseExtractor

class KreaTwoStageSamplerExtractor(BaseSamplerExtractor):
    """Extractor for Krea Two/Three Stage Samplers (Auryg/Krea-2-Two-Stage-Sampler).

    The node samples in two (or three) stages with per-stage settings
    (stage1_steps/stage2_steps, stage1_cfg/stage2_cfg, ...). The canonical
    metadata fields consumed by ``extract_generation_params`` (steps, cfg,
    sampler_name, scheduler) are derived from the base stage (stage 1; the
    three-stage variant reuses stage 1 settings for stage 3), while the full
    per-stage breakdown is preserved in the raw parameters.
    """

    # All per-stage parameter keys present on both node variants.
    _STAGE_PARAM_KEYS = (
        "stage1_steps", "stage1_cfg", "stage1_sampler_name", "stage1_scheduler",
        "stage2_steps", "stage2_cfg", "stage2_sampler_name", "stage2_scheduler",
    )

    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        BaseSamplerExtractor.extract_sampling_params(
            node_id,
            inputs,
            metadata,
            ("seed", "handoff_percent", "stage3_handoff_percent")
            + KreaTwoStageSamplerExtractor._STAGE_PARAM_KEYS,
        )

        # Derive the canonical fields expected by extract_generation_params.
        sampling_params = metadata[SAMPLING][node_id]["parameters"]
        if "stage1_steps" in sampling_params or "stage2_steps" in sampling_params:
            sampling_params["steps"] = (
                (sampling_params.get("stage1_steps") or 0)
                + (sampling_params.get("stage2_steps") or 0)
            )
        if "stage1_cfg" in sampling_params:
            sampling_params["cfg"] = sampling_params["stage1_cfg"]
        if "stage1_sampler_name" in sampling_params:
            sampling_params["sampler_name"] = sampling_params["stage1_sampler_name"]
        if "stage1_scheduler" in sampling_params:
            sampling_params["scheduler"] = sampling_params["stage1_scheduler"]

        BaseSamplerExtractor.extract_conditioning(node_id, inputs, metadata)

        # Prefer the final generation resolution; latent dims are the fallback.
        BaseSamplerExtractor.extract_latent_dimensions(node_id, inputs, metadata)
        final_width = inputs.get("final_width")
        final_height = inputs.get("final_height")
        if final_width and final_height:
            if SIZE not in metadata:
                metadata[SIZE] = {}
            metadata[SIZE][node_id] = {
                "width": final_width,
                "height": final_height,
                "node_id": node_id,
            }

class LoraLoaderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "lora_name" not in inputs:
            return
            
        lora_name = inputs.get("lora_name")
        # Extract base filename without extension from path
        lora_name = os.path.splitext(os.path.basename(lora_name))[0]
        strength_model = next(
            (inputs[key] for key in ("strength_model", "lora_model_strength", "lora_strength", "strength", "strength_clip") if key in inputs),
            1.0,
        )
        strength_model = round(float(strength_model), 2)

        # Use the standardized format with lora_list
        metadata[LORAS][node_id] = {
            "lora_list": [
                {
                    "name": lora_name,
                    "strength": strength_model
                }
            ],
            "node_id": node_id
        }

class ImageSizeExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
        
        width = inputs.get("width", 512)
        height = inputs.get("height", 512)
        
        if SIZE not in metadata:
            metadata[SIZE] = {}
            
        metadata[SIZE][node_id] = {
            "width": width,
            "height": height,
            "node_id": node_id
        }

class KreaDualResolutionSelectorExtractor(NodeMetadataExtractor):
    """Extract base resolution from Krea Dual Resolution Selector outputs
    (Auryg/Krea-2-Two-Stage-Sampler).

    The node computes base/final dimensions at runtime from aspect ratio and
    megapixel settings, so the values are only available in the update phase
    (outputs: base_width, base_height, final_width, final_height, seed).
    """

    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        # Dimensions are computed at runtime; nothing to do here.
        pass

    @staticmethod
    def update(node_id, outputs, metadata):
        output_tuple = _first_output_tuple(outputs)
        if not output_tuple or len(output_tuple) < 2:
            return
        width, height = output_tuple[0], output_tuple[1]
        if not isinstance(width, int) or not isinstance(height, int):
            return

        if SIZE not in metadata:
            metadata[SIZE] = {}
        metadata[SIZE][node_id] = {
            "width": width,
            "height": height,
            "node_id": node_id,
        }

class RgthreePowerLoraLoaderExtractor(NodeMetadataExtractor):
    """Extract LoRA metadata from rgthree Power Lora Loader.

    The node passes LoRAs as dynamic kwargs: LORA_1, LORA_2, ... each containing
    {'on': bool, 'lora': filename, 'strength': float, 'strengthTwo': float}.
    """
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        active_loras = []
        for key, value in inputs.items():
            if not key.upper().startswith('LORA_'):
                continue
            if not isinstance(value, dict):
                continue
            if not value.get('on') or not value.get('lora'):
                continue
            lora_name = os.path.splitext(os.path.basename(value['lora']))[0]
            active_loras.append({
                "name": lora_name,
                "strength": round(float(value.get('strength', 1.0)), 2)
            })

        if active_loras:
            metadata[LORAS][node_id] = {
                "lora_list": active_loras,
                "node_id": node_id
            }


class RgthreeLoraLoaderStackExtractor(NodeMetadataExtractor):
    """Extract LoRA metadata from rgthree Lora Loader Stack (lora_01..lora_04)."""

    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        slots = ("01", "02", "03", "04")
        _store_lora_stack(
            metadata,
            node_id,
            [(inputs.get(f"lora_{slot}"), inputs.get(f"strength_{slot}", 1.0)) for slot in slots],
        )


class LoraStackApplyExtractor(NodeMetadataExtractor):
    """Extract LoRA metadata from nodes that apply a LORA_STACK input."""

    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        _store_lora_stack(metadata, node_id, inputs.get("lora_stack"))


def _store_lora_stack(metadata, node_id, lora_stack):
    """Store the active entries of a LoRA stack.

    Entries are (path, model_strength, ...) sequences, or the
    {"name", "strength"} dicts that ComfyUI-LoRA-Optimizer also accepts.
    """
    active_loras = []
    for item in lora_stack or []:
        if isinstance(item, dict):
            name, strength = item.get("name"), item.get("strength", 1.0)
        else:
            name, strength = item[0], item[1]
        if not name or name == "None" or not strength:
            continue
        active_loras.append({
            "name": os.path.splitext(os.path.basename(name))[0],
            "strength": round(float(strength), 2)
        })

    if active_loras:
        metadata[LORAS][node_id] = {
            "lora_list": active_loras,
            "node_id": node_id
        }


class TensorRTLoaderExtractor(NodeMetadataExtractor):
    """Extract checkpoint metadata from TensorRT Loader.

    extract() parses the engine filename from 'unet_name' as a best-effort
    fallback (strips profile suffix after '_$' and counter suffix).

    update() checks if the output MODEL has attachments["source_model"]
    set by the node (NubeBuster fork) and overrides with the real name.
    Vanilla TRT doesn't set this — the filename parse stands.
    """
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "unet_name" not in inputs:
            return
        unet_name = inputs.get("unet_name")
        # Strip path and extension, then drop the $_profile suffix
        model_name = os.path.splitext(os.path.basename(unet_name))[0]
        if "_$" in model_name:
            model_name = model_name[:model_name.index("_$")]
        # Strip counter suffix (e.g. _00001_) left by ComfyUI's save path
        model_name = re.sub(r'_\d+_?$', '', model_name)
        _store_checkpoint_metadata(metadata, node_id, model_name)

    @staticmethod
    def update(node_id, outputs, metadata):
        if not outputs or not isinstance(outputs, list) or len(outputs) == 0:
            return
        first_output = outputs[0]
        if not isinstance(first_output, tuple) or len(first_output) < 1:
            return
        model = first_output[0]
        # NubeBuster fork sets attachments["source_model"] on the ModelPatcher
        source_model = getattr(model, 'attachments', {}).get("source_model")
        if source_model:
            _store_checkpoint_metadata(metadata, node_id, source_model)


class LoraLoaderManagerExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
        
        active_loras = []
        
        # Process lora_stack if available
        if "lora_stack" in inputs:
            lora_stack = inputs.get("lora_stack", [])
            for lora_path, model_strength, clip_strength in lora_stack:
                # Extract lora name from path (following the format in lora_loader.py)
                lora_name = os.path.splitext(os.path.basename(lora_path))[0]
                active_loras.append({
                    "name": lora_name,
                    "strength": model_strength
                })
        
        # Process loras from inputs
        if "loras" in inputs:
            loras_data = inputs.get("loras", [])
            
            # Handle new format: {'loras': {'__value__': [...]}} 
            if isinstance(loras_data, dict) and '__value__' in loras_data:
                loras_list = loras_data['__value__']
            # Handle old format: {'loras': [...]}
            elif isinstance(loras_data, list):
                loras_list = loras_data
            else:
                loras_list = []
                
            # Filter for active loras
            for lora in loras_list:
                if isinstance(lora, dict) and lora.get("active", True) and not lora.get("_isDummy", False):
                    active_loras.append({
                        "name": lora.get("name", ""),
                        "strength": float(lora.get("strength", 1.0))
                    })
        
        if active_loras:
            metadata[LORAS][node_id] = {
                "lora_list": active_loras,
                "node_id": node_id
            }

class LoraTextLoaderManagerExtractor(NodeMetadataExtractor):
    """Extract LoRA metadata from LoraTextLoaderLM (LoRA Text Loader).

    The node accepts a `lora_syntax` STRING containing <lora:name:strength> tags
    (same format as the ComfyUI prompt), plus an optional `lora_stack`.
    This extractor parses the syntax string using the same regex as the node.
    """
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        active_loras = []

        # Process lora_stack if available (optional input)
        if "lora_stack" in inputs:
            lora_stack = inputs.get("lora_stack", [])
            for item in lora_stack:
                # lora_stack entries are (path, model_strength, clip_strength) tuples
                if isinstance(item, (list, tuple)) and len(item) >= 2:
                    lora_path = item[0]
                    model_strength = item[1]
                    lora_name = os.path.splitext(os.path.basename(lora_path))[0]
                    active_loras.append({
                        "name": lora_name,
                        "strength": round(float(model_strength), 2)
                    })

        # Process lora_syntax string input
        if "lora_syntax" in inputs:
            lora_syntax = inputs.get("lora_syntax", "")
            if lora_syntax and isinstance(lora_syntax, str):
                for entry in parse_lora_syntax(lora_syntax):
                    active_loras.append({
                        "name": entry["name"],
                        "strength": round(entry["model_strength"], 2)
                    })

        if active_loras:
            metadata[LORAS][node_id] = {
                "lora_list": active_loras,
                "node_id": node_id
            }


class FluxGuidanceExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "guidance" not in inputs:
            return
            
        guidance_value = inputs.get("guidance")
        
        # Store the guidance value in SAMPLING category
        if node_id not in metadata[SAMPLING]:
            metadata[SAMPLING][node_id] = {"parameters": {}, "node_id": node_id}
            
        metadata[SAMPLING][node_id]["parameters"]["guidance"] = guidance_value

class UNETLoaderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "unet_name" not in inputs:
            return
            
        model_name = inputs.get("unet_name")
        if model_name:
            metadata[MODELS][node_id] = {
                "name": model_name,
                "type": "checkpoint",
                "node_id": node_id
            }

# Nodes that turn latents into images and therefore provide the preview image
# for recipe saving. Both native decoders return ``(images,)`` and share the
# same "first decode wins" capture semantics.
IMAGE_DECODE_NODE_CLASSES = frozenset({"VAEDecode", "VAEDecodeTiled"})


class VAEDecodeExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        pass
        
    @staticmethod
    def update(node_id, outputs, metadata):
        # Ensure IMAGES category exists
        if IMAGES not in metadata:
            metadata[IMAGES] = {}
            
        # Save image data under node ID index to be captured by caching mechanism
        metadata[IMAGES][node_id] = {
            "node_id": node_id,
            "image": outputs
        }
        
        # Only set first_decode if it hasn't been recorded yet
        if "first_decode" not in metadata[IMAGES]:
            metadata[IMAGES]["first_decode"] = metadata[IMAGES][node_id]

class KSamplerSelectExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "sampler_name" not in inputs:
            return
            
        sampling_params = {}
        if "sampler_name" in inputs:
            sampling_params["sampler_name"] = inputs["sampler_name"]
                
        metadata[SAMPLING][node_id] = {
            "parameters": sampling_params,
            "node_id": node_id,
            IS_SAMPLER: False  # Mark as non-primary sampler
        }

class BasicSchedulerExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
            
        sampling_params = {}
        for key in ["scheduler", "steps", "denoise"]:
            if key in inputs:
                sampling_params[key] = inputs[key]
                
        metadata[SAMPLING][node_id] = {
            "parameters": sampling_params,
            "node_id": node_id,
            IS_SAMPLER: False  # Mark as non-primary sampler
        }

class SamplerCustomAdvancedExtractor(BaseSamplerExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
            
        sampling_params = {}

        # Handle noise.seed as seed
        if "noise" in inputs and inputs["noise"] is not None and hasattr(inputs["noise"], "seed"):
            noise = inputs["noise"]
            sampling_params["seed"] = noise.seed
                
        metadata[SAMPLING][node_id] = {
            "parameters": sampling_params,
            "node_id": node_id,
            IS_SAMPLER: True  # Add sampler flag
        }
        
        # Extract latent dimensions
        BaseSamplerExtractor.extract_latent_dimensions(node_id, inputs, metadata)

class CLIPTextEncodeFluxExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "clip_l" not in inputs or "t5xxl" not in inputs:
            return
            
        clip_l_text = inputs.get("clip_l", "")
        t5xxl_text = inputs.get("t5xxl", "")
        
        # If both are empty, use empty string
        if not clip_l_text and not t5xxl_text:
            combined_text = ""
        # If one is empty, use the non-empty one
        elif not clip_l_text:
            combined_text = t5xxl_text
        elif not t5xxl_text:
            combined_text = clip_l_text
        # If both have content, use JSON format
        else:
            combined_text = json.dumps({
                "T5": t5xxl_text,
                "CLIP-L": clip_l_text
            })
        
        metadata[PROMPTS][node_id] = {
            "text": combined_text,
            "node_id": node_id
        }
        
        # Extract guidance value if available
        if "guidance" in inputs:
            guidance_value = inputs.get("guidance")
            
            # Store the guidance value in SAMPLING category
            if SAMPLING not in metadata:
                metadata[SAMPLING] = {}
                
            if node_id not in metadata[SAMPLING]:
                metadata[SAMPLING][node_id] = {"parameters": {}, "node_id": node_id}
                
            metadata[SAMPLING][node_id]["parameters"]["guidance"] = guidance_value

    @staticmethod
    def update(node_id, outputs, metadata):
        if outputs and isinstance(outputs, list) and len(outputs) > 0:
            if isinstance(outputs[0], tuple) and len(outputs[0]) > 0:
                conditioning = outputs[0][0]
                metadata[PROMPTS][node_id]["conditioning"] = conditioning

class CFGGuiderExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs or "cfg" not in inputs:
            return
            
        cfg_value = inputs.get("cfg")
        
        # Store the cfg value in SAMPLING category
        if SAMPLING not in metadata:
            metadata[SAMPLING] = {}
            
        if node_id not in metadata[SAMPLING]:
            metadata[SAMPLING][node_id] = {"parameters": {}, "node_id": node_id}
            
        metadata[SAMPLING][node_id]["parameters"]["cfg"] = cfg_value

class CR_ApplyControlNetStackExtractor(NodeMetadataExtractor):
    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return
            
        # Save the original conditioning inputs
        base_positive = inputs.get("base_positive")
        base_negative = inputs.get("base_negative")
        
        if base_positive is not None or base_negative is not None:
            if node_id not in metadata[PROMPTS]:
                metadata[PROMPTS][node_id] = {"node_id": node_id}
            
            metadata[PROMPTS][node_id]["orig_pos_cond"] = base_positive
            metadata[PROMPTS][node_id]["orig_neg_cond"] = base_negative

    @staticmethod
    def update(node_id, outputs, metadata):
        # Extract transformed conditionings from outputs
        # outputs structure: [(base_positive, base_negative, show_help, )]
        if outputs and isinstance(outputs, list) and len(outputs) > 0:
            first_output = outputs[0]
            if isinstance(first_output, tuple) and len(first_output) >= 2:
                transformed_positive = first_output[0]
                transformed_negative = first_output[1]
                
                # Save transformed conditioning objects in metadata
                if node_id not in metadata[PROMPTS]:
                    metadata[PROMPTS][node_id] = {"node_id": node_id}
                    
                metadata[PROMPTS][node_id]["positive_encoded"] = transformed_positive
                metadata[PROMPTS][node_id]["negative_encoded"] = transformed_negative

class MetadataOverwriteExtractor(NodeMetadataExtractor):
    """Extract manually specified metadata from MetadataOverwriteLM node.

    Stores truthy input values under the OVERWRITE category so that
    extract_generation_params can merge them over the inferred params.
    """

    @staticmethod
    def extract(node_id, inputs, outputs, metadata):
        if not inputs:
            return

        overwrite_params = collect_overwrite_params(inputs)

        if overwrite_params:
            metadata.setdefault(OVERWRITE, {})
            metadata[OVERWRITE][node_id] = {
                "parameters": overwrite_params,
                "node_id": node_id,
            }


# Registry of node-specific extractors
# Keys are node class names
# NOTE: keys below are Python class names — the hook matches them against
# ``obj.__class__.__name__``. py/utils/workflow_analysis.py keeps a
# static-analysis counterpart of the loader section
# (_CHECKPOINT_LOADER_MODEL_FIELDS) keyed by the node NAME strings stored in
# workflow JSON instead (e.g. "Checkpoint Loader (LoraManager)" here is
# CheckpointLoaderLM below). When loader support is added here, keep that
# table in sync.
NODE_EXTRACTORS = {
    # Sampling
    "KSampler": SamplerExtractor,
    "KSamplerAdvanced": KSamplerAdvancedExtractor,
    "SamplerCustom": KSamplerAdvancedExtractor,
    "SamplerCustomAdvanced": SamplerCustomAdvancedExtractor,
    "ClownsharKSampler_Beta": SamplerExtractor,
    "TSC_KSampler": TSCKSamplerExtractor,   # Efficient Nodes
    "TSC_KSamplerAdvanced": TSCKSamplerAdvancedExtractor,  # Efficient Nodes
    "KreaTwoStageSampler": KreaTwoStageSamplerExtractor,  # Auryg/Krea-2-Two-Stage-Sampler
    "KreaThreeStageSampler": KreaTwoStageSamplerExtractor,  # Auryg/Krea-2-Two-Stage-Sampler
    "KSamplerBasicPipe": KSamplerBasicPipeExtractor,    # comfyui-impact-pack
    "KSamplerAdvancedBasicPipe": KSamplerAdvancedBasicPipeExtractor,    # comfyui-impact-pack
    "KSampler_inspire_pipe": KSamplerBasicPipeExtractor,    # comfyui-inspire-pack
    "KSamplerAdvanced_inspire_pipe": KSamplerAdvancedBasicPipeExtractor,  # comfyui-inspire-pack
    "KSampler_inspire": SamplerExtractor,  # comfyui-inspire-pack
    # Sampling Selectors
    "KSamplerSelect": KSamplerSelectExtractor,  # Add KSamplerSelect
    "BasicScheduler": BasicSchedulerExtractor,  # Add BasicScheduler
    "AlignYourStepsScheduler": BasicSchedulerExtractor,  # Add AlignYourStepsScheduler
    # ComfyUI-Easy-Use pre-sampling / seed
    "samplerSettings": EasyPreSamplingExtractor,  # easy preSampling
    "easySeed": EasySeedExtractor,  # easy seed
    # Loaders
    "CheckpointLoaderSimple": CheckpointLoaderExtractor,
    "comfyLoader": EasyComfyLoaderExtractor,  # ComfyUI-Easy-Use easy comfyLoader
    "CheckpointLoaderSimpleWithImages": CheckpointLoaderExtractor,  # CheckpointLoader|pysssss
    "TSC_EfficientLoader": TSCCheckpointLoaderExtractor,  # Efficient Nodes
    "NunchakuFluxDiTLoader": NunchakuFluxDiTLoaderExtractor,  # ComfyUI-Nunchaku
    "NunchakuQwenImageDiTLoader": NunchakuQwenImageDiTLoaderExtractor,  # ComfyUI-Nunchaku
    "LoaderGGUF": GGUFLoaderExtractor,  # calcuis gguf
    "LoaderGGUFAdvanced": GGUFLoaderExtractor,  # calcuis gguf
    "GGUFLoaderKJ": KJNodesModelLoaderExtractor,  # KJNodes
    "DiffusionModelLoaderKJ": KJNodesModelLoaderExtractor,  # KJNodes
    "CheckpointLoaderKJ": CheckpointLoaderExtractor,  # KJNodes
    "CheckpointLoaderLM": CheckpointLoaderExtractor,  # LoRA Manager
    "UNETLoader": UNETLoaderExtractor,          # Updated to use dedicated extractor
    "UnetLoaderGGUF": UNETLoaderExtractor,  # Updated to use dedicated extractor
    "UNETLoaderUnified": UNETLoaderExtractor,  # Smart Model Loader MXD (bundles its own GGUF loader)
    "UNETLoaderLM": UNETLoaderExtractor,  # LoRA Manager
    "LoraLoader": LoraLoaderExtractor,
    "LoraLoaderLM": LoraLoaderManagerExtractor,
    "LoraTextLoaderLM": LoraTextLoaderManagerExtractor,
    "RgthreePowerLoraLoader": RgthreePowerLoraLoaderExtractor,
    "RgthreeLoraLoaderStack": RgthreeLoraLoaderStackExtractor,
    "applyLoraStack": LoraStackApplyExtractor,  # ComfyUI-Easy-Use easy loraStackApply
    "LoRAOptimizerSimple": LoraStackApplyExtractor,  # ComfyUI-LoRA-Optimizer
    "TensorRTLoader": TensorRTLoaderExtractor,
    # Conditioning
    "CLIPTextEncode": CLIPTextEncodeExtractor,
    "CLIPTextEncodeAttentionBias": CLIPTextEncodeExtractor,  # From https://github.com/silveroxides/ComfyUI_PromptAttention
    "PromptLM": PromptLMExtractor,
    "CLIPTextEncodeFlux": CLIPTextEncodeFluxExtractor,  # Add CLIPTextEncodeFlux
    "WAS_Text_to_Conditioning": CLIPTextEncodeExtractor,
    "AdvancedCLIPTextEncode": CLIPTextEncodeExtractor,  # From https://github.com/BlenderNeko/ComfyUI_ADV_CLIP_emb
    "smZ_CLIPTextEncode": CLIPTextEncodeExtractor,  # From https://github.com/shiimizu/ComfyUI_smZNodes
    "CR_ApplyControlNetStack": CR_ApplyControlNetStackExtractor,  # Add CR_ApplyControlNetStack
    "PCTextEncode": CLIPTextEncodeExtractor,  # From https://github.com/asagi4/comfyui-prompt-control
    "TextProvider": MyOriginalWaifuTextExtractor,  # ComfyUI-MyOriginalWaifu
    "ClipProvider": MyOriginalWaifuClipExtractor,  # ComfyUI-MyOriginalWaifu
    "ControlNetApplyAdvanced": ControlNetApplyAdvancedExtractor,
    "ConditioningCombine": ConditioningCombineExtractor,
    "SetNode": SetNodeExtractor,
    "GetNode": GetNodeExtractor,
    # Latent
    "EmptyLatentImage": ImageSizeExtractor,
    "KreaDualResolutionSelector": KreaDualResolutionSelectorExtractor,  # Auryg/Krea-2-Two-Stage-Sampler
    # Flux
    "FluxGuidance": FluxGuidanceExtractor,      # Add FluxGuidance
    "CFGGuider": CFGGuiderExtractor,            # Add CFGGuider
    # Image
    "VAEDecode": VAEDecodeExtractor,  # Added VAEDecode extractor
    "VAEDecodeTiled": VAEDecodeExtractor,  # Native tiled decoder, same output
    # Metadata overwrite
    "MetadataOverwriteLM": MetadataOverwriteExtractor,
    # Add other nodes as needed
}
