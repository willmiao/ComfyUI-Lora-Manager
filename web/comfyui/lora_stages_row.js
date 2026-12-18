// Per-row native stage schedule stored on LORAS widget entries. Unlike the
// smooth curve owned by the Loader/Stacker rows, these stages are hard
// switches that map directly to ComfyUI hook keyframes. The schedule never
// enters <lora:...> text.

export const MAX_STAGES = 32;
export const MIN_STAGE_GAP = 0.01;
export const STAGE_STRENGTH_MIN = -10;
export const STAGE_STRENGTH_MAX = 10;
export const LAST_STAGE_START = 0.999;

export const STAGE_PRESETS = Object.freeze([
  { name: "flat", points: (baseline) => [[0, baseline], [0.5, baseline]] },
  { name: "off-on", points: () => [[0, 0], [0.5, 1]] },
  { name: "on-off", points: () => [[0, 1], [0.5, 0]] },
  { name: "pulse", points: () => [[0, 0], [0.25, 1], [0.5, 0]] },
]);

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const round4 = (value) => Math.round(value * 10000) / 10000;
const numberOr = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

export function defaultStages(baselineStrength = 1) {
  const baseline = round4(clamp(numberOr(baselineStrength, 1), STAGE_STRENGTH_MIN, STAGE_STRENGTH_MAX));
  return [[0, baseline], [0.5, baseline]];
}

export function parseStages(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try { data = raw.trim() ? JSON.parse(raw) : []; } catch { data = []; }
  }
  if (!Array.isArray(data)) return [[0, 1], [0.5, 1]];
  const found = new Map();
  for (const entry of data.slice(0, MAX_STAGES)) {
    let start;
    let strength;
    if (Array.isArray(entry)) {
      [start, strength] = entry;
    } else if (entry && typeof entry === "object") {
      start = entry.start ?? entry.start_percent ?? entry.x;
      strength = entry.strength ?? entry.y;
    }
    const place = Number(start);
    const value = Number(strength);
    if (!Number.isFinite(place) || !Number.isFinite(value)) continue;
    const startValue = round4(clamp(place, 0, 1));
    if (startValue >= 1) continue;
    found.set(startValue, round4(clamp(value, STAGE_STRENGTH_MIN, STAGE_STRENGTH_MAX)));
  }
  if (!found.size) return [[0, 1], [0.5, 1]];
  const points = [...found.entries()].sort((a, b) => a[0] - b[0]);
  if (points[0][0] > 0) points.unshift([0, points[0][1]]);
  return points.slice(0, MAX_STAGES);
}

export function normalizeStagesConfig(config, baselineStrength = 1) {
  const enabled = config === true || config?.enabled === true;
  const hasPoints = config && typeof config === "object"
    && (Array.isArray(config.points) || typeof config.points === "string");
  const points = enabled && config === true
    ? defaultStages(baselineStrength)
    : (hasPoints ? parseStages(config.points) : defaultStages(baselineStrength));
  return { enabled, points };
}

export function rowFollowsStages(config) {
  return normalizeStagesConfig(config).enabled;
}

export const nameKey = (name) => String(name || "").replace(/\\/g, "/").replace(/\.[^./]+$/, "");

export function scaleStagesConfig(config, factor) {
  const current = normalizeStagesConfig(config);
  const points = current.points.map(([start, strength]) => [
    start,
    round4(clamp(strength * factor, STAGE_STRENGTH_MIN, STAGE_STRENGTH_MAX)),
  ]);
  return { ...current, points };
}

function findIndex(widget, loraName) {
  const loras = Array.isArray(widget?.value) ? widget.value : [];
  const target = nameKey(loraName);
  const base = target.slice(target.lastIndexOf("/") + 1);
  let index = loras.findIndex((entry) => nameKey(entry?.name) === target);
  if (index < 0) index = loras.findIndex((entry) => nameKey(entry?.name) === base);
  return { loras, index };
}

