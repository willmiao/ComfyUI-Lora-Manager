import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  API_MODULE,
  SETTINGS_MODULE,
  I18N_MODULE,
  COPY_MODULE,
  fetchApiMock,
  preference,
  provider,
  locale,
  targetListeners,
  providerListeners,
  localeListeners,
} = vi.hoisted(() => ({
  API_MODULE: new URL("../../scripts/api.js", import.meta.url).pathname,
  SETTINGS_MODULE: new URL("../../web/comfyui/settings.js", import.meta.url).pathname,
  I18N_MODULE: new URL("../../web/comfyui/i18n.js", import.meta.url).pathname,
  COPY_MODULE: new URL("../../web/comfyui/loras_widget_utils.js", import.meta.url).pathname,
  fetchApiMock: vi.fn(),
  preference: { value: "zh-CN" },
  provider: { value: "google" },
  locale: { value: "en" },
  targetListeners: new Set(),
  providerListeners: new Set(),
  localeListeners: new Set(),
}));

vi.mock(API_MODULE, () => ({
  api: { fetchApi: fetchApiMock },
}));
vi.mock(SETTINGS_MODULE, () => ({
  getTriggerGlossProviderPreference: () => provider.value,
  getTriggerGlossTargetLanguagePreference: () => preference.value,
  onTriggerGlossProviderChanged: (listener) => {
    providerListeners.add(listener);
    return () => providerListeners.delete(listener);
  },
  onTriggerGlossTargetChanged: (listener) => {
    targetListeners.add(listener);
    return () => targetListeners.delete(listener);
  },
}));
vi.mock(I18N_MODULE, () => ({
  getLocale: () => locale.value,
  onLocaleChange: (listener) => {
    localeListeners.add(listener);
    return () => localeListeners.delete(listener);
  },
  t: (_key, fallback) => fallback,
}));
vi.mock(COPY_MODULE, () => ({
  copyToClipboard: vi.fn(),
}));

import {
  __resetTriggerGlossForTest,
  createGlossController,
  normalizeSourceText,
  normalizeTargetLanguage,
  openGlossDetails,
  resolveGlosses,
} from "../../web/comfyui/trigger_gloss.js";

function response(results) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, results }),
  };
}

