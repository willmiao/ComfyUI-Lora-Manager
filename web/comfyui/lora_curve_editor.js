import {
  MAX_POINTS,
  PRESETS,
  addPoint,
  curveAt,
  curveValues,
  movePoint,
  parsePoints,
  pointsText,
  presetOf,
  removePoint,
  fitStrengthRange,
  strengthOf,
} from "./lora_curve_math.js";
import { t } from "./i18n.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const EDGE = { left: 46, right: 12, top: 12, bottom: 34 };
const GRAB_RADIUS = 10;
const SAMPLES = 80;
const GRID_STEPS = 4;
const PRESET_LABELS = {
  flat: "Flat",
  "fade out": "Fade out",
  "fade in": "Fade in",
  "ease out": "Ease out",
  "ease in": "Ease in",
};

const PRESET_LABEL_KEYS = {
  flat: "curve.preset.flat",
  "fade out": "curve.preset.fadeOut",
  "fade in": "curve.preset.fadeIn",
  "ease out": "curve.preset.easeOut",
  "ease in": "curve.preset.easeIn",
};

const PRESET_TITLE_KEYS = {
  flat: "curve.preset.flatTitle",
  "fade out": "curve.preset.fadeOutTitle",
  "fade in": "curve.preset.fadeInTitle",
  "ease out": "curve.preset.easeOutTitle",
  "ease in": "curve.preset.easeInTitle",
};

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

