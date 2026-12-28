import { app } from "../../scripts/app.js";
import { chainCallback, getAllGraphNodes, getWidgetByName } from "./utils.js";

/**
 * Resolve %NodeTitle.WidgetName% placeholders in a string using the current graph.
 *
 * Patterns supported:
 *   %NodeTitle.WidgetName%  – widget value from a node (by title or "Node name for S&R")
 *
 * All other %text% patterns are passed through unchanged so the backend's
 * format_filename can handle them (e.g. %seed%, %model%, %pprompt%, %width%,
 * %height%). In particular %date:format% must NOT be resolved here: doing so
 * would bake the queue time into the serialized prompt instead of the save
 * time, and prompts queued within the same second (or re-run from history)
 * would share one timestamp and overwrite each other's files.
 */
function applyTextReplacements(value) {
  if (!value || typeof value !== "string" || !value.includes("%")) {
    return value;
  }

  // Collect all nodes from the entire graph hierarchy (including subgraphs)
  const allNodes = getAllGraphNodes(app.graph);

  return value.replace(/%([^%]+)%/g, function (match, text) {
    // Backend-handled patterns (checked before splitting on "." so date
    // formats containing dots, e.g. %date:yyyy.M.d%, are not mistaken for
    // %NodeTitle.WidgetName% placeholders).
    if (text.startsWith("date:")) {
      return match;
    }

    const split = text.split(".");
    if (split.length !== 2) {
      // %width% and %height% are left for the backend to handle
      if (text !== "width" && text !== "height") {
        console.warn(
          "[Save Image (LoraManager)] Unknown placeholder: %" + text + "%"
        );
      }
      return match;
    }

    // Try finding the node by its "Node name for S&R" property first
    let nodes = allNodes
      .filter((n) => n.node.properties?.["Node name for S&R"] === split[0])
      .map((n) => n.node);

    // Fall back to matching by node title
    if (!nodes.length) {
      nodes = allNodes
        .filter((n) => n.node.title === split[0])
        .map((n) => n.node);
    }

    if (!nodes.length) {
      console.warn(
        "[Save Image (LoraManager)] Node not found: " + split[0]
      );
      return match;
    }

    if (nodes.length > 1) {
      console.warn(
        "[Save Image (LoraManager)] Multiple nodes matched '" +
          split[0] +
          "', using first match"
      );
    }

    const node = nodes[0];
    const widget = node.widgets?.find((w) => w.name === split[1]);
    if (!widget) {
      console.warn(
        "[Save Image (LoraManager)] Widget '" +
          split[1] +
          "' not found on node " +
          split[0]
      );
      return match;
    }

    // Sanitize the value: replace characters invalid for filenames
    // eslint-disable-next-line no-control-regex
    return ((widget.value ?? "") + "").replaceAll(
      /[/?<>\\:*|"\x00-\x1F\x7F]/g,
      "_"
    );
  });
}

/**
 * Widget order of earlier node versions, keyed by how many values they saved.
 * Workflows store widget values by position, so every widget that was inserted
 * between two others shifted the values of the workflows saved before it.
 */
const LEGACY_WIDGET_ORDER = {
  6: ["filename_prefix", "file_format", "lossless_webp", "quality",
    "embed_workflow", "add_counter_to_filename"],
  7: ["filename_prefix", "file_format", "lossless_webp", "quality",
    "embed_workflow", "save_with_metadata", "add_counter_to_filename"],
  8: ["filename_prefix", "file_format", "lossless_webp", "quality",
    "embed_workflow", "save_with_metadata", "add_counter_to_filename",
    "save_as_recipe"],
  10: ["filename_prefix", "file_format", "lossless_webp", "quality",
    "webp_method", "jpeg_subsampling", "embed_workflow", "save_with_metadata",
    "add_counter_to_filename", "save_as_recipe"],
};

/** Defaults of the widgets that were added after the first of those versions. */
const ADDED_WIDGET_DEFAULTS = {
  webp_method: 6,
  jpeg_subsampling: 0,
  save_with_metadata: true,
  add_loras_to_prompt: false,
  save_as_recipe: false,
};

/** Hand the values of a workflow saved by an earlier version to the right widgets. */
function restoreLegacyWidgetValues(node, info) {
  const values = info?.widgets_values;
  const order = Array.isArray(values) && LEGACY_WIDGET_ORDER[values.length];
  if (order) {
    const saved =
      info.widgets_values_named ??
      Object.fromEntries(order.map((name, i) => [name, values[i]]));
    for (const widget of node.widgets ?? []) {
      const value = saved[widget.name] ?? ADDED_WIDGET_DEFAULTS[widget.name];
      if (value !== undefined) widget.value = value;
    }
  }

  // A workflow that was loaded shifted and then saved again has the current
  // number of values, but booleans in these two number widgets.
  for (const name of ["webp_method", "jpeg_subsampling"]) {
    const widget = getWidgetByName(node, name);
    if (typeof widget?.value === "boolean") {
      widget.value = ADDED_WIDGET_DEFAULTS[name];
    }
  }
}

/** Show the settings that belong to the selected save format. */
function updateFormatConditional(node) {
  const fmt = getWidgetByName(node, "file_format")?.value;
  const webpMethodWidget = getWidgetByName(node, "webp_method");
  const jpegSubWidget = getWidgetByName(node, "jpeg_subsampling");
  if (webpMethodWidget) {
    webpMethodWidget.disabled = fmt !== "webp";
    webpMethodWidget.hidden = fmt !== "webp";
  }
  if (jpegSubWidget) {
    jpegSubWidget.disabled = fmt !== "jpeg";
    jpegSubWidget.hidden = fmt !== "jpeg";
  }
}

app.registerExtension({
  name: "LoraManager.SaveImageExtraOutput",

  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (
      !["Save Image (LoraManager)", "Save Video (LoraManager)"].includes(
        nodeData.name
      )
    ) {
      return;
    }

    chainCallback(nodeType.prototype, "onConfigure", function (info) {
      restoreLegacyWidgetValues(this, info);
      // Saved values restore the format after node creation; show its options.
      updateFormatConditional(this);
    });

    chainCallback(nodeType.prototype, "onNodeCreated", function () {
      // Find the filename_prefix widget
      const widget = getWidgetByName(this, "filename_prefix");
      if (!widget) {
        console.warn(
          `[${nodeData.name}] filename_prefix widget not found`
        );
        return;
      }

      // Override serialization to resolve %NodeTitle.WidgetName% placeholders
      widget.serializeValue = () => {
        return applyTextReplacements(widget.value);
      };

      // --- Conditional widget visibility for webp_method / jpeg_subsampling ---
      const formatWidget = getWidgetByName(this, "file_format");
      const node = this;

      // Set initial state; loaded workflows refresh it again in onConfigure
      updateFormatConditional(node);

      // Watch for format changes
      if (formatWidget) {
        const origCallback = formatWidget.callback;
        formatWidget.callback = function (value) {
          origCallback?.call(this, value);
          updateFormatConditional(node);
        };
      }
    });
  },
});