describe("trigger gloss resolver", () => {
  beforeEach(() => {
    fetchApiMock.mockReset();
    preference.value = "zh-CN";
    provider.value = "google";
    locale.value = "en";
    targetListeners.clear();
    providerListeners.clear();
    localeListeners.clear();
    __resetTriggerGlossForTest();
  });

  it("normalizes source text and target locales", () => {
    expect(normalizeSourceText("  long\u3000hair\n")).toBe("long hair");
    expect(normalizeTargetLanguage("zh-Hant")).toBe("zh-TW");
    expect(normalizeTargetLanguage("en-US")).toBe("en");
    expect(normalizeTargetLanguage("unknown")).toBe("en");
  });

  it("coalesces concurrent requests and reuses successful results", async () => {
    let resolveRequest;
    fetchApiMock.mockReturnValue(new Promise((resolve) => {
      resolveRequest = resolve;
    }));

    const first = resolveGlosses([" cat "]);
    const second = resolveGlosses(["cat"]);

    expect(fetchApiMock).toHaveBeenCalledTimes(1);
    resolveRequest(response({
      cat: { status: "translated", text: "猫", source: "google" },
    }));
    await Promise.all([first, second]);

    const third = await resolveGlosses(["cat"]);

    expect(third.cat.text).toBe("猫");
    expect(fetchApiMock).toHaveBeenCalledTimes(1);
  });

  it("keeps item-level failure results and allows an explicit refresh", async () => {
    fetchApiMock.mockResolvedValue(response({
      cat: { status: "translated", text: "猫", source: "google" },
      sks: { status: "unavailable", text: "", source: "none" },
    }));

    const first = await resolveGlosses(["cat", "sks"]);
    const second = await resolveGlosses(["cat", "sks"]);

    expect(first.cat.status).toBe("translated");
    expect(first.sks.status).toBe("unavailable");
    expect(second.sks.status).toBe("unavailable");
    expect(fetchApiMock).toHaveBeenCalledTimes(1);

    await resolveGlosses(["sks"], { force: true });
    expect(fetchApiMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchApiMock.mock.calls[1][1].body).retry).toBe(true);
  });

  it("surfaces provider errors and retries resolution", async () => {
    fetchApiMock
      .mockResolvedValueOnce(response({
        cat: { status: "error", reason: "network", text: "", source: "google" },
      }))
      .mockResolvedValueOnce(response({
        cat: { status: "translated", text: "猫", source: "google" },
      }));
    const controller = createGlossController({ onUpdate: vi.fn() });
    controller.setTexts(["cat"]);

    controller.toggle();
    await vi.waitFor(() => expect(controller.error?.reason).toBe("network"));
    expect(controller.resultFor("cat").status).toBe("error");

    controller.retry();
    await vi.waitFor(() => expect(controller.resultFor("cat")?.text).toBe("猫"));
    expect(controller.error).toBeNull();
    expect(JSON.parse(fetchApiMock.mock.calls[1][1].body).retry).toBe(true);
    controller.dispose();
  });

  it("reacts to effective target availability without requesting English glosses", async () => {
    fetchApiMock.mockResolvedValue(response({
      cat: { status: "translated", text: "猫", source: "google" },
    }));
    preference.value = "ui";
    const controller = createGlossController({ onUpdate: vi.fn() });
    controller.setTexts(["cat"]);

    controller.toggle();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.available).toBe(false);
    expect(controller.visible).toBe(false);
    expect(controller.resultFor("cat")).toBeNull();
    expect(fetchApiMock).not.toHaveBeenCalled();

    locale.value = "zh-CN";
    for (const listener of localeListeners) listener();
    expect(controller.available).toBe(true);
    controller.toggle();
    await vi.waitFor(() => expect(controller.resultFor("cat")?.text).toBe("猫"));

    preference.value = "en";
    for (const listener of targetListeners) listener();
    expect(controller.available).toBe(false);
    expect(controller.pending).toBe(false);
    expect(controller.resultFor("cat")).toBeNull();
    expect(fetchApiMock).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it("switches providers without sharing cached glosses", async () => {
    fetchApiMock
      .mockResolvedValueOnce(response({
        cat: { status: "translated", text: "猫", source: "google" },
      }))
      .mockResolvedValueOnce(response({
        cat: { status: "translated", text: "猫咪", source: "llm" },
      }));
    const controller = createGlossController({ onUpdate: vi.fn() });
    controller.setTexts(["cat"]);

    controller.toggle();
    await vi.waitFor(() => expect(controller.resultFor("cat")?.text).toBe("猫"));
    provider.value = "ai";
    for (const listener of providerListeners) listener();
    await vi.waitFor(() => expect(controller.resultFor("cat")?.text).toBe("猫咪"));
    expect(fetchApiMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchApiMock.mock.calls[1][1].body).provider).toBe("ai");

    provider.value = "google";
    for (const listener of providerListeners) listener();
    await vi.waitFor(() => expect(controller.resultFor("cat")?.text).toBe("猫"));
    expect(fetchApiMock).toHaveBeenCalledTimes(2);
    controller.dispose();
  });

  it("normalizes the target language sent to the backend", async () => {
    fetchApiMock.mockResolvedValue(response({
      cat: { status: "translated", text: "貓", source: "google" },
    }));

    await resolveGlosses(["cat"], { targetLanguage: "zh-Hant" });

    expect(JSON.parse(fetchApiMock.mock.calls[0][1].body)).toEqual({
      items: [{ key: "cat", text: "cat" }],
      target_language: "zh-TW",
      provider: "google",
    });
  });
});

describe("trigger gloss popover anchoring", () => {
  beforeEach(() => {
    fetchApiMock.mockReset();
    fetchApiMock.mockResolvedValue(response({
      cat: { status: "translated", text: "猫", source: "google" },
    }));
    preference.value = "zh-CN";
    locale.value = "en";
    targetListeners.clear();
    localeListeners.clear();
    __resetTriggerGlossForTest();
  });

  it("falls back to the pointer when the anchor is not attached", () => {
    // A detached element reports an all-zero rect; without a fallback the card
    // clamped itself into the top-left corner of the viewport.
    const anchor = document.createElement("div");

    openGlossDetails(anchor, "cat", { point: { x: 200, y: 300 } });

    const panel = document.querySelector(".lm-trigger-gloss-popover");
    expect(panel).not.toBeNull();
    expect(panel.style.left).toBe("200px");
    expect(panel.style.top).toBe("308px");
  });

  it("hangs below a measurable anchor and ignores the pointer", () => {
    const anchor = document.createElement("div");
    document.body.appendChild(anchor);
    anchor.getBoundingClientRect = () => ({
      left: 40, top: 50, right: 120, bottom: 70, width: 80, height: 20,
    });

    openGlossDetails(anchor, "cat", { point: { x: 200, y: 300 } });

    const panel = document.querySelector(".lm-trigger-gloss-popover");
    expect(panel.style.left).toBe("40px");
    expect(panel.style.top).toBe("78px");
  });

  it("marks the card as a tags-widget layer", () => {
    openGlossDetails(document.createElement("div"), "cat", { point: { x: 10, y: 10 } });

    const panel = document.querySelector(".lm-trigger-gloss-popover");
    expect(panel.hasAttribute("data-lm-tag-overlay")).toBe(true);
  });
});
