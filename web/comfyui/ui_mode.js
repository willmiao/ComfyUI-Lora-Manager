/*
 * ComfyUI App mode helpers.
 *
 * App mode keeps the workflow graph mounted but hides its container
 * (`#graph-canvas-container` gets an inline `display: none`) and re-hosts the
 * selected DOM widgets in the App panel on the right. Overlays that normally
 * position themselves from canvas geometry have to use viewport/anchor
 * geometry there instead, and canvas-zoom driven sizing must not shrink the
 * UI inside the panel.
 */

import { app } from "../../scripts/app.js";

const GRAPH_CONTAINER_ID = "graph-canvas-container";

/**
 * Whether the running ComfyUI instance is currently showing App mode.
 *
 * Detection is intentionally DOM based: the frontend hides the graph
 * container when App mode is active, including when it is hidden through CSS
 * rather than the inline style. In graph mode (and in non-ComfyUI test
 * environments without the container) this returns false so existing canvas
 * behaviour is preserved.
 */
export function isAppMode() {
  if (typeof document === "undefined") return false;
  const container =
    document.getElementById(GRAPH_CONTAINER_ID) ??
    document.querySelector(`.${GRAPH_CONTAINER_ID}`);
  if (!container || !container.isConnected) return false;
  if (container.style.display === "none") return true;
  return window.getComputedStyle(container).display === "none";
}

/**
 * Canvas zoom scale for geometry that is still rendered on the canvas.
 * In App mode the widgets are re-parented into the panel, so their rendered
 * size no longer follows the canvas transform: use 1.
 */
export function getCanvasScale(fallback = 1) {
  if (isAppMode()) return 1;
  const rawScale = Number(app?.canvas?.ds?.scale);
  return Number.isFinite(rawScale) && rawScale > 0 ? rawScale : fallback;
}

/**
 * UI scale used for popovers anchored to canvas widgets. Canvas mode keeps
 * the long-standing clamp so popovers stay legible at extreme zoom levels;
 * App mode always renders at 1.
 */
export function getUiScale(min = 0.85, max = 1.35) {
  if (isAppMode()) return 1;
  return Math.min(max, Math.max(min, getCanvasScale(1)));
}
