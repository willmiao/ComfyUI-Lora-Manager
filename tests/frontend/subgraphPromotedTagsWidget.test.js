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
      setting: {
        get: (id) => id === "loramanager.trigger_gloss_target_language" ? "zh-CN" : undefined,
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

describe("tags widget as a promoted host", () => {
  let stored;

  beforeEach(() => {
    stored = [{ text: "cat", active: true }];
    fetchApiMock.mockReset();
    __resetTriggerGlossForTest();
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

  it("shows glosses without writing them into the promoted value", async () => {
    const write = vi.fn((next) => {
      stored = next;
    });
    fetchApiMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        results: { cat: { status: "translated", text: "猫", source: "google" } },
      }),
    });
    const result = addTagsWidget(createNode(), "toggle_trigger_words", {}, null, 0.02, {
      hostBridge: {
        read: () => stored,
        write,
      },
    });
    write.mockClear();
    const button = result.widget.element.querySelector(".lm-trigger-gloss-toggle");

    button.click();

    await vi.waitFor(() => {
      expect(result.widget.element.querySelector(".comfy-tag-gloss")?.textContent).toBe("猫");
    });
    expect(JSON.parse(fetchApiMock.mock.calls[0][1].body)).toEqual({
      items: [{ key: "cat", text: "cat" }],
      target_language: "zh-CN",
    });
    expect(stored).toEqual([{ text: "cat", active: true }]);
    expect(write).not.toHaveBeenCalled();

    button.click();

    expect(result.widget.element.querySelector(".comfy-tag-gloss")).toBeNull();
    expect(stored).toEqual([{ text: "cat", active: true }]);
    expect(write).not.toHaveBeenCalled();
  });

  it("shows an aggregated group gloss and individual child glosses", async () => {
    fetchApiMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        results: {
          cat: { status: "translated", text: "猫", source: "google" },
          dog: { status: "translated", text: "狗", source: "google" },
        },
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
    document.body.appendChild(result.widget.element);

    result.widget.element.querySelector(".lm-trigger-gloss-toggle").click();
    await vi.waitFor(() => expect(result.widget._gloss.pending).toBe(false));

    const groupChip = result.widget.element.querySelector('.comfy-tag[data-group="true"]');
    expect(groupChip.querySelector(".comfy-tag-gloss")?.textContent).toBe("猫 / 狗");
    expect(groupChip.title).toContain("猫 / 狗");
    groupChip.querySelector(".lm-trigger-group-edit-button").click();

    const glosses = [...document.querySelectorAll(
      "#lm-trigger-group-editor .comfy-tag-gloss"
    )].map((element) => element.textContent);
    expect(glosses).toEqual(["猫", "狗"]);
  });

  it("keeps available group meanings when another child is unavailable", async () => {
    fetchApiMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        results: {
          cat: { status: "translated", text: "猫", source: "google" },
          sks: { status: "unavailable", text: "", source: "none" },
          dog: { status: "translated", text: "狗", source: "google" },
        },
      }),
    });
    const result = addTagsWidget(createNode(), "toggle_trigger_words", {
      defaultVal: [{
        text: "cat, sks, dog",
        active: true,
        strength: null,
        items: [
          { text: "cat", active: true, strength: null },
          { text: "sks", active: false, strength: null },
          { text: "dog", active: true, strength: null },
        ],
      }],
    });

    result.widget.element.querySelector(".lm-trigger-gloss-toggle").click();
    await vi.waitFor(() => expect(result.widget._gloss.pending).toBe(false));

    const groupChip = result.widget.element.querySelector('.comfy-tag[data-group="true"]');
    expect(groupChip.querySelector(".comfy-tag-gloss")?.textContent)
      .toBe("猫 / 狗 / 1 without meanings");
    expect(fetchApiMock).toHaveBeenCalledTimes(1);
    expect(result.widget.value[0].items).toEqual([
      { text: "cat", active: true, strength: null },
      { text: "sks", active: false, strength: null },
      { text: "dog", active: true, strength: null },
    ]);
  });

  it("does not attach a late result to replacement tags", async () => {
    const requests = [];
    fetchApiMock.mockImplementation((_path, options) => {
      const items = JSON.parse(options.body).items;
      let resolve;
      const promise = new Promise((resolvePromise) => {
        resolve = resolvePromise;
      });
      requests.push({ items, resolve });
      return promise;
    });
    const result = addTagsWidget(createNode(), "toggle_trigger_words", {
      defaultVal: [{ text: "cat", active: true }],
    });

    result.widget.element.querySelector(".lm-trigger-gloss-toggle").click();
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    result.widget.value = [{ text: "dog", active: true }];
    await vi.waitFor(() => expect(requests).toHaveLength(2));

    requests[0].resolve({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        results: { cat: { status: "translated", text: "猫", source: "google" } },
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.widget.element.querySelector(".comfy-tag-gloss")?.textContent).not.toBe("猫");

    requests[1].resolve({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        results: { dog: { status: "translated", text: "狗", source: "google" } },
      }),
    });
    await vi.waitFor(() => {
      expect(result.widget.element.querySelector(".comfy-tag-gloss")?.textContent).toBe("狗");
    });
  });
});