export function createNumberField({
  labelText, value, min, max, step, onChange, ariaLabel, suffix, bindValueDrag,
}) {
  const row = el("label", "lm-info-card__strength lm-curve-editor__field");
  row.appendChild(el("span", "lm-info-card__strength-label lm-curve-editor__field-label", labelText));
  const grip = el("span", "lm-info-card__strength-grip", "↔");
  grip.title = t("curve.dragToAdjust", "Drag horizontally to adjust");
  grip.setAttribute("aria-hidden", "true");
  row.appendChild(grip);
  const inputWrap = el("span", "lm-curve-editor__input-wrap");
  const input = el("input", "lm-info-card__number lm-curve-editor__number");
  input.type = "number";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.setAttribute("aria-label", ariaLabel || labelText);
  let current = numberOr(value, min);
  const format = (next) => (step >= 0.1 ? next.toFixed(1) : next.toFixed(2));
  const clamp = (next) => Math.min(max, Math.max(min, next));
  const update = (next, commit = true) => {
    current = clamp(next);
    const applied = onChange(current, commit);
    current = numberOr(applied, current);
    input.value = format(current);
    return applied === false ? false : current;
  };

  input.addEventListener("change", () => {
    const parsed = Number(input.value);
    update(input.value.trim() && Number.isFinite(parsed) ? parsed : current);
  });
  input.addEventListener("blur", () => { input.value = format(current); });
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      input.blur();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      update(current + (event.key === "ArrowUp" ? step : -step));
    }
  });
  input.addEventListener("wheel", (event) => {
    if (input.disabled || document.activeElement !== input) return;
    event.preventDefault();
    update(current + (event.deltaY < 0 ? step : -step));
  }, { passive: false });
  row.appendChild(suffix ? inputWrap : input);
  if (suffix) {
    input.classList.add("has-suffix");
    inputWrap.append(input, el("span", "lm-curve-editor__suffix", suffix));
  }
  input.value = format(current);
  bindValueDrag?.(row, input, {
    readValue: () => current,
    updateValue: (next, commit) => update(next, commit),
    min,
    max,
    sensitivity: step >= 0.1 ? 0.1 : 0.001,
    decimals: step >= 0.1 ? 1 : 2,
  });

  return {
    row,
    input,
    setValue(next) {
      if (document.activeElement === input) return;
      current = numberOr(next, min);
      input.value = format(current);
    },
    setDisabled(disabled) {
      input.disabled = disabled;
      row.classList.toggle("is-disabled", disabled);
    },
  };
}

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
  let disabled = options.disabled === true;
  let baselineStrength = numberOr(options.baselineStrength, 1);

  const root = el("div", `lm-curve-editor${options.compact ? " lm-curve-editor--compact" : ""}`);
  const abort = new AbortController();
  const { signal } = abort;

  const toolbar = el("div", "lm-curve-editor__toolbar");
  const presetLabel = el("div", "lm-curve-editor__preset-label");
  presetLabel.appendChild(el("span", "", t("curve.presetLabel", "Preset")));
  const preset = el("select", "lm-curve-editor__preset");
  preset.setAttribute("aria-label", t("curve.presetAria", "Curve preset"));
  for (const item of PRESETS) {
    const option = el("option", "", t(PRESET_LABEL_KEYS[item.name], PRESET_LABELS[item.name] || item.name));
    option.value = item.name;
    option.title = t(PRESET_TITLE_KEYS[item.name], item.title);
    preset.appendChild(option);
  }
  const customOption = el("option", "", t("curve.custom", "Custom"));
  customOption.value = "custom";
  customOption.disabled = true;
  preset.appendChild(customOption);
  preset.addEventListener("pointerdown", () => {
    preset.classList.add("is-pointer-focus");
  }, { signal });
  document.addEventListener("keydown", () => {
    preset.classList.remove("is-pointer-focus");
  }, { capture: true, signal });
  presetLabel.appendChild(preset);
  toolbar.appendChild(presetLabel);
  const reset = el("button", "lm-info-card__secondary lm-info-card__compact-action", t("curve.reset", "Reset"));
  reset.type = "button";
  reset.title = t("curve.resetTitle", "Reset to a flat curve at the row's static model strength");
  toolbar.appendChild(reset);
  root.appendChild(toolbar);

  const stage = el("div", "lm-curve-editor__stage");
  stage.setAttribute("role", "group");
  stage.setAttribute("aria-label", t("curve.stageAria", "Strength curve. Drag points, or use the selected point fields below."));
  const svg = svgEl("svg");
  stage.appendChild(svg);
  root.appendChild(stage);

  const pointTitle = el("div", "lm-curve-editor__point-title");
  pointTitle.appendChild(el("span", "", t("curve.selectedPoint", "Selected point")));
  const actions = el("div", "lm-curve-editor__actions");
  const add = el("button", "lm-info-card__secondary lm-info-card__compact-action", t("curve.addPoint", "+ Add point"));
  add.type = "button";
  const remove = el("button", "lm-info-card__secondary lm-info-card__compact-action", t("curve.deletePoint", "Delete point"));
  remove.type = "button";
  actions.append(add, remove);
  pointTitle.appendChild(actions);
  root.appendChild(pointTitle);
  const pointRow = el("div", "lm-curve-editor__point");
  const place = createNumberField({
    labelText: t("curve.position", "Position"), value: state.points[state.selected][0] * 100,
    min: 0, max: 100, step: 0.1, ariaLabel: t("curve.positionAria", "Selected point position in percent"), suffix: "%",
    bindValueDrag: options.bindValueDrag,
    onChange: (value, commit) => {
      const current = state.points[state.selected];
      if (!current) return false;
      state.points = movePoint(state.points, state.selected, value / 100, current[1]);
      state.manual = true;
      save(commit);
      return state.points[state.selected][0] * 100;
    },
  });
  const pointValue = createNumberField({
    labelText: t("curve.strength", "Strength"), value: 1, min: -10, max: 10, step: 0.01,
    ariaLabel: t("curve.strengthAria", "Selected point model strength"),
    bindValueDrag: options.bindValueDrag,
    onChange: (value, commit) => {
      const current = state.points[state.selected];
      if (!current) return false;
      const actual = state.points.map(([x, y]) => [x, strengthOf(y, state.low, state.high)]);
      actual[state.selected][1] = value;
      const fitted = fitStrengthRange(actual);
      state.points = fitted.points;
      state.low = fitted.low;
      state.high = fitted.high;
      state.manual = true;
      save(commit);
      return value;
    },
  });
  pointRow.append(place.row, pointValue.row);
  root.appendChild(pointRow);
  root.appendChild(el(
    "div",
    "lm-curve-editor__hint",
    t(
      "infoCard.curve.hint",
      "Drag points to adjust · Double-click empty space to add · Right-click a point to remove",
    ),
  ));

  const geo = () => {
    const width = stage.clientWidth || 300;
    const height = stage.clientHeight || (options.compact ? 120 : 180);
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

  const updatePreset = () => {
    preset.value = state.preset === "custom" ? "custom" : (presetOf(state.points) || "custom");
    preset.classList.toggle("is-custom", preset.value === "custom");
    const selectedPreset = PRESETS.find((item) => item.name === preset.value);
    preset.title = preset.value === "custom"
      ? t("curve.handEdited", "Hand-edited curve")
      : t(PRESET_TITLE_KEYS[preset.value], selectedPreset?.title || "Curve preset");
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
    const strengthX = EDGE.left - 16;
    label(state.high.toFixed(2), { x: strengthX, y: highY, "text-anchor": "middle", "font-size": 10 });
    label(state.low.toFixed(2), { x: strengthX, y: lowY, "text-anchor": "middle", "font-size": 10 });
    const strengthY = (highY + lowY) / 2;
    label(t("curve.strength", "Strength"), {
      x: strengthX, y: strengthY, "text-anchor": "middle", "font-size": 10,
      transform: `rotate(-90 ${strengthX} ${strengthY})`,
    });
    const stepsY = box.height - 17;
    label("0%", { x: box.x(0), y: stepsY, "font-size": 10 });
    label("100%", { x: box.x(1), y: stepsY, "text-anchor": "end", "font-size": 10 });
    label(t("curve.samplingProgress", "Sampling progress"), {
      x: (box.x(0) + box.x(1)) / 2, y: stepsY, "text-anchor": "middle", "font-size": 10,
    });

    if (state.hover !== null && !state.drag) {
      const hoverPlace = state.hover;
      const level = curveValues(state.points, [hoverPlace])[0];
      svg.appendChild(svgEl("line", {
        x1: box.x(hoverPlace), y1: box.y(1), x2: box.x(hoverPlace), y2: box.y(0),
        stroke: "var(--lm-fg-subtle)", "stroke-dasharray": "3 3",
      }));
      label(`${Math.round(hoverPlace * 100)}% · ${strengthOf(level, state.low, state.high).toFixed(2)}`, {
        x: Math.max(55, Math.min(box.width - 55, box.x(hoverPlace))), y: 22, "text-anchor": "middle", "font-size": 11,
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
    place.setDisabled(disabled || endpoint);
    pointValue.setValue(strengthOf(point[1], state.low, state.high));
    pointValue.setDisabled(disabled);
    add.disabled = disabled || state.points.length >= MAX_POINTS;
    remove.disabled = disabled || endpoint;
  };

  const config = () => ({
    points: pointsText(state.points),
    low: state.low,
    high: state.high,
    preset: state.preset,
  });
  const save = (commit = true) => {
    state.preset = state.manual ? "custom" : (presetOf(state.points) || "custom");
    updatePreset();
    render();
    options.onChange?.(config(), { commit });
  };

  preset.addEventListener("change", () => {
    const chosen = PRESETS.find((item) => item.name === preset.value);
    if (!chosen) return;
    state.points = chosen.points.map((point) => [...point]);
    if (chosen.name === "flat") {
      state.low = state.high;
    } else if (state.low === state.high) {
      const peak = state.high || baselineStrength || 1;
      state.low = 0;
      state.high = peak;
    }
    state.selected = 0;
    state.manual = false;
    save();
  }, { signal });
  reset.addEventListener("click", () => {
    state.points = [[0, 1], [1, 1]];
    state.low = baselineStrength;
    state.high = baselineStrength;
    state.selected = 0;
    state.manual = false;
    save();
  }, { signal });
  add.addEventListener("click", () => {
    let gapIndex = 0;
    for (let i = 1; i < state.points.length - 1; i += 1) {
      if (state.points[i + 1][0] - state.points[i][0] > state.points[gapIndex + 1][0] - state.points[gapIndex][0]) {
        gapIndex = i;
      }
    }
    const position = (state.points[gapIndex][0] + state.points[gapIndex + 1][0]) / 2;
    const added = addPoint(state.points, position, curveAt(state.points, position));
    if (!added) return;
    state.points = added.points;
    state.selected = added.index;
    state.manual = true;
    save();
  }, { signal });
  remove.addEventListener("click", () => {
    state.points = removePoint(state.points, state.selected);
    state.selected = Math.max(0, state.selected - 1);
    state.manual = true;
    save();
  }, { signal });

  const finishFieldEdit = () => {
    const active = document.activeElement;
    if (active?.matches?.("input") && root.contains(active)) active.blur();
  };
  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || disabled) return;
    event.stopPropagation();
    event.preventDefault();
    finishFieldEdit();
    const spot = local(event);
    const box = geo();
    const index = pointUnder(spot);
    if (index < 0) return;
    state.selected = index;
    const actualPoints = state.points.map(([x, y]) => [x, strengthOf(y, state.low, state.high)]);
    state.drag = {
      pointerId: event.pointerId,
      moved: false,
      actualPoints,
      startStrength: actualPoints[index][1],
      startLevel: box.level(spot.y),
      scale: Math.abs(state.high - state.low) || 1,
    };
    try { stage.setPointerCapture(event.pointerId); } catch { /* unsupported pointer capture */ }
    render();
  }, { signal });
  stage.addEventListener("pointermove", (event) => {
    if (disabled) return;
    const spot = local(event);
    const box = geo();
    if (state.drag) {
      if (event.pointerId !== state.drag.pointerId) return;
      const drag = state.drag;
      drag.moved = true;
      const target = Math.max(-10, Math.min(10,
        drag.startStrength + (box.level(spot.y) - drag.startLevel) * drag.scale,
      ));
      const x = movePoint(
        state.points, state.selected, box.place(spot.x), state.points[state.selected][1],
      )[state.selected][0];
      const actual = drag.actualPoints.map((point) => [...point]);
      actual[state.selected] = [x, target];
      const fitted = fitStrengthRange(actual);
      state.points = fitted.points;
      state.low = fitted.low;
      state.high = fitted.high;
      state.manual = true;
      save(false);
      return;
    }
    const hoverPlace = box.place(spot.x);
    state.hover = hoverPlace >= 0 && hoverPlace <= 1 ? hoverPlace : null;
    stage.classList.toggle("lm-curve-editor__stage--point", pointUnder(spot) >= 0);
    render();
  }, { signal });
  const endDrag = (event) => {
    if (!state.drag) return;
    const moved = state.drag.moved;
    try { stage.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    state.drag = null;
    if (moved) save();
    else render();
  };
  stage.addEventListener("pointerup", endDrag, { signal });
  stage.addEventListener("pointercancel", endDrag, { signal });
  stage.addEventListener("pointerleave", () => {
    if (state.drag) return;
    state.hover = null;
    render();
  }, { signal });
  stage.addEventListener("dblclick", (event) => {
    if (disabled) return;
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
    if (disabled) return;
    finishFieldEdit();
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
    baselineStrength = numberOr(next.baselineStrength, baselineStrength);
    state.preset = next.preset || presetOf(state.points) || "custom";
    state.manual = state.preset === "custom";
    state.selected = Math.max(0, Math.min(state.selected, state.points.length - 1));
    updatePreset();
    render();
  };
  const setDisabled = (next) => {
    disabled = next;
    root.classList.toggle("is-disabled", disabled);
    preset.disabled = disabled;
    reset.disabled = disabled;
    render();
  };
  const destroy = () => {
    state.alive = false;
    resize?.disconnect();
    abort.abort();
    root.remove();
  };

  resync();
  setDisabled(disabled);
  return { root, config, resync, setDisabled, destroy };
}
