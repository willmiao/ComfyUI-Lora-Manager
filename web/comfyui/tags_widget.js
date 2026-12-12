import { app } from "../../scripts/app.js";
import { forwardMiddleMouseToCanvas, forwardWheelToCanvas } from "./utils.js";
import { copyToClipboard } from "./loras_widget_utils.js";
import { createMenuItem } from "./loras_widget_components.js";
import { ensureLmStyles } from "./lm_styles_loader.js";
import { t } from "./i18n.js";
import { getUiScale } from "./ui_mode.js";
import { createGlossController, glossErrorMessage, openGlossDetails } from "./trigger_gloss.js";

const MIN_HEIGHT = 150;
const GROUP_EDITOR_ID = "lm-trigger-group-editor";
const GLOSS_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>';
const GLOSS_LOADING_ICON = '<svg class="lm-trigger-gloss-spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" opacity="0.25"/><path d="M21 12a9 9 0 0 1-9 9"/></svg>';

function isGroupTag(tagData) {
  return Array.isArray(tagData?.items);
}

/**
 * The members of a real group, or null when the tag is a plain trigger word.
 * A group that holds a single word is the same thing as a plain tag, so it has
 * to render — and offer the same actions — as one. Deciding that from the same
 * predicate everywhere keeps the visuals and the menu from drifting apart.
 */
