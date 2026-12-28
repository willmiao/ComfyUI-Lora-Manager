import { beforeEach, describe, expect, it, vi } from "vitest";

const { APP_MODULE, UTILS_MODULE, TARGET_MODULE } = vi.hoisted(() => ({
  APP_MODULE: new URL("../../../scripts/app.js", import.meta.url).pathname,
  UTILS_MODULE: new URL("../../../web/comfyui/utils.js", import.meta.url).pathname,
  TARGET_MODULE: new URL(
    "../../../web/comfyui/save_image_extra_output.js",
    import.meta.url
  ).pathname,
}));

vi.mock(APP_MODULE, () => ({
  app: {
    graph: {},
    registerExtension: vi.fn(),
  },
}));

vi.mock(UTILS_MODULE, () => ({
  chainCallback: (proto, name, fn) => {
    const existing = proto[name];
    proto[name] = function (...args) {
      existing?.apply(this, args);
      fn.apply(this, args);
    };
  },
  getAllGraphNodes: vi.fn(() => []),
  getWidgetByName: (node, name) => node.widgets?.find((w) => w.name === name),
}));

describe("SaveImageExtraOutput filename_prefix serialization", () => {
  let app;
  let utils;
  let extension;

  beforeEach(async () => {
    vi.resetModules();
    await import(TARGET_MODULE);
    ({ app } = await import(APP_MODULE));
    utils = await import(UTILS_MODULE);
    extension = app.registerExtension.mock.calls[0][0];
  });

  async function createSaveNode(prefixValue) {
    const nodeType = { prototype: {} };
    await extension.beforeRegisterNodeDef(nodeType, {
      name: "Save Image (LoraManager)",
    });

    const node = {
      widgets: [{ name: "filename_prefix", value: prefixValue }],
    };
    nodeType.prototype.onNodeCreated.call(node);
    return node.widgets[0];
  }

  it("passes %date:...% through unchanged so the backend resolves it at save time", async () => {
    const widget = await createSaveNode("MOSS/%date:yy-MM-dd_hh-mm-ss%");

    expect(widget.serializeValue()).toBe("MOSS/%date:yy-MM-dd_hh-mm-ss%");
  });

  it("passes date formats containing dots through without treating them as node placeholders", async () => {
    const widget = await createSaveNode("MOSS/%date:yyyy.M.d%");

    expect(widget.serializeValue()).toBe("MOSS/%date:yyyy.M.d%");
  });

  it("still resolves %NodeTitle.WidgetName% placeholders from the graph", async () => {
    utils.getAllGraphNodes.mockReturnValue([
      {
        node: {
          title: "KSampler",
          properties: {},
          widgets: [{ name: "seed", value: 12345 }],
        },
      },
    ]);

    const widget = await createSaveNode("gen_%KSampler.seed%_%date:yyyy%");

    expect(widget.serializeValue()).toBe("gen_12345_%date:yyyy%");
  });

  it("leaves backend-only patterns like %seed% untouched", async () => {
    const widget = await createSaveNode("out_%seed%");
    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(widget.serializeValue()).toBe("out_%seed%");
  });
});


