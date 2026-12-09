import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  getAllGraphNodes,
  getLinkFromGraph,
  getWidgetByName,
} from "./utils.js";
import { t } from "./i18n.js";

const NODE_CLASS = "Model Sampling Preset (LoraManager)";
const LOADER_WIDGETS = {
  CheckpointLoaderSimple: "ckpt_name",
  "Checkpoint Loader (LoraManager)": "ckpt_name",
  UNETLoader: "unet_name",
  "Unet Loader (LoraManager)": "unet_name",
};
const VALUE_WIDGETS = {
  steps: "steps",
  cfg: "cfg",
  sampler: "sampler_name",
  scheduler: "scheduler",
};
/** Preset fields whose value must exist in this install before it is applied. */
const INSTALLED_FIELDS = new Set(["sampler", "scheduler"]);
const PRESETS_URL = "/api/lm/checkpoints/sampling-presets";
const OVERRIDES_URL = "/api/lm/checkpoints/sampling-presets/overrides";
const OVERRIDE_SAVE_DELAY_MS = 600;
const STATUS_WIDGET_NAME = "lm_sampling_status";
const STATUS_MARGIN = 15;
const STATUS_LINE_HEIGHT = 15;
const STATUS_MAX_LINES = 3;
const STATUS_FONT = "12px sans-serif";
const STATUS_FLASH_MS = 2400;

function showMessage(severity, detail) {
  app.extensionManager?.toast?.add({
    severity,
    summary: severity === "error"
      ? t("samplingPreset.errorTitle", "Error")
      : t("samplingPreset.toastTitle", "Sampling Preset"),
    detail,
    life: 3000,
  });
}

function linkedSource(node, input) {
  const link = getLinkFromGraph(node.graph, input?.link);
  if (!link) return null;
  return node.graph?.getNodeById?.(link.origin_id) || null;
}

function sourceModelName(source, visited = new Set()) {
  if (!source || visited.has(source)) return "";
  visited.add(source);

  const nodeKind = source.comfyClass || source.type;
  const loaderWidget = LOADER_WIDGETS[nodeKind];
  if (loaderWidget) {
    const control = getWidgetByName(source, "control_after_generate");
    if (control && control.value !== "fixed") return "";
    return getWidgetByName(source, loaderWidget)?.value || "";
  }

  const linkedInputs = (source.inputs || []).filter(
    (input) => input?.link != null && ["MODEL", "*"].includes(input.type),
  );
  if (linkedInputs.length !== 1) return "";
  return sourceModelName(linkedSource(source, linkedInputs[0]), visited);
}

export function resolveSourceModelName(node) {
  const modelInput = node?.inputs?.find((input) => input?.name === "model");
  return sourceModelName(linkedSource(node, modelInput));
}

/** Model identity used by the preset endpoints. */
function modelIdentity(node) {
  const modelName = resolveSourceModelName(node);
  if (modelName) return { name: modelName };
  const lastExecution = node.__lmLastSamplingExecution;
  return lastExecution?.file_path ? { file_path: lastExecution.file_path } : null;
}

/** Whether two identities point at the same model. */
function sameIdentity(left, right) {
  if (!left || !right) return false;
  return Boolean(
    (left.name && left.name === right.name) ||
      (left.file_path && left.file_path === right.file_path),
  );
}

function currentValues(node) {
  return Object.fromEntries(
    Object.entries(VALUE_WIDGETS).map(([field, widgetName]) => [
      field,
      getWidgetByName(node, widgetName)?.value,
    ]),
  );
}

function widgetOptions(widget) {
  const values = widget?.options?.values;
  return Array.isArray(values) ? values : [];
}

/**
 * Resolve a preset value against the combo options of this install.
 *
 * A value that names an installed sampler/scheduler is used as-is. A missing
 * value whose last path segment is installed is a category alias: RES4LYF
 * exposes `multistep/res_3m` in its own node while its native registration is
 * `res_3m`, and `process_sampler_name` treats the prefix as display grouping.
 * The alias is only used when the exact name is absent, and the caller reports
 * it so the applied value never changes silently.
 */
