import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  API_MODULE,
  SETTINGS_MODULE,
  I18N_MODULE,
  COPY_MODULE,
  fetchApiMock,
} = vi.hoisted(() => ({
  API_MODULE: new URL("../../scripts/api.js", import.meta.url).pathname,
  SETTINGS_MODULE: new URL("../../web/comfyui/settings.js", import.meta.url).pathname,
  I18N_MODULE: new URL("../../web/comfyui/i18n.js", import.meta.url).pathname,
  COPY_MODULE: new URL("../../web/comfyui/loras_widget_utils.js", import.meta.url).pathname,
  fetchApiMock: vi.fn(),
}));

vi.mock(API_MODULE, () => ({
  api: { fetchApi: fetchApiMock },
}));
vi.mock(SETTINGS_MODULE, () => ({
  getTriggerGlossTargetLanguagePreference: () => "zh-CN",
  onTriggerGlossTargetChanged: () => () => {},
}));
vi.mock(I18N_MODULE, () => ({
  getLocale: () => "en",
  onLocaleChange: () => () => {},
  t: (_key, fallback) => fallback,
}));
vi.mock(COPY_MODULE, () => ({
  copyToClipboard: vi.fn(),
}));

import {
  __resetTriggerGlossForTest,
  normalizeSourceText,
  normalizeTargetLanguage,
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
  });

  it("normalizes the target language sent to the backend", async () => {
    fetchApiMock.mockResolvedValue(response({
      cat: { status: "translated", text: "貓", source: "google" },
    }));

    await resolveGlosses(["cat"], { targetLanguage: "zh-Hant" });

    expect(JSON.parse(fetchApiMock.mock.calls[0][1].body)).toEqual({
      items: [{ key: "cat", text: "cat" }],
      target_language: "zh-TW",
    });
  });
});