function writeStages(widget, loraName, stages, { commit = true, preserveRow = true } = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  loras[index] = { ...loras[index], stages };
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

export function updateLoraStages(widget, loraName, enabled, options = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  const entry = loras[index];
  const current = normalizeStagesConfig(entry.stages, entry.strength);
  const hasSavedShape = typeof entry.stages === "object" && entry.stages !== null
    && (Array.isArray(entry.stages.points) || typeof entry.stages.points === "string");
  const initial = enabled && !current.enabled && !hasSavedShape
    ? { points: defaultStages(entry.strength) }
    : {};
  return writeStages(
    widget,
    loraName,
    { ...current, ...initial, enabled: !!enabled },
    { ...options, preserveRow: false },
  );
}

export function setRowStagesConfig(widget, loraName, patch, options = {}) {
  const { loras, index } = findIndex(widget, loraName);
  if (index < 0) return false;
  const current = normalizeStagesConfig(loras[index].stages, loras[index].strength);
  return writeStages(widget, loraName, { ...current, ...patch, enabled: true }, options);
}

export function setStageStrength(points, index, strength) {
  const next = points.map(([start, value]) => [start, value]);
  const point = next[index];
  if (!point) return next;
  point[1] = round4(clamp(numberOr(strength, point[1]), STAGE_STRENGTH_MIN, STAGE_STRENGTH_MAX));
  return next;
}

export function moveStageStart(points, index, start) {
  const next = points.map(([place, value]) => [place, value]);
  if (index <= 0 || index >= next.length) return next;
  const previous = next[index - 1][0];
  const following = next[index + 1]?.[0] ?? LAST_STAGE_START + MIN_STAGE_GAP;
  const low = previous + MIN_STAGE_GAP;
  const high = following - MIN_STAGE_GAP;
  if (high < low) return next;
  next[index][0] = round4(clamp(numberOr(start, next[index][0]), low, Math.min(high, LAST_STAGE_START)));
  return next;
}

export function addStagePoint(points) {
  if (points.length >= MAX_STAGES) return null;
  let bestIndex = -1;
  let bestSpan = 0;
  let bestStart = 0;
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index][0];
    const end = points[index + 1]?.[0] ?? 1;
    const span = end - start;
    if (span > bestSpan) {
      bestIndex = index;
      bestSpan = span;
      bestStart = start;
    }
  }
  if (bestIndex < 0 || bestSpan < MIN_STAGE_GAP * 2) return null;
  const start = round4(clamp(bestStart + bestSpan / 2, 0, LAST_STAGE_START));
  const next = [...points.map(([place, value]) => [place, value]), [start, points[bestIndex][1]]]
    .sort((a, b) => a[0] - b[0]);
  return next;
}

export function insertStagePoint(points, start, strength) {
  if (points.length >= MAX_STAGES) return null;
  const place = round4(clamp(numberOr(start, 0), 0, LAST_STAGE_START));
  if (points.some(([existing]) => Math.abs(existing - place) < MIN_STAGE_GAP)) return null;
  const value = round4(clamp(
    numberOr(strength, points[0]?.[1] ?? 1),
    STAGE_STRENGTH_MIN,
    STAGE_STRENGTH_MAX,
  ));
  return [...points.map(([existing, current]) => [existing, current]), [place, value]]
    .sort((a, b) => a[0] - b[0]);
}

export function removeStagePoint(points, index) {
  if (index <= 0 || points.length <= 1) return points.map(([start, value]) => [start, value]);
  return points.filter((_, position) => position !== index).map(([start, value]) => [start, value]);
}

export function setStagePreset(points, presetName, baselineStrength = 1) {
  const preset = STAGE_PRESETS.find((item) => item.name === presetName);
  if (!preset) return points.map(([start, value]) => [start, value]);
  return preset.points(round4(numberOr(baselineStrength, 1)));
}

export function stagePresetOf(points) {
  const same = (a, b) => a.length === b.length
    && a.every((point, index) => Math.abs(point[0] - b[index][0]) < 1e-4
      && Math.abs(point[1] - b[index][1]) < 1e-4);
  for (const preset of STAGE_PRESETS) {
    if (preset.name === "flat") {
      if (points.length && points.every(([, value]) => Math.abs(value - points[0][1]) < 1e-4)
          && points.length >= 2) return preset.name;
      continue;
    }
    if (same(points, preset.points(1))) return preset.name;
  }
  return "custom";
}