function resolveInstalledValue(widget, candidate, { allowAlias = false } = {}) {
  const options = widgetOptions(widget);
  if (!candidate || !options.length || options.includes(candidate)) {
    return { value: candidate, alias: "", missing: "" };
  }
  if (allowAlias) {
    const alias =
      typeof candidate === "string" && candidate.includes("/")
        ? candidate.split("/").pop()
        : "";
    if (alias && options.includes(alias)) {
      return { value: alias, alias: candidate, missing: "" };
    }
  }
  return { value: null, alias: "", missing: candidate };
}

function setWidgetValues(node, values, { partial = false } = {}) {
  node.__lmApplyingSamplingPreset = true;
  try {
    for (const [field, widgetName] of Object.entries(VALUE_WIDGETS)) {
      if (partial && values?.[field] == null) continue;
      const widget = getWidgetByName(node, widgetName);
      if (widget && values?.[field] != null) widget.value = values[field];
    }
  } finally {
    node.__lmApplyingSamplingPreset = false;
  }
  node.setDirtyCanvas?.(true, true);
}

function renderStatus(node) {
  const widget = node.__lmSamplingStatusWidget;
  if (!widget) return;
  const lines = [...(node.__lmSamplingStatusLines || [])];
  if (node.__lmSamplingTransientStatus) lines.push(node.__lmSamplingTransientStatus);
  const text = lines.filter(Boolean).join(" · ");
  if (widget.value === text) return;
  widget.value = text;
  updateStatusRowHeight(node, text);
  widget.triggerDraw?.();
  node.setDirtyCanvas?.(true, true);
}

/** Resolve a theme token to a canvas colour without hard-coding one. */
let resolvedThemeColor = { value: "", at: 0 };

function themeColor(variable) {
  const now = Date.now();
  if (resolvedThemeColor.value && now - resolvedThemeColor.at < 5000) {
    return resolvedThemeColor.value;
  }
  let value = "";
  try {
    const probe = document.createElement("span");
    probe.style.display = "none";
    probe.style.color = `var(${variable})`;
    document.body.appendChild(probe);
    value = getComputedStyle(probe).color || "";
    probe.remove();
  } catch {
    value = "";
  }
  resolvedThemeColor = { value, at: now };
  return value;
}

let statusMeasureContext = null;

function statusTextWidth(text) {
  if (statusMeasureContext === null) {
    try {
      statusMeasureContext = document.createElement("canvas").getContext("2d");
    } catch {
      statusMeasureContext = false;
    }
    if (statusMeasureContext) statusMeasureContext.font = STATUS_FONT;
  }
  if (!statusMeasureContext) return text.length * 6.2;
  return statusMeasureContext.measureText(text).width;
}

