import { beforeEach, describe, expect, it, vi } from "vitest";

const { APP_MODULE } = vi.hoisted(() => ({
  APP_MODULE: new URL("../../scripts/app.js", import.meta.url).pathname,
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
vi.mock("../../web/comfyui/lm_styles_loader.js", () => ({
  ensureLmStyles: () => {},
}));

import { addTagsWidget } from "../../web/comfyui/tags_widget.js";

function createNode() {
  return {
    addDOMWidget(name, type, element, options) {
      return {
        name,
        type,
        element,
        options,
        onRemove() {},
        get value() {
          return options.getValue();
        },
        set value(next) {
          options.setValue(next);
        },
      };
    },
  };
}

describe("tags widget as a promoted host", () => {
  let stored;

  beforeEach(() => {
    stored = [{ text: "cat", active: true }];
  });

  it("starts from the value the frontend stored for the subgraph input", () => {
    const result = addTagsWidget(createNode(), "toggle_trigger_words", {}, null, 0.02, {
      hostBridge: {
        read: () => stored,
        write: (next) => {
          stored = next;
        },
      },
    });

    expect(result.widget.value).toEqual([{ text: "cat", active: true }]);
  });

  it("writes every edit back through the promoted value", () => {
    const write = vi.fn((next) => {
      stored = next;
    });
    const result = addTagsWidget(createNode(), "toggle_trigger_words", {}, null, 0.02, {
      hostBridge: {
        read: () => stored,
        write,
      },
    });

    result.widget.value = [{ text: "dog", active: false }];

    expect(write).toHaveBeenLastCalledWith([{ text: "dog", active: false }]);
    expect(stored).toEqual([{ text: "dog", active: false }]);
  });

  it("keeps the node's own default when no promoted value is bridged", () => {
    const result = addTagsWidget(createNode(), "toggle_trigger_words", {
      defaultVal: [{ text: "z", active: true }],
    });

    expect(result.widget.value).toEqual([{ text: "z", active: true }]);
  });
});
