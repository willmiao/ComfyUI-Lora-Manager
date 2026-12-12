import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { CONVERTED_TYPE, getNodeFromGraph, getWidgetSerializedValue } from "./utils.js";
import { addTagsWidget } from "./tags_widget.js";
import { registerPromotedHost, schedulePromotedHostRefresh } from "./subgraph_host_promotion.js";
import { getWheelSensitivity } from "./settings.js";

function normalizeTagText(text) {
  return typeof text === "string" ? text.trim().toLowerCase() : "";
}

function splitTopLevelCommas(text) {
  if (typeof text !== "string" || !text.trim()) {
    return [];
  }

  const parts = [];
  let current = "";
  let depth = 0;

  for (const char of text) {
    if (char === "(") {
      depth += 1;
      current += char;
      continue;
    }
    if (char === ")") {
      depth = Math.max(0, depth - 1);
      current += char;
      continue;
    }
    if (char === "," && depth === 0) {
      const trimmed = current.trim();
      if (trimmed) {
        parts.push(trimmed);
      }
      current = "";
      continue;
    }
    current += char;
  }

  const trimmed = current.trim();
  if (trimmed) {
    parts.push(trimmed);
  }

  return parts;
}

function isGroupTag(tag) {
  return Array.isArray(tag?.items);
}

function parseSerializedText(text) {
  const normalizedText = typeof text === "string" ? text.trim() : "";
  const strengthMatch = normalizedText.match(/^\((.+):([\d.]+)\)$/);
  if (!strengthMatch) {
    return {
      text: normalizedText,
      strength: null,
    };
  }

  const parsedStrength = Number(strengthMatch[2]);
  return {
    text: strengthMatch[1].trim(),
    strength: Number.isFinite(parsedStrength) ? parsedStrength : null,
  };
}

function cloneTag(tag) {
  if (!isGroupTag(tag)) {
    return { ...tag };
  }
  return {
    ...tag,
    items: tag.items.map((item) => ({ ...item })),
  };
}

function normalizeTriggerGroups(groups) {
  if (!Array.isArray(groups)) {
    return null;
  }
  return groups
    .filter((group) => typeof group === "string")
    .map((group) => group.trim())
    .filter(Boolean);
}

function getStoredTriggerGroups(node) {
  const value = node.triggerGroupsWidget?.value;
  if (!value) {
    return null;
  }
  try {
    return normalizeTriggerGroups(JSON.parse(value));
  } catch {
    return null;
  }
}

function collectHighlightTokens(wordsArray) {
  const tokens = new Set();

  const addToken = (text) => {
    const normalized = normalizeTagText(text);
    if (normalized) {
      tokens.add(normalized);
    }
  };

  wordsArray.forEach((rawWord) => {
    if (typeof rawWord !== "string") {
      return;
    }

    addToken(rawWord);

    const groupParts = rawWord.split(/,{2,}/);
    groupParts.forEach((groupPart) => {
      addToken(groupPart);
      splitTopLevelCommas(groupPart).forEach(addToken);
    });

    splitTopLevelCommas(rawWord).forEach(addToken);
  });

  return tokens;
}

function buildLegacyTagState(existingTags, allowStrengthAdjustment) {
  return existingTags.reduce((acc, tag) => {
    const parsed = parseSerializedText(tag.text);
    const key = parsed.text;
    if (!acc[key]) {
      acc[key] = [];
    }
    acc[key].push({
      active: tag.active,
      strength:
        allowStrengthAdjustment
          ? (tag.strength !== undefined && tag.strength !== null ? tag.strength : parsed.strength)
          : null,
    });
    return acc;
  }, {});
}

