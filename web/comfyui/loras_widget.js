import { app } from "../../scripts/app.js";
import { createToggle, createArrowButton, createDragHandle, updateEntrySelection, createExpandButton, createLockButton, updateLockButtonState, createAddLoraButton, createWidgetMenuButton, createRemoveLoraButton, createStrengthDragHandle } from "./loras_widget_components.js";
import { openLoraQuickPanel } from "./lora_quick_panel.js";
import { 
  parseLoraValue, 
  formatLoraValue, 
  shouldShowClipEntry, 
  syncClipStrengthIfCollapsed,
  getAvailableLoras,
  getAvailableLorasSync,
  getLoraStrengthRange,
  getLoraDisplayName,
  applyStrengthRangeCue,
  isLoraNameAvailable,
  normalizeLoraNameKey,
  onLibraryChanged
} from "./loras_widget_utils.js";
import { findLoraIndex } from "./lora_selection.js";
import { initDrag, createContextMenu, initHeaderDrag, initReorderDrag, handleKeyboardNavigation } from "./loras_widget_events.js";
import { forwardMiddleMouseToCanvas, forwardWheelToCanvas, enableListWheelScroll, updateDownstreamLoaders, updateConnectedTriggerWords, getConnectedInputLoraChainNodes, collectActiveLorasFromChain } from "./utils.js";
import { applySelectionHighlight } from "./trigger_word_highlight.js";
import { updateConnectedLoraInfoNodes } from "./lora_info.js";
import { PreviewTooltip } from "./preview_tooltip.js";
import { ensureLmStyles } from "./lm_styles_loader.js";
import { getStrengthStepPreference, getNodeLoraNameDisplayPreference, onNodeLoraNameDisplayChanged, getNodeLoraThumbnailsPreference, onNodeLoraThumbnailsChanged, getNodeLoraControlVisibility, onNodeLoraControlsChanged } from "./settings.js";
import { clearLoraPreviewCache, LoraThumbnailLoader } from "./loras_widget_preview.js";
import { openLorasWidgetMenu, closeLorasWidgetMenu } from "./loras_widget_menu.js";
import { openLoraInfoCard, closeLoraInfoCardFor } from "./lora_info_card.js";
import { hasActiveLbw } from "./lora_block_weight.js";
import { rowFollowsCurve } from "./lora_curve_row.js";
import { rowFollowsStages } from "./lora_stages_row.js";
import { registerPromotedHost } from "./subgraph_host_promotion.js";
import { applyLoraValuesToText, debounce } from "./lora_syntax_utils.js";
import { t } from "./i18n.js";

