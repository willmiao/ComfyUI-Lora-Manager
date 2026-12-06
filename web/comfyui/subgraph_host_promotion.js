/**
 * Host widgets for promoted subgraph inputs.
 *
 * Wiring a widget's input to a subgraph input "promotes" it: the subgraph node
 * on the outer graph shows a row for the widget, and the value typed there is
 * what the inner node runs with. ComfyUI keeps that value in its widget value
 * store and gives the outer node a plain store-backed stand-in for the widget
 * (type, value, options, no element, no draw, no component).
 *
 * The frontend calls one hook to materialize a real widget for such an input:
 * `SubgraphNode.createPromotedHostWidget(input, widgetId, sourceWidget)`. Its
 * own override only builds one for the stock multiline `<textarea>`; every
 * other DOM widget (ours included) is promoted to an empty row.
 *
 * This module wraps that hook once per subgraph node class, routing each
 * promotion to a factory registered by the widget's creator:
 *
 *   registerPromotedHost(widget.element, (ctx) => {
 *     const element = buildMyEditor(ctx.subgraphNode, ctx.value);
 *     return ctx.subgraphNode.addDOMWidget(ctx.inputName, "custom", element, {
 *       getValue: () => ctx.value.get(),
 *       setValue: (next) => ctx.value.set(next),
 *     });
 *   });
 *
 * The value still lives in ComfyUI's store: the factory reads and writes it
 * through the stand-in the frontend made for the input, so saving, running and
 * undo keep working the way they do for the stock textarea.
 *
 * Everything here touches frontend internals (`createPromotedHostWidget`,
 * `_projectPromotedWidget`, `_extraWidgets`, `input._widget`,
 * `rebuildInputWidgetBindings`). Each one is feature-detected: when a future
 * frontend renames or removes one, the hook falls back to the frontend's own
 * behavior instead of breaking every node.
 */

import { app } from "../../scripts/app.js";

/**
 * One registry per page. The module is loaded both by the extension loader and
 * (as an external import) by the Vue widget bundle, and both paths must share
 * the same factories and hook state.
 */
const SHARED_STATE_KEY = "__lmSubgraphHostPromotion";

function sharedState() {
  const existing = globalThis[SHARED_STATE_KEY];
  if (existing) return existing;

  const state = {
    /** Factories keyed by the source widget's DOM element: the element is the
     *  one thing the frontend hands back unchanged. */
    factories: new WeakMap(),
    /** Widgets built here, so a re-check can tell ours from the stand-in. */
    ourWidgets: new WeakSet(),
    /** Class prototypes whose hook is already wrapped. */
    hookedProtos: new WeakSet(),
    sweepScheduled: false,
    extensionRegistered: false,
  };
  globalThis[SHARED_STATE_KEY] = state;
  return state;
}

const shared = sharedState();

/** Name of the placeholder an input holds while ours is built. */
const PENDING_NAME = "\u200blm-promoted-pending";

/** Maximum subgraph nesting walked while resolving a promotion source. */
const MAX_DEPTH = 16;

/**
 * Offer a widget for promotion. When the widget's input is wired to a subgraph
 * input, `factory` builds the copy shown on the subgraph node.
 *
 * @param {object|undefined} element - The widget's DOM element.
 * @param {(ctx: {
 *   subgraphNode: object,
 *   inputName: string,
 *   value: { get: () => unknown, set: (next: unknown) => void },
 *   source: object,
 * }) => object|null} factory
 */
export function registerPromotedHost(element, factory) {
  if (!element || typeof element !== "object") return;
  if (typeof factory !== "function") return;
  shared.factories.set(element, factory);
}

/** The factory offered for a source widget, if any. */
function factoryFor(source) {
  const element = source?.element;
  return element && typeof element === "object"
    ? shared.factories.get(element)
    : undefined;
}

/** True when the node has settled in its graph. Clones and nodes still being
 *  configured carry a passing id, and a DOM widget made for one would be left
 *  behind (the frontend's own textarea hook makes the same check). */
function settled(node) {
  const id = node?.id;
  if (id == null) return false;
  const graph = node.graph;
  return (
    typeof graph?.getNodeById === "function" && graph.getNodeById(id) === node
  );
}

