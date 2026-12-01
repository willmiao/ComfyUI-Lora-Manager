// Point math for the strength curve editors. No DOM or ComfyUI imports, so it
// can be unit tested on its own. The monotone cubic matches py/utils/lora_curve.py.
// Adapted from ComfyUI-AusBoss (MIT License, Copyright (c) 2026 ausboss).

export const MAX_POINTS = 32;
export const MIN_GAP = 0.01;

export const PRESETS = Object.freeze([
  { name: "flat", title: "The same strength all the way", points: [[0, 1], [1, 1]] },
  { name: "fade out", title: "Full at the start, gone at the end", points: [[0, 1], [1, 0]] },
  { name: "fade in", title: "Off at the start, full at the end", points: [[0, 0], [1, 1]] },
  { name: "ease out", title: "Holds, fades out through the middle, then stays low", points: [[0, 1], [0.25, 0.92], [0.75, 0.08], [1, 0]] },
  { name: "ease in", title: "Stays low, comes in through the middle, then holds", points: [[0, 0], [0.25, 0.08], [0.75, 0.92], [1, 1]] },
]);

const clamp01 = (value) => Math.min(1, Math.max(0, value));

export function parsePoints(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try { data = raw.trim() ? JSON.parse(raw) : []; } catch { data = []; }
  }
  if (!Array.isArray(data)) data = [];
  const found = new Map();
  for (const entry of data.slice(0, MAX_POINTS)) {
    const pair = Array.isArray(entry) ? entry : [entry?.x, entry?.y];
    const x = Number(pair[0]);
    const y = Number(pair[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    found.set(clamp01(x), clamp01(y));
  }
  const points = [...found.entries()].sort((a, b) => a[0] - b[0]);
  if (!points.length) return [[0, 1], [1, 1]];
  if (points[0][0] > 0) points.unshift([0, points[0][1]]);
  if (points[points.length - 1][0] < 1) points.push([1, points[points.length - 1][1]]);
  return points;
}

const tidy = (value) => Math.round(value * 10000) / 10000;
export const pointsText = (points) => JSON.stringify(points.map(([x, y]) => [tidy(x), tidy(y)]));

function slopes(xs, ys) {
  const count = xs.length;
  const secants = [];
  for (let i = 0; i < count - 1; i++) secants.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const out = new Array(count).fill(0);
  out[0] = secants[0];
  out[count - 1] = secants[count - 2];
  for (let i = 1; i < count - 1; i++) {
    out[i] = secants[i - 1] * secants[i] <= 0 ? 0 : (secants[i - 1] + secants[i]) / 2;
  }
  secants.forEach((secant, i) => {
    if (secant === 0) { out[i] = 0; out[i + 1] = 0; return; }
    const a = out[i] / secant;
    const b = out[i + 1] / secant;
    const length = a * a + b * b;
    if (length > 9) {
      const scale = 3 / Math.sqrt(length);
      out[i] = scale * a * secant;
      out[i + 1] = scale * b * secant;
    }
  });
  return out;
}

export function curveValues(points, places) {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  if (points.length < 2) return places.map(() => ys[0] ?? 1);
  const tangents = slopes(xs, ys);
  return places.map((raw) => {
    const place = clamp01(Number(raw));
    let piece = 0;
    while (piece < xs.length - 2 && place > xs[piece + 1]) piece += 1;
    const width = xs[piece + 1] - xs[piece];
    const t = (place - xs[piece]) / width;
    const t2 = t * t;
    const t3 = t2 * t;
    const value = (2 * t3 - 3 * t2 + 1) * ys[piece]
      + (t3 - 2 * t2 + t) * width * tangents[piece]
      + (-2 * t3 + 3 * t2) * ys[piece + 1]
      + (t3 - t2) * width * tangents[piece + 1];
    return clamp01(value);
  });
}

export const curveAt = (points, place) => curveValues(points, [place])[0];

export function presetOf(points) {
  const same = (a, b) => a.length === b.length
    && a.every((point, i) => Math.abs(point[0] - b[i][0]) < 1e-4 && Math.abs(point[1] - b[i][1]) < 1e-4);
  return PRESETS.find((preset) => same(points, preset.points))?.name ?? "";
}

export function movePoint(points, index, x, y) {
  const next = points.map((point) => [...point]);
  const last = next.length - 1;
  if (index < 0 || index > last) return next;
  let place = clamp01(Number(x));
  if (index === 0) place = 0;
  else if (index === last) place = 1;
  else place = Math.min(next[index + 1][0] - MIN_GAP, Math.max(next[index - 1][0] + MIN_GAP, place));
  next[index] = [place, clamp01(Number(y))];
  return next;
}

export function addPoint(points, x, y) {
  if (points.length >= MAX_POINTS) return null;
  const place = clamp01(Number(x));
  if (points.some((point) => Math.abs(point[0] - place) < MIN_GAP)) return null;
  const next = [...points.map((point) => [...point]), [place, clamp01(Number(y))]].sort((a, b) => a[0] - b[0]);
  return { points: next, index: next.findIndex((point) => point[0] === place) };
}

export function removePoint(points, index) {
  if (index <= 0 || index >= points.length - 1) return points.map((point) => [...point]);
  return points.filter((_, i) => i !== index).map((point) => [...point]);
}

export const strengthOf = (value, low, high) => Number(low) + (Number(high) - Number(low)) * value;

export function fitStrengthRange(points) {
  const strengths = points.map((point) => point[1]);
  const low = Math.min(...strengths);
  const high = Math.max(...strengths);
  const span = high - low;
  return {
    points: points.map(([x, strength]) => [x, span === 0 ? 1 : (strength - low) / span]),
    low,
    high,
  };
}
