import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { forwardMiddleMouseToCanvas, forwardWheelToCanvas } from "./utils.js";
import { copyToClipboard } from "./loras_widget_utils.js";
import { ensureLmStyles } from "./lm_styles_loader.js";
import { getLocale, t } from "./i18n.js";
import { getUiScale } from "./ui_mode.js";

const MIN_HEIGHT = 150;
const GROUP_EDITOR_ID = "lm-trigger-group-editor";

function getTranslationTarget(text) {
  const locale = getLocale();
  if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text)) {
    return "en";
  }
  if (locale === "zh-TW") {
    return "zh-TW";
  }
  if (locale.startsWith("en")) {
    return "zh-CN";
  }
  return locale;
}

function collectTranslationTargets(tags) {
  const targets = [];
  (tags || []).forEach((tag, index) => {
    if (isGroupTag(tag)) {
      tag.items.forEach((item, itemIndex) => {
        const itemText = typeof item?.text === "string" ? item.text.trim() : "";
        if (itemText) {
          targets.push({ kind: "item", index, itemIndex, text: itemText });
        }
      });
      return;
    }
    const text = typeof tag?.text === "string" ? tag.text.trim() : "";
    if (text) {
      targets.push({ kind: "tag", index, text });
    }
  });
  return targets;
}

function applyTranslations(tags, targets, translations) {
  const nextTags = tags.map(cloneTagData);
  targets.forEach((target, targetIndex) => {
    const translation = translations[targetIndex];
    if (typeof translation !== "string" || !translation.trim()) {
      return;
    }
    const value = target.kind === "item"
      ? nextTags[target.index]?.items?.[target.itemIndex]
      : nextTags[target.index];
    if (value) {
      value.translation = translation.trim();
    }
  });
  return nextTags;
}

function clearTranslations(tags) {
  return (tags || []).map((tag) => {
    const nextTag = cloneTagData(tag);
    delete nextTag.translation;
    if (Array.isArray(nextTag.items)) {
      nextTag.items = nextTag.items.map((item) => {
        const nextItem = { ...item };
        delete nextItem.translation;
        return nextItem;
      });
    }
    return nextTag;
  });
}

function showTranslationError(error) {
  app?.extensionManager?.toast?.add?.({
    severity: "error",
    summary: t("tagsWidget.translationFailed", "Translation failed"),
    detail: String(error?.message || error),
    life: 6000,
  });
}

function isGroupTag(tagData) {
  return Array.isArray(tagData?.items);
}

function cloneTagData(tagData) {
  if (!isGroupTag(tagData)) {
    return { ...tagData };
  }

  return {
    ...tagData,
    items: tagData.items.map((item) => ({ ...item })),
  };
}

function getGroupState(tagData) {
  const items = Array.isArray(tagData?.items) ? tagData.items : [];
  const hasChildren = items.length > 0;
  const activeChildren = items.filter((item) => item.active).length;
  const highlightedChildren = items.some((item) => item.highlighted);

  return {
    hasChildren,
    activeChildren,
    totalChildren: items.length,
    hasInactiveChildren: hasChildren && activeChildren < items.length,
    highlighted: Boolean(tagData?.highlighted) || highlightedChildren,
  };
}

function splitTopLevelCommas(text) {
  if (typeof text !== "string" || !text.trim()) {
    return [];
  }

  const parts = [];
  let current = "";
  let depth = 0;

  for (const char of text) {
    if (char === "(") {
      depth += 1;
      current += char;
      continue;
    }
    if (char === ")") {
      depth = Math.max(0, depth - 1);
      current += char;
      continue;
    }
    if (char === "," && depth === 0) {
      const trimmed = current.trim();
      if (trimmed) {
        parts.push(trimmed);
      }
      current = "";
      continue;
    }
    current += char;
  }

  const trimmed = current.trim();
  if (trimmed) {
    parts.push(trimmed);
  }

  return parts;
}

function createStrengthBadge() {
  const badge = document.createElement("span");
  badge.className = "comfy-tag-strength";
  Object.assign(badge.style, {
    fontSize: "11px",
    fontWeight: "600",
    padding: "1px 6px",
    borderRadius: "999px",
    letterSpacing: "0.2px",
    lineHeight: "normal",
    minWidth: "34px",
    textAlign: "center",
    pointerEvents: "none",
    opacity: "0",
    visibility: "hidden",
    transition: "opacity 0.2s ease",
  });
  return badge;
}

function formatStrengthValue(value) {
  if (value === undefined || value === null) {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return null;
  }
  return num.toFixed(2);
}

