import { beforeEach, describe, expect, it, vi } from "vitest";

const { APP_MODULE, API_MODULE, fetchApiMock } = vi.hoisted(() => ({
  APP_MODULE: new URL("../../scripts/app.js", import.meta.url).pathname,
  API_MODULE: new URL("../../scripts/api.js", import.meta.url).pathname,
  fetchApiMock: vi.fn(),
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
vi.mock(API_MODULE, () => ({
  api: {
    addEventListener: () => {},
    fetchApi: fetchApiMock,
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
    fetchApiMock.mockReset();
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

  it("translates the displayed trigger words without changing their value", async () => {
    fetchApiMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        translations: ["猫"],
        provider: "google",
      }),
    });
    const result = addTagsWidget(createNode(), "toggle_trigger_words", {}, null, 0.02);
    const button = result.widget.element.querySelector(".lm-trigger-translate-button");

    expect(button).not.toBeNull();
    button.click();

    await vi.waitFor(() => {
      expect(fetchApiMock).toHaveBeenCalledWith(
        "/lm/translate-trigger-words",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            texts: ["cat"],
            target_language: "zh-CN",
          }),
        }),
      );
      expect(result.widget.element.querySelector(".comfy-tag-translation")?.textContent)
        .toBe("猫");
    });
    expect(button.classList.contains("is-active")).toBe(true);

    button.click();

    expect(result.widget.element.querySelector(".comfy-tag-translation")).toBeNull();
    expect(button.classList.contains("is-active")).toBe(false);
    expect(result.widget.value).toEqual([{ text: "cat", active: true }]);
  });

  it("keeps group translations inside the group tag editor", async () => {
    fetchApiMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        translations: ["猫", "狗"],
        provider: "google",
      }),
    });
    const result = addTagsWidget(createNode(), "toggle_trigger_words", {
      defaultVal: [{
        text: "cat, dog",
        active: true,
        strength: null,
        items: [
          { text: "cat", active: true, strength: null },
          { text: "dog", active: true, strength: null },
        ],
      }],
    });
    const button = result.widget.element.querySelector(".lm-trigger-translate-button");

    button.click();

    await vi.waitFor(() => {
      expect(JSON.parse(fetchApiMock.mock.calls.at(-1)[1].body).texts)
        .toEqual(["cat", "dog"]);
    });

    const groupChip = result.widget.element.querySelector('.comfy-tag[data-group="true"]');
    expect(groupChip.textContent).not.toContain("猫");
    expect(groupChip.textContent).not.toContain("狗");

    groupChip.querySelector(".lm-trigger-group-edit-button").click();

    const translations = [...document.querySelectorAll(
      "#lm-trigger-group-editor .comfy-tag-translation"
    )].map((element) => element.textContent);
    expect(translations).toEqual(["猫", "狗"]);
  });
});