/**
 * Take a widget `addDOMWidget` filed under the node's extra widgets back out:
 * a promoted widget is listed through its input, and listing it twice would
 * draw it twice.
 *
 * @returns {boolean} False when this frontend keeps extra widgets elsewhere,
 *   which means our widget would not be reachable through `node.widgets`.
 */
function detachExtraWidget(node, widget) {
  const extras = node._extraWidgets;
  if (!Array.isArray(extras)) return false;
  const index = extras.indexOf(widget);
  if (index === -1) return !(node.widgets ?? []).includes(widget);
  extras.splice(index, 1);
  return true;
}

/**
 * Drop widgets a failed factory registered before it threw. The frontend may
 * still read a widget's value while it is being registered, so a factory can
 * fail after the widget was filed on the node; leaving it there would make
 * every later serialization read a half-built widget.
 */
function discardFailedExtras(node, lengthBefore) {
  if (!Array.isArray(node._extraWidgets)) return;
  if (node._extraWidgets.length <= lengthBefore) return;

  const leftovers = node._extraWidgets.splice(lengthBefore);
  for (const leftover of leftovers) {
    try {
      leftover.onRemove?.();
    } catch {
      // A half-built widget may not have a working cleanup; ignore.
    }
  }
}

/**
 * Build our copy of a promoted widget, or null to leave it to the frontend.
 *
 * @param {object} node - The subgraph node the widget is drawn on.
 * @param {object} input - The outer input slot.
 * @param {object} source - The interior widget being promoted.
 */
export function buildPromotedHost(node, input, source) {
  const factory = factoryFor(source);
  if (!factory || !settled(node)) return null;

  // The store-backed stand-in for this input. The widget we build reads and
  // writes the promoted value through it.
  const projection = node._projectPromotedWidget?.(input);
  if (!projection) return null;

  const value = {
    get: () => projection.value,
    set: (next) => {
      projection.value = next;
    },
  };

  // While ours is made, the input holds a placeholder. Asking for the stand-in
  // filed it as the input's widget, and `node.widgets` would expose it on every
  // read: either way `addDOMWidget` would find the name taken and rename ours
  // "loras#1", which the Nodes 2.0 row (it looks the DOM widget up by name)
  // never finds. With the name free ours is filed under the input's own store
  // id, so it reads and writes the promoted value.
  const placeholder = { name: PENDING_NAME, type: "lm-pending" };
  input._widget = placeholder;
  const extrasBefore = Array.isArray(node._extraWidgets)
    ? node._extraWidgets.length
    : 0;

  let widget = null;
  try {
    widget = factory({
      subgraphNode: node,
      inputName: input.name,
      value,
      source,
    });
  } catch (error) {
    discardFailedExtras(node, extrasBefore);
    console.error("[LoraManager] Could not build a promoted widget:", error);
    return null;
  } finally {
    if (input._widget === placeholder) input._widget = undefined;
  }

  if (!widget || typeof widget !== "object") return null;
  if (widget.name !== input.name) {
    console.warn(
      "[LoraManager] Promoted widget was renamed; leaving the row to ComfyUI.",
      { expected: input.name, actual: widget.name }
    );
    widget.onRemove?.();
    return null;
  }
  if (!detachExtraWidget(node, widget)) {
    widget.onRemove?.();
    return null;
  }

  shared.ourWidgets.add(widget);
  // Remembered for the demotion listener: the promoted value lives in the
  // frontend's store, which a demotion deletes, and re-promoting seeds from
  // the interior widget (dead while promoted). Writing it back on demotion is
  // what keeps the value; a re-bind must not, it would push a stale value into
  // the interior widget.
  widget.__lmSourceWidget = source;

  // The row height is measured from the mounted element; let the DOM overlay
  // attach it before the host grows to fit.
  setTimeout(() => {
    if (settled(node)) node.expandToFitContent?.();
  }, 0);
  return widget;
}

/** Write a promoted value back to the widget it was promoted from. */
export function persistValueToSource(source, next) {
  if (!source || typeof source !== "object" || next === undefined) return;

  let current;
  try {
    current = source.value;
  } catch {
    return;
  }
  if (current === next) return;

  try {
    if (JSON.stringify(current) === JSON.stringify(next)) return;
  } catch {
    // Values that cannot be compared are written as they are.
  }

  try {
    source.value = next;
  } catch (error) {
    console.error("[LoraManager] Could not restore the promoted value:", error);
  }
}

