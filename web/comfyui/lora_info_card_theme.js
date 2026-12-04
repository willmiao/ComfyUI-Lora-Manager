/**
 * Node-tinted palette for the floating LoRA info card.
 *
 * The card is a DOM panel, so it used to sit on the ComfyUI palette while the
 * node it belongs to could be painted in the user's own colours (right-click →
 * Colors). This module derives the card's surface tokens from the node:
 *
 *   node.color   → card header (--lm-panel-header-bg), the strong cue
 *   node.bgcolor → a wash of it over the card body surface (--lm-surface), so
 *                  the body is tinted towards the node without carrying the
 *                  full colour over a ~600px panel
 *
 * Only an explicitly coloured node tints the card. A node left on the palette
 * default keeps the ComfyUI-themed card, so nothing changes for users who never
 * colour their nodes.
 *
 * Text and the raised/hover steps are re-derived from the tinted surface with
 * the same contrast rules the theme uses (see lm_theme.css), so a pale node
 * colour cannot produce unreadable text. ComfyUI's `rendering*` getters are
 * preferred when the frontend provides them: they return the colour the node is
 * actually painted with, which light themes shift (NODE_LIGHTNESS). The stored
 * colours remain the fallback, and a bypassed node keeps them, so the card
 * never picks up the bypass magenta.
 */

const BYPASS_MODE = 4;

// How much of the node background reaches the card body. The full colour over
// a ~600px panel reads as a second node, so the body only carries a wash of it;
// the header keeps the node's own colour as the strong cue.
const BODY_TINT = 0.1;

// Steps are fractions of the distance towards white/black, the direction the
// theme uses for "raised" and "hover" steps relative to the base surface.
const SURFACE_LIFT = 0.07;
const HOVER_LIFT = 0.13;

const MIN_TEXT_CONTRAST = 4.5;
// Muted text stays visible on every surface it lands on (the card body and the
// raised header/footer/chips), so it is faded only as far as that allows.
const MIN_MUTED_CONTRAST = 5;
const INK = { r: 17, g: 17, b: 17 };
const PAPER = { r: 245, g: 245, b: 245 };
const DEFAULT_FOREGROUND = { r: 221, g: 221, b: 221 };
// `.lm-popover`'s surface fallback; only used when the element has no resolved
// background (an unstyled element, which does not happen in ComfyUI).
const DEFAULT_SURFACE = { r: 26, g: 26, b: 26 };

/** Inline custom properties this module owns on the card element. */
const THEME_PROPERTIES = [
  "--lm-surface",
  "--lm-surface-raised",
  "--lm-surface-hover",
  "--lm-fg",
  "--lm-fg-muted",
  "--lm-panel-header-bg",
  "--lm-panel-header-fg",
  "--lm-panel-header-fg-muted",
];

const HEX_PATTERN = /^#([0-9a-f]{3,8})$/i;
const FUNCTIONAL_PATTERN = /^(rgba?|hsla?)\(([^)]*)\)$/i;

function parseHex(digits) {
  if (![3, 4, 6, 8].includes(digits.length)) return null;
  const pairs = digits.length <= 4
    ? digits.split("").map((digit) => `${digit}${digit}`)
    : digits.match(/../g);
  const [r, g, b, alpha] = pairs.map((pair) => parseInt(pair, 16));
  if (![r, g, b].every(Number.isFinite)) return null;
  return { r, g, b, a: alpha === undefined ? 1 : alpha / 255 };
}

function parseHue(token) {
  const value = parseFloat(token);
  return Number.isFinite(value) ? ((value % 360) + 360) % 360 : null;
}

function parseRatio(token) {
  const value = parseFloat(token);
  if (!Number.isFinite(value)) return null;
  return token.trim().endsWith("%") ? value / 100 : value;
}

function hslToRgb(hue, saturation, lightness) {
  const h = hue / 360;
  const s = Math.min(1, Math.max(0, saturation));
  const l = Math.min(1, Math.max(0, lightness));
  if (s === 0) {
    const value = Math.round(l * 255);
    return { r: value, g: value, b: value };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    let offset = t;
    if (offset < 0) offset += 1;
    if (offset > 1) offset -= 1;
    if (offset < 1 / 6) return p + (q - p) * 6 * offset;
    if (offset < 1 / 2) return q;
    if (offset < 2 / 3) return p + (q - p) * (2 / 3 - offset) * 6;
    return p;
  };
  return {
    r: Math.round(channel(h + 1 / 3) * 255),
    g: Math.round(channel(h) * 255),
    b: Math.round(channel(h - 1 / 3) * 255),
  };
}

