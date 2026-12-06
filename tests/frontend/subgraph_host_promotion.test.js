import { describe, expect, it, vi } from "vitest";
import {
  buildPromotedHost,
  installPromotedHosts,
  needsOurHost,
  refreshAllPromotedHosts,
  refreshPromotedHosts,
  registerPromotedHost,
} from "../../web/comfyui/subgraph_host_promotion.js";

const PENDING_NAME = "\u200blm-promoted-pending";

/**
 * A minimal stand-in for the frontend's SubgraphNode: its own
 * `createPromotedHostWidget`, the private bits the hook reads, and a `widgets`
 * getter shaped like the real one (inputs first, then extra widgets).
 */
function createHost({ id = 1, settled = true } = {}) {
  const graph = {
    getNodeById: (nodeId) => (settled && nodeId === id ? node : null),
  };

  class FakeSubgraphNode {
    constructor() {
      this.id = id;
      this.graph = graph;
      this.inputs = [];
      this._extraWidgets = [];
      this.rebuilds = 0;
      this.originalCalls = 0;
      this._applyPromotedWidgetValues = vi.fn();
    }

    isSubgraphNode() {
      return true;
    }

    createPromotedHostWidget() {
      this.originalCalls += 1;
      return "frontend-owned-widget";
    }

    _projectPromotedWidget(input) {
      return input.projection;
    }

    rebuildInputWidgetBindings() {
      this.rebuilds += 1;
    }

    configure(info) {
      this.configuredWith = info;
    }

    expandToFitContent() {}

    get widgets() {
      return [
        ...this.inputs
          .map((input) => input._widget ?? input.projection)
          .filter(Boolean),
        ...this._extraWidgets,
      ];
    }
  }

  const node = new FakeSubgraphNode();
  return node;
}

function makeSource(element = document.createElement("div")) {
  return { name: "loras", type: "custom", element };
}

function createEmitter() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    dispatch(type, detail) {
      listeners.get(type)?.({ detail });
    },
  };
}