function updateStrengthDisplay(tagEl, strength, baseText, showStrengthInfo) {
  if (!showStrengthInfo) {
    tagEl.title = baseText;
    return;
  }
  const badge = tagEl.querySelector(".comfy-tag-strength");
  if (!badge) {
    tagEl.title = baseText;
    return;
  }
  const displayValue = strength === undefined || strength === null ? 1 : strength;
  const formatted = formatStrengthValue(displayValue);
  if (formatted !== null) {
    badge.textContent = formatted;
    badge.style.opacity = "1";
    badge.style.visibility = "visible";
    tagEl.title = `${baseText} (${formatted})`;
  } else {
    badge.textContent = "";
    badge.style.opacity = "0";
    badge.style.visibility = "hidden";
    tagEl.title = baseText;
  }
}

function ensureGroupEditorState(widget) {
  if (!widget._groupEditorState) {
    widget._groupEditorState = {
      openIndex: null,
      anchorEl: null,
      panelEl: null,
      closeHandlersAttached: false,
      outsideClickHandler: null,
      keydownHandler: null,
      trackingFrame: null,
      lastUiScale: null,
      lastAnchorRect: null,
    };
  }
  return widget._groupEditorState;
}

function getCanvasUiScale() {
  // App mode re-hosts the tags widget into the fixed App panel, where the
  // canvas zoom no longer applies to its size.
  return getUiScale();
}

function roundScaled(value, scale) {
  return Math.round(value * scale * 100) / 100;
}

function getEditorMetrics(scale) {
  return {
    panelMinWidth: roundScaled(220, scale),
    panelMaxWidth: roundScaled(360, scale),
    panelMaxHeight: roundScaled(240, scale),
    panelPadding: roundScaled(10, scale),
    panelRadius: roundScaled(10, scale),
    panelGap: roundScaled(8, scale),
    headerGap: roundScaled(2, scale),
    titleFontSize: roundScaled(12, scale),
    subtitleFontSize: roundScaled(11, scale),
    itemsGap: roundScaled(6, scale),
    childTagFontSize: roundScaled(13, scale),
    childTagPaddingY: roundScaled(3, scale),
    childTagPaddingX: roundScaled(10, scale),
    childTagMinHeight: roundScaled(22, scale),
    childTagMaxWidth: roundScaled(200, scale),
    childTagRadius: roundScaled(6, scale),
  };
}

function getRectSnapshot(element) {
  if (!element || !document.body.contains(element)) {
    return null;
  }

  const rect = element.getBoundingClientRect();
  return {
    left: Math.round(rect.left * 100) / 100,
    top: Math.round(rect.top * 100) / 100,
    width: Math.round(rect.width * 100) / 100,
    height: Math.round(rect.height * 100) / 100,
  };
}

function closeGroupEditor(widget) {
  const state = ensureGroupEditorState(widget);
  state.openIndex = null;
  state.anchorEl = null;
  state.lastUiScale = null;
  state.lastAnchorRect = null;
  if (state.panelEl) {
    state.panelEl.remove();
    state.panelEl = null;
  }
  if (state.trackingFrame) {
    cancelAnimationFrame(state.trackingFrame);
    state.trackingFrame = null;
  }
  if (state.closeHandlersAttached) {
    document.removeEventListener("mousedown", state.outsideClickHandler, true);
    document.removeEventListener("keydown", state.keydownHandler, true);
    state.closeHandlersAttached = false;
  }
}

function attachGroupEditorCloseHandlers(widget) {
  const state = ensureGroupEditorState(widget);
  if (state.closeHandlersAttached) {
    return;
  }

  state.outsideClickHandler = (event) => {
    const panel = state.panelEl;
    const anchor = state.anchorEl;
    if (panel?.contains(event.target) || anchor?.contains(event.target)) {
      return;
    }
    closeGroupEditor(widget);
  };

  state.keydownHandler = (event) => {
    if (event.key === "Escape") {
      closeGroupEditor(widget);
    }
  };

  document.addEventListener("mousedown", state.outsideClickHandler, true);
  document.addEventListener("keydown", state.keydownHandler, true);
  state.closeHandlersAttached = true;
}

function updateWidgetValue(widget, updater) {
  const nextValue = updater((widget.value || []).map(cloneTagData));
  widget.value = nextValue;
}