function endEllipsis(text, maxWidth) {
  if (statusTextWidth(text) <= maxWidth) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (statusTextWidth(`${text.slice(0, mid)}…`) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return `${text.slice(0, low)}…`;
}

/** Wrap the status to the widget content width, capped at STATUS_MAX_LINES. */
function statusLines(text, width) {
  const maxWidth = Math.max(0, width - STATUS_MARGIN * 2);
  if (!text || maxWidth <= 0) return [];
  const lines = [];
  let current = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (statusTextWidth(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = "";
    }
    if (statusTextWidth(word) > maxWidth) {
      lines.push(endEllipsis(word, maxWidth));
    } else {
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > STATUS_MAX_LINES) {
    const tail = lines.slice(STATUS_MAX_LINES - 1).join(" ");
    lines.length = STATUS_MAX_LINES - 1;
    lines.push(endEllipsis(tail, maxWidth));
  }
  return lines;
}

function statusRowHeight(text, width) {
  const lines = statusLines(text, width);
  return lines.length ? lines.length * STATUS_LINE_HEIGHT + 4 : 0;
}

function updateStatusRowHeight(node, text) {
  const width = node.__lmSamplingStatusWidget?.width || node.size?.[0] || 300;
  const next = statusRowHeight(text, width);
  const previous = node.__lmStatusRowHeight || 0;
  if (next === previous) return;
  node.__lmStatusRowHeight = next;
  if (!node.size) return;
  const delta = next - previous;
  const natural = node.computeSize?.()[1] ?? 0;
  const target = Math.max(node.size[1] + delta, natural);
  if (Math.abs(target - node.size[1]) > 0.5) {
    node.setSize?.([node.size[0], target]);
    node.graph?.setDirtyCanvas?.(false, true);
  }
}

/** Draw the status line inside its widget row (canvas and Vue node renderers). */
function drawStatusText(ctx, text, width, y) {
  const lines = statusLines(text, width);
  if (!lines.length) return;
  ctx.save();
  ctx.font = STATUS_FONT;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle =
    themeColor("--lm-fg-muted") ||
    globalThis.LiteGraph?.WIDGET_SECONDARY_TEXT_COLOR ||
    ctx.fillStyle;
  lines.forEach((line, index) => {
    ctx.fillText(
      line,
      STATUS_MARGIN,
      y + 2 + STATUS_LINE_HEIGHT * (index + 0.5),
    );
  });
  ctx.restore();
}

function setStatusLines(node, lines) {
  node.__lmSamplingStatusLines = (lines || []).filter(Boolean);
  renderStatus(node);
}

function flashStatus(node, text, delay = STATUS_FLASH_MS) {
  clearTimeout(node.__lmSamplingStatusTimer);
  node.__lmSamplingTransientStatus = text;
  renderStatus(node);
  node.__lmSamplingStatusTimer = setTimeout(() => {
    if (node.__lmSamplingTransientStatus !== text) return;
    node.__lmSamplingTransientStatus = "";
    renderStatus(node);
  }, delay);
}

function aliasMessage(value, replacement) {
  return t(
    "samplingPreset.samplerAliased",
    "Sampler {value} → {replacement} (category alias)",
    { value, replacement },
  );
}

function unavailableMessage(field, value, replacement) {
  if (field === "sampler") {
    return t(
      "samplingPreset.samplerUnavailable",
      "Sampler {value} is not installed; kept {replacement}",
      { value, replacement },
    );
  }
  return t(
    "samplingPreset.schedulerUnavailable",
    "Scheduler {value} is not installed; kept {replacement}",
    { value, replacement },
  );
}

/** Warn once per distinct set of missing values, not on every re-apply. */
function showMissingToast(node, missing) {
  const signature = missing.map((item) => `${item.field}:${item.value}`).join("|");
  if (!signature) {
    node.__lmSamplingMissingSignature = "";
    return;
  }
  if (node.__lmSamplingMissingSignature === signature) return;
  node.__lmSamplingMissingSignature = signature;
  showMessage(
    "warn",
    t(
      "samplingPreset.missingDetail",
      "Some preset values are not installed. Install the custom node that provides them, or choose an installed value and save a custom preset.",
    ),
  );
}

export async function applySelectedPreset(node) {
  const presetWidget = getWidgetByName(node, "preset");
  const preset = presetWidget?.value;
  updateActionButton(node);
  if (!preset || preset === "manual") {
    node.__lmSamplingMissingSignature = "";
    setStatusLines(node, []);
    return;
  }

  const modelName = resolveSourceModelName(node);
  if (!modelName) return;

  const requestId = (node.__lmSamplingPresetRequest || 0) + 1;
  node.__lmSamplingPresetRequest = requestId;
  try {
    const response = await api.fetchApi(
      `${PRESETS_URL}?name=${encodeURIComponent(modelName)}`,
    );
    const data = await response.json();
    if (!response.ok || data.success === false) {
      throw new Error(
        data.error ||
          t("samplingPreset.loadFailed", "Failed to load sampling preset"),
      );
    }
    if (node.__lmSamplingPresetRequest !== requestId) return;

    node.__lmSamplingOverrides = data.recommended?.overrides || {};
    updateActionButton(node);

    const presetValues = preset === "custom" ? data.custom : data.recommended?.values;
    const status = [];
    if (preset === "custom" && !data.custom) {
      status.push(
        t(
          "samplingPreset.noCustomPreset",
          "No custom preset for this model; values kept",
        ),
      );
    }
    if (
      preset === "recommended" &&
      Object.keys(presetValues || {}).length === 0
    ) {
      status.push(
        t(
          "samplingPreset.noRecommendedPreset",
          "No recommended sampling preset for this model; values kept",
        ),
      );
    }

    const values = {};
    const missing = [];
    if (presetValues) {
      for (const [field, widgetName] of Object.entries(VALUE_WIDGETS)) {
        const raw = presetValues[field];
        if (raw == null) continue;
        const widget = getWidgetByName(node, widgetName);
        if (!widget) continue;
        if (!INSTALLED_FIELDS.has(field)) {
          values[field] = raw;
          continue;
        }
        const picked = resolveInstalledValue(widget, raw, {
          allowAlias: field === "sampler",
        });
        if (picked.missing) {
          missing.push({ field, value: picked.missing, kept: widget.value });
          continue;
        }
        values[field] = picked.value;
        if (picked.alias) {
          status.push(`↪ ${aliasMessage(picked.alias, picked.value)}`);
        }
      }
      setWidgetValues(node, values, { partial: true });
    }
    for (const item of missing) {
      status.push(`⚠ ${unavailableMessage(item.field, item.value, item.kept)}`);
    }
    showMissingToast(node, missing);
    setStatusLines(node, status);
  } catch (error) {
    console.error("LoRA Manager: failed to apply sampling preset", error);
    showMessage("error", error.message);
  }
}

function refreshConnectedPresetNodes() {
  for (const { node } of getAllGraphNodes()) {
    if (node.comfyClass === NODE_CLASS) void applySelectedPreset(node);
  }
}

const saveButtonLabel = () =>
  t("samplingPreset.saveButton", "Save as Custom Preset");

const restoreButtonLabel = () =>
  t("samplingPreset.restoreButton", "Restore recommended");

function setSaveButtonState(node, label, disabled) {
  const button = node.__lmSamplingSaveButton;
  if (!button) return;
  button.label = label;
  button.disabled = disabled;
  button.options = { ...(button.options || {}), disabled };
  node.setDirtyCanvas?.(true, true);
}

/** The action button follows the selected preset: restore or save a custom preset. */
function updateActionButton(node) {
  if (node.__lmSamplingRestoring) return;
  const preset = getWidgetByName(node, "preset")?.value;
  if (preset === "recommended") {
    const hasOverrides = Object.keys(node.__lmSamplingOverrides || {}).length > 0;
    setSaveButtonState(node, restoreButtonLabel(), !hasOverrides);
    return;
  }
  setSaveButtonState(node, saveButtonLabel(), false);
}

/** Drop queued override writes when the mode or the selection changes. */
function cancelPendingOverrides(node) {
  clearTimeout(node.__lmSamplingOverrideTimer);
  node.__lmSamplingOverrideTimer = null;
  node.__lmSamplingPendingOverrides = {};
  node.__lmSamplingOverrideGeneration = (node.__lmSamplingOverrideGeneration || 0) + 1;
}

function resetSaveButton(node) {
  cancelPendingOverrides(node);
  clearTimeout(node.__lmSamplingSaveResetTimer);
  node.__lmSamplingSaveResetTimer = null;
  node.__lmSamplingSaveOperation = (node.__lmSamplingSaveOperation || 0) + 1;
  updateActionButton(node);
}

/** Brief confirmation on the action button; it reverts to the mode's action. */
function flashActionButton(node, label, delay = 1800) {
  if (getWidgetByName(node, "preset")?.value !== "recommended") {
    updateActionButton(node);
    return;
  }
  const operation = (node.__lmSamplingSaveOperation || 0) + 1;
  node.__lmSamplingSaveOperation = operation;
  clearTimeout(node.__lmSamplingSaveResetTimer);
  setSaveButtonState(node, label, true);
  node.__lmSamplingSaveResetTimer = setTimeout(() => {
    if (node.__lmSamplingSaveOperation === operation) {
      updateActionButton(node);
    }
  }, delay);
}

function finishSaveButton(node, operation, label, delay) {
  setSaveButtonState(node, label, true);
  node.__lmSamplingSaveResetTimer = setTimeout(() => {
    if (node.__lmSamplingSaveOperation === operation) {
      updateActionButton(node);
    }
  }, delay);
}

async function saveCustomPreset(node) {
  if (node.__lmSamplingSaveInProgress) return;
  resetSaveButton(node);
  const operation = node.__lmSamplingSaveOperation;
  const identity = modelIdentity(node);
  if (!identity) {
    showMessage(
      "warn",
      t(
        "samplingPreset.connectModelFirst",
        "Connect a model or run the node once before saving",
      ),
    );
    finishSaveButton(
      node,
      operation,
      t("samplingPreset.saveFailed", "Save Failed"),
      2500,
    );
    return;
  }

  node.__lmSamplingSaveInProgress = true;
  setSaveButtonState(node, t("samplingPreset.saving", "Saving…"), true);
  try {
    const response = await api.fetchApi(
      "/api/lm/checkpoints/sampling-presets/custom",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...identity, preset: currentValues(node) }),
      },
    );
    const data = await response.json();
    if (!response.ok || data.success === false) {
      throw new Error(
        data.error ||
          t(
            "samplingPreset.saveFailedDetail",
            "Failed to save custom sampling preset",
          ),
      );
    }
    const presetWidget = getWidgetByName(node, "preset");
    if (presetWidget && presetWidget.value !== "custom") {
      node.__lmApplyingSamplingPreset = true;
      presetWidget.value = "custom";
      node.__lmApplyingSamplingPreset = false;
    }
    if (node.__lmSamplingSaveOperation === operation) {
      finishSaveButton(
        node,
        operation,
        t("samplingPreset.saved", "✓ Saved"),
        1800,
      );
    }
  } catch (error) {
    console.error("LoRA Manager: failed to save custom sampling preset", error);
    if (node.__lmSamplingSaveOperation === operation) {
      finishSaveButton(
        node,
        operation,
        t("samplingPreset.saveFailed", "Save Failed"),
        2500,
      );
    }
    showMessage("error", error.message);
  } finally {
    node.__lmSamplingSaveInProgress = false;
  }
}