function groupMembers(tagData) {
  const items = Array.isArray(tagData?.items) ? tagData.items : [];
  return items.length > 1 ? items : null;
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

/**
 * Floating layers that belong to the tags widget itself (the tag menu and the
 * meaning card). They are mounted on `document.body`, so the group editor has
 * to recognise them explicitly: its own outside-click handler would otherwise
 * treat them as "outside" and tear the panel — and the anchor they act on —
 * down before the click is delivered.
 */
const TAG_OVERLAY_ATTR = "data-lm-tag-overlay";

function markTagOverlay(element) {
  element.setAttribute(TAG_OVERLAY_ATTR, "true");
  return element;
}

function isTagOverlayTarget(target) {
  return Boolean(target?.closest?.(`[${TAG_OVERLAY_ATTR}]`));
}

function hasOpenTagOverlay() {
  return Boolean(document.querySelector(`[${TAG_OVERLAY_ATTR}]`));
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
    // Menus and meaning cards opened from this editor are its own layers.
    // Dismissing the editor on their mousedown would detach the anchor before
    // the menu item's click lands, which is how the meaning card lost its
    // position and opened at the top-left corner.
    if (isTagOverlayTarget(event.target)) {
      return;
    }
    closeGroupEditor(widget);
  };

  state.keydownHandler = (event) => {
    if (event.key !== "Escape") {
      return;
    }
    // Escape belongs to the topmost layer: the menu, then the meaning card,
    // then this panel.
    if (hasOpenTagOverlay()) {
      return;
    }
    closeGroupEditor(widget);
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
  active,
  highlighted,
  gloss = null,
  group = false,
  mixed = false,
  styleScale = 1,
  textMaxWidth = null,
}) {
  const tagEl = document.createElement("div");
  tagEl.className = "comfy-tag";
  const hasGloss = Boolean(gloss);

  const baseStyles = {
    padding: `${roundScaled(group ? 5 : 3, styleScale)}px ${roundScaled(group ? 8 : 10, styleScale)}px`,
    borderRadius: `${roundScaled(6, styleScale)}px`,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: hasGloss ? "normal" : "nowrap",
    fontSize: `${roundScaled(group ? 12 : 13, styleScale)}px`,
    cursor: "pointer",
    transition: "all 0.2s ease",
    display: "inline-flex",
    flexDirection: hasGloss ? "column" : "row",
    alignItems: hasGloss ? "stretch" : "center",
    gap: `${roundScaled(6, styleScale)}px`,
    margin: "1px",
    userSelect: "none",
    WebkitUserSelect: "none",
    MozUserSelect: "none",
    msUserSelect: "none",
    minHeight: `${roundScaled(group ? 26 : 22, styleScale)}px`,
    boxSizing: "border-box",
    width: "fit-content",
    maxWidth: `${roundScaled(group ? 260 : 200, styleScale)}px`,
    lineHeight: `${roundScaled(16, styleScale)}px`,
    verticalAlign: "middle",
    textAlign: hasGloss ? "left" : "center",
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

  const mainEl = document.createElement("span");
  mainEl.className = "comfy-tag-main";
  Object.assign(mainEl.style, {
    display: "inline-flex",
    alignItems: "center",
    gap: `${roundScaled(6, styleScale)}px`,
    minWidth: "0",
    maxWidth: "100%",
  });
  tagEl.__lmMainElement = mainEl;
  tagEl.appendChild(mainEl);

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
    mainEl.appendChild(textSpan);
  }

  if (hasGloss) {
    const glossEl = document.createElement("span");
    glossEl.className = `comfy-tag-gloss is-${gloss.status}`;
    glossEl.textContent = gloss.status === "translated"
      ? gloss.text
      : gloss.status === "pending"
        ? "…"
        : "—";
    if (["unchanged", "unavailable", "error"].includes(gloss.status)) {
      const description = gloss.status === "unchanged"
        ? t("tagsWidget.glossSameText", "Same as the original trigger word")
        : gloss.status === "error"
          ? glossErrorMessage(gloss.reason, gloss.source)
          : t("tagsWidget.glossShortUnavailable", "No meaning available");
      glossEl.title = description;
      glossEl.setAttribute("aria-label", description);
    }
    tagEl.appendChild(glossEl);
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
      if (!groupMembers(currentTag)) {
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

function glossViewFor(widget, text) {
  return widget._gloss?.resultFor(text) || null;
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

  // A right click on the panel's own background must not leak the browser
  // menu; the chips inside handle their own context menu.
  panel.addEventListener("contextmenu", (event) => event.preventDefault());

  const header = document.createElement("div");
  header.className = "lm-trigger-group-editor__header";
  Object.assign(header.style, {
    display: "flex",
    alignItems: "flex-start",
    gap: `${roundScaled(6, uiScale)}px`,
    minWidth: "0",
  });

  const heading = document.createElement("div");
  Object.assign(heading.style, {
    display: "flex",
    flexDirection: "column",
    gap: `${metrics.headerGap}px`,
    minWidth: "0",
    flex: "1",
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
  subtitle.textContent = t(
    "tagsWidget.groupActiveCount",
    "{active}/{total} active",
    { active: groupState.activeChildren, total: groupState.totalChildren },
  );
  Object.assign(subtitle.style, {
    fontSize: `${metrics.subtitleFontSize}px`,
  });

  // An explicit way out, next to the outside click and Escape every popover
  // already supports.
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "lm-trigger-group-editor__close";
  closeButton.textContent = "×";
  closeButton.setAttribute("aria-label", t("tagsWidget.glossClose", "Close"));
  closeButton.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  closeButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeGroupEditor(widget);
  });

  heading.append(title, subtitle);
  header.append(heading, closeButton);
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
      active: item.active,
      highlighted: item.highlighted,
      gloss: glossViewFor(widget, item.text),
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
    childEl.addEventListener("contextmenu", (event) => {
      showTagContextMenu(event, item, index, widget, childEl);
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

const MENU_COPY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
const MENU_GLOSS_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 5h16v12H4z"></path><path d="M8 9h8M8 13h5"></path></svg>';
const MENU_EDIT_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>';
const MENU_VIEWPORT_MARGIN = 8;

/**
 * One context menu for every tag surface. A menu then differs only by the items
 * it lists — never by where it was opened from — so the order stays learnable:
 * the actions every tag shares first, surface-specific ones after a separator.
 */
function openTagContextMenu({ x, y, items }) {
  document.querySelector(".lm-lora-context-menu")?.remove();

  const menu = document.createElement("div");
  menu.className = "lm-popover lm-lora-context-menu";
  menu.setAttribute("role", "menu");
  menu.tabIndex = -1;
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  // Measured before it is shown so the viewport clamp cannot flash.
  menu.style.visibility = "hidden";
  markTagOverlay(menu);

  for (const entry of items) {
    if (entry === "separator") {
      menu.appendChild(document.createElement("hr"));
      continue;
    }
    menu.appendChild(createMenuItem(
      entry.label,
      entry.icon ?? "",
      () => {
        close();
        entry.onSelect?.();
      },
      { disabled: entry.disabled },
    ));
  }

  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  let left = x;
  let top = y;
  if (left + rect.width > window.innerWidth - MENU_VIEWPORT_MARGIN) {
    left = Math.max(MENU_VIEWPORT_MARGIN, window.innerWidth - rect.width - MENU_VIEWPORT_MARGIN);
  }
  if (top + rect.height > window.innerHeight - MENU_VIEWPORT_MARGIN) {
    top = Math.max(MENU_VIEWPORT_MARGIN, window.innerHeight - rect.height - MENU_VIEWPORT_MARGIN);
  }
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.visibility = "";
  menu.focus({ preventScroll: true });

  const onDocumentClick = (event) => {
    if (!menu.contains(event.target)) {
      close();
    }
  };

  // Escape belongs to the topmost layer: close this menu first, and leave the
  // group editor panel (and the chip it anchors to) for the next Escape.
  const onKeyDown = (event) => {
    if (event.key !== "Escape") {
      return;
    }
    event.stopPropagation();
    close();
  };

  let closed = false;

  function close() {
    if (closed) {
      return;
    }
    closed = true;
    menu.remove();
    document.removeEventListener("click", onDocumentClick);
    document.removeEventListener("keydown", onKeyDown, true);
  }

  setTimeout(() => {
    if (!closed) {
      document.addEventListener("click", onDocumentClick);
    }
  }, 0);
  document.addEventListener("keydown", onKeyDown, true);
}

/**
 * The text worth pasting: a group copies the members that are switched on (the
 * group switch mutes the chip, it does not make its words unusable), a plain
 * tag copies its own text.
 */
function effectiveTagText(tagData, members) {
  if (!members) {
    return tagData.text;
  }
  const enabled = members.filter((member) => member.active).map((member) => member.text);
  return enabled.length ? enabled.join(", ") : tagData.text;
}

function showTagContextMenu(event, tagData, index, widget, anchorEl) {
  event.preventDefault();
  event.stopPropagation();

  // Closing the group editor is only right when the tag being acted on lives
  // outside it; a child tag is part of the surface the menu opens on.
  const editorState = ensureGroupEditorState(widget);
  if (!editorState.panelEl?.contains(anchorEl)) {
    closeGroupEditor(widget);
  }

  const members = groupMembers(tagData);
  const point = { x: event.clientX, y: event.clientY };
  const items = [{
    label: t("tagsWidget.copy", "Copy"),
    icon: MENU_COPY_ICON,
    onSelect: () => copyToClipboard(
      effectiveTagText(tagData, members),
      t("tagsWidget.copied", "Copied to clipboard"),
    ),
  }];

  if (widget._gloss?.available) {
    items.push({
      label: t("tagsWidget.viewGloss", "View meaning"),
      icon: MENU_GLOSS_ICON,
      onSelect: () => {
        if (members) {
          openGlossDetails(anchorEl, members.map((member) => member.text), {
            point,
            title: tagData.text,
          });
          return;
        }
        openGlossDetails(anchorEl, tagData.text, { point });
      },
    });
  }

  if (members) {
    items.push("separator", {
      label: t("tagsWidget.editGroup", "Edit Group"),
      icon: MENU_EDIT_ICON,
      onSelect: () => {
        toggleGroupEditor(widget, index, anchorEl);
        renderGroupEditor(widget, tagData, index);
      },
    });
  }

  openTagContextMenu({ x: point.x, y: point.y, items });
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
  forwardWheelToCanvas(viewport);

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
    display: "flex",
    flexDirection: "column",
    padding: "0",
    width: "100%",
    height: "100%",
    boxSizing: "border-box",
    overflow: "hidden",
    outline: "none",
  });

  Object.assign(viewport.style, {
    display: "flex",
    flex: "1 1 auto",
    flexWrap: "wrap",
    gap: "6px",
    minHeight: "0",
    padding: "6px",
    borderRadius: "6px",
    width: "100%",
    boxSizing: "border-box",
    overflow: "auto",
    alignItems: "flex-start",
    alignContent: "flex-start",
    outline: "none",
  });
  container.appendChild(viewport);

  // Set a fixed minimum height so the node has a reasonable starting size.
  // Adding or removing tags does NOT change the node size — the container
  // scrolls when content exceeds the allocated space.
  ensureLmStyles();
  container.style.setProperty("--comfy-widget-min-height", `${MIN_HEIGHT}px`);

  if (typeof LiteGraph !== "undefined" && LiteGraph.vueNodesMode) {
    container.classList.add("lm-vue-node");
  }

  // A promoted host reads the value the frontend stores for the subgraph input
  // instead of the node definition's default.
  const initialTagsData = hostBridge
    ? hostBridge.read?.() ?? []
    : opts?.defaultVal || [];

  let glossController = null;
  const glossToolbar = document.createElement("div");
  glossToolbar.className = "lm-trigger-gloss-toolbar";
  const glossButton = document.createElement("button");
  glossButton.type = "button";
  glossButton.className = "lm-trigger-gloss-toggle";
  glossButton.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  glossButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    glossController?.toggle();
  });
  const glossStatus = document.createElement("span");
  glossStatus.className = "lm-sr-only";
  glossStatus.setAttribute("role", "status");
  glossStatus.setAttribute("aria-live", "polite");
  const glossError = document.createElement("span");
  glossError.className = "lm-trigger-gloss-error";
  glossError.hidden = true;
  const glossRetry = document.createElement("button");
  glossRetry.type = "button";
  glossRetry.className = "lm-trigger-gloss-retry";
  glossRetry.textContent = t("tagsWidget.retryGloss", "Resolve again");
  glossRetry.hidden = true;
  glossRetry.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  glossRetry.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    glossController?.retry();
  });
  glossToolbar.append(glossStatus, glossError, glossRetry, glossButton);
  container.appendChild(glossToolbar);

  function syncGlossControls(tagCount) {
    if (!glossController) return;
    const available = glossController.available;
    const visible = available && glossController.visible;
    const pending = visible && glossController.pending;
    const providerError = visible && !pending ? glossController.error : null;
    const errorMessage = providerError
      ? glossErrorMessage(providerError.reason, providerError.source)
      : "";
    const action = visible
      ? t("tagsWidget.hideGloss", "Hide meanings")
      : t("tagsWidget.showGloss", "Show meanings");
    glossToolbar.hidden = !available || tagCount === 0;
    glossButton.disabled = !available || tagCount === 0;
    glossButton.classList.toggle("is-active", visible);
    glossButton.classList.toggle("is-pending", pending);
    glossButton.setAttribute("aria-pressed", String(visible));
    glossButton.title = `${action} · ${glossController.target}`;
    glossButton.setAttribute("aria-label", glossButton.title);
    glossError.hidden = !errorMessage;
    glossError.textContent = errorMessage;
    glossError.title = errorMessage;
    glossRetry.hidden = !errorMessage;
    glossStatus.textContent = pending
      ? t("tagsWidget.glossLoading", "Resolving meaning…")
      : errorMessage;
    if (glossButton.dataset.pending !== String(pending)) {
      glossButton.innerHTML = pending ? GLOSS_LOADING_ICON : GLOSS_ICON;
      glossButton.dataset.pending = String(pending);
    }
  }

  function renderSimpleTag(tagData, index, widget, showStrengthInfo) {
    const { text, active, highlighted, strength } = tagData;
    const tagEl = createTagElement({
      text,
      active,
      highlighted,
      gloss: glossViewFor(widget, text),
      group: false,
      mixed: false,
    });

    const strengthBadge = showStrengthInfo ? createStrengthBadge() : null;
    if (strengthBadge) {
      tagEl.__lmMainElement.appendChild(strengthBadge);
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

  function groupGlossViewFor(widget, tagData) {
    if (!widget._gloss?.visible || !tagData.items.length) return null;

    const translated = [];
    let pending = 0;
    let unavailable = 0;
    let unchanged = 0;
    let providerError = null;
    for (const item of tagData.items) {
      const result = widget._gloss.resultFor(item.text);
      if (result?.status === "translated" && result.text.trim()) {
        translated.push(result.text.trim());
      } else if (result?.status === "pending") {
        pending += 1;
      } else if (result?.status === "unavailable") {
        unavailable += 1;
      } else if (result?.status === "unchanged") {
        unchanged += 1;
      } else if (result?.status === "error") {
        providerError ||= result;
      }
    }

    if (!translated.length) {
      if (pending) return { status: "pending", text: "" };
      if (providerError) return providerError;
      if (unavailable) return { status: "unavailable", text: "" };
      if (unchanged) return { status: "unchanged", text: "" };
      return null;
    }
    if (pending) translated.push("…");
    if (unavailable) {
      translated.push(t(
        "tagsWidget.glossUnavailableCount",
        "{count} without meanings",
        { count: unavailable },
      ));
    }
    const text = translated.join(" / ");
    return { status: "translated", text, fullText: text };
  }

  function renderGroupTag(tagData, index, widget, showStrengthInfo) {
    const groupState = getGroupState(tagData);
    const groupGloss = groupGlossViewFor(widget, tagData);
    const groupChip = createTagElement({
      text: tagData.text,
      active: tagData.active,
      highlighted: groupState.highlighted,
      gloss: groupGloss,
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

    // The count badge and the ⋯ button are what tell a group chip apart from a
    // plain tag, so every group gets both. This renderer only runs for tags
    // that really hold more than one word.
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
    groupChip.__lmMainElement.appendChild(countBadge);

    if (showStrengthInfo) {
      const strengthBadge = createStrengthBadge();
      groupChip.__lmMainElement.appendChild(strengthBadge);
      updateStrengthDisplay(groupChip, tagData.strength, tagData.text, showStrengthInfo);
    } else {
      const activePreview = tagData.items
        .filter((item) => item.active)
        .map((item) => item.text)
        .join(", ");
      groupChip.title = activePreview ? `${tagData.text}\nActive: ${activePreview}` : tagData.text;
    }
    if (groupGloss?.fullText) {
      groupChip.title = `${groupChip.title}\n${groupGloss.fullText}`;
    }

    const editButton = document.createElement("button");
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
    groupChip.__lmMainElement.appendChild(editButton);

    groupChip.addEventListener("contextmenu", (e) => {
      showTagContextMenu(e, tagData, index, widget, groupChip);
    });

    groupChip.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target === editButton) {
        return;
      }
      updateWidgetValue(widget, (updatedTags) => {
        updatedTags[index].active = !updatedTags[index].active;
        return updatedTags;
      });
    });

    if (showStrengthInfo) {
      groupChip.addEventListener("wheel", (e) => {
        if (e.target === editButton) {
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
    const glossTexts = [];
    for (const tag of normalizedTags) {
      const members = groupMembers(tag);
      if (members) {
        for (const item of members) glossTexts.push(item.text);
      } else {
        glossTexts.push(tag.text);
      }
    }
    glossController?.setTexts(glossTexts);
    syncGlossControls(normalizedTags.length);

    if (normalizedTags.length === 0) {
      closeGroupEditor(widget);
      const emptyMessage = document.createElement("div");
      emptyMessage.className = "lm-tags-empty";
      emptyMessage.textContent = t("tagsWidget.noTriggerWords", "No trigger words detected");
      viewport.appendChild(emptyMessage);
      return;
    }

    normalizedTags.forEach((tagData, index) => {
      const members = groupMembers(tagData);
      const tagEl = members
        ? renderGroupTag(tagData, index, widget, showStrengthInfo)
        : renderSimpleTag(tagData, index, widget, showStrengthInfo);
      viewport.appendChild(tagEl);
      if (members) {
        groupAnchors.set(index, tagEl);
      }
    });

    const state = ensureGroupEditorState(widget);
    if (state.openIndex !== null) {
      const activeGroup = normalizedTags[state.openIndex];
      const anchorEl = groupAnchors.get(state.openIndex);
      if (!activeGroup || !anchorEl || !groupMembers(activeGroup)) {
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

  glossController = createGlossController({
    onUpdate: () => renderTags(widgetValue, widget),
  });
  widget._gloss = glossController;
  const baseOnRemove = typeof widget.onRemove === "function" ? widget.onRemove.bind(widget) : null;
  widget.onRemove = () => {
    glossController.dispose();
    baseOnRemove?.();
  };

  widget.value = initialTagsData;
  widget.callback = callback;
  widget.serializeValue = () => widgetValue;
  widget.splitTopLevelCommas = splitTopLevelCommas;
  widget.closeGroupEditor = () => closeGroupEditor(widget);

  return { minWidth: 300, minHeight: MIN_HEIGHT, widget };
}