function buildGroupState(existingTags, allowStrengthAdjustment) {
  return existingTags.reduce((acc, tag) => {
    const parsed = parseSerializedText(tag.text);
    const key = parsed.text;
    if (!acc[key]) {
      acc[key] = [];
    }

    const itemState = {};
    if (Array.isArray(tag.items)) {
      tag.items.forEach((item) => {
        const itemKey = item.text;
        if (!itemState[itemKey]) {
          itemState[itemKey] = [];
        }
        itemState[itemKey].push({
          active: item.active,
        });
      });
    } else {
      splitTopLevelCommas(tag.text).forEach((itemText) => {
        if (!itemState[itemText]) {
          itemState[itemText] = [];
        }
        itemState[itemText].push({
          active: tag.active,
        });
      });
    }

    acc[key].push({
      active: tag.active,
      strength:
        allowStrengthAdjustment
          ? (tag.strength !== undefined && tag.strength !== null ? tag.strength : parsed.strength)
          : null,
      itemState,
    });
    return acc;
  }, {});
}

function consumeQueuedState(stateMap, key) {
  const queue = stateMap[key];
  if (queue && queue.length > 0) {
    return queue.shift();
  }
  return null;
}

/**
 * ComfyUI only promotes widgets that own an input slot, and the tag editor is a
 * JS-only DOM widget, so give it one. Promotion then links a subgraph input to
 * this slot and the editor hides behind the socket like any other widget.
 *
 * The slot must exist before `configure()` restores the graph, otherwise a
 * saved promotion link inside a subgraph would land on a missing input and be
 * dropped on reload.
 */
export function ensureTriggerWordsWidgetSlot(node) {
  const name = "toggle_trigger_words";
  const occupied = node.inputs?.some(
    (input) => input?.widget?.name === name
  );
  if (occupied) {
    return;
  }

  node.addInput(name, "TRIGGER_WORDS", {
    widget: { name },
  });
}

/**
 * Build the tag array for group mode.
 *
 * A group that holds a single trigger word is the same thing as a plain tag:
 * there is nothing to group, and the widget can only offer it the same actions.
 * Keeping the plain shape for it means the renderer and the context menu never
 * have to special-case "a group with one member", which is what used to hide
 * the meaning entry behind an invisible data difference.
 */
export function buildGroupTagEntries(groups, existingTags, defaultActive = true, allowStrengthAdjustment = false) {
  const existingGroupState = buildGroupState(
    Array.isArray(existingTags) ? existingTags : [],
    allowStrengthAdjustment,
  );

  return groups.map((group) => {
    const existing = consumeQueuedState(existingGroupState, group);
    const members = splitTopLevelCommas(group);
    const entry = {
      text: members[0] ?? group,
      active: existing ? existing.active : defaultActive,
      highlighted: false,
      strength: existing ? existing.strength : null,
    };

    if (members.length <= 1) {
      return entry;
    }

    const itemState = existing?.itemState || {};
    return {
      ...entry,
      text: group,
      items: members.map((itemText) => {
        const savedItem = consumeQueuedState(itemState, itemText);
        return {
          text: itemText,
          active: savedItem ? savedItem.active : true,
          highlighted: false,
          strength: null,
        };
      }),
    };
  });
}

