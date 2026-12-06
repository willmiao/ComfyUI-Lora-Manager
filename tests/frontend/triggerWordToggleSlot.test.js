import { describe, expect, it, vi } from "vitest";

const { APP_MODULE, API_MODULE } = vi.hoisted(() => ({
  APP_MODULE: new URL("../../scripts/app.js", import.meta.url).pathname,
  API_MODULE: new URL("../../scripts/api.js", import.meta.url).pathname,
}));

vi.mock(APP_MODULE, () => ({
  app: {
    graph: {},
    canvas: { ds: { scale: 1 } },
    registerExtension: () => {},
    extensionManager: {
      toast: { add: () => {} },
      setting: { get: () => undefined, set: async () => {} },
    },
  },
}));
vi.mock(API_MODULE, () => ({ api: { addEventListener: () => {} } }));

import { ensureTriggerWordsWidgetSlot } from "../../web/comfyui/trigger_word_toggle.js";

function createNode() {
  return {
    inputs: [],
    addInput(name, type, extra = {}) {
      const input = { name, type, ...extra };
      this.inputs.push(input);
      return input;
    },
  };
}

describe("trigger word toggle widget slot", () => {
  it("adds the widget input slot the tag editor needs to be promotable", () => {
    const node = createNode();

    ensureTriggerWordsWidgetSlot(node);

    expect(node.inputs).toHaveLength(1);
    expect(node.inputs[0]).toMatchObject({
      name: "toggle_trigger_words",
      type: "TRIGGER_WORDS",
      widget: { name: "toggle_trigger_words" },
    });
  });

  it("does not add the slot twice", () => {
    const node = createNode();

    ensureTriggerWordsWidgetSlot(node);
    ensureTriggerWordsWidgetSlot(node);

    expect(node.inputs).toHaveLength(1);
  });

  it("leaves an existing widget slot alone", () => {
    const node = createNode();
    node.addInput("toggle_trigger_words", "TRIGGER_WORDS", {
      widget: { name: "toggle_trigger_words" },
    });

    ensureTriggerWordsWidgetSlot(node);

    expect(node.inputs).toHaveLength(1);
  });
});