/**
 * Parse the colour strings that reach the card: hex (with optional alpha),
 * `rgb()`/`rgba()` from resolved theme tokens, and the `hsla()` that ComfyUI's
 * `adjustColor` returns for `renderingColor`/`renderingBgColor`.
 * Returns `{r, g, b, a}` or null when the value is not a colour.
 */
export function parseCssColor(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim().toLowerCase();
  if (!raw) return null;

  const hex = HEX_PATTERN.exec(raw);
  if (hex) return parseHex(hex[1]);

  const functional = FUNCTIONAL_PATTERN.exec(raw);
  if (!functional) return null;
  const [, name, body] = functional;
  const parts = body.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;

  const alpha = parts.length > 3 ? parseRatio(parts[3]) : 1;

  if (name.startsWith("rgb")) {
    const channels = parts.slice(0, 3).map((part) => {
      const numeric = parseFloat(part);
      if (!Number.isFinite(numeric)) return null;
      return part.endsWith("%") ? (numeric / 100) * 255 : numeric;
    });
    if (channels.some((channel) => channel === null)) return null;
    const [r, g, b] = channels.map((channel) => Math.min(255, Math.max(0, Math.round(channel))));
    return { r, g, b, a: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1 };
  }

  const hue = parseHue(parts[0]);
  const saturation = parseRatio(parts[1]);
  const lightness = parseRatio(parts[2]);
  if (hue === null || saturation === null || lightness === null) return null;
  return {
    ...hslToRgb(hue, saturation, lightness),
    a: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1,
  };
}

function relativeLuminance({ r, g, b }) {
  const channel = (value) => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a, b) {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  const [high, low] = first > second ? [first, second] : [second, first];
  return (high + 0.05) / (low + 0.05);
}

function toHex({ r, g, b }) {
  const pair = (value) => Math.min(255, Math.max(0, Math.round(value))).toString(16).padStart(2, "0");
  return `#${pair(r)}${pair(g)}${pair(b)}`;
}

/** Mixes `amount` of `towards` into `color` (0 keeps `color`, 1 returns `towards`). */
function mix(color, towards, amount) {
  const blend = (from, to) => from + (to - from) * amount;
  return {
    r: blend(color.r, towards.r),
    g: blend(color.g, towards.g),
    b: blend(color.b, towards.b),
  };
}

/** A surface step that moves away from the surface, as raised/hover do in the theme. */
function shiftSurface(color, amount) {
  const target = relativeLuminance(color) > 0.5 ? { r: 0, g: 0, b: 0 } : PAPER;
  return mix(color, target, amount);
}

/**
 * The readable text colour for a surface: the theme's own foreground while it
 * has enough contrast, otherwise whichever of ink/paper wins on the surface.
 */
function readableOn(surface, preferred) {
  if (contrastRatio(preferred, surface) >= MIN_TEXT_CONTRAST) return preferred;
  const ink = contrastRatio(INK, surface);
  const paper = contrastRatio(PAPER, surface);
  return ink >= paper ? INK : PAPER;
}

/** A parsed colour, or null when it is missing/transparent. */
function opaque(color) {
  return color && color.a > 0 ? color : null;
}

/**
 * A de-emphasised text colour: the readable foreground faded towards the
 * surface as far as `MIN_MUTED_CONTRAST` still allows on every surface it is
 * used against (the raised chips/footer step can be lighter or darker than the
 * body, so both are checked).
 */
function mutedOn(surface, foreground, otherSurfaces = []) {
  const target = MIN_MUTED_CONTRAST;
  if (contrastRatio(foreground, surface) < target) return foreground;
  let best = foreground;
  for (let step = 1; step <= 20; step += 1) {
    const candidate = mix(foreground, surface, step / 20);
    if (contrastRatio(candidate, surface) < target) break;
    if (otherSurfaces.some((other) => contrastRatio(candidate, other) < target)) break;
    best = candidate;
  }
  return best;
}

