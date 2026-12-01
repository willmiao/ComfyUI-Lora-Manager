import { describe, it, expect, vi } from "vitest";
import { curveValues, parsePoints, presetOf, strengthOf } from "../../../web/comfyui/lora_curve_math.js";
import { mergeLoras } from "../../../web/comfyui/utils.js";
import { normalizeCurveConfig, scaleCurveConfig, setRowCurveConfig, updateLoraCurve } from "../../../web/comfyui/lora_curve_row.js";
import { createCurveEditor } from "../../../web/comfyui/lora_curve_editor.js";


describe("strength curve math", () => {
  it("clamps points and carries them to both ends", () => {
    expect(parsePoints("[[0.5, 2], [0.2, -1]]")).toEqual([
      [0, 0], [0.2, 0], [0.5, 1], [1, 1],
    ]);
    expect(parsePoints("")).toEqual([[0, 1], [1, 1]]);
  });

  it("passes through the drawn points", () => {
    const points = parsePoints("[[0, 1], [0.3, 0.2], [0.7, 0.9], [1, 0]]");
    const values = curveValues(points, points.map(([place]) => place));
    expect(values[0]).toBeCloseTo(1, 5);
    expect(values[1]).toBeCloseTo(0.2, 5);
    expect(values[2]).toBeCloseTo(0.9, 5);
    expect(values[3]).toBeCloseTo(0, 5);
  });

  it("maps normalized values between the bottom and top strengths", () => {
    expect(strengthOf(0, 0.25, 0.75)).toBeCloseTo(0.25, 5);
    expect(strengthOf(1, 0.25, 0.75)).toBeCloseTo(0.75, 5);
    expect(presetOf([[0, 1], [1, 0]])).toBe("fade out");
  });
});


describe("row curve config", () => {
  it("defaults an old boolean flag to a flat curve", () => {
    expect(normalizeCurveConfig(true)).toEqual({
      enabled: true,
      points: [[0, 1], [1, 1]],
      low: 0,
      high: 1,
    });
  });

  it("does not re-render the row list while editing curve values", () => {
    const renderSpy = vi.fn();
    const widget = {
      _value: [{ name: "Style", curve: { enabled: true, points: [[0, 1], [1, 0]] } }],
      callback: vi.fn(),
      get value() { return this._value; },
      set value(next) {
        this._value = next;
        if (!this.__dragActive) renderSpy();
      },
    };
    setRowCurveConfig(widget, "Style", { low: 0.25 });
    expect(renderSpy).not.toHaveBeenCalled();
    expect(widget.__dragActive).toBeUndefined();
    expect(widget.value[0].curve.low).toBe(0.25);
  });

  it("honors non-commit updates during a curve drag", () => {
    const widget = {
      value: [{ name: "Style", curve: { enabled: true } }],
      callback: vi.fn(),
    };
    setRowCurveConfig(widget, "Style", { low: 0.25 }, { commit: false });
    expect(widget.value[0].curve.low).toBe(0.25);
    expect(widget.callback).not.toHaveBeenCalled();

    setRowCurveConfig(widget, "Style", { low: 0.5 });
    expect(widget.callback).toHaveBeenCalledOnce();
  });

  it("starts with a flat curve at the current model strength without changing CLIP", () => {
    const widget = {
      value: [{ name: "Style", strength: "0.30", clipStrength: "0.20", curve: { enabled: false } }],
      callback: vi.fn(),
    };
    updateLoraCurve(widget, "Style", true);
    expect(widget.value[0].strength).toBe("0.30");
    expect(widget.value[0].clipStrength).toBe("0.20");
    expect(widget.value[0].curve).toMatchObject({
      enabled: true,
      points: [[0, 1], [1, 1]],
      low: 0.3,
      high: 0.3,
    });

    updateLoraCurve(widget, "Style", false);
    expect(widget.value[0].strength).toBe("0.30");
    expect(widget.value[0].clipStrength).toBe("0.20");
    expect(widget.value[0].curve.enabled).toBe(false);
  });

  it("keeps points saved as JSON text when reading a row config", () => {
    const config = normalizeCurveConfig({
      enabled: true, points: "[[0,1],[0.5,0.2],[1,0]]", low: 0, high: 1,
    });
    expect(config.points).toEqual([[0, 1], [0.5, 0.2], [1, 0]]);
  });

  it("scales the complete curve without changing its shape", () => {
    const scaled = scaleCurveConfig(
      { enabled: true, points: [[0, 1], [1, 0]], low: 0.2, high: 0.8 }, 0.5
    );
    expect(scaled.points).toEqual([[0, 1], [1, 0]]);
    expect(scaled.low).toBeCloseTo(0.1, 4);
    expect(scaled.high).toBeCloseTo(0.4, 4);
  });

  it("keeps saved points when the row toggle is switched", () => {
    const widget = {
      value: [{ name: "Style", curve: { enabled: true, points: [[0, 1], [1, 0]], low: 0, high: 1 } }],
      callback: vi.fn(),
    };
    updateLoraCurve(widget, "Style", false);
    expect(widget.value[0].curve).toMatchObject({ enabled: false, points: [[0, 1], [1, 0]] });
    setRowCurveConfig(widget, "Style", { low: 0.25 });
    expect(widget.value[0].curve).toMatchObject({
      enabled: true,
      low: 0.25,
      points: [[0, 1], [1, 0]],
    });
  });
});