describe("subgraph host promotion", () => {
  it("leaves widgets without a registered factory to the frontend", () => {
    const node = createHost();
    installPromotedHosts(node);

    const result = node.createPromotedHostWidget(
      { name: "text", widgetId: "w1" },
      "w1",
      { type: "customtext", element: document.createElement("textarea") }
    );

    expect(result).toBe("frontend-owned-widget");
    expect(node.originalCalls).toBe(1);
  });

  it("wraps the class hook only once", () => {
    const node = createHost();
    installPromotedHosts(node);
    installPromotedHosts(node);

    node.createPromotedHostWidget({ name: "x" }, "x", makeSource());

    expect(node.originalCalls).toBe(1);
  });

  it("builds the registered widget and bridges the promoted value", () => {
    const node = createHost();
    const element = document.createElement("div");
    const projection = { value: [{ name: "a", strength: 1 }] };
    const input = { name: "loras", widgetId: "w1", projection };

    let seen = null;
    const built = { name: "loras", type: "custom", onRemove: vi.fn() };
    registerPromotedHost(element, (context) => {
      seen = {
        inputName: context.inputName,
        valueAtBuild: context.value.get(),
        placeholderName: input._widget?.name,
        node: context.subgraphNode,
      };
      // `addDOMWidget` files the widget as an extra widget on the node.
      node._extraWidgets.push(built);
      return built;
    });

    installPromotedHosts(node);
    const result = node.createPromotedHostWidget(input, "w1", makeSource(element));

    expect(result).toBe(built);
    expect(seen.node).toBe(node);
    expect(seen.inputName).toBe("loras");
    expect(seen.valueAtBuild).toEqual([{ name: "a", strength: 1 }]);
    // The input held a placeholder while the widget was built so the
    // frontend's unique-name pass could not rename it "loras#1".
    expect(seen.placeholderName).toBe(PENDING_NAME);
    // Filed under the input, not listed twice as an extra.
    expect(node._extraWidgets).not.toContain(built);
    expect(node.originalCalls).toBe(0);
  });

  it("writes edits back through the promoted value", () => {
    const node = createHost();
    const element = document.createElement("div");
    const projection = { value: [] };
    const input = { name: "loras", widgetId: "w1", projection };
    let bridge = null;

    registerPromotedHost(element, (context) => {
      bridge = context.value;
      return { name: "loras", type: "custom" };
    });

    installPromotedHosts(node);
    node.createPromotedHostWidget(input, "w1", makeSource(element));

    bridge.set([{ name: "b", strength: 0.5 }]);
    expect(projection.value).toEqual([{ name: "b", strength: 0.5 }]);
  });

  it("restores the input when the factory throws", () => {
    const node = createHost();
    const element = document.createElement("div");
    const input = { name: "loras", widgetId: "w1", projection: { value: [] } };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    registerPromotedHost(element, () => {
      throw new Error("boom");
    });

    installPromotedHosts(node);
    const result = node.createPromotedHostWidget(input, "w1", makeSource(element));

    expect(result).toBe("frontend-owned-widget");
    expect(input._widget).toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("removes a widget a failed factory left behind", () => {
    const node = createHost();
    const element = document.createElement("div");
    const input = { name: "loras", widgetId: "w1", projection: { value: [] } };
    const stray = { name: "loras", type: "custom", onRemove: vi.fn() };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    registerPromotedHost(element, () => {
      // The frontend files the widget before reading its value; a factory can
      // observe a failure after that point.
      node._extraWidgets.push(stray);
      throw new Error("boom");
    });

    installPromotedHosts(node);
    const result = node.createPromotedHostWidget(input, "w1", makeSource(element));

    expect(result).toBe("frontend-owned-widget");
    expect(node._extraWidgets).not.toContain(stray);
    expect(stray.onRemove).toHaveBeenCalled();
    error.mockRestore();
  });

  it("refuses a widget the frontend renamed", () => {
    const node = createHost();
    const element = document.createElement("div");
    const input = { name: "loras", widgetId: "w1", projection: { value: [] } };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const built = { name: "loras#1", type: "custom", onRemove: vi.fn() };

    registerPromotedHost(element, () => built);

    installPromotedHosts(node);
    const result = node.createPromotedHostWidget(input, "w1", makeSource(element));

    expect(result).toBe("frontend-owned-widget");
    expect(built.onRemove).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("falls back when the frontend does not expose extra widgets", () => {
    const node = createHost();
    delete node._extraWidgets;
    const element = document.createElement("div");
    const input = { name: "loras", widgetId: "w1", projection: { value: [] } };
    const built = { name: "loras", type: "custom", onRemove: vi.fn() };

    registerPromotedHost(element, () => built);

    installPromotedHosts(node);
    const result = node.createPromotedHostWidget(input, "w1", makeSource(element));

    expect(result).toBe("frontend-owned-widget");
    expect(built.onRemove).toHaveBeenCalled();
  });

  it("does nothing until the node has settled in its graph", () => {
    const node = createHost({ settled: false });
    const element = document.createElement("div");
    const input = { name: "loras", widgetId: "w1", projection: { value: [] } };
    const factory = vi.fn(() => ({ name: "loras", type: "custom" }));

    registerPromotedHost(element, factory);

    installPromotedHosts(node);
    node.createPromotedHostWidget(input, "w1", makeSource(element));

    expect(factory).not.toHaveBeenCalled();
    expect(node.originalCalls).toBe(1);
  });

  it("re-binds an input that resolved before the factory existed", () => {
    const node = createHost();
    const element = document.createElement("div");
    registerPromotedHost(element, () => ({ name: "loras", type: "custom" }));
    const inner = {
      isSubgraphNode: () => false,
      getWidgetFromSlot: () => ({ name: "loras", type: "custom", element }),
    };
    node.inputs.push({
      name: "loras",
      widgetId: "w1",
      _subgraphSlot: { linkIds: [1] },
      projection: { value: [] },
    });
    node.subgraph = {
      getLink: () => ({
        resolve: () => ({ inputNode: inner, input: { name: "loras" } }),
      }),
    };

    expect(needsOurHost(node)).toBe(true);

    installPromotedHosts(node);
    refreshPromotedHosts(node);

    expect(node.rebuilds).toBe(1);
  });

  it("does not re-bind once our widget is on the input", () => {
    const node = createHost();
    const element = document.createElement("div");
    const inner = {
      isSubgraphNode: () => false,
      getWidgetFromSlot: () => ({ name: "loras", type: "custom", element }),
    };
    const input = {
      name: "loras",
      widgetId: "w1",
      _subgraphSlot: { linkIds: [1] },
      projection: { value: [] },
    };
    node.inputs.push(input);
    node.subgraph = {
      getLink: () => ({
        resolve: () => ({ inputNode: inner, input: { name: "loras" } }),
      }),
    };

    registerPromotedHost(element, () => ({ name: "loras", type: "custom" }));
    installPromotedHosts(node);

    const built = buildPromotedHost(node, input, {
      name: "loras",
      type: "custom",
      element,
    });
    input._widget = built;

    expect(needsOurHost(node)).toBe(false);
    refreshPromotedHosts(node);
    expect(node.rebuilds).toBe(0);
  });

  it("re-binds a promotion whose interior widget appeared after configure", () => {
    const node = createHost();
    const element = document.createElement("div");
    registerPromotedHost(element, () => ({
      name: "toggle_trigger_words",
      type: "custom",
    }));
    const source = { name: "toggle_trigger_words", type: "custom", element };
    const leaf = {
      isSubgraphNode: () => false,
      getWidgetFromSlot: () => source,
    };
    node.inputs.push({
      name: "toggle_trigger_words",
      // No widgetId: the interior widget did not exist during configure.
      _subgraphSlot: { linkIds: [3] },
    });
    node.subgraph = {
      getLink: () => ({
        resolve: () => ({ inputNode: leaf, input: { name: "toggle_trigger_words" } }),
      }),
    };

    installPromotedHosts(node);
    node.configure({ widgets_values: [[{ text: "cat", active: true }]] });

    // Kept until load settles: the host inputs have no widget ids yet.
    expect(node.__lmSavedPromotedValues).toEqual([[{ text: "cat", active: true }]]);

    expect(needsOurHost(node)).toBe(true);
    refreshPromotedHosts(node);

    // Re-resolve the input that had no widget yet, then apply the values the
    // frontend left unapplied.
    expect(node.rebuilds).toBeGreaterThanOrEqual(1);
    expect(node._applyPromotedWidgetValues).toHaveBeenCalledWith([
      [{ text: "cat", active: true }],
    ]);
    expect(node.__lmSavedPromotedValues).toBeUndefined();
  });

  it("applies captured values once load settles", () => {
    const node = createHost();
    installPromotedHosts(node);
    node.configure({ widgets_values: [1, 2] });
    refreshPromotedHosts(node);

    expect(node._applyPromotedWidgetValues).toHaveBeenCalledWith([1, 2]);
    expect(node.__lmSavedPromotedValues).toBeUndefined();
  });

  it("copies the promoted value back to the source when the input is demoted", () => {
    const node = createHost();
    const element = document.createElement("div");
    const events = createEmitter();
    const source = {
      name: "loras",
      type: "custom",
      element,
      value: [{ name: "old", strength: 1 }],
    };

    registerPromotedHost(element, () => ({
      name: "loras",
      type: "custom",
      element,
      value: [{ name: "new", strength: 0.5 }],
    }));

    const input = { name: "loras", widgetId: "w1", projection: { value: [] } };
    node.inputs.push(input);
    node.subgraph = { nodes: [], events, getLink: () => undefined };
    installPromotedHosts(node);

    const widget = node.createPromotedHostWidget(input, "w1", source);
    events.dispatch("widget-demoted", { widget });

    expect(source.value).toEqual([{ name: "new", strength: 0.5 }]);
  });

  it("leaves the source alone when a re-bind removes the widget", () => {
    const node = createHost();
    const element = document.createElement("div");
    const events = createEmitter();
    const source = {
      name: "loras",
      type: "custom",
      element,
      value: [{ name: "old", strength: 1 }],
    };

    registerPromotedHost(element, () => ({
      name: "loras",
      type: "custom",
      element,
      value: [{ name: "stale-from-store", strength: 0.5 }],
      onRemove: vi.fn(),
    }));

    const input = { name: "loras", widgetId: "w1", projection: { value: [] } };
    node.inputs.push(input);
    node.subgraph = { nodes: [], events, getLink: () => undefined };
    installPromotedHosts(node);

    const widget = node.createPromotedHostWidget(input, "w1", source);
    widget.onRemove();

    expect(source.value).toEqual([{ name: "old", strength: 1 }]);
  });

  it("does not rewrite a source that already holds the promoted value", () => {
    const node = createHost();
    const element = document.createElement("div");
    const events = createEmitter();
    const source = {
      name: "loras",
      type: "custom",
      element,
      get value() {
        return this._value;
      },
      set value(next) {
        this._value = next;
        this.writes += 1;
      },
      _value: [{ name: "same" }],
      writes: 0,
    };

    registerPromotedHost(element, () => ({
      name: "loras",
      type: "custom",
      element,
      value: [{ name: "same" }],
    }));

    const input = { name: "loras", widgetId: "w2", projection: { value: [] } };
    node.inputs.push(input);
    node.subgraph = { nodes: [], events, getLink: () => undefined };
    installPromotedHosts(node);

    const widget = node.createPromotedHostWidget(input, "w2", source);
    events.dispatch("widget-demoted", { widget });

    expect(source.writes).toBe(0);
  });

  it("reconnects a promotion whose link was dropped with the interior slot", () => {
    const node = createHost();
    const element = document.createElement("div");
    registerPromotedHost(element, () => ({
      name: "toggle_trigger_words",
      type: "custom",
    }));

    const widget = { name: "toggle_trigger_words", element };
    const slot = {
      name: "toggle_trigger_words",
      linkIds: [],
      connect: vi.fn(() => {
        slot.linkIds.push(7);
        return { id: 7 };
      }),
    };
    const inner = {
      isSubgraphNode: () => false,
      widgets: [widget],
      getSlotFromWidget: () => ({ name: "toggle_trigger_words" }),
      getWidgetFromSlot: () => widget,
    };
    node.inputs.push({ name: "toggle_trigger_words", _subgraphSlot: slot });
    node.subgraph = { nodes: [inner], getLink: () => undefined };

    installPromotedHosts(node);
    refreshPromotedHosts(node);

    expect(slot.connect).toHaveBeenCalledTimes(1);
    expect(slot.connect.mock.calls[0][1]).toBe(inner);
    expect(node.rebuilds).toBeGreaterThanOrEqual(1);
  });

  it("leaves dangling inputs alone when no registered widget matches", () => {
    const node = createHost();
    const widget = { name: "toggle_trigger_words", element: document.createElement("div") };
    const slot = {
      name: "toggle_trigger_words",
      linkIds: [],
      connect: vi.fn(() => true),
    };
    const inner = {
      isSubgraphNode: () => false,
      widgets: [widget],
      getSlotFromWidget: () => ({ name: "toggle_trigger_words" }),
      getWidgetFromSlot: () => widget,
    };
    node.inputs.push({ name: "toggle_trigger_words", _subgraphSlot: slot });
    node.subgraph = { nodes: [inner], getLink: () => undefined };

    installPromotedHosts(node);
    refreshPromotedHosts(node);

    expect(slot.connect).not.toHaveBeenCalled();
  });

  it("does not guess when several interior widgets could match", () => {
    const node = createHost();
    const first = document.createElement("div");
    const second = document.createElement("div");
    registerPromotedHost(first, () => ({ name: "toggle_trigger_words", type: "custom" }));
    registerPromotedHost(second, () => ({ name: "toggle_trigger_words", type: "custom" }));

    const slot = {
      name: "toggle_trigger_words",
      linkIds: [],
      connect: vi.fn(() => true),
    };
    const makeInner = (element) => ({
      isSubgraphNode: () => false,
      widgets: [{ name: "toggle_trigger_words", element }],
      getSlotFromWidget: () => ({ name: "toggle_trigger_words" }),
      getWidgetFromSlot: () => ({ name: "toggle_trigger_words", element }),
    });
    node.inputs.push({ name: "toggle_trigger_words", _subgraphSlot: slot });
    node.subgraph = { nodes: [makeInner(first), makeInner(second)], getLink: () => undefined };

    installPromotedHosts(node);
    refreshPromotedHosts(node);

    expect(slot.connect).not.toHaveBeenCalled();
  });

  it("walks nested subgraphs when refreshing", () => {
    const outer = createHost({ id: 1 });
    const inner = createHost({ id: 2 });
    const element = document.createElement("div");
    registerPromotedHost(element, () => ({ name: "loras", type: "custom" }));
    const source = { name: "loras", type: "custom", element };
    const leaf = {
      isSubgraphNode: () => false,
      getWidgetFromSlot: () => source,
    };

    inner.inputs.push({
      name: "loras",
      widgetId: "w2",
      _subgraphSlot: { linkIds: [2] },
      projection: { value: [] },
    });
    inner.subgraph = {
      getLink: () => ({
        resolve: () => ({ inputNode: leaf, input: { name: "loras" } }),
      }),
    };
    // The host node's `subgraph` is the nested graph; `inner` lives in it.
    outer.subgraph = { _nodes: [inner] };

    installPromotedHosts(inner);
    refreshAllPromotedHosts({ _nodes: [outer] });

    expect(inner.rebuilds).toBe(1);
  });
});