function createTagElement({
  text,
  translation,
  active,
  highlighted,
  group = false,
  mixed = false,
  styleScale = 1,
  textMaxWidth = null,
}) {
  const tagEl = document.createElement("div");
  tagEl.className = "comfy-tag";
  const hasTranslation = typeof translation === "string" && translation.trim();

  const baseStyles = {
    padding: `${roundScaled(group ? 5 : 3, styleScale)}px ${roundScaled(group ? 8 : 10, styleScale)}px`,
    borderRadius: `${roundScaled(6, styleScale)}px`,
    overflow: "hidden",
    whiteSpace: hasTranslation ? "normal" : "nowrap",
    fontSize: `${roundScaled(group ? 12 : 13, styleScale)}px`,
    cursor: "pointer",
    transition: "all 0.2s ease",
    display: "inline-flex",
    flexDirection: hasTranslation ? "column" : "row",
    alignItems: hasTranslation ? "stretch" : "center",
    gap: `${roundScaled(6, styleScale)}px`,
    margin: "1px",
    userSelect: "none",
    WebkitUserSelect: "none",
    MozUserSelect: "none",
    msUserSelect: "none",
    minHeight: `${roundScaled(group ? 26 : 22, styleScale)}px`,
    boxSizing: "border-box",
    width: "fit-content",
    maxWidth: `${roundScaled(group ? (hasTranslation ? 360 : 260) : (hasTranslation ? 280 : 200), styleScale)}px`,
    lineHeight: `${roundScaled(16, styleScale)}px`,
    verticalAlign: "middle",
    textAlign: hasTranslation ? "left" : "center",
  };

  Object.assign(tagEl.style, baseStyles);

  // Colour, border and elevation come from `.comfy-tag[data-*]` rules in
  // lm_styles.css so the chips follow the active ComfyUI theme.
  tagEl.onmouseenter = () => {
    tagEl.style.transform = "translateY(-1px)";
  };

  tagEl.onmouseleave = () => {
    tagEl.style.transform = "translateY(0)";
  };

  tagEl.dataset.active = active ? "true" : "false";
  tagEl.dataset.highlighted = highlighted ? "true" : "false";
  tagEl.dataset.mixed = mixed ? "true" : "false";
  tagEl.dataset.group = group ? "true" : "false";

  const sourceEl = document.createElement("span");
  sourceEl.className = "comfy-tag-source";
  Object.assign(sourceEl.style, {
    display: "inline-flex",
    alignItems: "center",
    gap: `${roundScaled(6, styleScale)}px`,
    width: hasTranslation ? "100%" : "auto",
    minWidth: "0",
    maxWidth: "100%",
  });
  tagEl.__lmSourceElement = sourceEl;
  tagEl.appendChild(sourceEl);

  if (text) {
    const textSpan = document.createElement("span");
    textSpan.className = "comfy-tag-text";
    textSpan.textContent = text;
    Object.assign(textSpan.style, {
      display: "inline-block",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      minWidth: "0",
      flexGrow: "1",
      maxWidth: textMaxWidth !== null
        ? `${roundScaled(textMaxWidth, styleScale)}px`
        : group
          ? `${roundScaled(170, styleScale)}px`
          : "inherit",
    });
    sourceEl.appendChild(textSpan);
  }

  if (hasTranslation) {
    const translationEl = document.createElement("span");
    translationEl.className = "comfy-tag-translation";
    translationEl.textContent = translation.trim();
    Object.assign(translationEl.style, {
      display: "block",
      width: "100%",
      paddingTop: `${roundScaled(4, styleScale)}px`,
      borderTop: "1px dashed color-mix(in srgb, currentColor 32%, transparent)",
      fontStyle: "normal",
      fontSize: `${roundScaled(group ? 11 : 12, styleScale)}px`,
      lineHeight: `${roundScaled(15, styleScale)}px`,
      whiteSpace: "normal",
      overflowWrap: "anywhere",
    });
    tagEl.appendChild(translationEl);
  }

  return tagEl;
}

function positionGroupEditor(widget) {
  const state = ensureGroupEditorState(widget);
  if (!state.panelEl || !state.anchorEl || !document.body.contains(state.anchorEl)) {
    closeGroupEditor(widget);
    return;
  }

  const anchorRect = state.anchorEl.getBoundingClientRect();
  const panel = state.panelEl;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const panelRect = panel.getBoundingClientRect();

  let left = anchorRect.left;
  let top = anchorRect.bottom + roundScaled(8, getCanvasUiScale());

  if (left + panelRect.width > viewportWidth - 8) {
    left = Math.max(8, viewportWidth - panelRect.width - 8);
  }

  if (top + panelRect.height > viewportHeight - 8) {
    top = Math.max(8, anchorRect.top - panelRect.height - 8);
  }

  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  state.lastAnchorRect = getRectSnapshot(state.anchorEl);
}

