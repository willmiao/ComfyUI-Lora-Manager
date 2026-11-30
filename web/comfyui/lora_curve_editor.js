// Curve editor for one LoRA row. It has no node/widget dependency: the caller
// owns the returned DOM root and the saved config, which is written back
// through onChange. Shape math lives in lora_curve_math.js and matches
// py/utils/lora_curve.py.

import {
  PRESETS,
  addPoint,
  curveValues,
  movePoint,
  parsePoints,
  pointsText,
  presetOf,
  removePoint,
  strengthOf,
} from "./lora_curve_math.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const EDGE = { left: 46, right: 10, top: 10, bottom: 34 };
const GRAB_RADIUS = 9;
const SAMPLES = 80;
const GRID_STEPS = 4;

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function svgEl(tag, attrs = {}) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}

function numberOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/**
 * A numeric field that behaves like a scrubber: drag its label or input to
 * change it, double-click the input to type a value.
 */
function createRoller({ labelText, value, min, max, step, onChange, ariaLabel, suffix }) {
  const row = el("label", "lm-curve-editor__roller");
  const label = el("span", "lm-curve-editor__roller-label", labelText);
  const inputWrap = el("span", "lm-curve-editor__input-wrap");
  const input = el("input", "lm-curve-editor__number");
  input.type = "text";
  input.readOnly = true;
  input.setAttribute("aria-label", ariaLabel || labelText);
  if (suffix) {
    input.classList.add("has-suffix");
    inputWrap.appendChild(input);
    inputWrap.appendChild(el("span", "lm-curve-editor__suffix", suffix));
  }

  let current = numberOr(value, min);
  let startX = 0;
  let startValue = current;
  let dragging = false;
  let lastPointerDown = 0;
  const format = (next) => (step >= 0.1 ? next.toFixed(1) : next.toFixed(2));

  const apply = (next, emit = true) => {
    const rounded = Math.round(next / step) * step;
    current = Math.min(max, Math.max(min, Number(rounded.toFixed(5))));
    if (input.readOnly) input.value = format(current);
    if (emit) onChange(current);
  };
  apply(current, false);
  row.append(label, suffix ? inputWrap : input);

  row.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || input.disabled) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const doubleClick = event.target === input && input.readOnly && now - lastPointerDown < 350;
    lastPointerDown = now;
    if (!input.readOnly) return;
    if (doubleClick) {
      // ComfyUI can swallow the browser's dblclick on DOM widget rows, so
      // entering text mode is driven by the pointer sequence instead.
      input.readOnly = false;
      input.classList.add("is-editing");
      input.focus();
      input.select();
      return;
    }
    dragging = true;
    startX = event.clientX;
    startValue = current;
    try { row.setPointerCapture(event.pointerId); } catch { /* unsupported pointer capture */ }
  });
  row.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    if (event.clientX !== startX) {
      event.preventDefault();
      row.classList.add("is-dragging");
    }
    apply(startValue + (event.clientX - startX) * step);
  });
  const endDrag = (event) => {
    if (!dragging) return;
    try { row.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    dragging = false;
    row.classList.remove("is-dragging");
  };
  row.addEventListener("pointerup", endDrag);
  row.addEventListener("pointercancel", endDrag);

  input.addEventListener("dblclick", (event) => {
    if (input.disabled || !input.readOnly) return;
    event.preventDefault();
    input.readOnly = false;
    input.classList.add("is-editing");
    input.focus();
    input.select();
  });
  input.addEventListener("keydown", (event) => {
    if (!input.readOnly) event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      input.blur();
    }
  });
  input.addEventListener("blur", () => {
    if (input.readOnly) return;
    const parsed = Number(input.value);
    input.readOnly = true;
    input.classList.remove("is-editing");
    if (Number.isFinite(parsed)) apply(parsed);
    else input.value = format(current);
  });

  return {
    row,
    input,
    setValue(next) {
      if (!input.readOnly) return;
      current = numberOr(next, min);
      input.value = format(current);
    },
    setDisabled(disabled) {
      input.disabled = disabled;
      row.classList.toggle("is-disabled", disabled);
    },
  };
}

/**
 * Build a compact curve editor. `onChange` receives
 * `{ points, low, high, preset }` whenever the curve is edited.
 */
