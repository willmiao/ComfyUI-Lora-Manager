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

export const CURVE_CHANGED = "lm:lora-curve-changed";
export const CURVE_VALUES_CHANGED = "lm:lora-curve-values-changed";

export function notifyCurveChange(node, loraName, enabled) {
  if (typeof document === "undefined") return;
  document.dispatchEvent(new CustomEvent(CURVE_CHANGED, {
    detail: { nodeId: node?.id, loraName, enabled: !!enabled },
  }));
}

export function notifyCurveValues(node, loraName, config) {
  if (typeof document === "undefined") return;
  document.dispatchEvent(new CustomEvent(CURVE_VALUES_CHANGED, {
    detail: { nodeId: node?.id, loraName, config },
  }));
}

export function onCurveChange(handler) {
  if (typeof document === "undefined") return () => {};
  document.addEventListener(CURVE_CHANGED, handler);
  return () => document.removeEventListener(CURVE_CHANGED, handler);
}

export function onCurveValues(handler) {
  if (typeof document === "undefined") return () => {};
  document.addEventListener(CURVE_VALUES_CHANGED, handler);
  return () => document.removeEventListener(CURVE_VALUES_CHANGED, handler);
}

export const nameKey = (name) => String(name || "").replace(/\\/g, "/").replace(/\.[^./]+$/, "");

/** Shift every point by `shift`; points that pass a bound stretch low/high. */
export function shiftCurveConfig(config, shift) {
  const current = normalizeCurveConfig(config);
  const points = current.points.map(([x, y]) => [x, y]);
  let overTop = 0;
  let underBottom = 0;
  for (const point of points) {
    const next = point[1] + shift;
    if (next > 1) overTop = Math.max(overTop, next - 1);
    if (next < 0) underBottom = Math.min(underBottom, next);
    point[1] = Math.min(1, Math.max(0, next));
  }
  const span = current.high - current.low;
  const round = (value) => Number(value.toFixed(4));
  return {
    ...current,
    points,
    low: round(Math.max(0, current.low + underBottom * span)),
    high: round(Math.min(10, current.high + overTop * span)),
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

function writeCurve(widget, loraName, curve, extra = {}, { commit = true } = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  loras[index] = { ...loras[index], ...extra, curve };
  // The LORAS widget's setter re-renders the whole row list. Curve edits must
  // keep the editor DOM alive (focus, drag, open selects), so suppress that
  // render the same way strength drags do.
  const wasRendering = widget.__dragActive;
  widget.__dragActive = true;
  try {
    widget.value = loras;
  } finally {
    widget.__dragActive = wasRendering;
  }
  if (commit) widget.callback?.(loras);
  return true;
}

export function updateLoraCurve(widget, loraName, enabled, options = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  const current = normalizeCurveConfig(loras[index].curve);
  // Turning the curve on replaces the static strength: both fields reset to 1
  // because the curve (not the saved number) now drives model strength.
  const extra = enabled && !current.enabled ? { strength: "1.00", clipStrength: "1.00" } : {};
  return writeCurve(widget, loraName, { ...current, enabled: !!enabled }, extra, options);
}

export function setRowCurveConfig(widget, loraName, patch, options = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  const current = normalizeCurveConfig(loras[index].curve);
  return writeCurve(widget, loraName, { ...current, ...patch, enabled: true }, {}, options);
}