/**
 * The widget inside the subgraph that an outer input forwards to, following
 * nested subgraph nodes down to the real one.
 */
function promotedSource(node, input, depth = 0) {
  if (depth > MAX_DEPTH) return undefined;

  for (const linkId of input._subgraphSlot?.linkIds ?? []) {
    const link = node.subgraph?.getLink?.(linkId);
    const resolved = link?.resolve?.(node.subgraph);
    const inner = resolved?.inputNode;
    const target = resolved?.input;
    if (!inner || !target) continue;

    const widget = inner.getWidgetFromSlot?.(target);
    if (widget && !inner.isSubgraphNode?.()) return widget;

    if (inner.isSubgraphNode?.()) {
      const innerInput = inner.inputs?.find(
        (candidate) => candidate.name === target.name
      );
      const deeper = innerInput
        ? promotedSource(inner, innerInput, depth + 1)
        : undefined;
      if (deeper) return deeper;
    }

    if (widget) return widget;
  }

  return undefined;
}

/** Whether an input of this node shows the frontend's empty stand-in where one
 *  of our widgets belongs. */
export function needsOurHost(node) {
  return (node.inputs ?? []).some((input) => {
    // Only linked promotions can have a host widget.
    if (!input._subgraphSlot) return false;
    if (input._widget && shared.ourWidgets.has(input._widget)) return false;
    // An input can be linked with no `widgetId` yet: the interior widget did
    // not exist when the node was configured (our tag editor mounts a frame
    // later), so the frontend skipped it. Once the widget exists, the input
    // needs the same re-resolution as a missing host widget.
    return factoryFor(promotedSource(node, input)) !== undefined;
  });
}

/**
 * Remember the node's serialized widget values before `configure()` consumes
 * them. If a promoted input cannot resolve during configure (its interior
 * widget mounts a frame later), the frontend skips restoring that input's
 * value; the deferred re-bind needs the raw array to apply it afterwards.
 */
function captureConfiguredValues(node) {
  if (node.__lmCapturedWidgetsValues) return;
  const original = node.configure;
  if (typeof original !== "function") return;

  node.__lmCapturedWidgetsValues = true;
  node.configure = function (info) {
    const namedRestore =
      !!info?.widgets_values_named && !!globalThis.LiteGraph?.namedValuesRestore;
    if (!namedRestore && Array.isArray(info?.widgets_values)) {
      this.__lmSavedPromotedValues = [...info.widgets_values];
      this.__lmAppliedPromotedValues = false;
    }
    return original.apply(this, arguments);
  };
}

/** Apply the host's serialized widget values once the inputs have widget ids. */
function restoreCapturedValues(node) {
  const values = Array.isArray(node.__lmSavedPromotedValues)
    ? node.__lmSavedPromotedValues
    : node.widgets_values;
  if (!Array.isArray(values) || !values.length) return;

  delete node.__lmSavedPromotedValues;

  try {
    node._applyPromotedWidgetValues?.(values);
  } catch (error) {
    console.error("[LoraManager] Could not restore promoted values:", error);
  }

  // Belt and braces: hand the same values to our own widgets. The store
  // restore is index-mapped by the frontend and can be undone when the host
  // resolves its inputs late, while our setters write the store as well.
  let valueIndex = 0;
  for (const input of node.inputs ?? []) {
    if (!input.widgetId) continue;
    const value = values[valueIndex++];
    if (value === undefined) continue;

    const widget = input._widget;
    if (!widget || !shared.ourWidgets.has(widget)) continue;

    try {
      if (typeof widget.options?.setValue === "function") {
        widget.options.setValue(value);
      }
    } catch (error) {
      console.error("[LoraManager] Could not restore a promoted value:", error);
    }
  }
}