async function restoreRecommended(node) {
  if (node.__lmSamplingRestoring) return;
  if (!Object.keys(node.__lmSamplingOverrides || {}).length) return;
  const identity = modelIdentity(node);
  if (!identity) {
    showMessage(
      "warn",
      t(
        "samplingPreset.connectModelFirst",
        "Connect a model or run the node once before saving",
      ),
    );
    return;
  }

  node.__lmSamplingRestoring = true;
  cancelPendingOverrides(node);
  clearTimeout(node.__lmSamplingSaveResetTimer);
  node.__lmSamplingSaveResetTimer = null;
  node.__lmSamplingSaveOperation = (node.__lmSamplingSaveOperation || 0) + 1;
  setSaveButtonState(node, t("samplingPreset.restoring", "Restoring…"), true);
  try {
    const response = await api.fetchApi(OVERRIDES_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...identity, reset: true }),
    });
    const data = await response.json();
    if (!response.ok || data.success === false) {
      throw new Error(
        data.error ||
          t(
            "samplingPreset.restoreFailed",
            "Failed to restore recommended settings",
          ),
      );
    }
    node.__lmSamplingOverrides = {};
    await applySelectedPreset(node);
    flashStatus(
      node,
      t("samplingPreset.restored", "Restored the inferred recommended values"),
    );
  } catch (error) {
    console.error("LoRA Manager: failed to restore recommended preset", error);
    showMessage("error", error.message);
  } finally {
    node.__lmSamplingRestoring = false;
    updateActionButton(node);
  }
}

