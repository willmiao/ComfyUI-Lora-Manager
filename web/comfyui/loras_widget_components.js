import { COMMAND_IDS, getCommandShortcutLabel } from "./shortcuts.js";
import { t } from "./i18n.js";

// Function to create toggle element
export function createToggle(active, onChange, {
  mixed = false,
  disabled = false,
  label = t("widget.toggleLora", "Toggle LoRA"),
  focusable = false,
} = {}) {
  const toggle = document.createElement("div");
  toggle.className = "lm-lora-toggle";
  toggle.setAttribute("role", "checkbox");
  toggle.setAttribute("aria-label", label);
  toggle.setAttribute("aria-disabled", String(disabled));
  toggle.tabIndex = focusable && !disabled ? 0 : -1;

  updateToggleStyle(toggle, active, mixed);
  toggle.classList.toggle("lm-lora-toggle--disabled", disabled);

  const activate = (e) => {
    e.stopPropagation();
    if (!disabled) {
      onChange(!active);
    }
  };

  toggle.addEventListener("click", activate);
  if (focusable) {
    toggle.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate(e);
      }
    });
  }

  return toggle;
}

// Helper function to update toggle style
export function updateToggleStyle(toggleEl, active, mixed = false) {
  toggleEl.classList.toggle("lm-lora-toggle--active", active);
  toggleEl.classList.toggle("lm-lora-toggle--mixed", mixed);
  toggleEl.setAttribute("aria-checked", mixed ? "mixed" : String(active));
}

export function createStrengthDragHandle() {
  const handle = document.createElement("button");
  handle.className = "lm-lora-strength-drag-handle";
  handle.type = "button";
  handle.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 8 4 4-4 4"/><path d="m6 8-4 4 4 4"/><path d="M2 12h20"/></svg>`;
  handle.title = t("widget.dragToScaleAll", "Drag to scale all strengths");
  handle.setAttribute("aria-label", t("widget.dragToScaleAll", "Drag to scale all strengths"));
  return handle;
}

/**
 * Header overflow button: opens the widget menu (add, sweep, row controls).
 *
 * Three dots rather than a gear: the menu mixes actions with settings, so the
 * standard "more" affordance says what it does without implying a settings
 * dialog. The button is always present; it is the way back to every control
 * the menu can hide.
 */
export function createWidgetMenuButton(onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "lm-lora-widget-menu-button";
  button.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>`;
  button.title = t("widget.menu", "LoRA widget menu");
  button.setAttribute("aria-label", t("widget.menu", "LoRA widget menu"));
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick(button);
  });
  return button;
}

export function createAddLoraButton(onClick) {
  const button = document.createElement("button");
  button.className = "lm-lora-add-button";
  button.type = "button";
  button.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>`;
  // Resolve the hint lazily: the binding can be remapped while the graph stays
  // open, so refresh it when the pointer reaches the button.
  const updateShortcutHint = () => {
    const shortcut = getCommandShortcutLabel(COMMAND_IDS.quickLoraPicker);
    const suffix = shortcut ? ` (${shortcut})` : "";
    button.title = t("widget.addLoraQuickPicker", "Add LoRA · Quick Picker{shortcut}", { shortcut: suffix });
    button.setAttribute("aria-label", t("widget.addLoraWithQuickPicker", "Add LoRA with Quick Picker{shortcut}", { shortcut: suffix }));
  };
  updateShortcutHint();
  button.addEventListener("pointerenter", updateShortcutHint);
  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return button;
}

/**
 * Row button that drops this LoRA from the node's list. Opt-in (hidden by
 * default): removal already has the row context menu, Delete/Backspace and the
 * sweep action, so the button is a shortcut for people who want one, not a
 * destructive target everyone gets.
 */
export function createRemoveLoraButton(onClick, { label = t("widget.removeLora", "Remove LoRA from this node") } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "lm-lora-remove-button";
  button.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
  button.title = label;
  button.setAttribute("aria-label", label);
  // The row's pointer handler starts a strength drag anywhere it is not told
  // to skip; keep the press on the button from moving any value.
  button.addEventListener("pointerdown", (e) => e.stopPropagation());
  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return button;
}

