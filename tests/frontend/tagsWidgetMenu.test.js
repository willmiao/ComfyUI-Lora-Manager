import { beforeEach, describe, expect, it, vi } from "vitest";

const { APP_MODULE, API_MODULE, COPY_MODULE, fetchApiMock, copyToClipboardMock, settingValues } = vi.hoisted(() => ({
  APP_MODULE: new URL("../../scripts/app.js", import.meta.url).pathname,
  API_MODULE: new URL("../../scripts/api.js", import.meta.url).pathname,
  COPY_MODULE: new URL("../../web/comfyui/loras_widget_utils.js", import.meta.url).pathname,
  fetchApiMock: vi.fn(),
  copyToClipboardMock: vi.fn(),
  settingValues: { glossTarget: "zh-CN", locale: "en" },
}));

vi.mock(APP_MODULE, () => ({
  app: {
    graph: {},
    canvas: { ds: { scale: 1 } },
    registerExtension: () => {},
    extensionManager: {
      toast: { add: () => {} },
      setting: {
        get: (id) => {
          if (id === "loramanager.trigger_gloss_target_language") return settingValues.glossTarget;
          if (id === "Comfy.Locale") return settingValues.locale;
          return undefined;
        },
        set: async () => {},
      },
    },
  },
}));
vi.mock(API_MODULE, () => ({
  api: {
    addEventListener: () => {},
    fetchApi: fetchApiMock,
  },
}));
vi.mock("../../web/comfyui/lm_styles_loader.js", () => ({
  ensureLmStyles: () => {},
}));
vi.mock(COPY_MODULE, () => ({
  copyToClipboard: copyToClipboardMock,
}));

import { addTagsWidget } from "../../web/comfyui/tags_widget.js";
import { __resetTriggerGlossForTest } from "../../web/comfyui/trigger_gloss.js";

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

const SINGLE_WORD_GROUP = [{
  text: "cat",
  active: true,
  highlighted: false,
  items: [{ text: "cat", active: true, highlighted: false, strength: null }],
}];

const REAL_GROUP = [{
  text: "cat, dog",
  active: true,
  highlighted: false,
  items: [
    { text: "cat", active: true, highlighted: false, strength: null },
    { text: "dog", active: true, highlighted: false, strength: null },
  ],
}];

function mountWidget(tags) {
  const result = addTagsWidget(createNode(), "toggle_trigger_words", { defaultVal: tags });
  // ComfyUI mounts the widget's element on the page; the group editor refuses
  // to position itself against an anchor that is not in the document.
  document.body.appendChild(result.widget.element);
  return result;
}

function openContextMenu(element, clientX = 100, clientY = 120) {
  element.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX,
    clientY,
  }));
  const menu = document.querySelector(".lm-lora-context-menu");
  if (!menu) {
    throw new Error("context menu did not open");
  }
  return menu;
}

function menuLabels(menu) {
  return [...menu.querySelectorAll(".lm-lora-menu-item")].map((item) => item.textContent.trim());
}

function pressMenuItem(menu, label) {
  const item = [...menu.querySelectorAll(".lm-lora-menu-item")]
    .find((candidate) => candidate.textContent.trim() === label);
  if (!item) {
    throw new Error(`menu item "${label}" not found in ${menuLabels(menu).join(", ")}`);
  }
  // Real pointer input delivers mousedown before click; the group editor's
  // outside-click handler listens on mousedown, so both must be replayed.
  item.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  item.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  return item;
}