/** Wrap the class's hook (once per subgraph class). */
function hook(node) {
  const proto = Object.getPrototypeOf(node);
  if (!proto || typeof proto.createPromotedHostWidget !== "function") {
    return false;
  }
  if (shared.hookedProtos.has(proto)) return true;

  const original = proto.createPromotedHostWidget;
  proto.createPromotedHostWidget = function (input, id, source) {
    return (
      buildPromotedHost(this, input, source) ??
      original.call(this, input, id, source)
    );
  };
  shared.hookedProtos.add(proto);
  return true;
}

/** Re-bind the node's promoted inputs when one of ours is still showing the
 *  stand-in (the node resolved its inputs before the hook was on its class, or
 *  before the inner widget offered itself). The frontend keeps every value. */
export function refreshPromotedHosts(node) {
  if (!node?.isSubgraphNode?.() || !hook(node)) return;
  if (!settled(node)) return;

  // A saved promotion can lose its link while the host keeps the subgraph
  // input behind; reconnect it before deciding whether a rebuild is needed.
  let repaired = false;
  try {
    repaired = repairDanglingPromotions(node);
  } catch (error) {
    console.error("[LoraManager] Could not restore promoted link:", error);
  }

  const rebuildNeeded = repaired || needsOurHost(node);

  try {
    // Resolve the inputs first: only then do they have widget ids, which the
    // frontend's value restore maps by index.
    if (rebuildNeeded) {
      node.rebuildInputWidgetBindings?.();
    }
    // This frontend does not re-apply promoted values after the host resolved
    // its inputs late (a save keeps them, a load shows the widgets empty), so
    // apply the values we captured before configure.
    restoreCapturedValues(node);
    node.expandToFitContent?.();
  } catch (error) {
    console.error("[LoraManager] Could not re-bind promoted widgets:", error);
  }

  // The frontend applies the saved values while configuring, after the host
  // widgets were built from the interior widgets; point our widgets at the
  // store now that load has settled.
  try {
    resyncPromotedHostValues(node);
  } catch (error) {
    console.error("[LoraManager] Could not sync promoted widgets:", error);
  }

  // Widgets that mount asynchronously (the autocomplete editor) can still be
  // empty at this point; repeat once the DOM has settled.
  if (!node.__lmDeferredValueSync) {
    node.__lmDeferredValueSync = setTimeout(() => {
      node.__lmDeferredValueSync = null;
      try {
        restoreCapturedValues(node);
        resyncPromotedHostValues(node);
      } catch (error) {
        console.error("[LoraManager] Could not sync promoted widgets:", error);
      }
    }, 400);
  }
}

/**
 * Point every host widget of ours at the value the frontend stored for its
 * input. Uses the builder's setter directly so a sync does not run the
 * widget's callback (that would start text/trigger-word work before load ends).
 */
function resyncPromotedHostValues(node) {
  for (const input of node.inputs ?? []) {
    const widget = input._widget;
    if (!widget || !shared.ourWidgets.has(widget)) continue;

    try {
      if (typeof widget.__lmSyncFromStore === "function") {
        widget.__lmSyncFromStore();
        continue;
      }
      const next = node._projectPromotedWidget?.(input)?.value;
      if (next !== undefined && typeof widget.options?.setValue === "function") {
        widget.options.setValue(next);
      }
    } catch (error) {
      console.error("[LoraManager] Could not sync a promoted widget:", error);
    }
  }
}

/**
 * Reconnect a subgraph input that a previous load left dangling. The frontend
 * drops widget-input slots whose widget is missing when the graph configures
 * (this is why the tag editor now mounts in the constructor); the saved
 * promotion then keeps the subgraph input but loses the link to the source.
 * Repair only our widgets, and only when exactly one interior slot matches.
 */
function repairDanglingPromotions(node) {
  const subgraph = node.subgraph;
  if (!subgraph) return false;

  const innerNodes = subgraph.nodes ?? subgraph._nodes ?? [];
  let repaired = false;

  for (const input of node.inputs ?? []) {
    const subgraphInput = input._subgraphSlot;
    if (!subgraphInput || subgraphInput.linkIds?.length) continue;
    if (input.widgetId || input._widget) continue;

    const matches = [];
    for (const inner of innerNodes) {
      const widget = inner.widgets?.find(
        (candidate) => candidate.name === subgraphInput.name
      );
      if (!widget || !factoryFor(widget)) continue;

      const slot = inner.getSlotFromWidget?.(widget);
      if (slot) matches.push({ inner, slot });
    }
    if (matches.length !== 1) continue;

    try {
      if (subgraphInput.connect?.(matches[0].slot, matches[0].inner)) {
        repaired = true;
      }
    } catch (error) {
      console.error("[LoraManager] Could not restore promoted link:", error);
    }
  }

  return repaired;
}