// CSS-escape a LoRA name for use in a [data-lora-name="..."] selector. Module
// scope so both the row rendering and the transient row feedback can use it.
const escapeLoraName = (loraName) => {
  const css =
    (typeof window !== "undefined" && window.CSS) ||
    (typeof globalThis !== "undefined" && globalThis.CSS);
  if (css && typeof css.escape === "function") {
    return css.escape(loraName);
  }
  return loraName.replace(/"|\\/g, "\\$&");
};

// Transient row feedback for a LoRA added or enabled from another surface
// (prompt autocomplete pick, quick picker). Purely visual: `selectedLora`,
// widget values and every callback stay untouched, so "selected" keeps meaning
// "the user is inspecting this row". The cue is removed by a timer, not by the
// next selection.
const FLASH_ROW_ADDED_CLASS = "lm-lora-entry--flash-added";
const FLASH_ROW_ENABLED_CLASS = "lm-lora-entry--flash-enabled";
const FLASH_ROW_DURATION_MS = { added: 1200, enabled: 900 };
// Breathing room kept between a flashed row and the list edge when scrolling.
const FLASH_ROW_SCROLL_PADDING_PX = 4;

/**
 * How far the list itself has to scroll to bring `row` fully into view, in
 * pixels (negative when the row sits above the viewport). Returns 0 when the
 * row is already visible, or when there is no layout to measure yet (jsdom).
 *
 * Only the list's own scroll container moves; the page and the canvas are
 * never scrolled, so a pick cannot pan the graph.
 */
const measureRowScroll = (container, row) => {
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (!containerRect.height || !rowRect.height) {
    return 0;
  }
  if (rowRect.top < containerRect.top + FLASH_ROW_SCROLL_PADDING_PX) {
    return rowRect.top - containerRect.top - FLASH_ROW_SCROLL_PADDING_PX;
  }
  if (rowRect.bottom > containerRect.bottom - FLASH_ROW_SCROLL_PADDING_PX) {
    return rowRect.bottom - containerRect.bottom + FLASH_ROW_SCROLL_PADDING_PX;
  }
  return 0;
};

/**
 * Normalize a stored LoRA list: drop duplicates (the last occurrence of a name
 * wins), then fill in the per-row fields the editor renders. Shared by the
 * widget's `setValue` and by a promoted host's initial read so both sides agree
 * on what the stored value means.
 */
const normalizeLoraValue = (value) => {
  const entries = Array.isArray(value) ? value : [];
  const uniqueEntries = entries.reduce((acc, lora) => {
    const filtered = acc.filter((existing) => existing.name !== lora.name);
    return [...filtered, lora];
  }, []);

  return uniqueEntries.map((lora) => {
    const clipStrength =
      lora.clipStrength !== undefined && lora.clipStrength !== null
        ? lora.clipStrength
        : lora.strength;
    return {
      ...lora,
      clipStrength,
      expanded: lora.hasOwnProperty("expanded")
        ? lora.expanded
        : Number(clipStrength) !== Number(lora.strength),
      // Initialize locked to false when absent.
      locked: lora.hasOwnProperty("locked") ? lora.locked : false,
    };
  });
};

/**
 * @param {object} node
 * @param {string} name
 * @param {object} opts
 * @param {Function|null} callback
 * @param {null|{read: () => unknown, write: (next: unknown) => void}} [hostBridge]
 *   Set when this widget is built for a promoted subgraph input: values are
 *   then read from and written to the frontend's promoted value instead of
 *   this node's own widget state.
 */
export function addLorasWidget(node, name, opts, callback, hostBridge = null) {
  ensureLmStyles();

  // Create container for loras — search for an empty container already
  // in the DOM first. During undo/redo in ComfyUI Vue render mode,
  // WidgetDOM.vue reuses its component without re-calling
  // mountWidgetElement(), so we must reuse the existing DOM element
  // instead of creating an orphaned replacement.
  let container = null;
  let reuseExisting = false;
  // A promoted host builds a second, independent editor on a subgraph node, so
  // it must never adopt a container left over from another mount.
  if (!hostBridge) {
    const existingContainers = document.querySelectorAll('.lm-loras-container');
    for (const el of existingContainers) {
      if (el.children.length === 0) {
        container = el;
        reuseExisting = true;
        break;
      }
    }
  }

  if (!container) {
    container = document.createElement("div");
    container.className = "lm-widget-root lm-loras-container";
  }

  // Containers reused from a previous mount (undo/redo) may predate the
  // theme context class, so always make sure it is present.
  container.classList.add("lm-widget-root");

  if (!reuseExisting) {
    forwardMiddleMouseToCanvas(container);
    forwardWheelToCanvas(container);
  }

  // Set initial height using CSS variables approach
  const defaultHeight = 200;

  // Set a fixed minimum height so the node has a reasonable starting size.
  // Adding or removing LoRAs does NOT change the node size — the container
  // scrolls when content exceeds the allocated space.
  container.style.setProperty('--comfy-widget-min-height', `${defaultHeight}px`);

  if (!reuseExisting && typeof LiteGraph !== 'undefined' && LiteGraph.vueNodesMode) {
    container.classList.add('lm-vue-node');
    enableListWheelScroll(container);
  }

  // Check if this is a randomizer node (lock button instead of drag handle)
  const isRandomizerNode = opts?.isRandomizerNode === true;

  // Initialize default value. A promoted host reads the value the frontend
  // stores for the subgraph input, not the node definition's default.
  const defaultValue = hostBridge
    ? normalizeLoraValue(hostBridge.read?.())
    : opts?.defaultVal || [];
  const onSelectionChange = typeof opts?.onSelectionChange === "function"
    ? opts.onSelectionChange
    : null;

  // Create preview tooltip instance
  const previewTooltip = new PreviewTooltip({ modelType: "loras" });
  const thumbnailLoader = new LoraThumbnailLoader(container);
  
  // Selection state - only one LoRA can be selected at a time
  let selectedLora = null;
  let currentLorasData = parseLoraValue(defaultValue);
  let lastSelectionKey = "__none__";
  let pendingFocusTarget = null;

  const PREVIEW_SUPPRESSION_AFTER_DRAG_MS = 500;
  let strengthDragActive = false;
  let lastStrengthDragEndAt = 0;

  const shouldSuppressPreview = () => {
    if (strengthDragActive) {
      return true;
    }
    return Date.now() - lastStrengthDragEndAt < PREVIEW_SUPPRESSION_AFTER_DRAG_MS;
  };

  const markStrengthDragStart = () => {
    strengthDragActive = true;
    previewTooltip.hide();
  };

  const markStrengthDragEnd = () => {
    strengthDragActive = false;
    lastStrengthDragEndAt = Date.now();
    previewTooltip.hide();
  };
  
  // Function to select a LoRA
  const buildSelectionPayload = (loraName) => {
    if (!loraName) {
      return null;
    }

    const entry = currentLorasData.find((lora) => lora.name === loraName);
    if (!entry) {
      return null;
    }

    return {
      name: entry.name,
      active: !!entry.active,
      entry: { ...entry },
    };
  };

  const emitSelectionChange = (payload, options = {}) => {
    if (!onSelectionChange) {
      return;
    }

    const key = payload
      ? `${payload.name || ""}|${payload.active ? "1" : "0"}`
      : "__null__";

    if (!options.force && key === lastSelectionKey) {
      return;
    }

    lastSelectionKey = key;
    onSelectionChange(payload);
  };

  const selectLora = (loraName, options = {}) => {
    selectedLora = loraName;
    // Update visual feedback for all entries
    container.querySelectorAll('.lm-lora-entry').forEach(entry => {
      const entryLoraName = entry.dataset.loraName;
      updateEntrySelection(entry, entryLoraName === selectedLora);
    });

    if (!options.silent) {
      emitSelectionChange(buildSelectionPayload(loraName));
    }
  };

  // Mirror ComfyUI's setNodeHasErrors: has_errors is not an auto-tracked
  // litegraph property, so the node:property:changed event must be fired
  // manually for the Vue renderer to pick up the error state.
  //
  // The flag is applied asynchronously (setTimeout 0): applying it during
  // LGraphNode.configure makes ComfyUI's errorNodeWidgets.onConfigure create
  // a fallback UNKNOWN widget for every widgets_values entry, because it
  // treats has_errors as "node definition missing".
  let pendingErrorFlag = null;
  let errorFlagTimer = null;

  const flushErrorFlag = () => {
    errorFlagTimer = null;
    const hasMissing = pendingErrorFlag;
    pendingErrorFlag = null;
    if (typeof hasMissing !== 'boolean') {
      return;
    }
    const oldValue = node.has_errors === true;
    if (oldValue === hasMissing) {
      return;
    }
    node.has_errors = hasMissing;
    if (node.graph) {
      node.graph.trigger('node:property:changed', {
        type: 'node:property:changed',
        nodeId: node.id,
        property: 'has_errors',
        oldValue,
        newValue: hasMissing
      });
      node.graph.setDirtyCanvas(true, true);
    }
  };

  const updateNodeErrorFlag = (hasMissing) => {
    pendingErrorFlag = hasMissing;
    if (errorFlagTimer === null) {
      errorFlagTimer = setTimeout(flushErrorFlag, 0);
    }
  };
  
  // Add keyboard event listener to container
  container.addEventListener('keydown', (e) => {
    if (handleKeyboardNavigation(e, selectedLora, widget, renderLoras, selectLora)) {
      e.stopPropagation();
    }
  });
  
  // Make container focusable for keyboard events
  container.tabIndex = 0;
  
  // Function to render loras from data
  const renderLoras = (value, widget) => {
    const showThumbnails = getNodeLoraThumbnailsPreference();
    const rowControls = getNodeLoraControlVisibility();
    container.classList.toggle("lm-loras-container--thumbnails", showThumbnails);
    thumbnailLoader.reset();

    // The rebuild below drops every row, including the control the user just
    // clicked. Removing the focused element makes the browser re-target focus
    // synchronously, and that focus fixup flushes layout while the list is
    // empty: the scroll container has nothing left to scroll, so its scrollTop
    // is clamped to 0. Rebuilding the rows does not bring the offset back, so
    // the list would jump to the top after a toggle near the bottom. Capture
    // the offset first and restore it once the rows are back in place.
    const previousScrollTop = container.scrollTop;
    const previousScrollLeft = container.scrollLeft;

    // Clear existing content
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    // Parse the loras data
    const lorasData = parseLoraValue(value);
    currentLorasData = lorasData;
    const focusSequence = [];

    const updateWidgetValue = (newValue) => {
      widget.value = newValue;

      if (typeof widget.callback === "function") {
        widget.callback(widget.value);
      }
    };

    // Row removal and the sweep share one explicit undo transaction. ComfyUI's
    // change tracker captures on mouseup, before a click that changes the
    // value, so without this the change would only enter the undo stack on a
    // later interaction.
    const writeValueInUndoTransaction = (nextValue) => {
      app.canvas?.emitBeforeChange?.();
      try {
        updateWidgetValue(nextValue);
      } finally {
        app.canvas?.emitAfterChange?.();
      }
    };

    const removeLoraRow = (loraName) => {
      const lorasData = parseLoraValue(widget.value);
      const next = lorasData.filter((lora) => lora.name !== loraName);
      if (next.length === lorasData.length) {
        return;
      }
      previewTooltip.hide();
      writeValueInUndoTransaction(formatLoraValue(next));
    };

    // Strength stepping shared by the arrow keys and the stepper buttons. The
    // write goes through the widget immediately (the value is never left
    // uncommitted) but with the DOM re-render suppressed, the same way a drag
    // does it: the field keeps focus and the row is not rebuilt under the
    // pointer.
    const writeStrengthValue = (loraName, field, value) => {
      const lorasData = parseLoraValue(widget.value);
      const index = lorasData.findIndex((lora) => lora.name === loraName);
      if (index < 0) {
        return;
      }
      lorasData[index][field] = value;
      if (field === "strength") {
        syncClipStrengthIfCollapsed(lorasData[index]);
      }
      const wasDragActive = widget.__dragActive;
      widget.__dragActive = true;
      try {
        updateWidgetValue(formatLoraValue(lorasData));
      } finally {
        widget.__dragActive = wasDragActive;
      }
      // No render follows this write, so nothing else refreshes the cache the
      // selection payload is built from.
      currentLorasData = parseLoraValue(widget.value);
    };

    const stepStrengthValue = (inputEl, loraName, field, delta) => {
      const parsed = parseFloat(inputEl.value);
      if (!Number.isFinite(parsed)) {
        return;
      }
      const next = (parsed + delta).toFixed(2);
      inputEl.value = next;
      applyStrengthRangeCue(inputEl, next, getLoraStrengthRange(loraName));
      writeStrengthValue(loraName, field, next);
    };

    // The stepper buttons and the arrow keys share one step path. Resolve the
    // field by name so a button can step without holding a reference to an
    // input that is created after it.
    const stepStrengthField = (loraName, field, delta) => {
      const inputSelector = field === "strength"
        ? ".lm-lora-model-strength-input"
        : ".lm-lora-clip-strength-input";
      const inputEl = container.querySelector(
        `.lm-lora-entry[data-lora-name="${escapeLoraName(loraName)}"] ${inputSelector}`
      );
      if (!inputEl) {
        return;
      }
      stepStrengthValue(inputEl, loraName, field, delta);
    };

    // ArrowUp/ArrowDown step the strength while the field has focus. A wheel
    // gesture is deliberately not handled: the list's own wheel hook runs in
    // the capture phase and consumes the event while the list can scroll, and
    // stepping a value under a pan/zoom gesture is too easy to trigger by
    // accident.
    const attachStrengthKeyStepping = (inputEl, loraName, field) => {
      inputEl.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        // While the field is being edited the arrows belong to it: keep the
        // row-level keyboard navigation from also moving the selection.
        event.stopPropagation();
        if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        const delta = (event.key === "ArrowUp" ? 1 : -1) * getStrengthStepPreference();
        stepStrengthValue(inputEl, loraName, field, delta);
      });
    };

    const createFocusEntry = (loraName, type) => {
      const entry = { name: loraName, type };
      focusSequence.push(entry);
      return entry;
    };

    const findFocusEntryIndex = (entry) =>
      focusSequence.findIndex(
        (sequenceEntry) =>
          sequenceEntry?.name === entry?.name && sequenceEntry?.type === entry?.type
      );

    const getAdjacentFocusEntry = (currentEntry, direction) => {
      const currentIndex = findFocusEntryIndex(currentEntry);
      if (currentIndex === -1) {
        return null;
      }
      return focusSequence[currentIndex + direction] || null;
    };

    const queueFocusEntry = (entry) => {
      if (!entry) {
        return false;
      }
      pendingFocusTarget = { ...entry };
      return true;
    };

    const queueFocusAdjacentFrom = (currentEntry, direction) => {
      const targetEntry = getAdjacentFocusEntry(currentEntry, direction);
      return queueFocusEntry(targetEntry);
    };

    // Create header
    const header = document.createElement("div");
    header.className = "lm-loras-header";

    const hasLoras = lorasData.length > 0;
    const activeCount = lorasData.filter(lora => lora.active).length;
    const allActive = hasLoras && activeCount === lorasData.length;
    const partiallyActive = activeCount > 0 && !allActive;

    // Add toggle all control
    const toggleAll = createToggle(allActive, (active) => {
      // Update all loras active state
      const lorasData = parseLoraValue(widget.value);
      lorasData.forEach(lora => lora.active = active);

      const newValue = formatLoraValue(lorasData);
      updateWidgetValue(newValue);
    }, {
      mixed: partiallyActive,
      disabled: !hasLoras,
      label: allActive ? t("widget.disableAllLoras", "Disable all LoRAs") : t("widget.enableAllLoras", "Enable all LoRAs"),
      focusable: true,
    });
    toggleAll.title = hasLoras
      ? (allActive
        ? t("widget.toggleAllDisableTitle", "{active} of {total} LoRAs enabled · Click to disable all", { active: activeCount, total: lorasData.length })
        : t("widget.toggleAllEnableTitle", "{active} of {total} LoRAs enabled · Click to enable all", { active: activeCount, total: lorasData.length }))
      : t("widget.noLorasToToggle", "No LoRAs to toggle");

    // Add label to toggle all
    const toggleLabel = document.createElement("div");
    toggleLabel.textContent = hasLoras ? t("widget.activeCountOn", "{active}/{total} on", { active: activeCount, total: lorasData.length }) : t("widget.zeroLoras", "0 LoRAs");
    toggleLabel.className = "lm-toggle-label";

    const toggleContainer = document.createElement("div");
    toggleContainer.className = "lm-toggle-container";
    toggleContainer.appendChild(toggleAll);
    toggleContainer.appendChild(toggleLabel);

    const countOffLoras = () =>
      parseLoraValue(widget.value).filter((lora) => !lora.active).length;

    // Sweep: drop the rows that are switched off and keep the rest, strengths
    // and order untouched. Missing `active` counts as off, matching the row
    // toggle, the header counter and the Python nodes. It lives in the widget
    // menu now: rare and destructive, it does not deserve a permanent icon.
    const sweepOffRows = () => {
      const lorasData = parseLoraValue(widget.value);
      const kept = lorasData.filter((lora) => lora.active);
      if (kept.length === lorasData.length) {
        return;
      }
      previewTooltip.hide();
      writeValueInUndoTransaction(formatLoraValue(kept));
    };

    const openWidgetMenu = (options) => {
      previewTooltip.hide();
      openLorasWidgetMenu({
        ...options,
        offCount: countOffLoras(),
        onSweep: sweepOffRows,
        onAdd: () => {
          previewTooltip.hide();
          openLoraQuickPanel({ node });
        },
      });
    };

    const headerActions = document.createElement("div");
    headerActions.className = "lm-loras-header-actions";

    if (hasLoras) {
      const strengthDragHandle = createStrengthDragHandle();
      headerActions.appendChild(strengthDragHandle);
      initHeaderDrag(strengthDragHandle, widget, renderLoras);
    }

    headerActions.appendChild(createAddLoraButton(() => {
      previewTooltip.hide();
      openLoraQuickPanel({ node });
    }));

    const menuButton = createWidgetMenuButton(() => openWidgetMenu({ anchor: menuButton }));
    headerActions.appendChild(menuButton);

    // Right-clicking the header opens the same menu: a second entry point for
    // the actions that no longer have icons, without a second implementation.
    header.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openWidgetMenu({ x: event.clientX, y: event.clientY });
    });

    header.appendChild(toggleContainer);
    header.appendChild(headerActions);
    container.appendChild(header);

    if (!hasLoras) {
      // Show message when no loras are added
      const emptyMessage = document.createElement("div");
      emptyMessage.textContent = t("widget.noLorasAdded", "No LoRAs added");
      emptyMessage.className = "lm-lora-empty-state";
      container.appendChild(emptyMessage);
      updateNodeErrorFlag(false);
      return;
    }

    // Render each lora entry
    const availableSet = getAvailableLorasSync();
    if (!availableSet) {
      // Availability data missing (workflow switch without node recreation,
      // cache expiry): fetch it and re-render once it lands so missing cues
      // and the node flag always resolve. Only re-render on success to avoid
      // retry loops on failure.
      getAvailableLoras().then((set) => {
        if (set && !widget.__dragActive && container.isConnected) {
          renderLoras(widget.value, widget);
        }
      });
    }
    lorasData.forEach((loraData) => {
      const { name, strength, clipStrength, active } = loraData;
      const missing = !isLoraNameAvailable(name, availableSet);
      
      // Determine expansion state using our helper function. With the expand
      // control hidden every row renders collapsed: a value that still carries
      // `expanded: true` must not show CLIP controls the user cannot collapse.
      // The stored CLIP strengths are left alone and come back with the button.
      const isExpanded = rowControls.clipExpand && shouldShowClipEntry(loraData);
      const strengthFocusEntry = createFocusEntry(name, "strength");
      
      // Create the main LoRA entry
      const loraEl = document.createElement("div");
      loraEl.className = "lm-lora-entry";
      loraEl.classList.toggle("lm-lora-entry--expanded", isExpanded);

      // Store lora name, active state, and locked state in dataset
      loraEl.dataset.loraName = name;
      loraEl.dataset.active = active ? "true" : "false";
      loraEl.dataset.locked = (loraData.locked || false) ? "true" : "false";

      if (missing) {
        loraEl.setAttribute("data-missing", "true");
      }

      // Add click handler for selection.
      // Controls and value surfaces do not select the row: selecting is what
      // clicking the row body (name, empty space) means.
      loraEl.addEventListener('click', (e) => {
        if (e.target.closest('.lm-lora-toggle') ||
            e.target.closest('input') ||
            e.target.closest('.lm-lora-arrow') ||
            e.target.closest('.lm-lora-drag-handle') ||
            e.target.closest('.lm-lora-lock-button') ||
            e.target.closest('.lm-lora-expand-button') ||
            e.target.closest('.lm-lora-info-button') ||
            e.target.closest('.lm-lora-curve-button') ||
            e.target.closest('.lm-lora-stages-button') ||
            e.target.closest('.lm-lora-remove-button') ||
            e.target.closest('.lm-lora-strength-stack')) {
          return;
        }

        e.preventDefault();
        e.stopPropagation();
        selectLora(name === selectedLora ? null : name);
        container.focus();
      });

      // Conditionally create drag handle OR lock button. The reorder handle
      // can be hidden from the widget menu; the randomizer's lock is a value
      // control, not chrome, so it always stays.
      let dragHandleOrLockButton = null;

      if (isRandomizerNode) {
        // For randomizer node, show lock button instead of drag handle
        const isLocked = loraData.locked || false;
        dragHandleOrLockButton = createLockButton(isLocked, (newLocked) => {
          // Update this lora's locked state
          const lorasData = parseLoraValue(widget.value);
          const loraIndex = lorasData.findIndex(l => l.name === name);

          if (loraIndex >= 0) {
            lorasData[loraIndex].locked = newLocked;
            const newValue = formatLoraValue(lorasData);
            updateWidgetValue(newValue);
          }
        });
      } else if (rowControls.reorderHandle) {
        // For other nodes, show drag handle
        dragHandleOrLockButton = createDragHandle();
        // Initialize reorder drag functionality
        initReorderDrag(dragHandleOrLockButton, name, widget, renderLoras);
      }

      // Create toggle for this lora
      const toggle = createToggle(active, (newActive) => {
        // Update this lora's active state
        const lorasData = parseLoraValue(widget.value);
        const loraIndex = lorasData.findIndex(l => l.name === name);
        
        if (loraIndex >= 0) {
          lorasData[loraIndex].active = newActive;
          
          if (selectedLora === name) {
            emitSelectionChange({
              name,
              active: newActive,
              entry: { ...lorasData[loraIndex] },
            });
          }

          const newValue = formatLoraValue(lorasData);
          updateWidgetValue(newValue);
        }
      });

      // Create expand button (the visibility check is part of isExpanded).
      let expandButton = null;
      if (rowControls.clipExpand) {
        expandButton = createExpandButton(isExpanded, (shouldExpand) => {
          // Toggle the clip controls expanded state
          const lorasData = parseLoraValue(widget.value);
          const loraIndex = lorasData.findIndex(l => l.name === name);

          if (loraIndex >= 0) {
            // Set the expansion state
            lorasData[loraIndex].expanded = shouldExpand;

            // If collapsing, set clipStrength = strength
            if (!shouldExpand && !rowFollowsCurve(lorasData[loraIndex].curve) && !rowFollowsStages(lorasData[loraIndex].stages)) {
              lorasData[loraIndex].clipStrength = lorasData[loraIndex].strength;
            }

            // Update the widget value
            updateWidgetValue(formatLoraValue(lorasData));

            // Re-render to show/hide clip controls
            renderLoras(widget.value, widget);
          }
        });
      }

      // Create name display. The row is labelled with the library model name
      // when ComfyUI's node label setting asks for it (read at render time, so
      // the setting needs no caching); the stored LoRA name (the file name)
      // stays in the dataset and the value, and the hover preview tooltip keeps
      // showing it.
      const displayName = getLoraDisplayName(name, getNodeLoraNameDisplayPreference());
      const nameEl = document.createElement("div");
      nameEl.textContent = displayName;
      nameEl.className = "lm-lora-name";
      if (displayName !== name) {
        nameEl.dataset.loraFileName = name;
      }
      if (missing) {
        nameEl.title = t("widget.loraNotFound", "LoRA not found in local library");
      }

      // Opt-in shortcut for removing a row; the row context menu and the
      // Delete key do the same thing without it.
      let removeButton = null;
      if (rowControls.removeButton) {
        removeButton = createRemoveLoraButton(() => removeLoraRow(name), {
          label: t("widget.removeLoraFromNode", "Remove {name} from this node", { name: displayName }),
        });
      }

      // The preview trigger is the name column across the row's full height,
      // not the name line: its line box is only ~15px in a 36px row, so the
      // row's padding above and below the file name was dead space. The
      // wrapper is that column (styled in lm_styles.css); the name stays
      // inside it, so the label, its ellipsis and its dataset are unchanged.
      const nameArea = document.createElement("div");
      nameArea.className = "lm-lora-name-area";
      nameArea.appendChild(nameEl);

      let thumbnailEl = null;
      if (showThumbnails) {
        thumbnailEl = document.createElement("div");
        thumbnailLoader.attach(thumbnailEl, name, { missing });
      }

      let previewTimer = null; // Timer for delayed preview

      const clearPreviewTimer = () => {
        if (previewTimer) {
          clearTimeout(previewTimer);
          previewTimer = null;
        }
      };

      // Preview tooltip events live on the name column instead of the row:
      // the controls and the strength stepper keep their own pointer
      // behaviour, and the column's right edge anchors the tooltip. The
      // thumbnail is a second trigger, so hovering it previews as well.
      const bindPreviewTrigger = (trigger) => {
        trigger.addEventListener('mouseenter', (e) => {
          e.stopPropagation();
          // Missing LoRAs have no preview data — skip the placeholder tooltip.
          if (missing || shouldSuppressPreview()) {
            return;
          }
          previewTimer = setTimeout(async () => {
            previewTimer = null;
            if (shouldSuppressPreview()) {
              return;
            }
            const rect = trigger.getBoundingClientRect();
            await previewTooltip.show(name, rect.right, rect.top);
          }, 400); // 400ms delay
        });

        trigger.addEventListener('mouseleave', (e) => {
          e.stopPropagation();
          clearPreviewTimer(); // Cancel if not triggered
          previewTooltip.hide();
        });
      };

      bindPreviewTrigger(nameArea);
      if (thumbnailEl) {
        bindPreviewTrigger(thumbnailEl);
      }

      // Initialize drag functionality for strength adjustment
      initDrag(loraEl, name, widget, false, previewTooltip, renderLoras, {
        onDragStart: () => {
          clearPreviewTimer();
          markStrengthDragStart();
        },
        onDragEnd: () => {
          clearPreviewTimer();
          markStrengthDragEnd();
        }
      });

      // Add context menu event
      loraEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        createContextMenu(e.clientX, e.clientY, name, widget, previewTooltip, renderLoras);
      });

      // Create strength control
      const strengthControl = document.createElement("div");
      strengthControl.className = "lm-lora-strength-control";

      // Left arrow. The pair is optional: with the steppers hidden the value
      // field, the keyboard and row dragging still adjust strength.
      let leftArrow = null;
      if (rowControls.strengthSteppers) {
        leftArrow = createArrowButton("left", () => {
          stepStrengthField(name, "strength", -getStrengthStepPreference());
        }, {
          title: t("widget.decreaseModelStrength", "Decrease model strength"),
          ariaLabel: t("widget.decreaseModelStrengthNamed", "Decrease model strength: {name}", { name: displayName }),
        });
      }

      // Strength display
      const strengthEl = document.createElement("input");
      strengthEl.classList.add("lm-lora-strength-input", "lm-lora-model-strength-input");
      strengthEl.type = "text";
      strengthEl.setAttribute("aria-label", t("widget.modelStrength", "Model strength: {name}", { name: displayName }));
      strengthEl.value = typeof strength === 'number' ? strength.toFixed(2) : Number(strength).toFixed(2);
      applyStrengthRangeCue(strengthEl, strength, getLoraStrengthRange(name));
      attachStrengthKeyStepping(strengthEl, name, "strength");
      strengthEl.addEventListener('pointerdown', () => {
        pendingFocusTarget = { name, type: "strength" };
      });

        // Handle focus. Focusing the field only means "edit this value": it
        // does not select the row, so the selection stays on whatever the user
        // picked and the prompt-text highlight is not moved by a click here.
        strengthEl.addEventListener('focus', () => {
          pendingFocusTarget = null;
          // Auto-select all content
          strengthEl.select();
        });

      // Handle input changes
      const commitStrengthValue = () => {
        let parsedValue = parseFloat(strengthEl.value);
        if (isNaN(parsedValue)) {
          parsedValue = 1.0;
        }
        const normalizedValue = parsedValue.toFixed(2);

        const currentLoras = parseLoraValue(widget.value);
        const loraIndex = currentLoras.findIndex(l => l.name === name);

        if (loraIndex >= 0) {
          currentLoras[loraIndex].strength = normalizedValue;
          // Sync clipStrength if collapsed
          syncClipStrengthIfCollapsed(currentLoras[loraIndex]);

          strengthEl.value = normalizedValue;
          const newLorasValue = formatLoraValue(currentLoras);
          updateWidgetValue(newLorasValue);
        } else {
          strengthEl.value = normalizedValue;
        }
      };

      strengthEl.addEventListener('change', commitStrengthValue);

      // Handle key events
      strengthEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          strengthEl.blur();
        } else if (e.key === 'Tab') {
          const moved = queueFocusAdjacentFrom(strengthFocusEntry, e.shiftKey ? -1 : 1);
          commitStrengthValue();
          if (moved) {
            e.preventDefault();
          }
        }
      });

      // Right arrow
      let rightArrow = null;
      if (rowControls.strengthSteppers) {
        rightArrow = createArrowButton("right", () => {
          stepStrengthField(name, "strength", getStrengthStepPreference());
        }, {
          title: t("widget.increaseModelStrength", "Increase model strength"),
          ariaLabel: t("widget.increaseModelStrengthNamed", "Increase model strength: {name}", { name: displayName }),
        });
      }

      if (leftArrow) {
        strengthControl.appendChild(leftArrow);
      }
      strengthControl.appendChild(strengthEl);
      if (rightArrow) {
        strengthControl.appendChild(rightArrow);
      }

      // Assemble entry
      const leftSection = document.createElement("div");
      leftSection.className = "lm-lora-entry-left";

      const followsCurve = rowFollowsCurve(loraData.curve);
      const followsStages = rowFollowsStages(loraData.stages);
      // Capability lives on the node class that owns the editor. A promoted
      // copy sits on a subgraph node, so look at the node it came from.
      const capabilityClass = (widget.__lmSourceNode ?? node)?.comfyClass;
      const supportsCurve = ["Lora Loader (LoraManager)", "Lora Stacker (LoraManager)"].includes(capabilityClass);
      const supportsStages = capabilityClass === "Create Hook LoRA (LoraManager)";
      const curveActive = supportsCurve && followsCurve;
      const stagesActive = supportsStages && followsStages;
      loraEl.classList.toggle("lm-lora-entry--curve", curveActive);
      loraEl.classList.toggle("lm-lora-entry--stages", stagesActive);
      const openCurve = (event) => {
        event.preventDefault();
        event.stopPropagation();
        previewTooltip.hide();
        openLoraInfoCard({
          node,
          widget,
          loraName: name,
          anchorElement: event.currentTarget,
          initialTab: "curve",
        });
      };
      const openStages = (event) => {
        event.preventDefault();
        event.stopPropagation();
        previewTooltip.hide();
        openLoraInfoCard({
          node,
          widget,
          loraName: name,
          anchorElement: event.currentTarget,
          initialTab: "stages",
        });
      };
      const infoButton = document.createElement("button");
      infoButton.type = "button";
      infoButton.className = "lm-lora-info-button";
      infoButton.classList.toggle("lm-lora-info-button--lbw", hasActiveLbw(loraData.lbw));
      // Drawn rather than typed: a text glyph depends on the platform's serif
      // face, and the rest of the row's marks are SVG.
      infoButton.innerHTML = `<svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><circle cx="5" cy="1.7" r="1.3"/><rect x="3.8" y="4" width="2.4" height="4.7" rx="1.2"/></svg>`;
      const infoCues = [
        hasActiveLbw(loraData.lbw) ? t("widget.infoCueBlockWeights", "block weights enabled") : "",
        supportsCurve && followsCurve ? t("widget.infoCueStrengthCurve", "strength curve enabled") : "",
        supportsStages && followsStages ? t("widget.infoCueStageSchedule", "stage schedule enabled") : "",
      ].filter(Boolean);
      infoButton.title = infoCues.length
        ? t("widget.loraInfoWithCues", "LoRA info ({cues}): {name}", { cues: infoCues.join(", "), name: displayName })
        : t("widget.loraInfo", "LoRA info: {name}", { name: displayName });
      infoButton.setAttribute("aria-label", t("widget.loraInfo", "LoRA info: {name}", { name: displayName }));
      infoButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        previewTooltip.hide();
        openLoraInfoCard({ node, widget, loraName: name, anchorElement: infoButton });
      });

      let curveButton = null;
      if (supportsCurve && rowControls.curveButton) {
        curveButton = document.createElement("button");
        curveButton.type = "button";
        curveButton.className = "lm-lora-curve-button";
        curveButton.classList.toggle("is-active", curveActive);
        // Sine wave drawn as a path: U+223F is missing from many UI faces and
        // falls back to a different shape (or a box) per platform.
        curveButton.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 12c2.4-7 6.6-7 9 0s6.6 7 9 0"/></svg>`;
        curveButton.title = curveActive ? t("widget.editStrengthCurveEnabled", "Edit strength curve (enabled)") : t("widget.editStrengthCurve", "Edit strength curve");
        curveButton.setAttribute("aria-label", t("widget.editStrengthCurveNamed", "Edit strength curve: {name}", { name: displayName }));
        curveButton.addEventListener("pointerdown", (event) => event.stopPropagation());
        curveButton.addEventListener("click", openCurve);
      }
      let stagesButton = null;
      if (supportsStages && rowControls.curveButton) {
        stagesButton = document.createElement("button");
        stagesButton.type = "button";
        stagesButton.className = "lm-lora-curve-button lm-lora-stages-button";
        stagesButton.classList.toggle("is-active", stagesActive);
        stagesButton.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18h5v-5h5V8h5"/></svg>`;
        stagesButton.title = stagesActive ? t("widget.editStageScheduleEnabled", "Edit stage schedule (enabled)") : t("widget.editStageSchedule", "Edit stage schedule");
        stagesButton.setAttribute("aria-label", t("widget.editStageScheduleNamed", "Edit stage schedule: {name}", { name: displayName }));
        stagesButton.addEventListener("pointerdown", (event) => event.stopPropagation());
        stagesButton.addEventListener("click", openStages);
      }

      if (dragHandleOrLockButton) {
        leftSection.appendChild(dragHandleOrLockButton); // Drag handle or lock button first
      }
      leftSection.appendChild(toggle);
      if (expandButton) {
        leftSection.appendChild(expandButton);
      }
      if (thumbnailEl) {
        leftSection.appendChild(thumbnailEl);
      }
      leftSection.appendChild(nameArea);
      if (curveButton) leftSection.appendChild(curveButton);
      if (stagesButton) leftSection.appendChild(stagesButton);
      leftSection.appendChild(infoButton);

      const strengthStack = document.createElement("div");
      strengthStack.className = "lm-lora-strength-stack";
      const modelStrengthRow = document.createElement("div");
      modelStrengthRow.className = "lm-lora-strength-row";
      if (isExpanded) {
        const modelLabel = document.createElement("span");
        modelLabel.className = "lm-lora-strength-label";
        modelLabel.textContent = "M";
        modelLabel.title = t("widget.modelStrength", "Model strength: {name}", { name: displayName });
        modelStrengthRow.appendChild(modelLabel);
      }
      if (curveActive || stagesActive) {
        // The schedule owns the strength, so the stepper is switched off rather
        // than hidden: a disabled control keeps its place and says "unavailable"
        // to assistive tech, where a hidden one just leaves a gap.
        for (const arrow of [leftArrow, rightArrow].filter(Boolean)) {
          arrow.disabled = true;
          arrow.title = stagesActive
            ? t("widget.stagesStrengthFollows", "Model strength follows the stage schedule")
            : t("widget.modelStrengthFollowsCurve", "Model strength follows the curve");
        }
        strengthEl.hidden = true;
        const scheduleStatus = document.createElement("span");
        scheduleStatus.className = "lm-lora-curve-status";
        scheduleStatus.textContent = stagesActive ? t("widget.stages", "Stages") : t("widget.curve", "Curve");
        scheduleStatus.title = stagesActive
          ? t("widget.stagesStrengthHelp", "Model strength is controlled by the stage schedule. Disable the stages to restore the saved static strength.")
          : t("widget.curveStrengthHelp", "Model strength is controlled by the curve. Disable the curve to restore the saved static strength.");
        scheduleStatus.setAttribute("aria-label", stagesActive
          ? t("widget.stagesStrengthAria", "Model strength follows a stage schedule: {name}", { name: displayName })
          : t("widget.curveStrengthAria", "Model strength follows a curve: {name}", { name: displayName }));
        strengthControl.insertBefore(scheduleStatus, strengthEl);
      }
      modelStrengthRow.appendChild(strengthControl);
      strengthStack.appendChild(modelStrengthRow);

      loraEl.appendChild(leftSection);
      loraEl.appendChild(strengthStack);
      if (removeButton) {
        loraEl.appendChild(removeButton);
      }

      container.appendChild(loraEl);

      // If expanded, show separate model and clip strength controls
      if (isExpanded) {
        const clipStrengthRow = document.createElement("div");
        clipStrengthRow.className = "lm-lora-strength-row lm-lora-clip-strength-row";
        const clipLabel = document.createElement("span");
        clipLabel.className = "lm-lora-strength-label";
        clipLabel.textContent = "C";
        clipLabel.title = t("widget.clipStrength", "CLIP strength: {name}", { name: displayName });
        clipStrengthRow.appendChild(clipLabel);

        // Create clip strength control
        const clipStrengthControl = document.createElement("div");
        clipStrengthControl.className = "lm-lora-strength-control";

        // Left arrow for clip
        let clipLeftArrow = null;
        if (rowControls.strengthSteppers) {
          clipLeftArrow = createArrowButton("left", () => {
            stepStrengthField(name, "clipStrength", -getStrengthStepPreference());
          }, {
            title: t("widget.decreaseClipStrength", "Decrease CLIP strength"),
            ariaLabel: t("widget.decreaseClipStrengthNamed", "Decrease CLIP strength: {name}", { name: displayName }),
          });
        }

        // Clip strength display
        const clipStrengthEl = document.createElement("input");
        clipStrengthEl.classList.add("lm-lora-strength-input", "lm-lora-clip-strength-input");
        clipStrengthEl.type = "text";
        clipStrengthEl.setAttribute("aria-label", t("widget.clipStrength", "CLIP strength: {name}", { name: displayName }));
        clipStrengthEl.value = typeof clipStrength === 'number' ? clipStrength.toFixed(2) : Number(clipStrength).toFixed(2);
        applyStrengthRangeCue(clipStrengthEl, clipStrength, getLoraStrengthRange(name));
        attachStrengthKeyStepping(clipStrengthEl, name, "clipStrength");
        clipStrengthEl.addEventListener('pointerdown', () => {
          pendingFocusTarget = { name, type: "clip" };
        });

        // Handle focus. Same rule as the model field: editing a value does not
        // select the row.
        clipStrengthEl.addEventListener('focus', () => {
          pendingFocusTarget = null;
          // Auto-select all content
          clipStrengthEl.select();
        });

        // Handle input changes
        const clipFocusEntry = createFocusEntry(name, "clip");

        const commitClipStrengthValue = () => {
          let parsedValue = parseFloat(clipStrengthEl.value);
          if (isNaN(parsedValue)) {
            parsedValue = 1.0;
          }
          const normalizedValue = parsedValue.toFixed(2);

          const currentLoras = parseLoraValue(widget.value);
          const loraIndex = currentLoras.findIndex(l => l.name === name);

          if (loraIndex >= 0) {
            currentLoras[loraIndex].clipStrength = normalizedValue;
            clipStrengthEl.value = normalizedValue;

            const newLorasValue = formatLoraValue(currentLoras);
            updateWidgetValue(newLorasValue);
          } else {
            clipStrengthEl.value = normalizedValue;
          }
        };

        clipStrengthEl.addEventListener('change', commitClipStrengthValue);

        // Handle key events
        clipStrengthEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            clipStrengthEl.blur();
          } else if (e.key === 'Tab') {
            const moved = queueFocusAdjacentFrom(clipFocusEntry, e.shiftKey ? -1 : 1);
            commitClipStrengthValue();
            if (moved) {
              e.preventDefault();
            }
          }
        });

        // Right arrow for clip
        let clipRightArrow = null;
        if (rowControls.strengthSteppers) {
          clipRightArrow = createArrowButton("right", () => {
            stepStrengthField(name, "clipStrength", getStrengthStepPreference());
          }, {
            title: t("widget.increaseClipStrength", "Increase CLIP strength"),
            ariaLabel: t("widget.increaseClipStrengthNamed", "Increase CLIP strength: {name}", { name: displayName }),
          });
        }

        if (clipLeftArrow) {
          clipStrengthControl.appendChild(clipLeftArrow);
        }
        clipStrengthControl.appendChild(clipStrengthEl);
        if (clipRightArrow) {
          clipStrengthControl.appendChild(clipRightArrow);
        }

        clipStrengthRow.appendChild(clipStrengthControl);
        strengthStack.appendChild(clipStrengthRow);

        // Add drag functionality to clip strength
        initDrag(clipStrengthRow, name, widget, true, previewTooltip, renderLoras, {
          onDragStart: markStrengthDragStart,
          onDragEnd: markStrengthDragEnd
        });
        // Keep the parent row's model-strength drag from handling CLIP gestures too.
        clipStrengthRow.addEventListener('pointerdown', (event) => {
          event.stopPropagation();
        });

      }
    });
    
    // After all LoRA elements are created, apply selection state as the last step
    // This ensures the selection state is not overwritten
    container.querySelectorAll('.lm-lora-entry').forEach(entry => {
      const entryLoraName = entry.dataset.loraName;
      updateEntrySelection(entry, entryLoraName === selectedLora);
    });

    // Flag the node when any active entry references a LoRA missing locally.
    // Skipped while the availability set is not loaded (null) to avoid
    // clearing or setting the flag based on incomplete information.
    const hasMissingActive = availableSet
      ? lorasData.some(
          (lora) => lora.active && !isLoraNameAvailable(lora.name, availableSet)
        )
      : null;
    updateNodeErrorFlag(hasMissingActive);

    const selectionExists = selectedLora
      ? currentLorasData.some((lora) => lora.name === selectedLora)
      : false;

    if (selectedLora && !selectionExists) {
      selectLora(null);
    } else if (selectedLora) {
      emitSelectionChange(buildSelectionPayload(selectedLora));
    }

    // Rows are back in place, so the clamp applied while the list was empty no
    // longer holds: put the list back where the user left it. A following
    // keyboard pick scrolls its own input into view from a rAF, which runs
    // after this and therefore still wins.
    if (container.scrollTop !== previousScrollTop) {
      container.scrollTop = previousScrollTop;
    }
    if (container.scrollLeft !== previousScrollLeft) {
      container.scrollLeft = previousScrollLeft;
    }

    if (pendingFocusTarget) {
      const focusTarget = pendingFocusTarget;
      const safeName = escapeLoraName(focusTarget.name);
      let selector = "";

      if (focusTarget.type === "strength") {
        selector = `.lm-lora-entry[data-lora-name="${safeName}"] .lm-lora-model-strength-input`;
      } else if (focusTarget.type === "clip") {
        selector = `.lm-lora-entry[data-lora-name="${safeName}"] .lm-lora-clip-strength-input`;
      }

      if (selector) {
        const targetInput = container.querySelector(selector);
        if (targetInput) {
          requestAnimationFrame(() => {
            targetInput.focus();
            if (typeof targetInput.select === "function") {
              targetInput.select();
            }
          });
        }
      }

      pendingFocusTarget = null;
    }
  };

  // Store the value in a variable to avoid recursion
  let widgetValue = defaultValue;

  // Create widget with new DOM Widget API
  const widget = node.addDOMWidget(name, "custom", container, {
    getValue: function() {
      return widgetValue.map(lora => {
        const entry = { ...lora };
        entry.selected = lora.name === selectedLora;
        return entry;
      });
    },
    setValue: function(v) {
      const updatedValue = normalizeLoraValue(v);
      widgetValue = updatedValue;

      // A promoted host owns no state of its own: every edit goes back to the
      // value the frontend stored for the subgraph input.
      hostBridge?.write?.(updatedValue);

      // Restore selection state when loading a saved workflow
      if (!selectedLora) {
        const selectedEntry = updatedValue.find(lora => lora.selected);
        if (selectedEntry) {
          selectedLora = selectedEntry.name;
        }
      }

      // Skip DOM re-render during drag to preserve pointer capture and event listeners.
      // The strength inputs are updated directly via the pointermove handler instead.
      if (!widget.__dragActive) {
        renderLoras(widgetValue, widget);
      }
    },
    hideOnZoom: true,
    selectOn: ['click', 'focus'],
    // Keep this DOM widget out of the right-side Properties Panel: the panel
    // falls back to WidgetLegacy for unknown widget types and writes
    // widget.width, which squashes the canvas overlay (frontend #11574).
    hideInPanel: true
  });

  // Capability gates (curve, block weights) read the node class; a promoted
  // copy gets the node it was promoted from so its first render already shows
  // the right controls.
  if (opts?.sourceNode) {
    widget.__lmSourceNode = opts.sourceNode;
  }

  widget.value = defaultValue;
  
  widget.callback = callback;

  // Invalidate availability and preview data when the local library changes
  // (e.g. a LoRA is deleted from the Lora Manager UI), then refresh missing
  // cues, row thumbnails and the node error flag without waiting for the TTL.
  const unsubscribeLibraryChange = onLibraryChanged(() => {
    clearLoraPreviewCache();
    if (!widget.__dragActive && container.isConnected) {
      renderLoras(widget.value, widget);
    }
  });

  // Relabel open rows when the node label preference changes, so switching
  // between file names and model names does not need a workflow reload.
  const unsubscribeNodeLabelChange = onNodeLoraNameDisplayChanged(() => {
    if (!widget.__dragActive && container.isConnected) {
      renderLoras(widget.value, widget);
    }
  });

  const unsubscribeNodeThumbnailsChange = onNodeLoraThumbnailsChanged(() => {
    if (!widget.__dragActive && container.isConnected) {
      renderLoras(widget.value, widget);
    }
  });

  // Row controls are chrome: re-render every open node when one is switched
  // in the widget menu or the settings dialog.
  const unsubscribeNodeControlsChange = onNodeLoraControlsChanged(() => {
    if (!widget.__dragActive && container.isConnected) {
      renderLoras(widget.value, widget);
    }
  });

  // Fetch the local library and re-render once available so missing entries
  // get their visual cue and the node error flag as soon as the data lands.
  getAvailableLoras().then(() => {
    if (!widget.__dragActive && container.isConnected) {
      renderLoras(widget.value, widget);
    }
  });

  let flashRowTimer = null;

  /**
   * Confirm that a LoRA row was added or enabled by a surface outside the list
   * (the prompt autocomplete or the quick picker): flash the row and bring it
   * into view inside the list.
   *
   * This is pure visual feedback. It never touches `selectedLora`, never emits
   * the selection callback and never writes the widget value, so adding a LoRA
   * cannot steal the row the user is inspecting. The cue fades out on a timer.
   *
   * @param {string} loraName - Relative path or bare name of the entry.
   * @param {"added"|"enabled"} [kind] - What happened to the row.
   * @returns {boolean} True when a row was found and flashed.
   */
  widget.flashLoraEntry = (loraName, kind = "added") => {
    const key = normalizeLoraNameKey(loraName);
    if (!key || !container.isConnected) {
      return false;
    }

    // Resolve the entry the way the list does (bare-name fallback included):
    // an appended row may be stored under a normalized name that differs from
    // the picked path.
    const index = findLoraIndex(currentLorasData, key);
    const entryName = index >= 0 ? currentLorasData[index]?.name : "";
    const row = entryName
      ? container.querySelector(
          `.lm-lora-entry[data-lora-name="${escapeLoraName(entryName)}"]`
        )
      : null;
    if (!row) {
      return false;
    }

    // One cue at a time: a second pick restarts the flash rather than leaving
    // two rows glowing.
    container
      .querySelectorAll(`.${FLASH_ROW_ADDED_CLASS}, .${FLASH_ROW_ENABLED_CLASS}`)
      .forEach((entry) =>
        entry.classList.remove(FLASH_ROW_ADDED_CLASS, FLASH_ROW_ENABLED_CLASS)
      );
    if (flashRowTimer !== null) {
      clearTimeout(flashRowTimer);
      flashRowTimer = null;
    }

    row.classList.add(kind === "enabled" ? FLASH_ROW_ENABLED_CLASS : FLASH_ROW_ADDED_CLASS);

    const scrollOffset = measureRowScroll(container, row);
    if (scrollOffset !== 0) {
      container.scrollTop += scrollOffset;
    }

    const duration = FLASH_ROW_DURATION_MS[kind] ?? FLASH_ROW_DURATION_MS.added;
    flashRowTimer = setTimeout(() => {
      flashRowTimer = null;
      if (row.isConnected) {
        row.classList.remove(FLASH_ROW_ADDED_CLASS, FLASH_ROW_ENABLED_CLASS);
      }
    }, duration);
    return true;
  };

  // Keep the DOM widget layer informed: the base implementation unregisters
  // the element from the frontend's DOM widget store, which is what removes a
  // promoted host's copy after a demotion or re-bind.
  const baseOnRemove = typeof widget.onRemove === "function"
    ? widget.onRemove.bind(widget)
    : null;

  widget.onRemove = () => {
    if (flashRowTimer !== null) {
      clearTimeout(flashRowTimer);
      flashRowTimer = null;
    }
    closeLoraInfoCardFor(widget);
    unsubscribeLibraryChange();
    unsubscribeNodeLabelChange();
    unsubscribeNodeThumbnailsChange();
    unsubscribeNodeControlsChange();
    closeLorasWidgetMenu();
    thumbnailLoader.cleanup();
    if (errorFlagTimer !== null) {
      clearTimeout(errorFlagTimer);
      errorFlagTimer = null;
      pendingErrorFlag = null;
    }
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
    previewTooltip.cleanup();
    container.removeEventListener('keydown', handleKeyboardNavigation);
    baseOnRemove?.();
  };

  return { minWidth: 400, minHeight: defaultHeight, widget };
}

