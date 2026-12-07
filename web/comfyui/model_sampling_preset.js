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

function currentValues(node) {
  return Object.fromEntries(
    Object.entries(VALUE_WIDGETS).map(([field, widgetName]) => [
      field,
      getWidgetByName(node, widgetName)?.value,
    ]),
  );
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

export async function applySelectedPreset(node) {
  const preset = getWidgetByName(node, "preset")?.value;
  if (preset === "manual") return;

  const modelName = resolveSourceModelName(node);
  if (!modelName) return;

  const requestId = (node.__lmSamplingPresetRequest || 0) + 1;
  node.__lmSamplingPresetRequest = requestId;
  try {
    const response = await api.fetchApi(
      `/api/lm/checkpoints/sampling-presets?name=${encodeURIComponent(modelName)}`,
    );
    const data = await response.json();
    if (!response.ok || data.success === false) {
      throw new Error(
        data.error ||
          t("samplingPreset.loadFailed", "Failed to load sampling preset"),
      );
    }
    if (node.__lmSamplingPresetRequest !== requestId) return;

    const values = preset === "custom"
      ? data.custom
      : data.recommended?.values;
    if (values) setWidgetValues(node, values, { partial: true });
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

function setSaveButtonState(node, label, disabled) {
  const button = node.__lmSamplingSaveButton;
  if (!button) return;
  button.label = label;
  button.disabled = disabled;
  button.options = { ...(button.options || {}), disabled };
  node.setDirtyCanvas?.(true, true);
}

function resetSaveButton(node) {
  clearTimeout(node.__lmSamplingSaveResetTimer);
  node.__lmSamplingSaveResetTimer = null;
  node.__lmSamplingSaveOperation = (node.__lmSamplingSaveOperation || 0) + 1;
  setSaveButtonState(node, saveButtonLabel(), false);
}

function finishSaveButton(node, operation, label, delay) {
  setSaveButtonState(node, label, true);
  node.__lmSamplingSaveResetTimer = setTimeout(() => {
    if (node.__lmSamplingSaveOperation === operation) {
      setSaveButtonState(node, saveButtonLabel(), false);
    }
  }, delay);
}

async function saveCustomPreset(node) {
  if (node.__lmSamplingSaveInProgress) return;
  resetSaveButton(node);
  const operation = node.__lmSamplingSaveOperation;
  const modelName = resolveSourceModelName(node);
  const lastExecution = node.__lmLastSamplingExecution;
  if (!modelName && !lastExecution?.file_path) {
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
    const identity = modelName
      ? { name: modelName }
      : { file_path: lastExecution.file_path };
    const response = await api.fetchApi("/api/lm/checkpoints/sampling-presets/custom", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...identity, preset: currentValues(node) }),
    });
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

  for (const widgetName of Object.values(VALUE_WIDGETS)) {
    const widget = getWidgetByName(node, widgetName);
    if (!widget) continue;
    const originalCallback = widget.callback;
    widget.callback = function (value, ...args) {
      const result = originalCallback?.call(this, value, ...args);
      if (
        !node.__lmApplyingSamplingPreset &&
        getWidgetByName(node, "preset")?.value !== "manual"
      ) {
        node.__lmApplyingSamplingPreset = true;
        presetWidget.value = "manual";
        node.__lmApplyingSamplingPreset = false;
        resetSaveButton(node);
      }
      return result;
    };
  }

  const saveButton = node.addWidget(
    "button",
    saveButtonLabel(),
    null,
    () => void saveCustomPreset(node),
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
      void saveCustomPreset(node);
    };
    return true;
  };
  node.__lmSamplingSaveButton = saveButton;
  setSaveButtonState(node, saveButtonLabel(), false);

  const onRemoved = node.onRemoved;
  node.onRemoved = function () {
    clearTimeout(node.__lmSamplingSaveResetTimer);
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
      for (const warning of detail.warnings || []) console.warn(`LoRA Manager: ${warning}`);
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
