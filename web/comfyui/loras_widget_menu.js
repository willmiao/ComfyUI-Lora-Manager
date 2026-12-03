import {
  createCheckableMenuItem,
  createMenuItem,
  updateCheckableMenuItem,
} from "./loras_widget_components.js";
import { t } from "./i18n.js";
import {
  NODE_LORA_THUMBNAILS_SETTING_ID,
  getNodeLoraControlSettingId,
  getNodeLoraControlVisibility,
  getNodeLoraThumbnailsPreference,
  setLoraManagerSettingValue,
} from "./settings.js";

/**
 * The LoRA widget's overflow menu.
 *
 * The header keeps its primary actions visible (add, the strength drag handle)
 * and moves everything else here: the sweep, the row thumbnails switch and the
 * per-control visibility toggles. The same menu opens from the header's
 * right-click, so the actions have two entry points without a second menu.
 *
 * The toggles write the ComfyUI settings in settings.js — this module is a
 * shortcut, not a second store. The widget listens for those settings and
 * re-renders, so every open node updates immediately while the menu stays put.
 */

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 4;

const ADD_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;

// Lucide "broom" (ISC), the mark the header's sweep button used to carry:
// "clean up the list" rather than "delete the last row".
const SWEEP_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 10.5 22 2"/><path d="M14.734 13.841a2 2 0 0 0-.314-2.42L12.58 9.58a2 2 0 0 0-2.421-.314l-7.657 4.461A1 1 0 0 0 2.3 15.3l6.403 6.403a1 1 0 0 0 1.571-.204z"/><path d="m5 18 2-2"/><path d="m7.699 10.7 5.602 5.601"/></svg>`;

const ROW_CONTROL_ITEMS = [
  ["strengthSteppers", "widgetMenu.control.strengthSteppers", "Strength steppers"],
  ["curveButton", "widgetMenu.control.curveButton", "Strength curve button"],
  ["clipExpand", "widgetMenu.control.clipExpand", "CLIP expand button"],
  ["reorderHandle", "widgetMenu.control.reorderHandle", "Reorder handle"],
  ["removeButton", "widgetMenu.control.removeButton", "Remove button"],
];

let activeMenu = null;

const closeActiveMenu = () => {
  const current = activeMenu;
  if (!current) {
    return;
  }
  activeMenu = null;
  current.menu.remove();
  current.anchor?.setAttribute("aria-expanded", "false");
  document.removeEventListener("click", current.onDocumentClick);
  document.removeEventListener("keydown", current.onKeyDown);
};

export function closeLorasWidgetMenu() {
  closeActiveMenu();
}

/**
 * Write one visibility setting. The checkbox is reverted when the write is
 * refused (older frontend without the setting API) so the menu never claims a
 * state the widget will not render.
 */
const applySetting = async (item, settingId, next) => {
  try {
    const saved = await setLoraManagerSettingValue(settingId, next);
    if (saved === false) {
      updateCheckableMenuItem(item, !next);
    }
  } catch (error) {
    updateCheckableMenuItem(item, !next);
    console.warn("LoRA Manager: failed to save a widget control setting", error);
  }
};

const placeMenu = (menu, { x, y, anchor }) => {
  const rect = menu.getBoundingClientRect();
  let left = x;
  let top = y;

  if (anchor) {
    const anchorRect = anchor.getBoundingClientRect();
    // Align the menu's right edge with the button's, like a toolbar overflow.
    left = anchorRect.right - rect.width;
    top = anchorRect.bottom + ANCHOR_GAP;
    const fitsBelow = top + rect.height <= window.innerHeight - VIEWPORT_MARGIN;
    const fitsAbove = anchorRect.top - rect.height - ANCHOR_GAP >= VIEWPORT_MARGIN;
    if (!fitsBelow && fitsAbove) {
      top = anchorRect.top - rect.height - ANCHOR_GAP;
    }
  }

  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.height - VIEWPORT_MARGIN);
  menu.style.left = `${Math.min(Math.max(VIEWPORT_MARGIN, left), maxLeft)}px`;
  menu.style.top = `${Math.min(Math.max(VIEWPORT_MARGIN, top), maxTop)}px`;
  menu.style.visibility = "";
};