/** Hook a subgraph node and re-bind it once the current task (its configure,
 *  and the inner nodes' widget factories) has finished. */
export function installPromotedHosts(node) {
  if (!node?.isSubgraphNode?.()) return;
  captureConfiguredValues(node);
  hook(node);
  attachDemotionListener(node);
  setTimeout(() => refreshPromotedHosts(node), 0);
}

/**
 * A demoted promotion loses the frontend's store, and re-promoting seeds from
 * the interior widget, which is dead while promoted. Copy the value back when
 * the frontend really demotes the input (not when we re-bind it, where the
 * removal is only a rebuild step).
 */
function attachDemotionListener(node) {
  if (node.__lmDemotionListener) return;
  const events = node.subgraph?.events;
  if (!events || typeof events.addEventListener !== "function") return;

  node.__lmDemotionListener = (event) => {
    const widget = event?.detail?.widget;
    const source = widget?.__lmSourceWidget;
    if (!widget || !source) return;

    let value;
    try {
      value = widget.value;
    } catch {
      return;
    }
    if (value === undefined) return;

    persistValueToSource(source, value);
    // The frontend may restore the interior widget from its own (stale) store
    // right after the demotion; write again once that has settled.
    setTimeout(() => persistValueToSource(source, value), 0);
  };

  events.addEventListener("widget-demoted", node.__lmDemotionListener);
  events.addEventListener("widget-promoted", node.__lmPromotionListener = (event) => {
    const source = event?.detail?.widget;
    const hostNode = event?.detail?.subgraphNode;
    if (!source || !hostNode) return;

    // A widget promoted after the file load starts with an empty store; the
    // interior widget is the only place that still has the value.
    const seal = () => {
      for (const input of hostNode.inputs ?? []) {
        const hostWidget = input._widget;
        if (!hostWidget || hostWidget.__lmSourceWidget !== source) continue;

        let current;
        try {
          current = hostWidget.options?.getValue?.();
        } catch {
          continue;
        }
        const isEmpty =
          current === undefined ||
          current === null ||
          current === "" ||
          (Array.isArray(current) && current.length === 0);
        if (!isEmpty) continue;

        let next;
        try {
          next = source.value;
        } catch {
          continue;
        }

        try {
          hostWidget.options?.setValue?.(next);
        } catch (error) {
          console.error("[LoraManager] Could not seed a promoted widget:", error);
        }
      }
    };

    setTimeout(seal, 0);
  });
}

/**
 * Ask for one deferred sweep of every subgraph once the current frame has
 * finished. Widget creators that build their element asynchronously (a
 * `requestAnimationFrame` mount, for example) call this after they are ready:
 * the hosts could not resolve the source widget when they were configured.
 */
export function schedulePromotedHostRefresh() {
  if (shared.sweepScheduled) return;
  shared.sweepScheduled = true;
  setTimeout(() => {
    shared.sweepScheduled = false;
    refreshAllPromotedHosts(app.graph);
  }, 0);
}

/** Every subgraph node in a graph and its subgraphs. */
export function refreshAllPromotedHosts(root, depth = 0) {
  if (!root || depth > MAX_DEPTH) return;

  const nodes = root._nodes ?? root.nodes ?? [];
  for (const node of nodes) {
    if (!node?.isSubgraphNode?.()) continue;
    refreshPromotedHosts(node);
    refreshAllPromotedHosts(node.subgraph, depth + 1);
  }
}

if (!shared.extensionRegistered) {
  shared.extensionRegistered = true;
  app.registerExtension({
    name: "LoraManager.SubgraphHostPromotion",

    nodeCreated(node) {
      installPromotedHosts(node);
    },

    loadedGraphNode(node) {
      installPromotedHosts(node);
    },

    afterConfigureGraph() {
      refreshAllPromotedHosts(app.graph);
    },
  });
}