function startGroupEditorTracking(widget) {
  const state = ensureGroupEditorState(widget);
  if (state.trackingFrame) {
    return;
  }

  const tick = () => {
    state.trackingFrame = null;

    if (state.openIndex === null || !state.anchorEl || !state.panelEl) {
      return;
    }

    const nextScale = getCanvasUiScale();
    const nextRect = getRectSnapshot(state.anchorEl);
    if (!nextRect) {
      closeGroupEditor(widget);
      return;
    }

    const scaleChanged = state.lastUiScale === null || Math.abs(nextScale - state.lastUiScale) > 0.001;
    const rectChanged =
      !state.lastAnchorRect ||
      nextRect.left !== state.lastAnchorRect.left ||
      nextRect.top !== state.lastAnchorRect.top ||
      nextRect.width !== state.lastAnchorRect.width ||
      nextRect.height !== state.lastAnchorRect.height;

    if (scaleChanged) {
      const currentTag = (widget.value || [])[state.openIndex];
      if (!currentTag || !isGroupTag(currentTag)) {
        closeGroupEditor(widget);
        return;
      }
      renderGroupEditor(widget, currentTag, state.openIndex);
    } else if (rectChanged) {
      positionGroupEditor(widget);
    }

    if (state.openIndex !== null && state.anchorEl && state.panelEl) {
      state.trackingFrame = requestAnimationFrame(tick);
    }
  };

  state.trackingFrame = requestAnimationFrame(tick);
}

function renderGroupEditor(widget, tagData, index) {
  const state = ensureGroupEditorState(widget);
  if (state.openIndex !== index || !state.anchorEl) {
    closeGroupEditor(widget);
    return;
  }

  // Preserve the scroll position across re-renders: toggling a child tag
  // rebuilds the whole panel, and a fresh panel would otherwise jump back
  // to the top.
  const previousScrollTop = state.panelEl ? state.panelEl.scrollTop : 0;
  const previousScrollLeft = state.panelEl ? state.panelEl.scrollLeft : 0;

  if (state.panelEl) {
    state.panelEl.remove();
  }

  const uiScale = getCanvasUiScale();
  const metrics = getEditorMetrics(uiScale);

  const panel = document.createElement("div");
  panel.id = GROUP_EDITOR_ID;
  panel.className = "lm-popover lm-trigger-group-editor";
  Object.assign(panel.style, {
    position: "fixed",
    zIndex: "10001",
    minWidth: `${metrics.panelMinWidth}px`,
    maxWidth: `${metrics.panelMaxWidth}px`,
    maxHeight: `${metrics.panelMaxHeight}px`,
    overflowY: "auto",
    padding: `${metrics.panelPadding}px`,
    borderRadius: `${metrics.panelRadius}px`,
    display: "flex",
    flexDirection: "column",
    gap: `${metrics.panelGap}px`,
  });

  const header = document.createElement("div");
  header.className = "lm-trigger-group-editor__header";
  Object.assign(header.style, {
    display: "flex",
    flexDirection: "column",
    gap: `${metrics.headerGap}px`,
    minWidth: "0",
  });

  const title = document.createElement("div");
  title.className = "lm-trigger-group-editor__title";
  title.textContent = tagData.text;
  Object.assign(title.style, {
    fontSize: `${metrics.titleFontSize}px`,
    fontWeight: "600",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  });

  const groupState = getGroupState(tagData);
  const subtitle = document.createElement("div");
  subtitle.className = "lm-trigger-group-editor__subtitle";
  subtitle.textContent = `${groupState.activeChildren}/${groupState.totalChildren} active`;
  Object.assign(subtitle.style, {
    fontSize: `${metrics.subtitleFontSize}px`,
  });
  header.appendChild(title);
  header.appendChild(subtitle);
  panel.appendChild(header);

  const itemsWrap = document.createElement("div");
  itemsWrap.className = "lm-trigger-group-editor__items";
  Object.assign(itemsWrap.style, {
    display: "flex",
    flexWrap: "wrap",
    gap: `${metrics.itemsGap}px`,
  });

  tagData.items.forEach((item, itemIndex) => {
    const childEl = createTagElement({
      text: item.text,
      translation: item.translation,
      active: item.active,
      highlighted: item.highlighted,
      group: false,
      mixed: false,
      styleScale: uiScale,
      textMaxWidth: metrics.childTagMaxWidth,
    });
    childEl.title = item.text;
    childEl.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      updateWidgetValue(widget, (updatedTags) => {
        updatedTags[index].items[itemIndex].active = !updatedTags[index].items[itemIndex].active;
        return updatedTags;
      });
    });
    itemsWrap.appendChild(childEl);
  });

  if (!tagData.items.length) {
    const emptyHint = document.createElement("div");
    emptyHint.className = "lm-trigger-group-editor__empty";
    emptyHint.textContent = t("tagsWidget.noTags", "No tags in this group");
    Object.assign(emptyHint.style, {
      fontSize: `${metrics.titleFontSize}px`,
      opacity: "0.7",
      fontStyle: "italic",
    });
    itemsWrap.appendChild(emptyHint);
  }

  panel.appendChild(itemsWrap);
  document.body.appendChild(panel);

  state.panelEl = panel;
  state.lastUiScale = uiScale;
  state.lastAnchorRect = getRectSnapshot(state.anchorEl);
  attachGroupEditorCloseHandlers(widget);
  positionGroupEditor(widget);
  panel.scrollTop = previousScrollTop;
  panel.scrollLeft = previousScrollLeft;
  startGroupEditorTracking(widget);
}

