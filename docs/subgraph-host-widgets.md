# Promoted Subgraph Widgets (DOM Hosts)

Status: implemented for every value-bearing LoRA Manager DOM widget — the LoRA
list (`loras`), the Trigger Word Toggle tag list (`toggle_trigger_words`), the
pool editor (`pool_config`), the randomizer (`randomizer_config`), the cycler
(`cycler_config`) and the autocomplete text (`text`). The two display-only
widgets (`metadata` / `JSON_DISPLAY` and `lora_info_display`) are intentionally
not promoted. Verified in the browser on ComfyUI frontend 1.59.10.

![LoRA Manager widgets promoted onto a subgraph node](assets/subgraph-promoted-widgets.png)

The screenshot shows the text, loras and trigger-word editors of a subgraph's
LoRA Loader and Trigger Word Toggle promoted onto the subgraph node: saved
values, trigger words and the per-row curve control all work there.

## The problem

When a widget's input is wired to a subgraph input, ComfyUI "promotes" it: the
subgraph node on the outer graph shows a row for it, and the value edited there
is what the inner node runs with.

Since frontend 1.47 the promoted row is a store-backed stand-in
(`WidgetState`), not a copy of the widget. That works for value widgets the
generic renderer knows, but a DOM widget needs a real element on the host node.
The frontend only builds one for its own multiline `<textarea>`
(`SubgraphNode.createPromotedHostWidget` → `createPromotedMultilineWidget`);
every other DOM widget (this extension's included) is promoted to an empty row.
`rgthree-comfy` hit the same wall (`rgthree/rgthree-comfy#714`,
`Comfy-Org/ComfyUI#13326`); the upstream generic fix
(`Comfy-Org/ComfyUI_frontend#18448`) is still open.

## How it works

`web/comfyui/subgraph_host_promotion.js` wraps
`SubgraphNode.createPromotedHostWidget` once per subgraph node class and routes
each promotion to a factory registered by the widget's creator:

```js
registerPromotedHost(widget.element, (ctx) => {
  // Build a fresh editor bound to the promoted value.
  return ctx.subgraphNode.addDOMWidget(ctx.inputName, "custom", element, {
    getValue: () => ctx.value.get(),
    setValue: (next) => ctx.value.set(next),
  });
});
```

The value still lives in the frontend's widget value store: the factory reads
and writes it through the stand-in the frontend made for the input, so saving,
execution and undo keep working the way they do for the stock textarea.

Three details make it work:

- **Value bridge.** `ctx.value` proxies the store-backed stand-in. The host
  widget is registered under the input's own name, and the store keeps the
  existing value when a widget registers for an id that already exists.
- **Placeholder name.** While the widget is built, `input._widget` holds a
  placeholder. Otherwise the frontend's unique-name pass would rename the new
  widget `loras#1` (the stand-in already holds the name) and the Nodes 2.0 row,
  which looks the DOM widget up by name, would never find it.
- **Extra-widget detach.** `addDOMWidget` on a subgraph node files the widget
  under `_extraWidgets`; the module removes it from there so the widget is
  listed once, through its input.

On load, subgraph nodes resolve their inputs before the extension hook can be
installed, so `installPromotedHosts` defers a `refreshPromotedHosts`, which
re-binds the inputs (`rebuildInputWidgetBindings`) once the inner nodes' widgets
exist. `afterConfigureGraph` walks every subgraph as a backstop.

## Widgets that have no input slot

Promotion starts from `getSlotFromWidget()`, so a widget needs a widget input
slot. `loras`, `pool_config`, `randomizer_config`, `cycler_config` and `text`
are declared in the Python `INPUT_TYPES`, so they have one. The Trigger Word
Toggle tag editor is added from JavaScript only, so `trigger_word_toggle.js`
creates the missing slot itself:

```js
node.addInput("toggle_trigger_words", "TRIGGER_WORDS", {
  widget: { name: "toggle_trigger_words" },
});
```

It runs synchronously in `nodeCreated`, before `configure()` restores the graph,
so a saved promotion link lands on an existing input on reload. The slot is
visible on the node; its custom type keeps it from being wired to unrelated
outputs. When the slot is connected the editor hides behind the socket like any
other widget.

## Vue widgets

The Vue widgets live in a separate bundle. They import the registry as an
external module (`../subgraph_host_promotion.js`), so both the vanilla modules
and the bundle share one factory map and one hook. Each factory takes an
optional `PromotedHostBridge` and reads/writes through it when present:

- `pool_config` — editor only touches the widget.
- `randomizer_config` / `cycler_config` — the Vue components receive both
  `node` (the subgraph host, for the promoted sibling widgets) and
  `sourceNode` (the interior node, for `onExecuted`, trigger-word sync and
  `getPoolConfig`).
- `text` — the hidden metadata widget is skipped on a host (its value comes
  from the frontend store), and the widget callback writes every edit through.

## Using it for a new widget

1. Split the editor so its value can be supplied by a caller: build the
   element from `read`/`write` instead of a closed-over local value
   (`addLorasWidget`'s `hostBridge`, `addTagsWidget`'s `options.hostBridge`).
2. After creating the widget, call `registerPromotedHost(widget.element,
   factory)`. The factory receives
   `{ subgraphNode, inputName, value, source }` and returns a widget built on
   the subgraph node (usually another `addLorasWidget`/`addTagsWidget` call
   with the bridge).
3. Keep the editor's cleanup in `widget.onRemove`, and chain the widget's own
   `onRemove` so the frontend unregisters the element from its DOM store.

Anything else (value normalization, subscriptions) stays in the editor.

## Widgets must exist before the graph configures

`Comfy.WidgetInputs.onGraphConfigured` removes every widget-input slot whose
widget is missing right after a graph load. A slot added in `nodeCreated` is
therefore removed again if its widget is only created a frame later, and the
saved promotion loses its link with the subgraph input left dangling.

The Trigger Word Toggle tag editor (and every other widget that backs a
widget-input slot) is created synchronously in `nodeCreated`, like a stock
widget, so the slot survives configure and the promotion link restores
normally. Its host builder is registered in the same place, not a frame later:
registering late makes the frontend fall back to a store projection for the
promoted input, and the post-load sweep then re-binds every input of the host,
replacing widgets that the DOM layer has already mounted (they disappear from
the node). Socket inputs (a linked `model`, for example) are not counted as
unresolved, so they cannot force that second full re-bind.

`subgraph_host_promotion.js` covers the leftovers:

- the extension wraps the host's `configure()` to remember the serialized
  `widgets_values` before the frontend consumes them;
- a sweep after load re-checks inputs that are linked but still have no
  `widgetId` and re-binds them with `rebuildInputWidgetBindings()`;
- subgraph inputs left dangling by an older load are reconnected to the one
  interior widget slot that matches (only for widgets that registered a host
  builder);
- because the frontend skipped unresolved inputs when applying saved values,
  the captured array is applied after the first re-bind and the inputs are
  rebuilt once more so the host widgets read the restored values.

## Host-side capability and text sync

- **Curve / block-weight tabs and buttons** are gated by the node class. A
  promoted widget sits on a subgraph node, so the host editor records the node
  it was promoted from (`widget.__lmSourceNode`) and the row renderer, context
  menu and LoRA info card read the capability class from it. A promoted Lora
  Loader therefore shows the curve button and both tabs; a promoted Lora
  Stacker shows the curve button but no Blocks tab (the stacker backend does
  not carry block weights — that is by design, not a host limitation).
- **Values at load.** This frontend does not re-apply an input's stored value
  once the host resolves it late, and `SubgraphNode.configure` may run before
  the extension sees the node, so the host editors would open empty. The load
  sweep applies the host's `widgets_values` itself (both through the
  frontend's restore and by handing each value to our own widget), then syncs
  the editors from the store; a second pass runs once the DOM has mounted.
- **Demote / re-promote.** Demoting deletes the frontend's store for the input
  and re-promoting seeds from the interior widget, which is dead while
  promoted. A `widget-demoted` listener writes the promoted value back to the
  interior widget (twice: immediately and after the frontend's own restore),
  and a `widget-promoted` listener seeds a promoted input that starts empty
  from the interior widget.
- **Selection highlight.** Selecting a row in the promoted loras list runs the
  same highlight chain as the interior editor, starting at the interior node,
  so the LoRA's trigger words light up on the promoted toggle and on toggles
  outside the subgraph.
- **Trigger words across subgraphs.** Both directions of the graph walk follow
  subgraph boundaries: a link entering a subgraph instance continues at the
  interior target, and a link reaching a definition's output node continues at
  every instance output (the definition output node is not in the node list, so
  it is matched by id). The upstream LORA_STACK walk does the mirror, resolving
  a link from the definition input node through each instance input and a link
  from an instance through the definition output. Trigger-word updates
  therefore reach a toggle in the parent graph and a toggle inside a subgraph.
- **Trigger words.** The loader's `loras` callback asks the backend for the
  trigger words of its connected toggle nodes; on a host that callback is the
  promoted copy, so it sends the request itself (host list plus the upstream
  chain inside the subgraph). The backend answers with a
  `trigger_word_update` event addressed to the interior toggle node; promoted
  copies of that node's tag widget register themselves on the interior node
  (`node.__lmPromotedTagWidgets`) and receive the same reconstruction, with
  `group_mode` / `default_active` / `allow_strength_adjustment` read from the
  host's promoted copies when those exist. Trigger-word highlighting
  (`highlightTriggerWords`) is applied to the promoted copies too, so the tag
  editor on the node shows the same highlight as the interior one.
- **Text ↔ list sync.** The loader's own callbacks keep the `text` syntax and
  the `loras` list in step on the interior node, but those widgets are
  link-fed (dead) on a host. The host loras editor therefore merges the text it
  receives into the promoted list, and mirrors list edits back into the
  promoted text with `applyLoraValuesToText` (debounced, with a shared
  reentrancy flag on the host node).

## Known limitations

- The module depends on frontend internals (`createPromotedHostWidget`,
  `_projectPromotedWidget`, `_extraWidgets`, `input._widget`,
  `rebuildInputWidgetBindings`). Each is feature-detected; when one changes,
  the hook falls back to the frontend's behavior and the row is empty again
  instead of breaking the node.
- An external value change that does not rebuild the inputs (undo of a value
  edit while the host stays mounted) does not re-render the element. Reload
  and every user edit are fine.
- A host editor does not follow value changes that arrive without a re-bind
  (for example undo of a value edit); reload and user edits are fine.
- Runtime hooks run against the interior node: `onExecuted` and trigger-word
  sync follow `sourceNode`, while the host script owns the value.

## Tests

- `tests/frontend/subgraph_host_promotion.test.js` — hook wrapping, factory
  routing, value bridge, placeholder, detach/refusal, nested refresh.
- `tests/frontend/subgraphPromotedLorasWidget.test.js` and
  `tests/frontend/subgraphPromotedTagsWidget.test.js` — the editors built with
  a promoted-value bridge.