export function createCurveEditor(options = {}) {
  const initialPoints = parsePoints(options.points ?? "");
  const state = {
    points: initialPoints,
    low: numberOr(options.low, 0),
    high: numberOr(options.high, 1),
    preset: options.preset || presetOf(initialPoints) || "custom",
    manual: options.preset === "custom",
    selected: 0,
    hover: null,
    drag: null,
    alive: true,
  };

  const root = el("div", `lm-curve-editor${options.compact ? " lm-curve-editor--compact" : ""}`);
  root.classList.toggle("is-disabled", options.disabled === true);
  const abort = new AbortController();
  const { signal } = abort;

  const toolbar = el("div", "lm-curve-editor__toolbar");
  const preset = el("button", "lm-curve-editor__preset");
  preset.type = "button";
  preset.setAttribute("aria-label", "Curve preset");
  // One fixed width for every label, including "Custom".
  const measure = el("span", "lm-curve-editor__measure", "");
  document.body.appendChild(measure);
  let presetWidth = 0;
  for (const label of [...PRESETS.map((item) => item.name), "Custom"]) {
    measure.textContent = label;
    presetWidth = Math.max(presetWidth, measure.offsetWidth);
  }
  measure.remove();
  preset.style.width = `${presetWidth + 20}px`;
  const updatePresetButton = () => {
    const custom = state.preset === "custom";
    preset.textContent = custom ? "Custom" : state.preset;
    preset.classList.toggle("is-custom", custom);
    preset.title = custom
      ? "Hand-edited curve. Click to start again with a preset."
      : (PRESETS.find((item) => item.name === state.preset)?.title || "Curve preset");
  };
  preset.addEventListener("click", () => {
    const index = PRESETS.findIndex((item) => item.name === state.preset);
    const chosen = PRESETS[(index + 1) % PRESETS.length];
    state.points = chosen.points.map((point) => [...point]);
    state.selected = Math.min(state.selected, state.points.length - 1);
    state.manual = false;
    save();
  }, { signal });
  toolbar.appendChild(preset);

  const low = createRoller({
    labelText: "Bottom", value: state.low, min: 0, max: 10, step: 0.01,
    ariaLabel: "Bottom strength",
    onChange: (value) => { state.low = value; state.manual = true; save(); },
  });
  const high = createRoller({
    labelText: "Top", value: state.high, min: 0, max: 10, step: 0.01,
    ariaLabel: "Top strength",
    onChange: (value) => { state.high = value; state.manual = true; save(); },
  });
  toolbar.append(low.row, high.row);
  root.appendChild(toolbar);

  const stage = el("div", "lm-curve-editor__stage");
  const svg = svgEl("svg");
  stage.appendChild(svg);
  root.appendChild(stage);

  const pointRow = el("div", "lm-curve-editor__point");
  const place = createRoller({
    labelText: "Point at", value: state.points[state.selected][0] * 100,
    min: 0, max: 100, step: 0.1, ariaLabel: "Point position in percent", suffix: "%",
    onChange: (value) => {
      const current = state.points[state.selected];
      if (!current) return;
      state.points = movePoint(state.points, state.selected, value / 100, current[1]);
      state.manual = true;
      save();
    },
  });
  const pointValue = createRoller({
    labelText: "value", value: 1, min: 0, max: 10, step: 0.01,
    ariaLabel: "Point strength",
    onChange: (value) => {
      const current = state.points[state.selected];
      if (!current) return;
      const bounded = Math.min(state.high, Math.max(state.low, value));
      const span = state.high - state.low;
      const level = span === 0 ? current[1] : (bounded - state.low) / span;
      state.points = movePoint(state.points, state.selected, current[0], level);
      state.manual = true;
      save();
    },
  });
  pointRow.append(place.row, pointValue.row);
  root.appendChild(pointRow);

  root.appendChild(el("div", "lm-curve-editor__hint", "Drag a point · double-click adds · right-click removes"));

  const geo = () => {
    const width = stage.clientWidth || 300;
    const height = stage.clientHeight || (options.compact ? 96 : 140);
    return {
      width,
      height,
      x: (placeValue) => EDGE.left + placeValue * (width - EDGE.left - EDGE.right),
      y: (level) => EDGE.top + (1 - level) * (height - EDGE.top - EDGE.bottom),
      place: (px) => (px - EDGE.left) / Math.max(1, width - EDGE.left - EDGE.right),
      level: (py) => 1 - (py - EDGE.top) / Math.max(1, height - EDGE.top - EDGE.bottom),
    };
  };
  const local = (event) => {
    const rect = stage.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * stage.clientWidth,
      y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * stage.clientHeight,
    };
  };
  const pointUnder = (spot) => {
    const box = geo();
    let best = -1;
    let bestDistance = GRAB_RADIUS;
    state.points.forEach(([px, py], index) => {
      const distance = Math.hypot(box.x(px) - spot.x, box.y(py) - spot.y);
      if (distance <= bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  };

  const render = () => {
    if (!state.alive) return;
    const box = geo();
    svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    svg.replaceChildren();

    const grid = svgEl("g", { class: "lm-curve-editor__grid" });
    for (let i = 0; i <= GRID_STEPS; i += 1) {
      const fraction = i / GRID_STEPS;
      const middle = i === GRID_STEPS / 2;
      const stroke = middle ? "var(--lm-fg-subtle)" : "var(--lm-border-soft)";
      grid.appendChild(svgEl("line", {
        x1: box.x(fraction), y1: box.y(1), x2: box.x(fraction), y2: box.y(0),
        stroke, "stroke-width": 1, opacity: middle ? 0.5 : 0.35,
      }));
      grid.appendChild(svgEl("line", {
        x1: box.x(0), y1: box.y(fraction), x2: box.x(1), y2: box.y(fraction),
        stroke, "stroke-width": 1, opacity: middle ? 0.5 : 0.35,
      }));
    }
    svg.appendChild(grid);

    svg.appendChild(svgEl("rect", {
      x: box.x(0), y: box.y(1), width: box.x(1) - box.x(0), height: box.y(0) - box.y(1),
      fill: "none", stroke: "var(--lm-border-soft)",
    }));
    const places = Array.from({ length: SAMPLES + 1 }, (_, i) => i / SAMPLES);
    const levels = curveValues(state.points, places);
    const line = places.map((point, i) => `${i ? "L" : "M"}${box.x(point).toFixed(1)},${box.y(levels[i]).toFixed(1)}`).join("");
    svg.appendChild(svgEl("path", {
      d: `${line}L${box.x(1)},${box.y(0)}L${box.x(0)},${box.y(0)}Z`,
      fill: "var(--lm-accent-soft)", stroke: "none",
    }));
    svg.appendChild(svgEl("path", { d: line, fill: "none", stroke: "var(--lm-accent-text)", "stroke-width": 2 }));
    const label = (content, attrs) => {
      const text = svgEl("text", attrs);
      text.textContent = content;
      text.setAttribute("fill", "currentColor");
      svg.appendChild(text);
    };
    const highY = box.y(1) + 4;
    const lowY = box.y(0) + 3;
    // Keep the same gap from the plot as "Generation steps" has below it, and
    // put the min/max numbers on that same axis as the Strength label.
    const strengthX = EDGE.left - 16;
    label(state.high.toFixed(2), { x: strengthX, y: highY, "text-anchor": "middle", "font-size": 10 });
    label(state.low.toFixed(2), { x: strengthX, y: lowY, "text-anchor": "middle", "font-size": 10 });
    const strengthY = (highY + lowY) / 2;
    label("Strength", {
      x: strengthX,
      y: strengthY,
      "text-anchor": "middle",
      "font-size": 10,
      transform: `rotate(-90 ${strengthX} ${strengthY})`,
    });
    const stepsY = box.height - 18;
    label("start", { x: box.x(0), y: stepsY, "font-size": 10 });
    label("end", { x: box.x(1), y: stepsY, "text-anchor": "end", "font-size": 10 });
    label("Generation steps", {
      x: (box.x(0) + box.x(1)) / 2,
      y: stepsY,
      "text-anchor": "middle",
      "font-size": 10,
    });
    if (state.hover !== null && !state.drag) {
      const hoverPlace = state.hover;
      const level = curveValues(state.points, [hoverPlace])[0];
      svg.appendChild(svgEl("line", {
        x1: box.x(hoverPlace), y1: box.y(1), x2: box.x(hoverPlace), y2: box.y(0),
        stroke: "var(--lm-fg-subtle)", "stroke-dasharray": "3 3",
      }));
      label(`${Math.round(hoverPlace * 100)}% · ${strengthOf(level, state.low, state.high).toFixed(2)}`, {
        x: box.x(hoverPlace), y: 22, "text-anchor": "middle", "font-size": 11,
      });
    }
    state.points.forEach(([pointPlace, level], index) => {
      const picked = index === state.selected;
      svg.appendChild(svgEl("circle", {
        cx: box.x(pointPlace), cy: box.y(level), r: picked ? 6 : 5,
        fill: picked ? "var(--lm-accent-text)" : "var(--lm-fg)", stroke: "var(--lm-surface)", "stroke-width": 2,
      }));
    });

    const point = state.points[state.selected] ?? state.points[0];
    const endpoint = state.selected <= 0 || state.selected >= state.points.length - 1;
    place.setValue(point[0] * 100);
    place.setDisabled(options.disabled === true || endpoint);
    pointValue.setValue(strengthOf(point[1], state.low, state.high));
    pointValue.setDisabled(options.disabled === true);
  };

  const config = () => ({
    points: pointsText(state.points),
    low: state.low,
    high: state.high,
    preset: state.preset,
  });
  const save = () => {
    state.preset = state.manual ? "custom" : (presetOf(state.points) || "custom");
    updatePresetButton();
    render();
    options.onChange?.(config());
  };

  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const index = pointUnder(local(event));
    if (index < 0) return;
    state.selected = index;
    state.drag = { pointerId: event.pointerId, moved: false };
    stage.setPointerCapture(event.pointerId);
    render();
  }, { signal });
  stage.addEventListener("pointermove", (event) => {
    const spot = local(event);
    const box = geo();
    if (state.drag) {
      state.drag.moved = true;
      state.points = movePoint(state.points, state.selected, box.place(spot.x), box.level(spot.y));
      state.manual = true;
      save();
      return;
    }
    const hoverPlace = box.place(spot.x);
    state.hover = hoverPlace >= 0 && hoverPlace <= 1 ? hoverPlace : null;
    stage.classList.toggle("lm-curve-editor__stage--point", pointUnder(spot) >= 0);
    render();
  }, { signal });
  const endDrag = (event) => {
    if (!state.drag) return;
    try { stage.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    state.drag = null;
    render();
  };
  stage.addEventListener("pointerup", endDrag, { signal });
  stage.addEventListener("pointercancel", endDrag, { signal });
  stage.addEventListener("pointerleave", () => {
    if (state.drag) return;
    state.hover = null;
    render();
  }, { signal });
  stage.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    event.preventDefault();
    const spot = local(event);
    if (pointUnder(spot) >= 0) return;
    const box = geo();
    const added = addPoint(state.points, box.place(spot.x), box.level(spot.y));
    if (!added) return;
    state.points = added.points;
    state.selected = added.index;
    state.manual = true;
    save();
  }, { signal });
  stage.addEventListener("contextmenu", (event) => {
    const index = pointUnder(local(event));
    if (index <= 0 || index >= state.points.length - 1) return;
    event.stopPropagation();
    event.preventDefault();
    state.points = removePoint(state.points, index);
    state.selected = index - 1;
    state.manual = true;
    save();
  }, { signal });

  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(render) : null;
  resize?.observe(stage);

  const resync = (next = {}) => {
    state.points = parsePoints(next.points ?? options.points ?? "");
    state.low = numberOr(next.low ?? options.low, 0);
    state.high = numberOr(next.high ?? options.high, 1);
    state.preset = next.preset || presetOf(state.points) || "custom";
    state.manual = state.preset === "custom";
    low.setValue(state.low);
    high.setValue(state.high);
    state.selected = Math.max(0, Math.min(state.selected, state.points.length - 1));
    updatePresetButton();
    render();
  };
  const setDisabled = (disabled) => {
    root.classList.toggle("is-disabled", disabled);
    preset.disabled = disabled;
    low.setDisabled(disabled);
    high.setDisabled(disabled);
    const endpoint = state.selected <= 0 || state.selected >= state.points.length - 1;
    place.setDisabled(disabled || endpoint);
    pointValue.setDisabled(disabled);
  };
  const destroy = () => {
    state.alive = false;
    resize?.disconnect();
    abort.abort();
    root.remove();
  };

  resync();
  setDisabled(options.disabled === true);
  return { root, config, resync, setDisabled, destroy };
}