/**
 * Open the widget menu.
 *
 * @param {object} [options]
 * @param {number} [options.x] - Viewport x for a right-click menu.
 * @param {number} [options.y] - Viewport y for a right-click menu.
 * @param {HTMLElement|null} [options.anchor] - Button the menu hangs from;
 *   passing the button that is already open closes the menu (click toggles).
 * @param {number} [options.offCount] - Rows a sweep would remove.
 * @param {Function} [options.onSweep] - Removes the turned-off rows.
 * @param {Function} [options.onAdd] - Opens the quick picker.
 */
export function openLorasWidgetMenu({
  x = 0,
  y = 0,
  anchor = null,
  offCount = 0,
  onSweep = null,
  onAdd = null,
} = {}) {
  if (activeMenu && anchor && activeMenu.anchor === anchor) {
    closeActiveMenu();
    return;
  }
  closeActiveMenu();

  const menu = document.createElement("div");
  menu.className = "lm-popover lm-lora-widget-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", t("widgetMenu.title", "LoRA widget"));

  const title = document.createElement("div");
  title.className = "lm-lora-menu-title";
  title.textContent = t("widgetMenu.title", "LoRA widget");
  menu.appendChild(title);

  if (onAdd) {
    menu.appendChild(createMenuItem(t("widgetMenu.add", "Add LoRA…"), ADD_ICON, () => {
      closeActiveMenu();
      onAdd();
    }));
    menu.appendChild(document.createElement("hr"));
  }

  const thumbnailItem = createCheckableMenuItem(
    t("widgetMenu.showThumbnails", "Show row thumbnails"),
    getNodeLoraThumbnailsPreference(),
    (next) => applySetting(thumbnailItem, NODE_LORA_THUMBNAILS_SETTING_ID, next)
  );
  menu.appendChild(thumbnailItem);

  const group = document.createElement("div");
  group.className = "lm-lora-menu-group";
  group.textContent = t("widgetMenu.rowControls", "Row controls");
  menu.appendChild(group);

  const visibility = getNodeLoraControlVisibility();
  for (const [key, labelKey, fallbackLabel] of ROW_CONTROL_ITEMS) {
    const settingId = getNodeLoraControlSettingId(key);
    if (!settingId) {
      continue;
    }
    const item = createCheckableMenuItem(
      t(labelKey, fallbackLabel),
      visibility[key],
      (next) => applySetting(item, settingId, next)
    );
    menu.appendChild(item);
  }

  const count = Number.isFinite(offCount) ? Math.max(0, offCount) : 0;
  const sweepLabel = count === 0
    ? t("widgetMenu.sweepEmpty", "No turned-off LoRAs to remove")
    : count === 1
      ? t("widgetMenu.sweepOne", "Remove 1 turned-off LoRA")
      : t("widgetMenu.sweepMany", "Remove {count} turned-off LoRAs", { count });
  menu.appendChild(document.createElement("hr"));
  menu.appendChild(createMenuItem(sweepLabel, SWEEP_ICON, () => {
    closeActiveMenu();
    onSweep?.();
  }, { disabled: count === 0 || !onSweep }));

  menu.style.visibility = "hidden";
  document.body.appendChild(menu);
  placeMenu(menu, { x, y, anchor });

  const onDocumentClick = (event) => {
    if (!menu.contains(event.target)) {
      closeActiveMenu();
    }
  };
  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeActiveMenu();
    }
  };

  activeMenu = { menu, anchor, onDocumentClick, onKeyDown };
  anchor?.setAttribute("aria-expanded", "true");
  // Attach after the opening click has finished: that click is already
  // travelling to document and would close the menu immediately.
  setTimeout(() => {
    if (activeMenu?.menu === menu) {
      document.addEventListener("click", onDocumentClick);
    }
  }, 0);
  document.addEventListener("keydown", onKeyDown);
}
