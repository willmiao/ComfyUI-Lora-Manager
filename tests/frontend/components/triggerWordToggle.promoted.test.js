import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  APP_MODULE,
  API_MODULE,
  UTILS_MODULE,
  TAGS_WIDGET_MODULE,
  SETTINGS_MODULE,
  SUBGRAPH_PROMOTION_MODULE,
  TRIGGER_WORD_TOGGLE_MODULE,
} = vi.hoisted(() => ({
  APP_MODULE: new URL("../../../scripts/app.js", import.meta.url).pathname,
  API_MODULE: new URL("../../../scripts/api.js", import.meta.url).pathname,
  UTILS_MODULE: new URL("../../../web/comfyui/utils.js", import.meta.url).pathname,
  TAGS_WIDGET_MODULE: new URL("../../../web/comfyui/tags_widget.js", import.meta.url).pathname,
  SETTINGS_MODULE: new URL("../../../web/comfyui/settings.js", import.meta.url).pathname,
  SUBGRAPH_PROMOTION_MODULE: new URL(
    "../../../web/comfyui/subgraph_host_promotion.js",
    import.meta.url
  ).pathname,
  TRIGGER_WORD_TOGGLE_MODULE: new URL(
    "../../../web/comfyui/trigger_word_toggle.js",
    import.meta.url
  ).pathname,
}));

const extensionState = { current: null };
const getNodeFromGraphMock = vi.fn();

vi.mock(APP_MODULE, () => ({
  app: {
    registerExtension: vi.fn((extension) => {
      extensionState.current = extension;
    }),
    graph: {},
  },
}));

vi.mock(API_MODULE, () => ({
  api: { addEventListener: vi.fn() },
}));

vi.mock(UTILS_MODULE, () => ({
  CONVERTED_TYPE: "converted-widget",
  getNodeFromGraph: (...args) => getNodeFromGraphMock(...args),
  getWidgetSerializedValue: () => undefined,
}));

vi.mock(TAGS_WIDGET_MODULE, () => ({
  addTagsWidget: (node, name) => {
    const widget = { name, value: [] };
    node.widgets.push(widget);
    return { widget };
  },
}));

vi.mock(SETTINGS_MODULE, () => ({
  getWheelSensitivity: () => 0.02,
}));

vi.mock(SUBGRAPH_PROMOTION_MODULE, () => ({
  registerPromotedHost: vi.fn(),
  schedulePromotedHostRefresh: vi.fn(),
}));

function makeToggleNode() {
  return {
    id: 1,
    comfyClass: "TriggerWord Toggle (LoraManager)",
    widgets: [
      { name: "group_mode", value: false },
      { name: "default_active", value: true },
      { name: "allow_strength_adjustment", value: false },
    ],
    tagWidget: { name: "toggle_trigger_words", value: [] },
    __lmPromotedTagWidgets: new Set(),
  };
}

async function loadExtension() {
  await import(TRIGGER_WORD_TOGGLE_MODULE);
  return extensionState.current;
}

describe("trigger word updates on promoted copies", () => {
  beforeEach(() => {
    getNodeFromGraphMock.mockReset();
  });

  it("applies a backend update to the promoted tag widget as well", async () => {
    const extension = await loadExtension();
    const node = makeToggleNode();
    const hostWidget = {
      name: "toggle_trigger_words",
      value: [],
      node: {
        id: 20,
        widgets: [{ name: "default_active", value: true }],
      },
    };
    node.__lmPromotedTagWidgets.add(hostWidget);
    getNodeFromGraphMock.mockReturnValue(node);

    extension.handleTriggerWordUpdate("1", "root", "cat, dog", null);

    expect(node.tagWidget.value.map((tag) => tag.text)).toEqual(["cat", "dog"]);
    expect(hostWidget.value.map((tag) => tag.text)).toEqual(["cat", "dog"]);
  });

  it("uses the host's promoted option widgets when they exist", async () => {
    const extension = await loadExtension();
    const node = makeToggleNode();
    // Interior default_active is true; the promoted copy on the host is off.
    const hostWidget = {
      name: "toggle_trigger_words",
      value: [],
      node: {
        id: 20,
        widgets: [
          { name: "group_mode", value: false },
          { name: "default_active", value: false },
        ],
      },
    };
    node.__lmPromotedTagWidgets.add(hostWidget);
    getNodeFromGraphMock.mockReturnValue(node);

    extension.handleTriggerWordUpdate("1", "root", "cat", null);

    expect(node.tagWidget.value[0].active).toBe(true);
    expect(hostWidget.value[0].active).toBe(false);
  });

  it("leaves nodes without promoted copies alone", async () => {
    const extension = await loadExtension();
    const node = makeToggleNode();
    getNodeFromGraphMock.mockReturnValue(node);

    expect(() =>
      extension.handleTriggerWordUpdate("1", "root", "cat", null)
    ).not.toThrow();
    expect(node.tagWidget.value.map((tag) => tag.text)).toEqual(["cat"]);
  });
});