describe("LORAS text sync", () => {
  it("keeps the row's curve when merging text back into rows", () => {
    const curve = { enabled: true, points: [[0, 1], [1, 0]], low: 0, high: 1 };
    const merged = mergeLoras("<lora:Style:0.80>", [
      { name: "Style", strength: "0.80", active: true, curve },
    ]);
    expect(merged[0].curve).toEqual(curve);
  });
});


describe("curve editor controls", () => {
  const fieldFor = (editor, label) => [...editor.root.querySelectorAll(".lm-curve-editor__field")]
    .find((row) => row.querySelector(".lm-curve-editor__field-label")?.textContent === label);

  it("selects presets from a menu and marks direct point edits as Custom", () => {
    const changes = [];
    const editor = createCurveEditor({
      points: "[[0, 1], [1, 1]]",
      low: 0.5,
      high: 0.5,
      onChange: (config) => changes.push(config),
    });
    const select = editor.root.querySelector(".lm-curve-editor__preset");
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("flat");

    select.value = "fade out";
    select.dispatchEvent(new Event("change"));
    expect(changes.at(-1)).toMatchObject({ preset: "fade out", low: 0, high: 0.5 });

    const strength = fieldFor(editor, "Strength").querySelector("input");
    expect(strength.readOnly).toBe(false);
    strength.value = "0.25";
    strength.dispatchEvent(new Event("change"));
    expect(select.value).toBe("custom");
    expect(changes.at(-1)).toMatchObject({ low: 0, high: 0.25 });
    expect(JSON.parse(changes.at(-1).points)).toEqual([[0, 1], [1, 0]]);
    editor.destroy();
  });

  it("suppresses pointer focus styling across native menu focus changes", () => {
    const editor = createCurveEditor({ points: "[[0, 1], [1, 0]]" });
    const select = editor.root.querySelector(".lm-curve-editor__preset");
    expect(select.classList.contains("is-pointer-focus")).toBe(false);

    select.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    select.dispatchEvent(new FocusEvent("blur"));
    expect(select.classList.contains("is-pointer-focus")).toBe(true);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(select.classList.contains("is-pointer-focus")).toBe(false);
    editor.destroy();
  });

  it("keeps the preset text and toolbar whitespace from activating the menu", () => {
    const editor = createCurveEditor({ points: "[[0, 1], [1, 0]]" });
    const select = editor.root.querySelector(".lm-curve-editor__preset");
    const container = editor.root.querySelector(".lm-curve-editor__preset-label");
    expect(container.tagName).toBe("DIV");
    expect(select.closest("label")).toBeNull();
    expect(container.querySelector("span")?.textContent).toBe("Preset");
    editor.destroy();
  });

  it("supports direct numeric input and explicit add/delete actions", () => {
    const editor = createCurveEditor({ points: "[[0, 1], [1, 0]]" });
    const position = fieldFor(editor, "Position").querySelector("input");
    const suffix = fieldFor(editor, "Position").querySelector(".lm-curve-editor__suffix");
    expect(position.type).toBe("number");
    expect(position.disabled).toBe(true);
    expect(suffix.textContent).toBe("%");

    const add = [...editor.root.querySelectorAll("button")].find((button) => button.textContent === "+ Add point");
    const remove = [...editor.root.querySelectorAll("button")].find((button) => button.textContent === "Delete point");
    expect(remove.disabled).toBe(true);
    expect(add.closest(".lm-curve-editor__point-title")).not.toBeNull();
    expect(remove.closest(".lm-curve-editor__point-title")).not.toBeNull();
    add.click();
    expect(editor.config().points).toBe("[[0,1],[0.5,0.5],[1,0]]");
    expect(position.disabled).toBe(false);
    expect(remove.disabled).toBe(false);

    position.value = "60";
    position.dispatchEvent(new Event("change"));
    expect(editor.config().points).toBe("[[0,1],[0.6,0.5],[1,0]]");
    remove.click();
    expect(editor.config().points).toBe("[[0,1],[1,0]]");
    editor.destroy();
  });

  it("syncs the fields on selection and edits only the selected point strength", () => {
    const editor = createCurveEditor({
      points: "[[0,1],[0.5,0.25],[1,0]]",
      low: 0,
      high: 1,
    });
    document.body.appendChild(editor.root);
    const stage = editor.root.querySelector(".lm-curve-editor__stage");
    Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });
    const strength = fieldFor(editor, "Strength").querySelector("input");
    const position = fieldFor(editor, "Position").querySelector("input");
    strength.focus();

    stage.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, button: 0, clientX: 167, clientY: 112.5, pointerId: 8,
    }));
    stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 8 }));

    expect(document.activeElement).not.toBe(strength);
    expect(strength.value).toBe("0.25");
    expect(position.value).toBe("50.0");
    strength.value = "0.40";
    strength.dispatchEvent(new Event("change"));
    expect(editor.config()).toMatchObject({ low: 0, high: 1 });
    expect(JSON.parse(editor.config().points)).toEqual([[0, 1], [0.5, 0.4], [1, 0]]);
    editor.destroy();
  });

  it("supports keyboard and focused wheel stepping", () => {
    const editor = createCurveEditor({ points: "[[0,1],[1,0]]", low: 0, high: 1 });
    document.body.appendChild(editor.root);
    const strength = fieldFor(editor, "Strength").querySelector("input");
    strength.focus();

    strength.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(strength.value).toBe("0.99");
    strength.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }));
    expect(strength.value).toBe("1.00");
    strength.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }));

    expect(strength.value).toBe("1.01");
    expect(editor.config()).toMatchObject({ low: 0, high: 1.01 });
    expect(JSON.parse(editor.config().points)).toEqual([[0, 1], [1, 0]]);
    editor.destroy();
  });

  it("expands and contracts the range while preserving other point strengths", () => {
    const changes = [];
    const editor = createCurveEditor({
      points: "[[0,1],[0.5,0.5],[1,0]]",
      low: 0,
      high: 1,
      onChange: (config, options) => changes.push({ config, ...options }),
    });
    const stage = editor.root.querySelector(".lm-curve-editor__stage");
    Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });

    stage.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, button: 0, clientX: 46, clientY: 12, pointerId: 9,
    }));
    stage.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, clientX: 46, clientY: -22, pointerId: 9,
    }));
    const expanded = editor.config();
    const expandedPoints = JSON.parse(expanded.points);
    expect(expanded.high).toBeGreaterThan(1);
    expect(expanded.low).toBe(0);
    expect(strengthOf(expandedPoints[1][1], expanded.low, expanded.high)).toBeCloseTo(0.5, 4);
    expect(changes.at(-1).commit).toBe(false);

    stage.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, clientX: 46, clientY: 12, pointerId: 9,
    }));
    expect(editor.config()).toMatchObject({ low: 0, high: 1 });
    stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 9 }));
    expect(changes.at(-1).commit).toBe(true);
    editor.destroy();
  });

  it("can drag a point away from a zero-span flat curve", () => {
    const editor = createCurveEditor({ points: "[[0,1],[1,1]]", low: 0.5, high: 0.5 });
    const stage = editor.root.querySelector(".lm-curve-editor__stage");
    Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });

    stage.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, button: 0, clientX: 46, clientY: 12, pointerId: 10,
    }));
    stage.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, clientX: 46, clientY: -22, pointerId: 10,
    }));

    const config = editor.config();
    expect(config.low).toBe(0.5);
    expect(config.high).toBeGreaterThan(0.5);
    expect(JSON.parse(config.points)).toEqual([[0, 1], [1, 0]]);
    editor.destroy();
  });

  it("resets to the static model strength and commits a graph drag once", () => {
    const changes = [];
    const editor = createCurveEditor({
      points: "[[0, 1], [1, 0]]",
      low: 0,
      high: 1,
      baselineStrength: 0.65,
      onChange: (config, options) => changes.push({ config, ...options }),
    });
    const reset = [...editor.root.querySelectorAll("button")].find((button) => button.textContent === "Reset");
    reset.click();
    expect(changes.at(-1).config).toMatchObject({ low: 0.65, high: 0.65, preset: "flat" });

    const stage = editor.root.querySelector(".lm-curve-editor__stage");
    Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 180 } });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });
    stage.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 46, clientY: 12, pointerId: 4 }));
    stage.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 46, clientY: 72, pointerId: 4 }));
    expect(changes.at(-1).commit).toBe(false);
    stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 4 }));
    expect(changes.filter((change) => change.commit)).toHaveLength(2);
    editor.destroy();
  });
});