function openGroupEditor(widget, index, anchorEl) {
  const state = ensureGroupEditorState(widget);
  state.openIndex = index;
  state.anchorEl = anchorEl;
}

function toggleGroupEditor(widget, index, anchorEl) {
  const state = ensureGroupEditorState(widget);
  if (state.openIndex === index && state.panelEl) {
    closeGroupEditor(widget);
    return;
  }
  openGroupEditor(widget, index, anchorEl);
}

function showTagContextMenu(event, tagData, index, widget, anchorEl) {
  event.preventDefault();
  event.stopPropagation();

  closeGroupEditor(widget);

  const existingMenu = document.querySelector('.lm-lora-context-menu');
  if (existingMenu) {
    existingMenu.remove();
  }

  const menu = document.createElement('div');
  menu.className = 'lm-popover lm-lora-context-menu';
  menu.style.left = `${event.clientX}px`;
  menu.style.top = `${event.clientY}px`;

  const copyOption = document.createElement('div');
  copyOption.className = 'lm-lora-menu-item';
  copyOption.innerHTML = `<span class="lm-lora-menu-item-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg></span>`;
  copyOption.appendChild(document.createTextNode(t("tagsWidget.copy", "Copy")));
  copyOption.addEventListener('click', () => {
    menu.remove();
    document.removeEventListener('click', closeMenu);
    copyToClipboard(tagData.text, t("tagsWidget.copied", "Copied to clipboard"));
  });
  menu.appendChild(copyOption);

  if (isGroupTag(tagData) && Array.isArray(tagData.items) && tagData.items.length > 1) {
    const editOption = document.createElement('div');
    editOption.className = 'lm-lora-menu-item';
    editOption.innerHTML = `<span class="lm-lora-menu-item-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></span>`;
    editOption.appendChild(document.createTextNode(t("tagsWidget.editGroup", "Edit Group")));
    editOption.addEventListener('click', () => {
      menu.remove();
      document.removeEventListener('click', closeMenu);
      toggleGroupEditor(widget, index, anchorEl);
      renderGroupEditor(widget, tagData, index);
    });
    menu.appendChild(editOption);
  }

  document.body.appendChild(menu);

  const closeMenu = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', closeMenu);
    }
  };
  setTimeout(() => document.addEventListener('click', closeMenu), 0);
}

// Singleton window capture-phase wheel hook: focuses the tags container when a
// wheel event occurs inside it, so that ComfyUI's wheelCapturedByFocusedElement
// recognises this zone and does NOT forward the event to canvas (which would
// trigger zoom and stopPropagation, preventing the strength-adjustment handler).
/** @type {boolean} */
let tagWheelCaptureHookInstalled = false;
function installTagWheelCaptureHook() {
  if (tagWheelCaptureHookInstalled) return;
  tagWheelCaptureHookInstalled = true;

  window.addEventListener(
    "wheel",
    (event) => {
      // Only handle vertical mouse wheel (not pinch-zoom or horizontal swipe)
      if (event.ctrlKey || event.metaKey) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;

      const target = /** @type {Element} */ (event.target);
      if (!target?.closest) return;
      const targetContainer = target.closest(
        '.comfy-tags-container[data-capture-wheel="true"]'
      );
      if (!targetContainer) return;

      targetContainer.focus({ preventScroll: true });
    },
    { capture: true, passive: true }
  );
}