describe("SaveImageExtraOutput format options after loading a workflow", () => {
  const WIDGETS = [
    "filename_prefix", "file_format", "lossless_webp", "quality", "webp_method",
    "jpeg_subsampling", "embed_workflow", "save_with_metadata",
    "add_loras_to_prompt", "add_counter_to_filename", "save_as_recipe",
  ];
  let extension;

  beforeEach(async () => {
    vi.resetModules();
    await import(TARGET_MODULE);
    const { app } = await import(APP_MODULE);
    extension = app.registerExtension.mock.calls.at(-1)[0];
  });

  async function load(format) {
    const nodeType = { prototype: {} };
    await extension.beforeRegisterNodeDef(nodeType, { name: "Save Image (LoraManager)" });
    const values = ["p", format, true, 100, 4, 2, true, true, false, true, false];
    const node = {
      widgets: WIDGETS.map((name, i) => ({ name, value: values[i] })),
    };
    nodeType.prototype.onConfigure.call(node, {});
    return Object.fromEntries(node.widgets.map((w) => [w.name, w]));
  }

  it("shows webp_method after loading a webp workflow", async () => {
    const widgets = await load("webp");
    expect(widgets.webp_method.hidden).toBe(false);
    expect(widgets.webp_method.disabled).toBe(false);
    expect(widgets.jpeg_subsampling.hidden).toBe(true);
    expect(widgets.jpeg_subsampling.disabled).toBe(true);
  });

  it("shows jpeg_subsampling after loading a jpeg workflow", async () => {
    const widgets = await load("jpeg");
    expect(widgets.webp_method.hidden).toBe(true);
    expect(widgets.jpeg_subsampling.hidden).toBe(false);
    expect(widgets.jpeg_subsampling.disabled).toBe(false);
  });
});

describe("SaveImageExtraOutput widget values of earlier versions", () => {
  const WIDGETS = [
    "filename_prefix", "file_format", "lossless_webp", "quality", "webp_method",
    "jpeg_subsampling", "embed_workflow", "save_with_metadata",
    "add_loras_to_prompt", "add_counter_to_filename", "save_as_recipe",
  ];
  let extension;

  beforeEach(async () => {
    vi.resetModules();
    await import(TARGET_MODULE);
    const { app } = await import(APP_MODULE);
    extension = app.registerExtension.mock.calls.at(-1)[0];
  });

  /** Load a workflow node the way LiteGraph does: values by position, then onConfigure. */
  async function load(info) {
    const nodeType = { prototype: {} };
    await extension.beforeRegisterNodeDef(nodeType, { name: "Save Image (LoraManager)" });
    const node = {
      widgets: WIDGETS.map((name, i) => ({ name, value: info.widgets_values?.[i] })),
    };
    nodeType.prototype.onConfigure.call(node, info);
    return node.widgets.map((w) => w.value);
  }

  it.each([
    [6, ["p", "jpeg", false, 90, true, false],
      ["p", "jpeg", false, 90, 6, 0, true, true, false, false, false]],
    [7, ["p", "png", true, 100, true, false, true],
      ["p", "png", true, 100, 6, 0, true, false, false, true, false]],
    [8, ["p", "png", true, 100, false, true, false, true],
      ["p", "png", true, 100, 6, 0, false, true, false, false, true]],
    [10, ["p", "webp", true, 80, 4, 2, false, true, true, false],
      ["p", "webp", true, 80, 4, 2, false, true, false, true, false]],
  ])("moves the values of a %i-widget workflow to the right widgets", async (_n, saved, expected) => {
    expect(await load({ widgets_values: saved })).toEqual(expected);
  });

  it("leaves current workflows alone", async () => {
    const values = ["p", "webp", false, 80, 4, 2, true, false, true, false, true];
    expect(await load({ widgets_values: values })).toEqual(values);
  });

  it("prefers the named values when the workflow has them", async () => {
    const values = ["p", "png", true, 100, false, true];
    const named = {
      filename_prefix: "p", file_format: "png", lossless_webp: true, quality: 100,
      embed_workflow: false, add_counter_to_filename: true,
    };
    expect(await load({ widgets_values: values, widgets_values_named: named })).toEqual(
      ["p", "png", true, 100, 6, 0, false, true, false, true, false]
    );
  });

  it("repairs only the number widgets of a workflow saved again after shifting", async () => {
    const values = ["p", "png", true, 100, false, true, false, false, false, true, false];
    expect(await load({ widgets_values: values })).toEqual(
      ["p", "png", true, 100, 6, 0, false, false, false, true, false]
    );
  });

  it("accepts a node without saved values", async () => {
    await expect(load({})).resolves.toHaveLength(WIDGETS.length);
  });
});