function pressEscape() {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

describe("tags widget context menu", () => {
  beforeEach(() => {
    settingValues.glossTarget = "zh-CN";
    settingValues.locale = "en";
    fetchApiMock.mockReset();
    copyToClipboardMock.mockReset();
    fetchApiMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, results: {} }),
    });
    __resetTriggerGlossForTest();
  });

  it("renders a one-word group exactly like a plain tag", () => {
    const result = mountWidget(SINGLE_WORD_GROUP);
    const chip = result.widget.element.querySelector(".comfy-tag");

    expect(chip.dataset.group).toBe("false");
    expect(chip.querySelector(".lm-trigger-group-edit-button")).toBeNull();
    expect(chip.querySelector(".lm-trigger-count-badge")).toBeNull();
    expect(chip.querySelector(".comfy-tag-text").textContent).toBe("cat");
  });

  it("offers a one-word group the same menu as a plain tag", () => {
    const result = mountWidget(SINGLE_WORD_GROUP);
    const menu = openContextMenu(result.widget.element.querySelector(".comfy-tag"));

    expect(menuLabels(menu)).toEqual(["Copy", "View meaning"]);
    result.widget.closeGroupEditor();
  });

  it("keeps the group editor open while a child menu is used", () => {
    const result = mountWidget(REAL_GROUP);
    const container = result.widget.element;

    container.querySelector(".lm-trigger-group-edit-button").click();
    const panel = document.querySelector(".lm-trigger-group-editor");
    expect(panel).not.toBeNull();

    const childChip = panel.querySelector(".comfy-tag");
    const menu = openContextMenu(childChip, 320, 240);

    expect(document.querySelector(".lm-trigger-group-editor")).toBe(panel);
    expect(childChip.isConnected).toBe(true);

    pressMenuItem(menu, "View meaning");

    // The chip survived, so the meaning card hangs off it (the pointer point is
    // only a fallback in jsdom, where every rect is zero-sized).
    expect(document.querySelector(".lm-trigger-group-editor")).toBe(panel);
    expect(childChip.isConnected).toBe(true);
    const card = document.querySelector(".lm-trigger-gloss-popover");
    expect(card).not.toBeNull();
    expect(card.style.left).toBe("320px");
    expect(card.style.top).toBe("248px");

    result.widget.closeGroupEditor();
  });

  it("lists the shared actions first, then the group-only one", () => {
    const result = mountWidget(REAL_GROUP);
    const menu = openContextMenu(result.widget.element.querySelector(".comfy-tag"));

    expect(menuLabels(menu)).toEqual(["Copy", "View meaning", "Edit Group"]);
    expect(menu.querySelectorAll("hr")).toHaveLength(1);
    expect(menu.getAttribute("role")).toBe("menu");
    expect(menu.querySelector(".lm-lora-menu-item").getAttribute("role")).toBe("menuitem");
    result.widget.closeGroupEditor();
  });

  it("copies the group members that are switched on", () => {
    const result = mountWidget([{
      text: "cat, dog",
      active: true,
      highlighted: false,
      items: [
        { text: "cat", active: true, highlighted: false, strength: null },
        { text: "dog", active: false, highlighted: false, strength: null },
      ],
    }]);
    const menu = openContextMenu(result.widget.element.querySelector(".comfy-tag"));

    pressMenuItem(menu, "Copy");

    expect(copyToClipboardMock).toHaveBeenCalledWith("cat", "Copied to clipboard");
  });

  it("answers the meaning question for the whole group", () => {
    const result = mountWidget(REAL_GROUP);
    const menu = openContextMenu(result.widget.element.querySelector(".comfy-tag"));

    pressMenuItem(menu, "View meaning");

    const card = document.querySelector(".lm-trigger-gloss-popover");
    expect(card).not.toBeNull();
    expect(card.querySelector("strong").textContent).toBe("cat, dog");
    const terms = [...card.querySelectorAll(".lm-trigger-gloss-popover__term")]
      .map((term) => term.textContent);
    expect(terms).toEqual(["cat", "dog"]);
  });

  it("drops the meaning card when its chip is re-rendered", async () => {
    const result = mountWidget(REAL_GROUP);
    const menu = openContextMenu(result.widget.element.querySelector(".comfy-tag"));
    pressMenuItem(menu, "View meaning");
    expect(document.querySelector(".lm-trigger-gloss-popover")).not.toBeNull();

    result.widget.value = REAL_GROUP.map((tag) => ({
      ...tag,
      items: tag.items.map((item) => ({ ...item })),
    }));

    await vi.waitFor(() => {
      expect(document.querySelector(".lm-trigger-gloss-popover")).toBeNull();
    });
  });

  it("closes the editor when the right-click lands outside of it", () => {
    const result = mountWidget([...REAL_GROUP, {
      text: "bird, fish",
      active: true,
      highlighted: false,
      items: [
        { text: "bird", active: true, highlighted: false, strength: null },
        { text: "fish", active: true, highlighted: false, strength: null },
      ],
    }]);

    const chips = result.widget.element.querySelectorAll(".comfy-tag[data-group='true']");
    chips[0].querySelector(".lm-trigger-group-edit-button").click();
    expect(document.querySelector(".lm-trigger-group-editor")).not.toBeNull();

    openContextMenu(chips[1], 200, 200);

    expect(document.querySelector(".lm-trigger-group-editor")).toBeNull();
    result.widget.closeGroupEditor();
  });

  it("shows the localized member count and an explicit close button", () => {
    const result = mountWidget(REAL_GROUP);
    result.widget.element.querySelector(".lm-trigger-group-edit-button").click();

    const panel = document.querySelector(".lm-trigger-group-editor");
    expect(panel.querySelector(".lm-trigger-group-editor__subtitle").textContent).toBe("2/2 active");

    panel.querySelector(".lm-trigger-group-editor__close").click();
    expect(document.querySelector(".lm-trigger-group-editor")).toBeNull();
  });

  it("consumes Escape one layer at a time", () => {
    const result = mountWidget(REAL_GROUP);

    result.widget.element.querySelector(".lm-trigger-group-edit-button").click();
    const panel = document.querySelector(".lm-trigger-group-editor");
    openContextMenu(panel.querySelector(".comfy-tag"));

    pressEscape();
    expect(document.querySelector(".lm-lora-context-menu")).toBeNull();
    expect(document.querySelector(".lm-trigger-group-editor")).toBe(panel);

    pressEscape();
    expect(document.querySelector(".lm-trigger-group-editor")).toBeNull();
  });
});
