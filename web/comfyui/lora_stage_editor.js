import { t } from "./i18n.js";
import { createNumberField } from "./lora_curve_editor.js";
import {
  addStagePoint,
  defaultStages,
  insertStagePoint,
  MAX_STAGES,
  moveStageStart,
  parseStages,
  removeStagePoint,
  setStagePreset,
  setStageStrength,
  stagePresetOf,
  STAGE_PRESETS,
  STAGE_STRENGTH_MAX,
  STAGE_STRENGTH_MIN,
} from "./lora_stages_row.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const EDGE = { left: 46, right: 12, top: 12, bottom: 34 };
const GRAB_RADIUS = 10;
const GRID_STEPS = 4;
const PRESET_LABELS = {
  flat: "Flat",
  "off-on": "Off → on",
  "on-off": "On → off",
  pulse: "Pulse",
};
const PRESET_LABEL_KEYS = {
  flat: "stage.preset.flat",
  "off-on": "stage.preset.offOn",
  "on-off": "stage.preset.onOff",
  pulse: "stage.preset.pulse",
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

function svgLabel(content, attrs) {
  const text = svgEl("text", { fill: "currentColor", ...attrs });
  text.textContent = content;
  return text;
}

export function createStageEditor(options = {}) {
  const state = {
    points: parseStages(options.points ?? ""),
    selected: 0,
    hover: null,
    drag: null,
    alive: true,
  };
  let disabled = options.disabled === true;
  const baselineStrength = numberOr(options.baselineStrength, 1);

  const root = el("div", "lm-curve-editor lm-stage-editor");
  const abort = new AbortController();
  const { signal } = abort;

  const toolbar = el("div", "lm-curve-editor__toolbar");
  const presetLabel = el("div", "lm-curve-editor__preset-label");
  presetLabel.appendChild(el("span", "", t("stage.presetLabel", "Preset")));
  const preset = el("select", "lm-curve-editor__preset lm-stage-editor__preset");
  preset.setAttribute("aria-label", t("stage.presetAria", "Stage schedule preset"));
  for (const item of STAGE_PRESETS) {
    const option = el("option", "", t(PRESET_LABEL_KEYS[item.name], PRESET_LABELS[item.name] || item.name));
    option.value = item.name;
    preset.appendChild(option);
  }
  const customOption = el("option", "", t("stage.custom", "Custom"));
  customOption.value = "custom";
  customOption.disabled = true;
  preset.appendChild(customOption);
  preset.addEventListener("pointerdown", () => preset.classList.add("is-pointer-focus"), { signal });
  document.addEventListener("keydown", () => {
    preset.classList.remove("is-pointer-focus");
  }, { capture: true, signal });
  presetLabel.appendChild(preset);
  toolbar.appendChild(presetLabel);
  const reset = el("button", "lm-info-card__secondary lm-info-card__compact-action", t("stage.reset", "Reset"));
  reset.type = "button";
  reset.title = t("stage.resetTitle", "Reset to a flat stage schedule at the row's static model strength");
  toolbar.appendChild(reset);
  root.appendChild(toolbar);

  const stage = el("div", "lm-curve-editor__stage lm-stage-editor__preview");
  stage.setAttribute("role", "group");
  stage.setAttribute("aria-label", t(
    "stage.previewAria",
    "Stage schedule. Drag handles, or use the selected stage fields below.",
  ));
  const svg = svgEl("svg");
  stage.appendChild(svg);
  root.appendChild(stage);

  const pointTitle = el("div", "lm-curve-editor__point-title");
  pointTitle.appendChild(el("span", "", t("stage.selectedStage", "Selected stage")));
  const actions = el("div", "lm-curve-editor__actions");
  const add = el("button", "lm-info-card__secondary lm-info-card__compact-action", t("stage.addStage", "+ Add stage"));
  add.type = "button";
  const remove = el("button", "lm-info-card__secondary lm-info-card__compact-action", t("stage.deleteStage", "Delete stage"));
  remove.type = "button";
  actions.append(add, remove);
  pointTitle.appendChild(actions);
  root.appendChild(pointTitle);

  const pointRow = el("div", "lm-curve-editor__point");
  const place = createNumberField({
    labelText: t("stage.position", "Position"),
    value: state.points[state.selected][0] * 100,
    min: 0,
    max: 100,
    step: 0.1,
    ariaLabel: t("stage.positionAria", "Selected stage position in percent"),
    suffix: "%",
    bindValueDrag: options.bindValueDrag,
    onChange: (value, commit) => {
      const current = state.points[state.selected];
      if (!current) return false;
      state.points = moveStageStart(state.points, state.selected, value / 100);
      save(commit);
      return state.points[state.selected][0] * 100;
    },
  });
  const pointValue = createNumberField({
    labelText: t("stage.strength", "Strength"),
    value: state.points[state.selected][1],
    min: STAGE_STRENGTH_MIN,
    max: STAGE_STRENGTH_MAX,
    step: 0.01,
    ariaLabel: t("stage.strengthAria", "Selected stage model strength"),
    bindValueDrag: options.bindValueDrag,
    onChange: (value, commit) => {
      const current = state.points[state.selected];
      if (!current) return false;
      state.points = setStageStrength(state.points, state.selected, value);
      save(commit);
      return state.points[state.selected][1];
    },
  });
  pointRow.append(place.row, pointValue.row);
  root.appendChild(pointRow);
  root.appendChild(el(
    "div",
    "lm-curve-editor__hint",
    t(
      "stage.hint",
      "Drag handles to adjust position or strength · Double-click to add a stage · Right-click a handle to remove",
    ),
  ));

  const bounds = () => {
    const strengths = state.points.map(([, strength]) => strength);
    return { low: Math.min(0, ...strengths), high: Math.max(1, ...strengths) };
  };
  const geo = () => {
    const width = stage.clientWidth || 300;
    const height = stage.clientHeight || 180;
    const { low, high } = bounds();
    const span = Math.max(1e-6, high - low);
    return {
      width,
      height,
      low,
      high,
      x: (placeValue) => EDGE.left + placeValue * (width - EDGE.left - EDGE.right),
      y: (strength) => EDGE.top + (1 - (strength - low) / span)
        * (height - EDGE.top - EDGE.bottom),
      place: (px) => (px - EDGE.left) / Math.max(1, width - EDGE.left - EDGE.right),
      level: (py) => 1 - (py - EDGE.top) / Math.max(1, height - EDGE.top - EDGE.bottom),
      strengthAt: (py) => low + (1 - (py - EDGE.top) / Math.max(1, height - EDGE.top - EDGE.bottom)) * span,
    };
  };
  const local = (event) => {
    const rect = stage.getBoundingClientRect();
    const width = stage.clientWidth || 300;
    const height = stage.clientHeight || 180;
    return {
      x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * width,
      y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * height,
    };
  };
  const handleUnder = (spot) => {
    const box = geo();
    let best = -1;
    let bestDistance = GRAB_RADIUS;
    state.points.forEach(([start, strength], index) => {
      const distance = Math.hypot(box.x(start) - spot.x, box.y(strength) - spot.y);
      if (distance <= bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  };
  const stageUnder = (spot, box = geo()) => {
    const placeValue = box.place(spot.x);
    if (!Number.isFinite(placeValue) || placeValue < 0 || placeValue > 1) return -1;
    for (let index = 0; index < state.points.length; index += 1) {
      const start = state.points[index][0];
      const end = state.points[index + 1]?.[0] ?? 1;
      if (placeValue >= start && placeValue <= end) return index;
    }
    return state.points.length - 1;
  };
  const strengthAtPlace = (placeValue) => {
    let index = state.points.length - 1;
    for (let position = 0; position < state.points.length; position += 1) {
      const end = state.points[position + 1]?.[0] ?? 1;
      if (placeValue <= end) {
        index = position;
        break;
      }
    }
    return state.points[index]?.[1] ?? 0;
  };

  const updatePreset = () => {
    const next = stagePresetOf(state.points);
    preset.value = next;
    preset.classList.toggle("is-custom", next === "custom");
    const selectedPreset = STAGE_PRESETS.find((item) => item.name === next);
    preset.title = next === "custom"
      ? t("stage.custom", "Custom")
      : t(PRESET_LABEL_KEYS[next], PRESET_LABELS[next] || selectedPreset?.name || "Stage schedule preset");
  };

  const render = () => {
    if (!state.alive) return;
    const box = geo();
    svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    svg.replaceChildren();

    const grid = svgEl("g", { class: "lm-curve-editor__grid" });
    for (let step = 0; step <= GRID_STEPS; step += 1) {
      const fraction = step / GRID_STEPS;
      const middle = step === GRID_STEPS / 2;
      const stroke = middle ? "var(--lm-fg-subtle)" : "var(--lm-border-soft)";
      grid.appendChild(svgEl("line", {
        x1: box.x(fraction), y1: box.y(box.high), x2: box.x(fraction), y2: box.y(box.low),
        stroke, "stroke-width": 1, opacity: middle ? 0.5 : 0.35,
      }));
      const strength = box.low + fraction * (box.high - box.low);
      grid.appendChild(svgEl("line", {
        x1: box.x(0), y1: box.y(strength), x2: box.x(1), y2: box.y(strength),
        stroke, "stroke-width": 1, opacity: middle ? 0.5 : 0.35,
      }));
    }
    svg.appendChild(grid);
    svg.appendChild(svgEl("rect", {
      x: box.x(0), y: box.y(box.high), width: box.x(1) - box.x(0),
      height: box.y(box.low) - box.y(box.high), fill: "none", stroke: "var(--lm-border-soft)",
    }));

    const selected = state.points[state.selected] ?? state.points[0];
    const selectedEnd = state.points[state.selected + 1]?.[0] ?? 1;
    svg.appendChild(svgEl("rect", {
      x: box.x(selected[0]), y: box.y(box.high),
      width: box.x(selectedEnd) - box.x(selected[0]),
      height: box.y(box.low) - box.y(box.high),
      fill: "var(--lm-accent-soft)", opacity: 0.28,
    }));

    let line = `M${box.x(0)},${box.y(state.points[0][1])}`;
    state.points.forEach(([, strength], index) => {
      const end = state.points[index + 1]?.[0] ?? 1;
      line += ` L${box.x(end)},${box.y(strength)}`;
      if (index < state.points.length - 1) {
        line += ` L${box.x(end)},${box.y(state.points[index + 1][1])}`;
      }
    });
    svg.appendChild(svgEl("path", {
      d: `${line}L${box.x(1)},${box.y(box.low)}L${box.x(0)},${box.y(box.low)}Z`,
      fill: "var(--lm-accent-soft)", stroke: "none",
    }));
    svg.appendChild(svgEl("path", {
      d: line, fill: "none", stroke: "var(--lm-accent-text)", "stroke-width": 2,
    }));

    const highY = box.y(box.high) + 4;
    const lowY = box.y(box.low) + 3;
    const strengthX = EDGE.left - 16;
    svg.appendChild(svgLabel(box.high.toFixed(2), {
      x: strengthX, y: highY, "text-anchor": "middle", "font-size": 10,
    }));
    svg.appendChild(svgLabel(box.low.toFixed(2), {
      x: strengthX, y: lowY, "text-anchor": "middle", "font-size": 10,
    }));
    const strengthY = (highY + lowY) / 2;
    svg.appendChild(svgLabel(t("stage.strength", "Strength"), {
      x: strengthX, y: strengthY, "text-anchor": "middle", "font-size": 10,
      transform: `rotate(-90 ${strengthX} ${strengthY})`,
    }));
    const stepsY = box.height - 17;
    svg.appendChild(svgLabel("0%", { x: box.x(0), y: stepsY, "font-size": 10 }));
    svg.appendChild(svgLabel("100%", { x: box.x(1), y: stepsY, "text-anchor": "end", "font-size": 10 }));
    svg.appendChild(svgLabel(t("curve.samplingProgress", "Sampling progress"), {
      x: (box.x(0) + box.x(1)) / 2, y: stepsY, "text-anchor": "middle", "font-size": 10,
    }));

    if (state.hover !== null && !state.drag) {
      const hoverPlace = state.hover;
      svg.appendChild(svgEl("line", {
        x1: box.x(hoverPlace), y1: box.y(box.high), x2: box.x(hoverPlace), y2: box.y(box.low),
        stroke: "var(--lm-fg-subtle)", "stroke-dasharray": "3 3",
      }));
      svg.appendChild(svgLabel(`${Math.round(hoverPlace * 100)}% · ${strengthAtPlace(hoverPlace).toFixed(2)}`, {
        x: Math.max(55, Math.min(box.width - 55, box.x(hoverPlace))),
        y: 22,
        "text-anchor": "middle",
        "font-size": 11,
      }));
    }

    state.points.forEach(([start, strength], index) => {
      const picked = index === state.selected;
      svg.appendChild(svgEl("circle", {
        cx: box.x(start),
        cy: box.y(strength),
        r: picked ? 6 : 5,
        fill: picked ? "var(--lm-accent-text)" : "var(--lm-fg)",
        stroke: "var(--lm-surface)",
        "stroke-width": 2,
      }));
    });

    const point = state.points[state.selected] ?? state.points[0];
    place.setValue(point[0] * 100);
    place.setDisabled(disabled || state.selected === 0);
    pointValue.setValue(point[1]);
    pointValue.setDisabled(disabled);
    add.disabled = disabled || state.points.length >= MAX_STAGES || !addStagePoint(state.points);
    remove.disabled = disabled || state.selected === 0 || state.points.length <= 1;
  };

  const config = () => ({
    points: state.points.map(([start, strength]) => [start, strength]),
  });
  const save = (commit = true) => {
    updatePreset();
    render();
    options.onChange?.(config(), { commit });
  };

  preset.addEventListener("change", () => {
    state.points = setStagePreset(state.points, preset.value, baselineStrength);
    state.selected = 0;
    save();
  }, { signal });
  reset.addEventListener("click", () => {
    state.points = defaultStages(baselineStrength);
    state.selected = 0;
    save();
  }, { signal });
  add.addEventListener("click", () => {
    const before = new Set(state.points.map(([start]) => start));
    const added = addStagePoint(state.points);
    if (!added) return;
    state.points = added;
    const index = added.findIndex(([start]) => !before.has(start));
    state.selected = index >= 0 ? index : 0;
    save();
  }, { signal });
  remove.addEventListener("click", () => {
    state.points = removeStagePoint(state.points, state.selected);
    state.selected = Math.max(0, state.selected - 1);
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
    const handle = handleUnder(spot);
    let index = handle;
    let mode = "handle";
    if (index < 0) {
      index = stageUnder(spot, box);
      mode = "segment";
    }
    if (index < 0) return;
    state.selected = index;
    state.drag = {
      pointerId: event.pointerId,
      moved: false,
      mode,
      selected: index,
      startStrength: state.points[index][1],
      startLevel: box.level(spot.y),
      viewLow: box.low,
      viewHigh: box.high,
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
      const target = Math.max(STAGE_STRENGTH_MIN, Math.min(STAGE_STRENGTH_MAX,
        drag.startStrength + (box.level(spot.y) - drag.startLevel) * (drag.viewHigh - drag.viewLow),
      ));
      let next = state.points;
      if (drag.mode === "handle") {
        next = moveStageStart(state.points, drag.selected, box.place(spot.x));
      }
      state.points = setStageStrength(next, drag.selected, target);
      save(false);
      return;
    }
    const hoverPlace = box.place(spot.x);
    state.hover = hoverPlace >= 0 && hoverPlace <= 1 ? hoverPlace : null;
    stage.classList.toggle("lm-curve-editor__stage--point", handleUnder(spot) >= 0);
    render();
  }, { signal });
  const endDrag = (event) => {
    if (!state.drag) return;
    const moved = state.drag.moved;
    try { stage.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    state.drag = null;
    state.hover = null;
    stage.classList.remove("lm-curve-editor__stage--point");
    if (moved) save();
    else render();
  };
  stage.addEventListener("pointerup", endDrag, { signal });
  stage.addEventListener("pointercancel", endDrag, { signal });
  stage.addEventListener("pointerleave", () => {
    if (state.drag) return;
    state.hover = null;
    stage.classList.remove("lm-curve-editor__stage--point");
    render();
  }, { signal });
  stage.addEventListener("dblclick", (event) => {
    if (disabled) return;
    event.stopPropagation();
    event.preventDefault();
    const spot = local(event);
    if (handleUnder(spot) >= 0) return;
    const box = geo();
    const placeValue = box.place(spot.x);
    if (placeValue < 0 || placeValue > 1) return;
    const added = insertStagePoint(state.points, placeValue, box.strengthAt(spot.y));
    if (!added) return;
    const before = new Set(state.points.map(([start]) => start));
    state.points = added;
    const index = added.findIndex(([start]) => !before.has(start));
    state.selected = index >= 0 ? index : 0;
    save();
  }, { signal });
  stage.addEventListener("contextmenu", (event) => {
    if (disabled) return;
    finishFieldEdit();
    const index = handleUnder(local(event));
    if (index <= 0) return;
    event.stopPropagation();
    event.preventDefault();
    state.points = removeStagePoint(state.points, index);
    state.selected = Math.max(0, index - 1);
    save();
  }, { signal });

  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(render) : null;
  resize?.observe(stage);

  const setDisabled = (next) => {
    disabled = next === true;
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

  updatePreset();
  setDisabled(disabled);
  return { root, config, setDisabled, destroy };
}
