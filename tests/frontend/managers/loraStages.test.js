import { describe, expect, it, vi } from "vitest";
import { mergeLoras } from "../../../web/comfyui/utils.js";
import {
  addStagePoint,
  defaultStages,
  insertStagePoint,
  moveStageStart,
  normalizeStagesConfig,
  parseStages,
  removeStagePoint,
  rowFollowsStages,
  scaleStagesConfig,
  setRowStagesConfig,
  setStagePreset,
  setStageStrength,
  stagePresetOf,
  updateLoraStages,
} from "../../../web/comfyui/lora_stages_row.js";
import { createStageEditor } from "../../../web/comfyui/lora_stage_editor.js";


describe("stage schedule parsing", () => {
  it("sorts, clamps and anchors at zero", () => {
    expect(parseStages([[0.5, 2], [0.2, -12]])).toEqual([
      [0, -10], [0.2, -10], [0.5, 2],
    ]);
  });

  it("drops 100% entries, later duplicates win, and defaults are flat", () => {
    expect(parseStages([[0, 0.1], [0.4, 0.2], [0.4, 0.8], [1, 1]])).toEqual([
      [0, 0.1], [0.4, 0.8],
    ]);
    expect(parseStages("not json")).toEqual([[0, 1], [0.5, 1]]);
    expect(defaultStages(0.3)).toEqual([[0, 0.3], [0.5, 0.3]]);
  });

  it("reads rows and scales strengths without changing boundaries", () => {
    const config = normalizeStagesConfig(
      { enabled: true, points: [[0, 0.2], [0.6, 0.8]] },
      0.5,
    );
    expect(config).toEqual({ enabled: true, points: [[0, 0.2], [0.6, 0.8]] });
    expect(rowFollowsStages({ enabled: false })).toBe(false);
    expect(scaleStagesConfig(config, 0.5).points).toEqual([[0, 0.1], [0.6, 0.4]]);
  });

  it("keeps stages when LoRA text is merged back into rows", () => {
    const stages = { enabled: true, points: [[0, 0], [0.5, 1]] };
    const merged = mergeLoras("<lora:Style:0.80>", [
      { name: "Style", strength: "0.80", active: true, stages },
    ]);
    expect(merged[0].stages).toEqual(stages);
  });
});


describe("stage row config", () => {
  it("enables a flat schedule at the current static strength", () => {
    const widget = {
      value: [{ name: "Style", strength: 0.3, clipStrength: 0.2, stages: { enabled: false } }],
      callback: vi.fn(),
    };
    updateLoraStages(widget, "Style", true);
    expect(widget.value[0].stages).toEqual({
      enabled: true,
      points: [[0, 0.3], [0.5, 0.3]],
    });
    expect(widget.value[0].strength).toBe(0.3);
    expect(widget.value[0].clipStrength).toBe(0.2);
  });

  it("does not re-render the row list while editing stage values", () => {
    const renderSpy = vi.fn();
    const widget = {
      _value: [{ name: "Style", stages: { enabled: true, points: [[0, 0], [0.5, 1]] } }],
      callback: vi.fn(),
      get value() { return this._value; },
      set value(next) {
        this._value = next;
        if (!this.__dragActive) renderSpy();
      },
    };
    setRowStagesConfig(widget, "Style", { points: [[0, 0], [0.5, 0.8]] });
    expect(renderSpy).not.toHaveBeenCalled();
    expect(widget.__dragActive).toBeUndefined();
    expect(widget.value[0].stages.points).toEqual([[0, 0], [0.5, 0.8]]);
    expect(widget.value[0].stages.enabled).toBe(true);
  });

  it("adds a stage by splitting the widest interval", () => {
    expect(addStagePoint([[0, 0], [0.5, 1]])).toEqual([
      [0, 0], [0.25, 0], [0.5, 1],
    ]);
    expect(addStagePoint([[0, 0], [0.25, 1], [0.5, 0.5]])).toEqual([
      [0, 0], [0.25, 1], [0.5, 0.5], [0.75, 0.5],
    ]);
    expect(insertStagePoint([[0, 0], [0.5, 1]], 0.25, 0.7)).toEqual([
      [0, 0], [0.25, 0.7], [0.5, 1],
    ]);
    expect(insertStagePoint([[0, 0], [0.5, 1]], 0.5, 0.7)).toBeNull();
    expect(removeStagePoint([[0, 0], [0.5, 1]], 0)).toEqual([[0, 0], [0.5, 1]]);
    expect(moveStageStart([[0, 0], [0.5, 1]], 1, 0.9)).toEqual([[0, 0], [0.9, 1]]);
    expect(setStageStrength([[0, 0], [0.5, 1]], 1, 3)).toEqual([[0, 0], [0.5, 3]]);
    expect(stagePresetOf([[0, 1], [0.5, 1]])).toBe("flat");
  });
});


