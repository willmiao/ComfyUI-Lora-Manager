# Native LoRA stage schedules

The LoRA Manager exposes two deliberately different scheduling models:

- **Lora Loader rows** use a smooth strength curve and apply it through the model-level bypass backend; `Lora Stacker` rows carry that curve to a consumer.
- **Create Hook LoRA rows** use a stage schedule and emit native ComfyUI hook keyframes. The hook node intentionally does not expose the curve editor.

A stage schedule is a list of `(start_percent, strength)` stages. Each stage holds its strength until the next stage starts, and the final stage runs to the end of sampling. This is the same stepwise model as ComfyUI's hook keyframes, so it does not promise interpolation between boundaries.

## Row data

The schedule is stored on the `loras` widget row:

```json
{
  "name": "style.safetensors",
  "active": true,
  "strength": 1.0,
  "clipStrength": 1.0,
  "stages": {
    "enabled": true,
    "points": [[0, 0.0], [0.4, 1.0], [0.7, 0.3]]
  }
}
```

- `start_percent` is clamped to `0..1`; a schedule that starts after `0` carries its first strength back to `0`.
- Entries at `100%` are dropped because sampling does not evaluate a model call at sigma 0. The previous stage therefore extends to the end.
- A later scalar at the same start wins. The final schedule is capped at 32 stages.
- Strengths are clamped to `-10..10`, matching the row strength editor.
- A flat schedule replaces the row's saved static model strength, matching the Loader's flat-curve behavior. A single stage is handled as a static strength.
- `lora_stack` still carries the Loader/Stacker curve. Native stages are configured directly on the hook node's rows; stacks are not converted into stage schedules.

## Backend

`py/utils/lora_stages.py` parses the row config and returns the keyframe plan. `py/nodes/create_hook_lora.py` builds a `WeightHook` through `comfy.hooks.create_hook_lora()` and attaches a `HookKeyframeGroup`:

- the model base strength is `1.0`, so stage strengths are absolute;
- the CLIP base strength stays at the row's `clipStrength`; CLIP is not scheduled unless the user intentionally applies hooks to a CLIP hook with clip scheduling;
- the first keyframe has `guarantee_steps=1`; later keyframes have `0`, so a sampling step can jump to the latest stage instead of advancing only one stage per step;
- invalid stage configs log a warning and fall back to the row's steady strength;
- a flat schedule is applied as a static hook with no keyframe group.

Non-adapter LoRA patches (bias/diff and similar) and sliced targets are scheduled by the native hook path because they are standard `WeightHook` patches. LBW and Nunchaku models remain on the Loader path.

## UI

The hook node's LoRA info card has a **Stages** tab. The row also gets a step-shaped schedule button and a context-menu entry. The editor mirrors the curve editor's interaction model for step schedules: drag handles to change position or strength, double-click to add a stage, right-click a handle to remove it, and edit the selected stage's Position/Strength fields (horizontal drag, arrow keys, or wheel while focused). Presets and reset are available, and the first stage cannot be deleted. It is intentionally not a curve editor.

The Loader/Stacker curve editor, `Lora Stacker` data format, and bypass backend are unchanged.

## Tests

- `tests/utils/test_lora_stages.py` covers parsing, clamping, the 100% endpoint, keyframe guarantees, and flat detection.
- `tests/nodes/test_create_hook_lora.py` covers native stage hooks, static fallback, invalid schedules, and `prev_hooks` combination.
- `tests/frontend/managers/loraStages.test.js` covers row config, text merge, stage editing, and presets.