async function saveOverride(node, changes, identity, generation) {
  try {
    const response = await api.fetchApi(OVERRIDES_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...identity, overrides: changes }),
    });
    const data = await response.json();
    if (!response.ok || data.success === false) {
      throw new Error(
        data.error ||
          t(
            "samplingPreset.overrideFailed",
            "Failed to save recommended settings",
          ),
      );
    }
    if (node.__lmSamplingOverrideGeneration !== generation) return;
    // The model may have changed while the request was in flight.
    if (!sameIdentity(modelIdentity(node), identity)) return;
    node.__lmSamplingOverrides = {
      ...(node.__lmSamplingOverrides || {}),
      ...changes,
      ...(data.recommended?.overrides || {}),
    };
    flashActionButton(node, t("samplingPreset.updated", "✓ Updated"));
    flashStatus(
      node,
      t("samplingPreset.overrideSaved", "Recommended settings updated"),
    );
  } catch (error) {
    if (node.__lmSamplingOverrideGeneration !== generation) return;
    console.error("LoRA Manager: failed to save recommended override", error);
    showMessage("error", error.message);
    // The edit could not be stored; fall back to what the preset still says.
    await applySelectedPreset(node);
    flashActionButton(node, t("samplingPreset.updateFailed", "Update Failed"), 2500);
  }
}