app.registerExtension({
  name: "LoraManager.TriggerWordToggle",

  setup() {
    api.addEventListener("trigger_word_update", (event) => {
      const { id, graph_id: graphId, message, groups } = event.detail;
      this.handleTriggerWordUpdate(id, graphId, message, groups);
    });
  },

  async nodeCreated(node) {
    if (node.comfyClass !== "TriggerWord Toggle (LoraManager)") {
      return;
    }

    node.serialize_widgets = true;
    node.addInput("trigger_words", "string", {
      shape: 7,
    });
    ensureTriggerWordsWidgetSlot(node);

    // The slot only survives if its widget exists before the graph is
    // configured: Comfy.WidgetInputs.onGraphConfigured removes widget-input
    // slots with no matching widget, and a saved promotion restores its link
    // during configure, where the slot must already be present. Create the
    // editor here, in the constructor, like a stock widget.
    const wheelSensitivity = getWheelSensitivity();
    const initialStrengthAdjustment = Boolean(node.widgets[2]?.value);
    const result = addTagsWidget(node, "toggle_trigger_words", {
      defaultVal: [],
    }, null, wheelSensitivity, {
      allowStrengthAdjustment: initialStrengthAdjustment,
    });
    node.tagWidget = result.widget;

    // Show the same tag editor when this input is promoted to a subgraph
    // node; the frontend only builds a promoted DOM widget for its stock
    // textarea, so the editor registers its own host builder. Registering now,
    // next to the widget, means a saved promotion can build the host while the
    // graph configures, like any other widget of ours.
    registerPromotedHost(result.widget.element, (context) => {
      const sourceNode = context.source?.node ?? null;
      const hostWidget = addTagsWidget(
        context.subgraphNode,
        context.inputName,
        {},
        null,
        wheelSensitivity,
        {
          allowStrengthAdjustment: Boolean(sourceNode?.widgets?.[2]?.value),
          hostBridge: {
            read: () => context.value.get(),
            write: (next) => context.value.set(next),
          },
        }
      ).widget;
      hostWidget.__lmSyncFromStore = () => {
        hostWidget.options?.setValue?.(context.value.get());
      };

      // Trigger-word updates arrive as a websocket event for the interior
      // node; keep the promoted copies registered there so they can be
      // updated with it.
      if (sourceNode) {
        hostWidget.__lmSourceNode = sourceNode;
        const promotedWidgets = (sourceNode.__lmPromotedTagWidgets ??= new Set());
        promotedWidgets.add(hostWidget);

        const baseOnRemove = typeof hostWidget.onRemove === "function"
          ? hostWidget.onRemove.bind(hostWidget)
          : null;
        hostWidget.onRemove = () => {
          promotedWidgets.delete(hostWidget);
          baseOnRemove?.();
        };
      }

      return hostWidget;
    });

    requestAnimationFrame(async () => {
      const groupModeWidget = node.widgets[0];
      const defaultActiveWidget = node.widgets[1];
      const strengthAdjustmentWidget = node.widgets[2];

      // The saved value of the strength toggle is restored by configure, after
      // the editor was built; sync it and re-render when it differs.
      const configuredStrengthAdjustment = Boolean(strengthAdjustmentWidget?.value);
      if (configuredStrengthAdjustment !== initialStrengthAdjustment) {
        node.tagWidget.allowStrengthAdjustment = configuredStrengthAdjustment;
        node.tagWidget.value = node.tagWidget.value;
      }

      // The editor mounts a frame after the node is configured, so the hosts
      // could not resolve this widget while loading; let them re-bind now.
      schedulePromotedHostRefresh();

      const withHighlight = (tags) => {
        const highlightSet = node._highlightedTriggerWords || new Set();
        return (tags || []).map((tag) => {
          if (Array.isArray(tag.items)) {
            const items = tag.items.map((item) => ({
              ...item,
              highlighted: highlightSet.size > 0 && highlightSet.has(normalizeTagText(item.text)),
            }));

            return {
              ...tag,
              items,
              highlighted:
                highlightSet.size > 0 &&
                (highlightSet.has(normalizeTagText(tag.text)) ||
                  items.some((item) => item.highlighted)),
            };
          }

          return {
            ...tag,
            highlighted: highlightSet.size > 0 && highlightSet.has(normalizeTagText(tag.text)),
          };
        });
      };

      const applyHighlightState = () => {
        if (node.tagWidget) {
          node.tagWidget.value = withHighlight(node.tagWidget.value);
        }

        // The promoted copies are the same editor on the host nodes; their
        // value is the one the frontend runs with, so the highlight has to be
        // applied to them as well.
        for (const hostWidget of node.__lmPromotedTagWidgets ?? []) {
          if (!hostWidget || !hostWidget.value) {
            continue;
          }
          hostWidget.value = withHighlight(hostWidget.value);
        }
      };

      node.highlightTriggerWords = (triggerWords) => {
        const wordsArray = Array.isArray(triggerWords)
          ? triggerWords
          : triggerWords
            ? [triggerWords]
            : [];
        node._highlightedTriggerWords = collectHighlightTokens(wordsArray);
        applyHighlightState();
      };

      if (node.__pendingHighlightWords !== undefined) {
        const pending = node.__pendingHighlightWords;
        delete node.__pendingHighlightWords;
        node.highlightTriggerWords(pending);
      }

      node.applyTriggerHighlightState = applyHighlightState;

      const hiddenWidget = node.addWidget("text", "orinalMessage", "");
      hiddenWidget.type = CONVERTED_TYPE;
      hiddenWidget.hidden = true;
      hiddenWidget.computeSize = () => [0, -4];
      node.originalMessageWidget = hiddenWidget;

      const triggerGroupsWidget = node.addWidget("text", "trigger_groups", "");
      triggerGroupsWidget.type = CONVERTED_TYPE;
      triggerGroupsWidget.hidden = true;
      triggerGroupsWidget.computeSize = () => [0, -4];
      node.triggerGroupsWidget = triggerGroupsWidget;

      // Restore saved values by widget name rather than position: positional
      // lookups break (and corrupt unrelated widget values) whenever the
      // widget layout of a saved workflow drifts from the current one.
      if (node.widgets_values && node.widgets_values.length > 0) {
        const savedValue = getWidgetSerializedValue(node, "toggle_trigger_words");
        if (savedValue) {
          result.widget.value = Array.isArray(savedValue) ? savedValue : [];
        }
        const originalMessage = getWidgetSerializedValue(node, "orinalMessage");
        if (originalMessage) {
          hiddenWidget.value = originalMessage;
        }
        const triggerGroups = getWidgetSerializedValue(node, "trigger_groups");
        if (triggerGroups) {
          triggerGroupsWidget.value = typeof triggerGroups === "string"
            ? triggerGroups
            : JSON.stringify(triggerGroups);
        }
      }

      requestAnimationFrame(() => node.applyTriggerHighlightState?.());

      groupModeWidget.callback = (value) => {
        node.tagWidget?.closeGroupEditor?.();
        if (node.originalMessageWidget?.value) {
          this.updateTagsBasedOnMode(
            node,
            node.originalMessageWidget.value,
            value,
            Boolean(strengthAdjustmentWidget?.value),
            getStoredTriggerGroups(node)
          );
        }
      };

      defaultActiveWidget.callback = (value) => {
        if (!node.tagWidget || !node.tagWidget.value) {
          return;
        }

        const groupMode = groupModeWidget?.value ?? false;

        const updatedTags = node.tagWidget.value.map((tag) => {
          if (!Array.isArray(tag.items)) {
            return {
              ...tag,
              active: value,
            };
          }

          // In group mode, default_active only controls the group-level switch.
          // Children's individual active states are managed exclusively via the group editor.
          if (groupMode) {
            return {
              ...tag,
              active: value,
            };
          }

          return {
            ...tag,
            active: value,
            items: tag.items.map((item) => ({
              ...item,
              active: value,
            })),
          };
        });
        node.tagWidget.value = updatedTags;
        node.applyTriggerHighlightState?.();
      };

      if (strengthAdjustmentWidget) {
        strengthAdjustmentWidget.callback = (value) => {
          const allowStrengthAdjustment = Boolean(value);
          if (node.tagWidget) {
            node.tagWidget.allowStrengthAdjustment = allowStrengthAdjustment;
            node.tagWidget.closeGroupEditor?.();
          }
          this.updateTagsBasedOnMode(
            node,
            node.originalMessageWidget?.value || "",
            groupModeWidget?.value ?? false,
            allowStrengthAdjustment,
            getStoredTriggerGroups(node)
          );
        };
      }

      result.widget.serializeValue = function() {
        const value = this.value || [];
        return value.map((tag) => {
          // `highlighted` is transient UI state recomputed after load from the
          // current selection; persisting it makes an untouched workflow
          // compare dirty against the saved JSON. Strip it on serialize.
          const { highlighted, ...serializableTag } = tag;
          if (Array.isArray(tag.items)) {
            return {
              ...serializableTag,
              text:
                tag.strength !== undefined && tag.strength !== null
                  ? `(${tag.text}:${tag.strength.toFixed(2)})`
                  : tag.text,
              items: tag.items.map(({ highlighted: _itemHighlighted, ...item }) => item),
            };
          }

          if (tag.strength !== undefined && tag.strength !== null) {
            return {
              ...serializableTag,
              text: `(${tag.text}:${tag.strength.toFixed(2)})`,
            };
          }

          return serializableTag;
        });
      };
    });
  },

  handleTriggerWordUpdate(id, graphId, message, groups) {
    const node = getNodeFromGraph(graphId, id);
    if (!node || node.comfyClass !== "TriggerWord Toggle (LoraManager)") {
      console.warn("Node not found or not a TriggerWordToggle:", id);
      return;
    }

    const triggerGroups = normalizeTriggerGroups(groups);
    if (node.originalMessageWidget) {
      node.originalMessageWidget.value = message;
    }
    if (node.triggerGroupsWidget) {
      node.triggerGroupsWidget.value = triggerGroups === null ? "" : JSON.stringify(triggerGroups);
    }

    if (node.tagWidget) {
      const groupMode = node.widgets[0] ? node.widgets[0].value : false;
      const allowStrengthAdjustment = Boolean(node.widgets[2]?.value);
      node.tagWidget.allowStrengthAdjustment = allowStrengthAdjustment;
      this.updateTagsBasedOnMode(node, message, groupMode, allowStrengthAdjustment, triggerGroups);
    }

    // Promoted copies live on subgraph nodes; their own value is the one the
    // graph runs with, so they need the same update.
    const promotedWidgets = node.__lmPromotedTagWidgets;
    if (promotedWidgets?.size) {
      const groupMode = node.widgets[0] ? node.widgets[0].value : false;
      const allowStrengthAdjustment = Boolean(node.widgets[2]?.value);
      for (const hostWidget of [...promotedWidgets]) {
        const hostNode = hostWidget.node;
        const hostGroupMode = hostNode?.widgets?.find(
          (widget) => widget.name === "group_mode"
        )?.value;
        const hostAllowStrength = hostNode?.widgets?.find(
          (widget) => widget.name === "allow_strength_adjustment"
        )?.value;

        this.updateTagsBasedOnMode(
          node,
          message,
          hostGroupMode ?? groupMode,
          hostAllowStrength ?? allowStrengthAdjustment,
          triggerGroups,
          hostWidget
        );
      }
    }
  },

  updateTagsBasedOnMode(node, message, groupMode, allowStrengthAdjustment = false, triggerGroups = null, targetWidget = null) {
    const tagWidget = targetWidget ?? node.tagWidget;
    if (!tagWidget) {
      return;
    }
    tagWidget.closeGroupEditor?.();
    tagWidget.allowStrengthAdjustment = allowStrengthAdjustment;

    const existingTags = (tagWidget.value || []).map(cloneTag);

    // A promoted copy edits the subgraph node; its own promoted copies of the
    // option widgets are authoritative when they exist (the interior ones are
    // link-fed and stale at that point).
    const hostNode = tagWidget !== node.tagWidget ? tagWidget.node : null;
    const readOption = (name, index, fallback) => {
      const promoted = hostNode?.widgets?.find((widget) => widget.name === name);
      if (promoted && promoted.value !== undefined) return promoted.value;
      return node.widgets[index]?.value ?? fallback;
    };
    const defaultActive = Boolean(readOption("default_active", 1, true));
    let tagArray = [];

    if (groupMode) {
      const structuredGroups = normalizeTriggerGroups(triggerGroups);
      const groups = structuredGroups !== null
        ? structuredGroups
        : message.trim()
          ? (message.includes(",,") ? message.split(/,{2,}/) : [message])
              .map((group) => group.trim())
              .filter(Boolean)
          : [];

      tagArray = buildGroupTagEntries(groups, existingTags, defaultActive, allowStrengthAdjustment);
    } else {
      const existingTagState = buildLegacyTagState(existingTags, allowStrengthAdjustment);
      tagArray = splitTopLevelCommas(message).map((word) => {
        const existing = consumeQueuedState(existingTagState, word);
        return {
          text: word,
          active: existing ? existing.active : defaultActive,
          highlighted: false,
          strength: existing ? existing.strength : null,
        };
      });
    }

    tagWidget.value = tagArray;
    if (tagWidget === node.tagWidget) {
      node.applyTriggerHighlightState?.();
    }
  },
});
