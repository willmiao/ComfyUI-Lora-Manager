import os
from ..utils.utils import get_lora_info
from .utils import FlexibleOptionalInputType, any_type, apply_lora_syntax_format, extract_lora_name, get_loras_list, validate_lora_entries

import logging

logger = logging.getLogger(__name__)

class LoraStackerLM:
    NAME = "Lora Stacker (LoraManager)"
    CATEGORY = "Lora Manager/stackers"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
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

    RETURN_TYPES = ("LORA_STACK", "STRING", "STRING")
    RETURN_NAMES = ("LORA_STACK", "trigger_words", "active_loras")
    FUNCTION = "stack_loras"
    
    def stack_loras(self, text, loras, **kwargs):
        """Stacks multiple LoRAs based on the widget input without loading them."""
        stack = []
        active_loras = []
        all_trigger_words = []
        
        # Process existing lora_stack if available
        lora_stack = kwargs.get('lora_stack', None)
        if (lora_stack):
            stack.extend(lora_stack)
            # Get trigger words from existing stack entries. A fourth element,
            # when present, is that row's saved strength curve.
            for stack_entry in lora_stack:
                lora_name = extract_lora_name(stack_entry[0])
                _, trigger_words = get_lora_info(lora_name)
                all_trigger_words.extend(trigger_words)
        
        # Process loras from the widget with support for both old and new formats
        loras_list = get_loras_list({"loras": loras})
        for lora in loras_list:
            if not lora.get('active', False):
                continue
                
            lora_name = apply_lora_syntax_format(lora['name'])
            model_strength = float(lora['strength'])
            # Get clip strength - use model strength as default if not specified
            clip_strength = float(lora.get('clipStrength', model_strength))
            
            # Get lora path and trigger words
            lora_path, trigger_words = get_lora_info(lora_name)
            
            # Add to stack without loading. The optional fourth element carries
            # this row's curve editor settings to the loader; rows without an
            # enabled curve stay plain three-element tuples.
            # replace '/' with os.sep to avoid different OS path format
            entry = (lora_path.replace('/', os.sep), model_strength, clip_strength)
            curve = lora.get('curve')
            if curve is True or (isinstance(curve, dict) and curve.get('enabled') is True):
                stack.append(entry + (curve,))
            else:
                stack.append(entry)
            active_loras.append((lora_name, model_strength, clip_strength))
            
            # Add trigger words to collection
            all_trigger_words.extend(trigger_words)
        
        trigger_words_text = ", ".join(all_trigger_words) if all_trigger_words else ""
        
        # Format active_loras with support for both formats
        formatted_loras = []
        for name, model_strength, clip_strength in active_loras:
            if abs(model_strength - clip_strength) > 0.001:
                # Different model and clip strengths
                formatted_loras.append(f"<lora:{name}:{str(model_strength).strip()}:{str(clip_strength).strip()}>")
            else:
                # Same strength for both
                formatted_loras.append(f"<lora:{name}:{str(model_strength).strip()}>")
                
        active_loras_text = " ".join(formatted_loras)

        return (stack, trigger_words_text, active_loras_text)