/** Editing a recommended value stores a per-model override, not a mode switch. */
function scheduleOverrideSave(node, field, value) {
  const identity = modelIdentity(node);
  if (!identity) {
    showMessage(
      "warn",
      t(
        "samplingPreset.connectModelFirst",
        "Connect a model or run the node once before saving",
      ),
    );
    void applySelectedPreset(node);
    return;
  }

  node.__lmSamplingPendingOverrides = {
    ...(node.__lmSamplingPendingOverrides || {}),
    [field]: value,
  };
  clearTimeout(node.__lmSamplingOverrideTimer);
  const generation = (node.__lmSamplingOverrideGeneration || 0) + 1;
  node.__lmSamplingOverrideGeneration = generation;
  node.__lmSamplingOverrideTimer = setTimeout(() => {
    node.__lmSamplingOverrideTimer = null;
    const changes = node.__lmSamplingPendingOverrides || {};
    node.__lmSamplingPendingOverrides = {};
    if (Object.keys(changes).length) {
      void saveOverride(node, changes, identity, generation);
    }
  }, OVERRIDE_SAVE_DELAY_MS);
}

async function handleSaveAction(node) {
  const preset = getWidgetByName(node, "preset")?.value;
  if (preset === "recommended") {
    await restoreRecommended(node);
    return;
  }
  await saveCustomPreset(node);
}

function handleValueChange(node, field, value) {
  const presetWidget = getWidgetByName(node, "preset");
  const preset = presetWidget?.value;
  if (preset === "recommended") {
    scheduleOverrideSave(node, field, value);
    return;
  }
  if (preset !== "manual") {
    // Editing a custom preset value is a draft until it is saved.
    node.__lmApplyingSamplingPreset = true;
    presetWidget.value = "manual";
    node.__lmApplyingSamplingPreset = false;
    resetSaveButton(node);
  }
}

