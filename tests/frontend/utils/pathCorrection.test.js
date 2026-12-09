import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  APP_MODULE,
  API_MODULE,
  BASE_PATH_MODULE,
  UTILS_MODULE,
  SETTINGS_MODULE,
  USAGE_STATS_MODULE,
  appMock,
  apiMock,
  toastMock,
  preferences,
  registeredExtensions,
} = vi.hoisted(() => {
  const registeredExtensions = [];
  const appMock = {
    registerExtension: (ext) => registeredExtensions.push(ext),
  };
  const apiMock = {
    listeners: {},
    fetchApi: vi.fn(),
    addEventListener: (event, handler) => {
      (apiMock.listeners[event] ??= []).push(handler);
    },
  };
  const toastMock = vi.fn();
  const preferences = { autoPathCorrection: true, usageStatistics: true };
  return {
    APP_MODULE: new URL("../../../scripts/app.js", import.meta.url).pathname,
    API_MODULE: new URL("../../../scripts/api.js", import.meta.url).pathname,
    BASE_PATH_MODULE: new URL("../../../web/comfyui/base_path.js", import.meta.url).pathname,
    UTILS_MODULE: new URL("../../../web/comfyui/utils.js", import.meta.url).pathname,
    SETTINGS_MODULE: new URL("../../../web/comfyui/settings.js", import.meta.url).pathname,
    USAGE_STATS_MODULE: new URL("../../../web/comfyui/usage_stats.js", import.meta.url).pathname,
    appMock,
    apiMock,
    toastMock,
    preferences,
    registeredExtensions,
  };
});

vi.mock(APP_MODULE, () => ({ app: appMock }));
vi.mock(API_MODULE, () => ({ api: apiMock }));
vi.mock(BASE_PATH_MODULE, () => ({ lmUrl: (path) => path }));
vi.mock(UTILS_MODULE, () => ({ showToast: toastMock }));
vi.mock(SETTINGS_MODULE, () => ({
  getAutoPathCorrectionPreference: () => preferences.autoPathCorrection,
  getUsageStatisticsPreference: () => preferences.usageStatistics,
}));

function relativePathsResponse(relativePaths) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, relative_paths: relativePaths }),
  };
}

/**
 * Builds the parts of a litegraph node that path correction touches.
 * `options` is the widget's value list exactly as ComfyUI hands it to a combo.
 */
function makeNode({ comfyClass = "UNETLoader", widgetName = "unet_name", value, options }) {
  const widget = { name: widgetName, value };
  if (options !== undefined) {
    widget.options = { values: options };
  }
  const node = {
    comfyClass,
    widgets: [widget],
    widgets_values: [value],
    setDirtyCanvas: vi.fn(),
  };
  return { node, widget };
}

async function loadExtension() {
  vi.resetModules();
  registeredExtensions.length = 0;
  apiMock.listeners = {};
  toastMock.mockClear();
  preferences.autoPathCorrection = true;
  await import(USAGE_STATS_MODULE);
  const extension = registeredExtensions.find(
    (ext) => ext.name === "LoraManager.UsageStats"
  );
  expect(extension).toBeDefined();
  return extension;
}

describe("LoraManager.UsageStats path correction", () => {
  beforeEach(() => {
    apiMock.fetchApi.mockReset();
    delete global.fetch;
  });

  it("keeps a folder-relative value when LoraManager only offers a models-root path", async () => {
    // The bug: LM's index stores "diffusion_models/<dir>/<file>" for a diffusion
    // model, but UNETLoader's combo is relative to the diffusion_models folder.
    const extension = await loadExtension();
    const { node, widget } = makeNode({
      value: "Klein/model.safetensors",
      options: ["Klein/model.safetensors", "other/model.safetensors"],
    });
    apiMock.fetchApi.mockResolvedValue(
      relativePathsResponse(["diffusion_models/Klein/model.safetensors"])
    );

    await extension.loadedGraphNode(node);

    expect(apiMock.fetchApi).toHaveBeenCalledWith(
      "/lm/checkpoints/relative-paths?search=model.safetensors&limit=2"
    );
    expect(widget.value).toBe("Klein/model.safetensors");
    expect(node.setDirtyCanvas).not.toHaveBeenCalled();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("still applies a correction the widget lists", async () => {
    const extension = await loadExtension();
    const { node, widget } = makeNode({
      comfyClass: "LoraLoader",
      widgetName: "lora_name",
      value: "old/thing.safetensors",
      options: ["DMD2/thing.safetensors", "old/thing.safetensors"],
    });
    apiMock.fetchApi.mockResolvedValue(
      relativePathsResponse(["DMD2/thing.safetensors"])
    );

    await extension.loadedGraphNode(node);

    expect(apiMock.fetchApi).toHaveBeenCalledWith(
      "/lm/loras/relative-paths?search=thing.safetensors&limit=2"
    );
    expect(widget.value).toBe("DMD2/thing.safetensors");
    expect(node.setDirtyCanvas).toHaveBeenCalledWith(true);
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ severity: "info" })
    );
  });

  it("does not block correction on a widget without a value list", async () => {
    const extension = await loadExtension();
    const { node, widget } = makeNode({ value: "old/model.safetensors" });
    apiMock.fetchApi.mockResolvedValue(
      relativePathsResponse(["Klein/model.safetensors"])
    );

    await extension.loadedGraphNode(node);

    expect(widget.value).toBe("Klein/model.safetensors");
  });

  it("leaves an already-correct value untouched", async () => {
    const extension = await loadExtension();
    const { node, widget } = makeNode({
      value: "Klein/model.safetensors",
      options: ["Klein/model.safetensors"],
    });
    apiMock.fetchApi.mockResolvedValue(
      relativePathsResponse(["Klein/model.safetensors"])
    );

    await extension.loadedGraphNode(node);

    expect(widget.value).toBe("Klein/model.safetensors");
    expect(node.setDirtyCanvas).not.toHaveBeenCalled();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("does nothing when auto path correction is disabled", async () => {
    const extension = await loadExtension();
    preferences.autoPathCorrection = false;
    const { node } = makeNode({
      value: "old/model.safetensors",
      options: ["Klein/model.safetensors"],
    });

    await extension.loadedGraphNode(node);

    expect(apiMock.fetchApi).not.toHaveBeenCalled();
  });

  it("ignores node types that are not path-correction targets", async () => {
    const extension = await loadExtension();
    const { node } = makeNode({
      comfyClass: "KSampler",
      widgetName: "sampler_name",
      value: "euler",
    });

    await extension.loadedGraphNode(node);

    expect(apiMock.fetchApi).not.toHaveBeenCalled();
  });
});
