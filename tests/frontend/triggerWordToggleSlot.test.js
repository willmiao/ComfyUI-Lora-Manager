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

import { buildGroupTagEntries, ensureTriggerWordsWidgetSlot } from "../../web/comfyui/trigger_word_toggle.js";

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

describe("trigger word toggle group entries", () => {
  it("keeps a one-word group in the plain tag shape", () => {
    expect(buildGroupTagEntries(["cat"], [], true)).toEqual([
      { text: "cat", active: true, highlighted: false, strength: null },
    ]);
  });

  it("keeps the group shape when the group really holds several words", () => {
    const [entry] = buildGroupTagEntries(["cat, dog"], [], true);

    expect(entry.text).toBe("cat, dog");
    expect(entry.items.map((item) => item.text)).toEqual(["cat", "dog"]);
  });

  it("restores the saved state of a word that used to be grouped", () => {
    const [entry] = buildGroupTagEntries(
      ["cat"],
      [{ text: "cat", active: false, items: [{ text: "cat", active: true }] }],
      true,
    );

    expect(entry.active).toBe(false);
    expect(entry.items).toBeUndefined();
  });

  it("trims a one-word group that kept a trailing separator", () => {
    expect(buildGroupTagEntries(["cat, "], [], false)[0]).toEqual({
      text: "cat",
      active: false,
      highlighted: false,
      strength: null,
    });
  });
});