function setupSamplingNode(node) {
  const presetWidget = getWidgetByName(node, "preset");
  if (!presetWidget) return;

  const originalPresetCallback = presetWidget.callback;
  presetWidget.callback = function (value, ...args) {
    const result = originalPresetCallback?.call(this, value, ...args);
    if (!node.__lmApplyingSamplingPreset) {
      resetSaveButton(node);
      void applySelectedPreset(node);
    }
    return result;
  };

  for (const [field, widgetName] of Object.entries(VALUE_WIDGETS)) {
    const widget = getWidgetByName(node, widgetName);
    if (!widget) continue;
    const originalCallback = widget.callback;
    widget.callback = function (value, ...args) {
      const result = originalCallback?.call(this, value, ...args);
      if (!node.__lmApplyingSamplingPreset) {
        handleValueChange(node, field, value);
      }
      return result;
    };
  }

  const saveButton = node.addWidget(
    "button",
    saveButtonLabel(),
    null,
    () => void handleSaveAction(node),
  );
  saveButton.serialize = false;
  const stopPropagation = (event) => event?.stopPropagation();
  saveButton.options = {
    ...(saveButton.options || {}),
    disabled: false,
    onPointerdown: stopPropagation,
    onPointermove: stopPropagation,
    onPointerup: stopPropagation,
    onClick: stopPropagation,
  };
  saveButton.onPointerDown = (pointer, _node, canvas) => {
    pointer.onClick = (event) => {
      event?.preventDefault();
      event?.stopPropagation();
      if (saveButton.disabled) return;
      saveButton.clicked = true;
      canvas?.setDirty(true);
      void handleSaveAction(node);
    };
    return true;
  };
  node.__lmSamplingSaveButton = saveButton;
  updateActionButton(node);

  const statusWidget = node.addWidget(
    "text",
    STATUS_WIDGET_NAME,
    "",
    () => {},
    { serialize: false },
  );
  statusWidget.serialize = false;
  statusWidget.onClick = () => {};
  statusWidget.draw = function (ctx, _node, width, y) {
    drawStatusText(ctx, this.value, width, y);
  };
  statusWidget.computeSize = (width) => [width, node.__lmStatusRowHeight || 0];
  node.__lmStatusRowHeight = 0;
  node.__lmSamplingStatusWidget = statusWidget;

  const onRemoved = node.onRemoved;
  node.onRemoved = function () {
    clearTimeout(node.__lmSamplingSaveResetTimer);
    clearTimeout(node.__lmSamplingStatusTimer);
    clearTimeout(node.__lmSamplingOverrideTimer);
    node.__lmSamplingSaveOperation = (node.__lmSamplingSaveOperation || 0) + 1;
    return onRemoved?.apply(this, arguments);
  };
}

app.registerExtension({
  name: "LoraManager.ModelSamplingPreset",

  setup() {
    api.addEventListener("lm_model_sampling_preset", (event) => {
      const detail = event.detail || {};
      const nodeId = String(detail.id ?? "").split(":").pop();
      const match = getAllGraphNodes().find(
        ({ node }) => node.comfyClass === NODE_CLASS && String(node.id) === nodeId,
      );
      if (!match || getWidgetByName(match.node, "preset")?.value === "manual") return;

      match.node.__lmLastSamplingExecution = {
        file_path: detail.file_path || "",
        model_name: detail.model_name || "",
      };
      setWidgetValues(match.node, detail.values || {}, { partial: true });
      const warnings = (detail.warnings || []).slice(-2);
      for (const warning of warnings) {
        console.warn(`LoRA Manager: ${warning}`);
      }
      if (warnings.length) setStatusLines(match.node, warnings);
    });
  },

  beforeRegisterNodeDef(nodeType, nodeData) {
    const nodeKind = nodeData.name;
    if (nodeKind === NODE_CLASS) {
      const onNodeCreated = nodeType.prototype.onNodeCreated;
      nodeType.prototype.onNodeCreated = function () {
        const result = onNodeCreated?.apply(this, arguments);
        setupSamplingNode(this);
        return result;
      };

      const onConnectionsChange = nodeType.prototype.onConnectionsChange;
      nodeType.prototype.onConnectionsChange = function (type, index, connected) {
        const result = onConnectionsChange?.apply(this, arguments);
        const input = this.inputs?.[index];
        if (type === 1 && connected && input?.name === "model") {
          void applySelectedPreset(this);
        }
        return result;
      };
      return;
    }

    const modelWidgetName = LOADER_WIDGETS[nodeKind];
    if (!modelWidgetName) return;
    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const result = onNodeCreated?.apply(this, arguments);
      const modelWidget = getWidgetByName(this, modelWidgetName);
      if (modelWidget) {
        const originalCallback = modelWidget.callback;
        modelWidget.callback = function (value, ...args) {
          const callbackResult = originalCallback?.call(this, value, ...args);
          refreshConnectedPresetNodes();
          return callbackResult;
        };
      }
      return result;
    };
  },
});
