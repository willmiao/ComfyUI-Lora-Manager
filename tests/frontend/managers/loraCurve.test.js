import { describe, it, expect, vi } from "vitest";
import { curveValues, parsePoints, presetOf, strengthOf } from "../../../web/comfyui/lora_curve_math.js";
import { mergeLoras } from "../../../web/comfyui/utils.js";
import { normalizeCurveConfig, setRowCurveConfig, shiftCurveConfig, updateLoraCurve } from "../../../web/comfyui/lora_curve_row.js";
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

  it("resets model and CLIP strength when the curve is enabled", () => {
    const widget = {
      value: [{ name: "Style", strength: "0.30", clipStrength: "0.20", curve: { enabled: false } }],
      callback: vi.fn(),
    };
    updateLoraCurve(widget, "Style", true);
    expect(widget.value[0].strength).toBe("1.00");
    expect(widget.value[0].clipStrength).toBe("1.00");
    expect(widget.value[0].curve.enabled).toBe(true);
  });

  it("keeps points saved as JSON text when reading a row config", () => {
    const config = normalizeCurveConfig({
      enabled: true, points: "[[0,1],[0.5,0.2],[1,0]]", low: 0, high: 1,
    });
    expect(config.points).toEqual([[0, 1], [0.5, 0.2], [1, 0]]);
    const shifted = shiftCurveConfig(config, 0.05);
    expect(shifted.points[1][1]).toBeCloseTo(0.25, 4);
    expect(shifted.points[2][1]).toBeCloseTo(0.05, 4);
  });

  it("shifts all points and stretches a bound when they hit it", () => {
    const shifted = shiftCurveConfig(
      { enabled: true, points: [[0, 1], [1, 0]], low: 0, high: 1 }, 0.1
    );
    expect(shifted.points[0][1]).toBe(1);
    expect(shifted.points[1][1]).toBeCloseTo(0.1, 4);
    expect(shifted.high).toBeCloseTo(1.1, 4);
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
  const rollerFor = (editor, name) => [...editor.root.querySelectorAll(".lm-curve-editor__roller")]
    .find((row) => row.querySelector(".lm-curve-editor__roller-label")?.textContent === name);

  it("cycles presets with a button and marks manual edits as Custom", () => {
    const changes = [];
    const editor = createCurveEditor({
      points: "[[0, 1], [1, 1]]",
      onChange: (config) => changes.push(config),
    });
    const button = editor.root.querySelector(".lm-curve-editor__preset");
    expect(button.tagName).toBe("BUTTON");
    expect(button.textContent).toBe("flat");

    button.click();
    expect(button.textContent).toBe("fade out");
    expect(changes.at(-1).preset).toBe("fade out");

    const bottom = rollerFor(editor, "Bottom");
    bottom.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, pointerId: 3 }));
    bottom.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 110, pointerId: 3 }));
    bottom.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 3 }));
    expect(button.textContent).toBe("Custom");
    expect(changes.at(-1).low).toBeCloseTo(0.1, 2);
    editor.destroy();
  });

  it("enters typed mode on two quick pointer presses", () => {
    const editor = createCurveEditor({ points: "[[0, 1], [1, 0]]" });
    const bottom = rollerFor(editor, "Bottom");
    const input = bottom.querySelector("input");
    expect(input.readOnly).toBe(true);

    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, pointerId: 11 }));
    bottom.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 11 }));
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, pointerId: 12 }));
    expect(input.readOnly).toBe(false);
    editor.destroy();
  });

  it("scrubs numeric fields by drag and opens them on double click", () => {
    const editor = createCurveEditor({ points: "[[0, 1], [1, 0]]", high: 2 });
    const value = rollerFor(editor, "value");
    const input = value.querySelector("input");
    expect(input.readOnly).toBe(true);

    const place = rollerFor(editor, "Point at");
    const suffix = place.querySelector(".lm-curve-editor__suffix");
    expect(suffix?.textContent).toBe("%");
    expect(suffix?.parentElement).toBe(place.querySelector(".lm-curve-editor__input-wrap"));

    const down = new PointerEvent("pointerdown", {
      bubbles: true, cancelable: true, button: 0, clientX: 100, pointerId: 9,
    });
    value.dispatchEvent(down);
    value.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 9 }));
    // Suppressing the pointerdown default is what broke double-click editing.
    expect(down.defaultPrevented).toBe(false);

    value.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, pointerId: 4 }));
    value.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 50, pointerId: 4 }));
    value.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 4 }));
    expect(input.value).toBe("1.50");

    input.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(input.readOnly).toBe(false);
    const keySpy = vi.fn();
    editor.root.addEventListener("keydown", keySpy);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "5", bubbles: true }));
    expect(keySpy).not.toHaveBeenCalled();
    input.value = "1.25";
    input.dispatchEvent(new Event("blur"));
    expect(input.readOnly).toBe(true);
    expect(Number(input.value)).toBeCloseTo(1.25, 2);
    editor.destroy();
  });
});
