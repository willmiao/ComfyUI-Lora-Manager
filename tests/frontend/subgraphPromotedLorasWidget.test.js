import { beforeEach, describe, expect, it, vi } from "vitest";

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
    graphToPrompt: async () => ({ workflow: { nodes: new Map() } }),
  },
}));
vi.mock(API_MODULE, () => ({
  api: {
    fetchApi: vi.fn(async () => ({
      ok: true,
      json: async () => ({ loras: [] }),
    })),
  },
}));
vi.mock("../../web/comfyui/lm_styles_loader.js", () => ({
  ensureLmStyles: () => {},
}));

import { addLorasWidget } from "../../web/comfyui/loras_widget.js";
import {
  installPromotedHosts,
  registerPromotedHost,
} from "../../web/comfyui/subgraph_host_promotion.js";

/**
 * A DOM widget double with the accessors `LGraphNode.addDOMWidget` installs:
 * reading and writing `value` goes through the widget's own options, which is
 * how ComfyUI serializes DOM widgets.
 */
function createNode() {
  const node = {
    addDOMWidget(name, type, element, options) {
      const widget = {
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
      return widget;
    },
  };
  return node;
}

describe("LoRA widget as a promoted host", () => {
  let stored;

  beforeEach(() => {
    stored = [{ name: "a", strength: 1 }];
  });

  it("starts from the value the frontend stored for the subgraph input", () => {
    const result = addLorasWidget(createNode(), "loras", {}, null, {
      read: () => stored,
      write: (next) => {
        stored = next;
      },
    });

    expect(result.widget.value).toEqual([
      {
        name: "a",
        strength: 1,
        clipStrength: 1,
        expanded: false,
        locked: false,
        selected: false,
      },
    ]);
  });

  it("writes every edit back through the promoted value", () => {
    const write = vi.fn((next) => {
      stored = next;
    });
    const result = addLorasWidget(createNode(), "loras", {}, null, {
      read: () => stored,
      write,
    });

    result.widget.value = [{ name: "b", strength: 0.5 }];

    expect(write).toHaveBeenLastCalledWith([
      {
        name: "b",
        strength: 0.5,
        clipStrength: 0.5,
        expanded: false,
        locked: false,
      },
    ]);
    expect(stored[0].name).toBe("b");
  });

  it("normalizes duplicates and missing clip strengths the same way", () => {
    const result = addLorasWidget(createNode(), "loras", {}, null, {
      read: () => stored,
      write: (next) => {
        stored = next;
      },
    });

    result.widget.value = [
      { name: "b", strength: 1 },
      { name: "b", strength: 2 },
    ];

    expect(result.widget.value).toEqual([
      {
        name: "b",
        strength: 2,
        clipStrength: 2,
        expanded: false,
        locked: false,
        selected: false,
      },
    ]);
  });

  it("keeps the node's own default when no promoted value is bridged", () => {
    const result = addLorasWidget(createNode(), "loras", { defaultVal: [{ name: "z", strength: 3 }] }, null);

    expect(result.widget.value[0].name).toBe("z");
  });
});

describe("LoRA widget promoted onto a subgraph node", () => {
  function createHost() {
    class FakeSubgraphNode {
      constructor() {
        this.id = 7;
        this.graph = { getNodeById: (id) => (id === 7 ? this : null) };
        this.inputs = [];
        this._extraWidgets = [];
      }

      isSubgraphNode() {
        return true;
      }

      createPromotedHostWidget(input, id, source) {
        return this.hook(input, id, source);
      }

      hook() {
        return undefined;
      }

      _projectPromotedWidget(input) {
        input.projection ??= { value: [{ name: "a", strength: 1 }] };
        return input.projection;
      }

      addDOMWidget(name, type, element, options) {
        const widget = {
          name,
          type,
          element,
          options,
          onRemove() {
            this.removed = true;
          },
          get value() {
            return options.getValue();
          },
          set value(next) {
            options.setValue(next);
          },
        };
        // Mirrors the frontend: addDOMWidget files the widget as an extra.
        this._extraWidgets.push(widget);
        return widget;
      }
    }

    return new FakeSubgraphNode();
  }

  it("builds the full editor on the subgraph node and edits the promoted value", () => {
    const host = createHost();
    const element = document.createElement("div");
    const input = { name: "loras", widgetId: "w1" };

    registerPromotedHost(element, (context) =>
      addLorasWidget(
        context.subgraphNode,
        context.inputName,
        {},
        null,
        {
          read: () => context.value.get(),
          write: (next) => context.value.set(next),
        }
      ).widget
    );

    installPromotedHosts(host);
    const built = host.createPromotedHostWidget(input, "w1", {
      name: "loras",
      type: "custom",
      element,
    });

    expect(built).toBeTruthy();
    expect(built.name).toBe("loras");
    expect(built.value[0].name).toBe("a");
    expect(host._extraWidgets).not.toContain(built);

    built.value = [{ name: "b", strength: 2 }];

    expect(input.projection.value[0].name).toBe("b");
    expect(input.projection.value[0].clipStrength).toBe(2);
  });
});
