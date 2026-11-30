// Per-row strength curve stored on LORAS widget entries. The curve belongs to
// the workflow row only: it is never encoded into <lora:...> text. Older
// workflows may store a plain boolean; that means an enabled flat curve.

import { parsePoints } from "./lora_curve_math.js";

export function normalizeCurveConfig(config) {
  const enabled = config === true || config?.enabled === true;
  // The editor saves points as compact JSON text; older rows may hold arrays.
  const points = parsePoints(config?.points);
  const low = Number.isFinite(Number(config?.low)) ? Number(config.low) : 0;
  const high = Number.isFinite(Number(config?.high)) ? Number(config.high) : 1;
  return { enabled, points, low, high };
}

export function rowFollowsCurve(config) {
  return normalizeCurveConfig(config).enabled;
}

export const nameKey = (name) => String(name || "").replace(/\\/g, "/").replace(/\.[^./]+$/, "");

export function scaleCurveConfig(config, factor) {
  const current = normalizeCurveConfig(config);
  const scale = (value) => Number(Math.max(-10, Math.min(10, value * factor)).toFixed(4));
  return {
    ...current,
    low: scale(current.low),
    high: scale(current.high),
  };
}

function findIndex(widget, loraName) {
  const loras = Array.isArray(widget?.value) ? widget.value : [];
  const target = nameKey(loraName);
  const base = target.slice(target.lastIndexOf("/") + 1);
  let index = loras.findIndex((entry) => nameKey(entry?.name) === target);
  if (index < 0) index = loras.findIndex((entry) => nameKey(entry?.name) === base);
  return { loras, index };
}

function writeCurve(widget, loraName, curve, { commit = true, preserveRow = true } = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  loras[index] = { ...loras[index], curve };
  if (!preserveRow) {
    widget.value = loras;
  } else {
    const wasRendering = widget.__dragActive;
    widget.__dragActive = true;
    try {
      widget.value = loras;
    } finally {
      widget.__dragActive = wasRendering;
    }
  }
  if (commit) widget.callback?.(loras);
  return true;
}

export function updateLoraCurve(widget, loraName, enabled, options = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  const entry = loras[index];
  const current = normalizeCurveConfig(entry.curve);
  const hasSavedShape = typeof entry.curve === "object" && entry.curve !== null
    && ["points", "low", "high"].some((field) => entry.curve[field] !== undefined);
  const strength = Number(entry.strength);
  const initial = enabled && !current.enabled && !hasSavedShape
    ? {
        points: [[0, 1], [1, 1]],
        low: Number.isFinite(strength) ? strength : 1,
        high: Number.isFinite(strength) ? strength : 1,
      }
    : {};
  return writeCurve(
    widget,
    loraName,
    { ...current, ...initial, enabled: !!enabled },
    { ...options, preserveRow: false },
  );
}

export function setRowCurveConfig(widget, loraName, patch, options = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  const current = normalizeCurveConfig(loras[index].curve);
  return writeCurve(widget, loraName, { ...current, ...patch, enabled: true }, {}, options);
}