/**
 * @param {object} node
 * @param {string} name
 * @param {object} opts
 * @param {Function|null} callback
 * @param {number} wheelSensitivity
 * @param {{allowStrengthAdjustment?: boolean, hostBridge?: null|{read: () => unknown, write: (next: unknown) => void}}} options
 *   `hostBridge` is set when this widget edits a promoted subgraph input: the
 *   value then lives in the frontend's store for that input instead of this
 *   node's own widget state.
 */
export function addTagsWidget(node, name, opts, callback, wheelSensitivity = 0.02, options = {}) {
  const hostBridge = options?.hostBridge ?? null;
  const container = document.createElement("div");
  container.className = "lm-widget-root comfy-tags-container";
  const viewport = document.createElement("div");
  viewport.className = "lm-trigger-tags-viewport";

  const { allowStrengthAdjustment = true } = options;

  forwardMiddleMouseToCanvas(container);

  // Vue render mode: ComfyUI's TransformPane uses a capture-phase wheel handler
  // (TransformPane @wheel.capture) that checks wheelCapturedByFocusedElement.
  // For that check to return true (preventing canvas zoom and allowing our
  // strength-adjustment wheel handler to fire), the container needs both
  // data-capture-wheel AND document.activeElement inside it.
  // We make the container focusable and auto-focus it on wheel events via a
  // window capture-phase hook.
  container.dataset.captureWheel = "true";
  container.tabIndex = -1;

  // Blur on mouseleave to avoid lingering focus side effects.
  container.addEventListener("mouseleave", () => {
    if (document.activeElement === container) {
      container.blur();
    }
  });

  // Singleton window capture-phase wheel handler: focuses our container when
  // a wheel event occurs inside it, so that wheelCapturedByFocusedElement
  // recognises this zone and does NOT forward the event to canvas (which would
  // trigger zoom and stopPropagation, preventing our strength handler).
  installTagWheelCaptureHook();

  Object.assign(container.style, {
    position: "relative",
    display: "block",
    padding: "0",
    width: "100%",
    height: "100%",
    boxSizing: "border-box",
    overflow: "hidden",
    outline: "none",
  });

  Object.assign(viewport.style, {
    display: "flex",
    flexWrap: "wrap",
    gap: "6px",
    padding: "6px 6px 38px",
    borderRadius: "6px",
    width: "100%",
    height: "100%",
    boxSizing: "border-box",
    overflow: "auto",
    alignItems: "flex-start",
    alignContent: "flex-start",
    outline: "none",
  });
  container.appendChild(viewport);
  forwardWheelToCanvas(viewport);

  // Set a fixed minimum height so the node has a reasonable starting size.
  // Adding or removing tags does NOT change the node size — the container
  // scrolls when content exceeds the allocated space.
  ensureLmStyles();
  container.style.setProperty("--comfy-widget-min-height", `${MIN_HEIGHT}px`);

  if (typeof LiteGraph !== "undefined" && LiteGraph.vueNodesMode) {
    container.classList.add("lm-vue-node");
  }

  let translationsVisible = false;
  const translationButton = document.createElement("button");
  translationButton.type = "button";
  translationButton.className = "lm-trigger-translate-button";
  translationButton.textContent = "译";
  translationButton.title = t("tagsWidget.translate", "Translate trigger words");
  translationButton.setAttribute("aria-label", translationButton.title);
  translationButton.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  translationButton.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();

    if (translationsVisible) {
      translationsVisible = false;
      translationButton.classList.remove("is-active");
      widget.value = clearTranslations(widget.value);
      return;
    }

    const targets = collectTranslationTargets(widget.value);
    const text = targets.map((target) => target.text).join(", ");
    if (!targets.length || translationButton.disabled) {
      return;
    }

    translationButton.disabled = true;
    translationButton.classList.add("is-loading");
    translationButton.textContent = "…";
    try {
      const response = await api.fetchApi("/lm/translate-trigger-words", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          texts: targets.map((target) => target.text),
          target_language: getTranslationTarget(text),
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || `HTTP ${response.status}`);
      }
      if (!Array.isArray(data.translations) || data.translations.length !== targets.length) {
        throw new Error("Translation response did not match the trigger words");
      }
      widget.value = applyTranslations(widget.value, targets, data.translations);
      translationsVisible = true;
      translationButton.classList.add("is-active");
    } catch (error) {
      showTranslationError(error);
    } finally {
      translationButton.disabled = false;
      translationButton.classList.remove("is-loading");
      translationButton.textContent = "译";
    }
  });
  container.appendChild(translationButton);

  // A promoted host reads the value the frontend stores for the subgraph input
  // instead of the node definition's default.
  const initialTagsData = hostBridge
    ? hostBridge.read?.() ?? []
    : opts?.defaultVal || [];

  function renderSimpleTag(tagData, index, widget, showStrengthInfo) {
    const { text, translation, active, highlighted, strength } = tagData;
    const tagEl = createTagElement({
      text,
      translation,
      active,
      highlighted,
      group: false,
      mixed: false,
    });

    const strengthBadge = showStrengthInfo ? createStrengthBadge() : null;
    if (strengthBadge) {
      tagEl.__lmSourceElement.appendChild(strengthBadge);
    }
    updateStrengthDisplay(tagEl, strength, text, showStrengthInfo);

    tagEl.addEventListener("click", (e) => {
      e.stopPropagation();
      updateWidgetValue(widget, (updatedTags) => {
        updatedTags[index].active = !updatedTags[index].active;
        return updatedTags;
      });
    });

    tagEl.addEventListener("contextmenu", (e) => {
      showTagContextMenu(e, tagData, index, widget, tagEl);
    });

    if (showStrengthInfo) {
      tagEl.addEventListener("wheel", (e) => {
        e.preventDefault();
        e.stopPropagation();

        updateWidgetValue(widget, (updatedTags) => {
          let currentStrength = updatedTags[index].strength;
          if (currentStrength === undefined || currentStrength === null) {
            currentStrength = 1.0;
          }

          currentStrength += e.deltaY < 0 ? wheelSensitivity : -wheelSensitivity;
          updatedTags[index].strength = Math.max(0, currentStrength);
          return updatedTags;
        });
      });
    }

    return tagEl;
  }

  function renderGroupTag(tagData, index, widget, showStrengthInfo) {
    const groupState = getGroupState(tagData);
    const groupChip = createTagElement({
      text: tagData.text,
      active: tagData.active,
      highlighted: groupState.highlighted,
      group: true,
      mixed: groupState.hasInactiveChildren,
    });
    Object.assign(groupChip.style, {
      maxWidth: "280px",
      paddingRight: "6px",
    });

    const textEl = groupChip.querySelector(".comfy-tag-text");
    if (textEl) {
      textEl.style.maxWidth = "140px";
    }

    if (tagData.items.length > 1) {
      const countBadge = document.createElement("span");
      countBadge.className = "lm-trigger-count-badge";
      countBadge.textContent = `${groupState.activeChildren}/${groupState.totalChildren}`;
      Object.assign(countBadge.style, {
        fontSize: "11px",
        padding: "1px 6px",
        borderRadius: "999px",
        flexShrink: "0",
        boxSizing: "border-box",
        minWidth: "42px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        lineHeight: "1",
        fontVariantNumeric: "tabular-nums",
      });
      if (groupState.hasInactiveChildren) {
        countBadge.classList.add("lm-trigger-count-badge--edited");
      }
      groupChip.__lmSourceElement.appendChild(countBadge);
    }

    if (showStrengthInfo) {
      const strengthBadge = createStrengthBadge();
      groupChip.__lmSourceElement.appendChild(strengthBadge);
      updateStrengthDisplay(groupChip, tagData.strength, tagData.text, showStrengthInfo);
    } else {
      const activePreview = tagData.items
        .filter((item) => item.active)
        .map((item) => item.text)
        .join(", ");
      groupChip.title = activePreview ? `${tagData.text}\nActive: ${activePreview}` : tagData.text;
    }

    let editButton = null;

    if (tagData.items.length > 1) {
      editButton = document.createElement("button");
      editButton.type = "button";
      editButton.className = "lm-trigger-group-edit-button";
      editButton.textContent = "⋯";
      Object.assign(editButton.style, {
        border: "none",
        background: "transparent",
        color: "inherit",
        cursor: "pointer",
        fontSize: "14px",
        lineHeight: "1",
        padding: "0 2px",
        marginLeft: "2px",
        opacity: groupState.hasInactiveChildren ? "0.9" : "0.72",
        flexShrink: "0",
      });
      editButton.title = t("tagsWidget.editGroupTags", "Edit group tags");

      const openEditor = (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleGroupEditor(widget, index, groupChip);
        renderGroupEditor(widget, tagData, index);
      };

      editButton.addEventListener("click", openEditor);
      groupChip.__lmSourceElement.appendChild(editButton);
    }

    groupChip.addEventListener("contextmenu", (e) => {
      showTagContextMenu(e, tagData, index, widget, groupChip);
    });

    groupChip.addEventListener("click", (e) => {
      e.stopPropagation();
      if (editButton && e.target === editButton) {
        return;
      }
      updateWidgetValue(widget, (updatedTags) => {
        updatedTags[index].active = !updatedTags[index].active;
        return updatedTags;
      });
    });

    if (showStrengthInfo) {
      groupChip.addEventListener("wheel", (e) => {
        if (editButton && e.target === editButton) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();

        updateWidgetValue(widget, (updatedTags) => {
          let currentStrength = updatedTags[index].strength;
          if (currentStrength === undefined || currentStrength === null) {
            currentStrength = 1.0;
          }

          currentStrength += e.deltaY < 0 ? wheelSensitivity : -wheelSensitivity;
          updatedTags[index].strength = Math.max(0, currentStrength);
          return updatedTags;
        });
      });
    }

    return groupChip;
  }

  const renderTags = (tagsData, widget) => {
    while (viewport.firstChild) {
      viewport.removeChild(viewport.firstChild);
    }

    const existingMenu = document.querySelector('.lm-lora-context-menu');
    if (existingMenu) {
      existingMenu.remove();
    }

    const normalizedTags = Array.isArray(tagsData) ? tagsData : [];
    const showStrengthInfo = widget.allowStrengthAdjustment ?? allowStrengthAdjustment;
    const groupAnchors = new Map();
    const hasTranslations = normalizedTags.some(
      (tag) => (
        (!isGroupTag(tag) && tag?.translation) ||
        tag?.items?.some((item) => item?.translation)
      )
    );
    if (!hasTranslations) {
      translationsVisible = false;
      translationButton.classList.remove("is-active");
    }
    translationButton.disabled = normalizedTags.length === 0;

    if (normalizedTags.length === 0) {
      closeGroupEditor(widget);
      const emptyMessage = document.createElement("div");
      emptyMessage.className = "lm-tags-empty";
      emptyMessage.textContent = t("tagsWidget.noTriggerWords", "No trigger words detected");
      viewport.appendChild(emptyMessage);
      return;
    }

    normalizedTags.forEach((tagData, index) => {
      const tagEl = isGroupTag(tagData)
        ? renderGroupTag(tagData, index, widget, showStrengthInfo)
        : renderSimpleTag(tagData, index, widget, showStrengthInfo);
      viewport.appendChild(tagEl);
      if (isGroupTag(tagData)) {
        groupAnchors.set(index, tagEl);
      }
    });

    const state = ensureGroupEditorState(widget);
    if (state.openIndex !== null) {
      const activeGroup = normalizedTags[state.openIndex];
      const anchorEl = groupAnchors.get(state.openIndex);
      if (!activeGroup || !anchorEl || !isGroupTag(activeGroup)) {
        closeGroupEditor(widget);
      } else {
        state.anchorEl = anchorEl;
        renderGroupEditor(widget, activeGroup, state.openIndex);
      }
    } else if (state.panelEl) {
      closeGroupEditor(widget);
    }
  };

  let widgetValue = initialTagsData;

  const widget = node.addDOMWidget(name, "custom", container, {
    getValue: function() {
      return widgetValue;
    },
    setValue: function(v) {
      widgetValue = Array.isArray(v) ? v : [];
      // A promoted host owns no state of its own: every edit goes back to the
      // value the frontend stored for the subgraph input.
      hostBridge?.write?.(widgetValue);
      renderTags(widgetValue, widget);
    },
    getMinHeight: () => MIN_HEIGHT,
    hideOnZoom: true,
    selectOn: ["click", "focus"],
    // Keep this DOM widget out of the right-side Properties Panel: the panel
    // falls back to WidgetLegacy for unknown widget types and writes
    // widget.width, which squashes the canvas overlay (frontend #11574).
    hideInPanel: true,
  });

  widget.value = initialTagsData;
  widget.callback = callback;
  widget.serializeValue = () => clearTranslations(widgetValue).map((tag) => {
    const { highlighted: _highlighted, ...serializableTag } = tag;
    if (Array.isArray(tag.items)) {
      return {
        ...serializableTag,
        items: tag.items.map(({ highlighted: _itemHighlighted, ...item }) => item),
      };
    }
    return serializableTag;
  });
  widget.splitTopLevelCommas = splitTopLevelCommas;
  widget.closeGroupEditor = () => closeGroupEditor(widget);

  return { minWidth: 300, minHeight: MIN_HEIGHT, widget };
}