// Node classes whose declared "loras" input (LORAS widget type) also applies
// trigger-word selection highlighting on lora selection.
const LORAS_WIDGET_HIGHLIGHT_NODE_CLASSES = new Set([
  "Lora Loader (LoraManager)",
  "Lora Stacker (LoraManager)",
  "Create Hook LoRA (LoraManager)",
]);

app.registerExtension({
  name: "LoraManager.LorasWidget",

  getCustomWidgets() {
    return {
      // Synchronous factory for the declared "loras" input (LORAS type) used by
      // Lora Loader / Lora Stacker / Create Hook LoRA / WanVideo Lora Select /
      // Lora Randomizer nodes. ComfyUI calls widget constructors synchronously,
      // so this must NOT be async.
      LORAS(node) {
        const comfyClass = node?.comfyClass;
        const isRandomizerNode = comfyClass === "Lora Randomizer (LoraManager)";

        const opts = { isRandomizerNode };

        if (isRandomizerNode || comfyClass === "WanVideo Lora Select (LoraManager)") {
          opts.onSelectionChange = (selection) => {
            updateConnectedLoraInfoNodes(node, selection);
          };
        } else if (LORAS_WIDGET_HIGHLIGHT_NODE_CLASSES.has(comfyClass)) {
          opts.onSelectionChange = (selection) => {
            applySelectionHighlight(node, selection);
            updateConnectedLoraInfoNodes(node, selection);
          };
        }

        // The randomizer has no per-node JS extension; update downstream
        // loaders directly from the widget callback. The other nodes assign
        // their own widget.callback in their onNodeCreated handlers.
        const callback = isRandomizerNode
          ? () => updateDownstreamLoaders(node)
          : null;

        const result = addLorasWidget(node, "loras", opts, callback);

        // Show the same editor when the LoRA input is promoted to a subgraph
        // node. The frontend only builds a promoted DOM widget for its stock
        // textarea, so the editor registers its own host builder here; the
        // promoted value stays in the frontend's store either way.
        registerPromotedHost(result.widget.element, (context) => {
          const hostNode = context.subgraphNode;
          const sourceNode = context.source?.node ?? null;
          const hostBridge = {
            read: () => context.value.get(),
            write: (next) => context.value.set(next),
          };
          // Selecting a row in the promoted list must highlight its trigger
          // words like the interior editor does; the chain starts at the
          // interior node, which still owns the links (and the traversal now
          // follows them across subgraph boundaries).
          const hostSelectionChange = sourceNode
            ? (selection) => {
                if (LORAS_WIDGET_HIGHLIGHT_NODE_CLASSES.has(sourceNode.comfyClass)) {
                  applySelectionHighlight(sourceNode, selection);
                }
                updateConnectedLoraInfoNodes(sourceNode, selection);
              }
            : null;

          const hostWidget = addLorasWidget(
            hostNode,
            context.inputName,
            {
              isRandomizerNode,
              sourceNode,
              onSelectionChange: hostSelectionChange,
            },
            null,
            hostBridge
          ).widget;

          // Mirror the list back into the promoted text widget, the way the
          // loader's own list callback does on the interior node (whose copy
          // is link-fed and dead here). The two callbacks share a reentrancy
          // flag on the host node so the text -> list merge cannot bounce.
          // Debounced like the loader's own input sync: the list changes on
          // every pointermove while dragging, and rewriting the textarea per
          // frame would fight the caret.
          // The store can change without this widget (saved values are applied
          // while the graph configures, after the widget was built), so expose
          // a way to re-read it.
          hostWidget.__lmSyncFromStore = () => {
            hostWidget.options?.setValue?.(hostBridge.read());
          };

          const syncTextFromList = debounce((value) => {
            const textWidget =
              hostNode.widgets?.find((w) => w.name === "text") ??
              sourceNode?.widgets?.find((w) => w.name === "text");
            if (!textWidget) return;

            const nextText = applyLoraValuesToText(textWidget.value, value);
            if (nextText === textWidget.value) return;

            hostNode.__lmPromotedWidgetSync = true;
            try {
              textWidget.value = nextText;
            } finally {
              hostNode.__lmPromotedWidgetSync = false;
            }
          });

          // LoRAs the node will actually run with: the promoted list plus the
          // upstream chain inside the subgraph. The interior loader cannot
          // compute this any more (its own list is link-fed), so the host
          // editor sends the refresh for it.
          const syncTriggerWordsFromList = (value) => {
            if (!sourceNode) return;

            const activeNames = new Set();
            const nodeActive =
              sourceNode.mode === undefined ||
              sourceNode.mode === 0 ||
              sourceNode.mode === 3;

            if (nodeActive) {
              for (const lora of Array.isArray(value) ? value : []) {
                if (lora?.name && lora.active !== false) activeNames.add(lora.name);
              }
              for (const chainNode of getConnectedInputLoraChainNodes(sourceNode)) {
                for (const name of collectActiveLorasFromChain(chainNode)) {
                  activeNames.add(name);
                }
              }
            }

            updateConnectedTriggerWords(sourceNode, activeNames);
          };

          hostWidget.callback = (value) => {
            syncTextFromList(value);
            syncTriggerWordsFromList(value);
          };

          // The interior loader's own list callback no longer runs (its widget
          // is link-fed), so the trigger words are refreshed once when the host
          // is live: saved tag values can be older than the library.
          setTimeout(() => {
            try {
              syncTriggerWordsFromList(hostWidget.value);
            } catch (error) {
              console.error("[LoraManager] Could not sync trigger words:", error);
            }
          }, 0);

          return hostWidget;
        });

        return result;
      },
    };
  },
});