// Create arrow button for strength adjustment.
// A real <button> so it carries an accessible name and the same control
// semantics as the info and curve buttons. tabIndex is -1 on purpose: the
// widget's Tab path jumps between strength inputs, so putting the arrows in
// the tab order would leave the right arrow unreachable.
export function createArrowButton(direction, onClick, { title, ariaLabel } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.tabIndex = -1;
  button.className = `lm-lora-arrow lm-lora-arrow-${direction}`;
  button.innerHTML = direction === "left"
    ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`
    : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`;

  const label = title || (direction === "left" ? t("widget.decreaseStrength", "Decrease strength") : t("widget.increaseStrength", "Increase strength"));
  button.title = label;
  button.setAttribute("aria-label", ariaLabel || label);

  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });

  return button;
}

// Function to create drag handle
export function createDragHandle() {
  const handle = document.createElement("div");
  handle.className = "lm-lora-drag-handle";
  handle.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/></svg>`;
  handle.title = t("widget.dragToReorder", "Drag to reorder LoRA");
  return handle;
}

// Function to create drop indicator
export function createDropIndicator() {
  const indicator = document.createElement("div");
  indicator.className = "lm-lora-drop-indicator";
  return indicator;
}

// Function to update entry selection state
export function updateEntrySelection(entryEl, isSelected) {
  entryEl.dataset.selected = isSelected ? "true" : "false";
  if (!isSelected) {
    entryEl.style.removeProperty("background-color");
    entryEl.style.removeProperty("border");
    entryEl.style.removeProperty("box-shadow");
  }
}

const CHECK_ICON = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>`;

// Function to create menu item
export function createMenuItem(text, icon, onClick, { disabled = false, role = "" } = {}) {
  const menuItem = document.createElement("div");
  menuItem.className = "lm-lora-menu-item";
  menuItem.setAttribute("role", role || "menuitem");

  const iconEl = document.createElement("div");
  iconEl.className = "lm-lora-menu-item-icon";
  iconEl.innerHTML = icon;

  const textEl = document.createElement("span");
  textEl.textContent = text;

  menuItem.appendChild(iconEl);
  menuItem.appendChild(textEl);

  if (disabled) {
    // Keep the item in place so the menu does not reflow when the action
    // becomes available (the sweep count changes as rows are toggled).
    menuItem.classList.add("is-disabled");
    menuItem.setAttribute("aria-disabled", "true");
  } else if (onClick) {
    menuItem.addEventListener("click", onClick);
  }

  return menuItem;
}

/**
 * Menu item with a check mark that reports its own toggle to the caller.
 * The menu stays open: these are view settings, and users usually flip more
 * than one.
 */
export function createCheckableMenuItem(text, checked, onToggle) {
  const item = createMenuItem(text, CHECK_ICON, (event) => {
    event.preventDefault();
    event.stopPropagation();
    const next = !item.classList.contains("is-checked");
    updateCheckableMenuItem(item, next);
    onToggle?.(next);
  }, { role: "menuitemcheckbox" });
  item.classList.add("lm-lora-menu-toggle");
  updateCheckableMenuItem(item, checked);
  return item;
}

export function updateCheckableMenuItem(item, checked) {
  item.classList.toggle("is-checked", checked);
  item.setAttribute("aria-checked", String(checked));
}

// Function to create expand/collapse button
export function createExpandButton(isExpanded, onClick) {
  const button = document.createElement("button");
  button.className = "lm-lora-expand-button";
  button.type = "button";
  button.tabIndex = -1;

  // Set icon based on expanded state
  updateExpandButtonState(button, isExpanded);

  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick(!isExpanded);
  });

  return button;
}

// Helper function to update expand button state
export function updateExpandButtonState(button, isExpanded) {
  if (isExpanded) {
    button.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`;
    button.title = t("widget.collapseClipControls", "Collapse clip controls");
  } else {
    button.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`;
    button.title = t("widget.expandClipControls", "Expand clip controls");
  }
}

// Function to create lock button
export function createLockButton(isLocked, onChange) {
  const button = document.createElement("button");
  button.className = "lm-lora-lock-button";
  button.type = "button";
  button.tabIndex = -1;

  // Set icon based on locked state
  updateLockButtonState(button, isLocked);

  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onChange(!isLocked);
  });

  return button;
}

// Helper function to update lock button state
export function updateLockButtonState(button, isLocked) {
  if (isLocked) {
    button.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`;
    button.title = t("widget.unlockLora", "Unlock this LoRA (allow re-rolling)");
    button.classList.add("lm-lora-lock-button--locked");
  } else {
    button.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path></svg>`;
    button.title = t("widget.lockLora", "Lock this LoRA (prevent re-rolling)");
    button.classList.remove("lm-lora-lock-button--locked");
  }
}
