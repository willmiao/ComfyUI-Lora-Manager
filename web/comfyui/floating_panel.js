import { t } from "./i18n.js";
import { isAppMode } from "./ui_mode.js";

const DEFAULT_RECT = { width: 860, height: 560 };

function finite(value, fallback) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function readRect(storageKey, fallback) {
  if (!storageKey) return { ...fallback };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    return saved && typeof saved === "object" ? { ...fallback, ...saved } : { ...fallback };
  } catch {
    return { ...fallback };
  }
}

function startPointerDrag(handle, event, onMove, onEnd) {
  if (event.button !== 0) return false;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", finish);
    handle.removeEventListener("pointercancel", finish);
    handle.removeEventListener("lostpointercapture", finish);
    try { handle.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    onEnd?.();
  };
  const move = (moveEvent) => {
    if (!(moveEvent.buttons & 1)) {
      finish();
      return;
    }
    onMove(moveEvent);
  };
  try { handle.setPointerCapture(event.pointerId); } catch { /* older frontend */ }
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("pointercancel", finish);
  handle.addEventListener("lostpointercapture", finish);
  event.preventDefault();
  return true;
}

export function createFloatingPanel({
  title,
  context = "",
  className = "",
  storageKey = "",
  width = DEFAULT_RECT.width,
  height = DEFAULT_RECT.height,
  minWidth = 480,
  minHeight = 300,
  onClose,
  onDragStart,
} = {}) {
  const previousFocus = document.activeElement;
  const element = document.createElement("section");
  element.className = `lm-popover lm-floating-panel ${className}`.trim();
  element.setAttribute("role", "dialog");
  element.setAttribute("aria-modal", "false");
  element.setAttribute("aria-label", title || "LoRA Manager");

  const header = document.createElement("header");
  header.className = "lm-floating-panel__header";
  const heading = document.createElement("div");
  heading.className = "lm-floating-panel__heading";
  const titleElement = document.createElement("strong");
  titleElement.textContent = title || "LoRA Manager";
  const contextElement = document.createElement("span");
  contextElement.className = "lm-floating-panel__context";
  contextElement.textContent = context;
  heading.append(titleElement, contextElement);

  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "lm-floating-panel__close";
  closeButton.setAttribute("aria-label", t("floatingPanel.close", "Close"));
  closeButton.title = t("floatingPanel.closeTitle", "Close (Esc)");
  closeButton.textContent = "×";
  header.append(heading, closeButton);

  const body = document.createElement("div");
  body.className = "lm-floating-panel__body";
  const footer = document.createElement("footer");
  footer.className = "lm-floating-panel__footer";
  const resizeGrip = document.createElement("div");
  resizeGrip.className = "lm-floating-panel__resize";
  resizeGrip.title = t("floatingPanel.dragToResize", "Drag to resize");
  element.append(header, body, footer, resizeGrip);
  // App mode hides the graph canvas container, so a panel parented inside it
  // would never paint even though its computed position is valid. Mount on
  // <body> there; z-index 998 still keeps it below ComfyUI's chrome (999).
  const canvasLayer = isAppMode() ? null : document.getElementById("graph-canvas")?.parentElement;
  (canvasLayer || document.body).appendChild(element);

  let rect = readRect(storageKey, {
    width,
    height,
    left: Math.max(16, (window.innerWidth - width) / 2),
    top: Math.max(64, (window.innerHeight - height) / 2),
  });
  let closed = false;
  let scale = 1;
  let preferredWidth = finite(rect.width, width);
  let preferredHeight = finite(rect.height, height);
  element.style.transformOrigin = "top left";

  const clampToViewport = () => {
    const availableWidth = Math.max(1, (window.innerWidth - 24) / scale);
    const availableHeight = Math.max(1, (window.innerHeight - 24) / scale);
    rect.width = Math.max(Math.min(minWidth, availableWidth), Math.min(preferredWidth, availableWidth));
    rect.height = Math.max(Math.min(minHeight, availableHeight), Math.min(preferredHeight, availableHeight));
    rect.left = Math.max(12, Math.min(finite(rect.left, 12), window.innerWidth - rect.width * scale - 12));
    rect.top = Math.max(48, Math.min(finite(rect.top, 48), window.innerHeight - rect.height * scale - 12));
    Object.assign(element.style, {
      left: `${Math.round(rect.left)}px`,
      top: `${Math.round(rect.top)}px`,
      width: `${Math.round(rect.width)}px`,
      height: `${Math.round(rect.height)}px`,
    });
  };

  const saveRect = () => {
    if (!storageKey) return;
    try { localStorage.setItem(storageKey, JSON.stringify(rect)); } catch { /* cosmetic only */ }
  };

  header.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button, input, select, textarea, a")) return;
    const offsetX = event.clientX - rect.left;
    const offsetY = event.clientY - rect.top;
    if (!startPointerDrag(header, event, (moveEvent) => {
      rect.left = moveEvent.clientX - offsetX;
      rect.top = moveEvent.clientY - offsetY;
      clampToViewport();
    }, saveRect)) return;
    onDragStart?.();
  });

  resizeGrip.addEventListener("pointerdown", (event) => {
    const offsetX = event.clientX - (rect.left + rect.width * scale);
    const offsetY = event.clientY - (rect.top + rect.height * scale);
    startPointerDrag(resizeGrip, event, (moveEvent) => {
      preferredWidth = (moveEvent.clientX - offsetX - rect.left) / scale;
      preferredHeight = (moveEvent.clientY - offsetY - rect.top) / scale;
      clampToViewport();
    }, saveRect);
    event.stopPropagation();
  });

  element.addEventListener("pointerdown", (event) => event.stopPropagation());
  element.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  });
  closeButton.addEventListener("click", () => close());

  const onViewportResize = () => clampToViewport();
  window.addEventListener("resize", onViewportResize);

  function close() {
    if (closed) return;
    closed = true;
    window.removeEventListener("resize", onViewportResize);
    element.remove();
    onClose?.();
    if (previousFocus?.isConnected && typeof previousFocus.focus === "function") {
      previousFocus.focus({ preventScroll: true });
    }
  }

  clampToViewport();
  return {
    element,
    header,
    body,
    footer,
    titleElement,
    contextElement,
    closeButton,
    close,
    clampToViewport,
    setContext(value) { contextElement.textContent = value || ""; },
    setPosition(left, top) {
      rect.left = left;
      rect.top = top;
      clampToViewport();
    },
    setScale(value) {
      const next = Number(value);
      scale = Number.isFinite(next) && next > 0 ? next : 1;
      element.style.transform = `scale(${scale})`;
      clampToViewport();
    },
    getScale() { return scale; },
    getRect() { return { ...rect }; },
    getVisualRect() {
      return { ...rect, width: rect.width * scale, height: rect.height * scale };
    },
    isOpen: () => !closed,
  };
}