describe("stage editor controls", () => {
  const fieldFor = (editor, label) => [...editor.root.querySelectorAll(".lm-curve-editor__field")]
    .find((row) => row.querySelector(".lm-curve-editor__field-label")?.textContent === label);

  it("edits the selected stage through fields with keyboard and wheel stepping", () => {
    const changes = [];
    const editor = createStageEditor({
      points: [[0, 0], [0.4, 1.0], [0.7, 0.3]],
      onChange: (config, options) => changes.push({ config, ...options }),
    });
    document.body.appendChild(editor.root);
    const position = fieldFor(editor, "Position").querySelector("input");
    const strength = fieldFor(editor, "Strength").querySelector("input");
    expect(position.disabled).toBe(true);
    expect(position.value).toBe("0.0");
    expect(strength.value).toBe("0.00");

    strength.focus();
    strength.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(strength.value).toBe("0.01");
    strength.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }));
    expect(strength.value).toBe("0.02");
    expect(changes.at(-1).config.points[0][1]).toBe(0.02);
    editor.destroy();
  });

  it("selects a stage from the preview and drags its start and strength", () => {
    const changes = [];
    const editor = createStageEditor({
      points: [[0, 0], [0.5, 1]],
      onChange: (config, options) => changes.push({ config, ...options }),
    });
    document.body.appendChild(editor.root);
    const stage = editor.root.querySelector(".lm-curve-editor__stage");
    Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });
    const position = fieldFor(editor, "Position").querySelector("input");

    stage.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, button: 0, clientX: 167, clientY: 12, pointerId: 21,
    }));
    stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 21 }));
    expect(position.disabled).toBe(false);
    expect(position.value).toBe("50.0");

    stage.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, button: 0, clientX: 167, clientY: 12, pointerId: 22,
    }));
    stage.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, clientX: 200, clientY: 80, pointerId: 22,
    }));
    expect(changes.at(-1).commit).toBe(false);
    expect(changes.at(-1).config.points[1][0]).toBeCloseTo(0.6364, 4);
    expect(changes.at(-1).config.points[1][1]).toBeCloseTo(0.4925, 4);
    stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 22 }));
    expect(changes.at(-1).commit).toBe(true);
    editor.destroy();
  });

  it("updates the plotted min/max live while a drag exceeds the current range", () => {
    const editor = createStageEditor({ points: [[0, 0], [0.5, 1]], onChange: vi.fn() });
    document.body.appendChild(editor.root);
    const stage = editor.root.querySelector(".lm-curve-editor__stage");
    Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });

    stage.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, button: 0, clientX: 46, clientY: 146, pointerId: 71,
    }));
    stage.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, clientX: 46, clientY: 200, pointerId: 71,
    }));
    expect(editor.config().points[0][1]).toBeLessThan(0);
    expect(Number(stage.querySelectorAll("circle")[0].getAttribute("cy"))).toBeCloseTo(146, 3);
    expect([...stage.querySelectorAll("svg text")].map((node) => node.textContent))
      .toContain(editor.config().points[0][1].toFixed(2));

    stage.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, clientX: 46, clientY: -20, pointerId: 71,
    }));
    expect(editor.config().points[0][1]).toBeGreaterThan(1);
    expect(Number(stage.querySelectorAll("circle")[0].getAttribute("cy"))).toBeCloseTo(12, 3);
    expect([...stage.querySelectorAll("svg text")].map((node) => node.textContent))
      .toContain(editor.config().points[0][1].toFixed(2));

    stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 71 }));
    editor.destroy();
  });

  it("double-clicks to add a stage and right-clicks a handle to remove it", () => {
    const editor = createStageEditor({ points: [[0, 0], [0.5, 1]], onChange: vi.fn() });
    document.body.appendChild(editor.root);
    const stage = editor.root.querySelector(".lm-curve-editor__stage");
    Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });

    stage.dispatchEvent(new MouseEvent("dblclick", {
      bubbles: true, clientX: 100, clientY: 80, button: 0,
    }));
    expect(editor.config().points).toHaveLength(3);
    expect(editor.config().points[1][0]).toBeCloseTo(0.2231, 4);
    expect(editor.config().points[1][1]).toBeCloseTo(0.4925, 4);

    stage.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, clientX: 100, clientY: 80, button: 2,
    }));
    expect(editor.config().points).toHaveLength(2);
    editor.destroy();
  });

  it("changes presets, adds by splitting the widest interval, and deletes", () => {
    const editor = createStageEditor({ points: [[0, 1], [0.5, 1]], onChange: vi.fn() });
    const preset = editor.root.querySelector(".lm-stage-editor__preset");
    preset.value = "off-on";
    preset.dispatchEvent(new Event("change"));
    expect(editor.config().points).toEqual([[0, 0], [0.5, 1]]);

    const add = [...editor.root.querySelectorAll("button")]
      .find((button) => button.textContent.includes("Add stage"));
    const remove = [...editor.root.querySelectorAll("button")]
      .find((button) => button.textContent === "Delete stage");
    expect(remove.disabled).toBe(true);
    add.click();
    expect(editor.config().points).toEqual([[0, 0], [0.25, 0], [0.5, 1]]);
    expect(remove.disabled).toBe(false);
    remove.click();
    expect(editor.config().points).toEqual([[0, 0], [0.5, 1]]);
    expect(remove.disabled).toBe(true);
    editor.destroy();
  });
});