function renderedColor(node, getter, fallback) {
  if (Number(node.mode) === BYPASS_MODE) return fallback;
  const rendered = node[getter];
  return typeof rendered === "string" && rendered.trim() ? rendered : fallback;
}

/**
 * The node's own colours, or null when it still uses the palette default.
 * `rendering*` values are the ones the canvas paints with; the stored colours
 * are used when the frontend does not expose them.
 */
function readNodeColors(node) {
  if (!node || typeof node !== "object") return null;
  const bgcolor = typeof node.bgcolor === "string" ? node.bgcolor.trim() : "";
  const color = typeof node.color === "string" ? node.color.trim() : "";
  if (!bgcolor && !color) return null;
  return {
    bgcolor: bgcolor ? renderedColor(node, "renderingBgColor", bgcolor) : "",
    color: color ? renderedColor(node, "renderingColor", color) : "",
  };
}

/**
 * A stable key for change detection: the card only re-derives its palette when
 * the node colours (or its bypass state, which changes the painted colour)
 * change, not on every animation frame.
 */
export function nodeInfoCardThemeKey(node) {
  const colors = readNodeColors(node);
  if (!colors) return "";
  return `${colors.color}|${colors.bgcolor}`;
}

/**
 * Builds the inline custom properties for a node, or null when the node has no
 * explicit colours. `foreground` and `surface` are the card's current text and
 * background colours, read from the theme before any override is applied.
 * `tint` overrides how much of the node background reaches the body (0 = header
 * only, 1 = the node colour exactly) and exists for tests and previews.
 */
export function buildNodeInfoCardTheme(node, { foreground, surface, tint = BODY_TINT } = {}) {
  const colors = readNodeColors(node);
  if (!colors) return null;

  const themeForeground = opaque(parseCssColor(foreground)) || DEFAULT_FOREGROUND;
  const themeSurface = opaque(parseCssColor(surface)) || DEFAULT_SURFACE;
  const body = parseCssColor(colors.bgcolor);
  const title = parseCssColor(colors.color);
  if (!body && !title) return null;

  const overrides = {};
  let bodyForeground = themeForeground;

  if (body) {
    // A wash of the node colour over the card's own surface: the panel keeps
    // the theme's weight, and only reads as tinted.
    const washed = mix(themeSurface, body, Math.min(1, Math.max(0, tint)));
    overrides["--lm-surface"] = toHex(washed);
    overrides["--lm-surface-raised"] = toHex(shiftSurface(washed, SURFACE_LIFT));
    overrides["--lm-surface-hover"] = toHex(shiftSurface(washed, HOVER_LIFT));
    bodyForeground = readableOn(washed, themeForeground);
    // The theme's text colours normally survive the wash untouched; they are
    // replaced only when the tinted surface would make them unreadable.
    if (toHex(bodyForeground) !== toHex(themeForeground)) {
      overrides["--lm-fg"] = toHex(bodyForeground);
      overrides["--lm-fg-muted"] = toHex(mutedOn(washed, bodyForeground));
    }
  }

  const header = title || body;
  const headerForeground = readableOn(header, bodyForeground);
  overrides["--lm-panel-header-bg"] = toHex(header);
  overrides["--lm-panel-header-fg"] = toHex(headerForeground);
  overrides["--lm-panel-header-fg-muted"] = toHex(mutedOn(header, headerForeground));
  return overrides;
}

/** Removes every override, restoring the ComfyUI-themed card. */
export function clearNodeInfoCardTheme(element) {
  if (!element?.style) return;
  for (const property of THEME_PROPERTIES) element.style.removeProperty(property);
}

/**
 * Points the card's surface tokens at the node's colours. Returns the applied
 * overrides (null when the card follows the theme again).
 */
export function applyNodeInfoCardTheme(element, node) {
  if (!element?.style) return null;
  // Read the theme colours only after the previous override is gone, so a
  // recoloured node is derived from the palette, not from the old tint.
  clearNodeInfoCardTheme(element);
  const computed = typeof getComputedStyle === "function" ? getComputedStyle(element) : null;
  const theme = buildNodeInfoCardTheme(node, {
    foreground: computed?.color || "",
    surface: computed?.backgroundColor || "",
  });
  if (!theme) return null;
  for (const [property, value] of Object.entries(theme)) {
    element.style.setProperty(property, value);
  }
  return theme;
}
