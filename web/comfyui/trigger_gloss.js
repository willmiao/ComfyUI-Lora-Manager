import { api } from "../../scripts/api.js";
import { getLocale, onLocaleChange, t } from "./i18n.js";
import { copyToClipboard } from "./loras_widget_utils.js";
import {
  getTriggerGlossProviderPreference,
  getTriggerGlossTargetLanguagePreference,
  onTriggerGlossProviderChanged,
  onTriggerGlossTargetChanged,
} from "./settings.js";

const MAX_CACHE_ENTRIES = 1000;
const FAILURE_CACHE_MS = 30000;
const glossCache = new Map();
const inflight = new Map();

function normalizeSourceText(text) {
  return String(text ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
}

function normalizeTargetLanguage(value) {
  const normalized = String(value ?? "").trim().replace("_", "-");
  const lowered = normalized.toLowerCase();
  if (lowered.startsWith("zh")) {
    return ["zh-tw", "zh-hk", "zh-mo", "zh-hant"].includes(lowered) || lowered.startsWith("zh-hant-")
      ? "zh-TW"
      : "zh-CN";
  }
  const base = lowered.split("-")[0];
  return ["ar", "de", "en", "es", "fr", "he", "it", "ja", "ko", "pt", "ru"].includes(base)
    ? base
    : "en";
}

function currentTargetLanguage() {
  const preference = getTriggerGlossTargetLanguagePreference();
  return normalizeTargetLanguage(preference === "ui" ? getLocale() : preference);
}

function currentProvider() {
  return getTriggerGlossProviderPreference() === "ai" ? "ai" : "google";
}

export function glossErrorMessage(reason, source = "google") {
  if (reason === "llm_not_configured") {
    return t("tagsWidget.glossLlmNotConfigured", "Configure an AI Provider in LoRA Manager settings.");
  }
  if (reason === "rate_limited") {
    return t("tagsWidget.glossRateLimited", "Translation service is rate limited. Try again later.");
  }
  return source === "llm"
    ? t("tagsWidget.glossLlmUnavailable", "AI Provider is unavailable. Check its configuration or network.")
    : t("tagsWidget.glossProviderUnavailable", "Translation service is unavailable. Check your network or proxy.");
}

function cacheKey(text, target, provider) {
  return `${provider}\0${target}\0${normalizeSourceText(text).toLocaleLowerCase()}`;
}

function readCache(text, target, provider) {
  const key = cacheKey(text, target, provider);
  const entry = glossCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
    glossCache.delete(key);
    return null;
  }
  glossCache.delete(key);
  glossCache.set(key, entry);
  return entry.result;
}

function writeCache(text, target, result, provider) {
  const key = cacheKey(text, target, provider);
  const normalized = {
    status: ["translated", "unchanged", "unavailable", "error"].includes(result?.status)
      ? result.status
      : "unavailable",
    reason: typeof result?.reason === "string" ? result.reason : "",
    text: typeof result?.text === "string" ? result.text : "",
    source: typeof result?.source === "string" ? result.source : "none",
  };
  const entry = {
    result: normalized,
    expiresAt: ["unavailable", "error"].includes(normalized.status) ? Date.now() + FAILURE_CACHE_MS : null,
  };
  glossCache.delete(key);
  glossCache.set(key, entry);
  while (glossCache.size > MAX_CACHE_ENTRIES) {
    glossCache.delete(glossCache.keys().next().value);
  }
  return normalized;
}

async function requestBatch(texts, target, provider, retry = false) {
  const items = texts.map((text) => ({ key: normalizeSourceText(text), text: normalizeSourceText(text) }));
  const response = await api.fetchApi("/lm/trigger-gloss/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, target_language: target, provider, ...(retry ? { retry: true } : {}) }),
  });
  const payload = await response.json();
  if (!response.ok || !payload.success || typeof payload.results !== "object") {
    throw new Error(payload.error || `HTTP ${response.status}`);
  }
  return payload.results;
}

async function resolveGlosses(texts, options = {}) {
  const target = options.targetLanguage
    ? normalizeTargetLanguage(options.targetLanguage)
    : currentTargetLanguage();
  const provider = ["google", "ai"].includes(options.provider) ? options.provider : currentProvider();
  const uniqueTexts = [...new Set((texts || []).map(normalizeSourceText).filter(Boolean))];
  const results = {};

  for (const text of uniqueTexts) {
    const cached = options.force ? null : readCache(text, target, provider);
    if (cached) {
      results[text] = cached;
      options.onResult?.(text, cached);
    }
  }

  const missing = uniqueTexts.filter((text) => !results[text]);
  const newTexts = missing.filter((text) => !inflight.has(cacheKey(text, target, provider)));
  if (newTexts.length) {
    const batch = (async () => {
      try {
        const resolved = await requestBatch(newTexts, target, provider, options.force);
        for (const text of newTexts) {
          writeCache(text, target, resolved[text] || { status: "unavailable" }, provider);
        }
      } catch {
        for (const text of newTexts) {
          writeCache(text, target, { status: "error", reason: "network", source: provider === "ai" ? "llm" : "google" }, provider);
        }
      }
    })();
    for (const text of newTexts) {
      inflight.set(cacheKey(text, target, provider), batch);
    }
    batch.finally(() => {
      for (const text of newTexts) {
        const key = cacheKey(text, target, provider);
        if (inflight.get(key) === batch) inflight.delete(key);
      }
    });
  }

  await Promise.all(missing.map(async (text) => {
    const key = cacheKey(text, target, provider);
    const pending = inflight.get(key);
    if (pending) await pending;
    const result = readCache(text, target, provider) || writeCache(text, target, { status: "unavailable" }, provider);
    results[text] = result;
    options.onResult?.(text, result);
  }));
  return results;
}

export function createGlossController({ onUpdate }) {
  let visible = false;
  let texts = [];
  let signature = "";
  let generation = 0;
  let disposed = false;

  const available = () => currentTargetLanguage() !== "en";

  const refresh = async (force = false) => {
    const currentGeneration = ++generation;
    onUpdate?.();
    if (!visible || !texts.length || !available()) return;
    await resolveGlosses(texts, {
      force,
      onResult: () => {
        if (!disposed && visible && currentGeneration === generation) onUpdate?.();
      },
    });
    if (!disposed && visible && currentGeneration === generation) onUpdate?.();
  };
  const unsubscribeProvider = onTriggerGlossProviderChanged(() => void refresh());
  const unsubscribeTarget = onTriggerGlossTargetChanged(() => void refresh());
  const unsubscribeLocale = onLocaleChange(() => void refresh());

  return {
    get available() {
      return available();
    },
    get visible() {
      return visible;
    },
    get pending() {
      return available() && visible && texts.some((text) => !readCache(text, currentTargetLanguage(), currentProvider()));
    },
    get target() {
      return currentTargetLanguage();
    },
    get error() {
      if (!visible || !available()) return null;
      for (const text of texts) {
        const result = readCache(text, currentTargetLanguage(), currentProvider());
        if (result?.status === "error") return result;
      }
      return null;
    },
    resultFor(text) {
      if (!visible || !available()) return null;
      return readCache(text, currentTargetLanguage(), currentProvider()) || { status: "pending", text: "", source: "none" };
    },
    setTexts(nextTexts) {
      texts = [...new Set((nextTexts || []).map(normalizeSourceText).filter(Boolean))];
      const nextSignature = texts.join("\0");
      if (nextSignature === signature) return;
      signature = nextSignature;
      if (visible && available()) {
        queueMicrotask(() => {
          if (visible && available() && signature === nextSignature) void refresh();
        });
      }
    },
    toggle() {
      if (!available()) return;
      visible = !visible;
      void refresh();
    },
    retry() {
      if (!available()) return;
      visible = true;
      void refresh(true);
    },
    dispose() {
      disposed = true;
      generation += 1;
      unsubscribeProvider();
      unsubscribeTarget();
      unsubscribeLocale();
    },
  };
}

let activePopover = null;

function closeGlossPopover() {
  activePopover?.();
  activePopover = null;
}

export function openGlossDetails(anchor, source, options = {}) {
  closeGlossPopover();
  const texts = [...new Set(
    (Array.isArray(source) ? source : [source])
      .map(normalizeSourceText)
      .filter(Boolean),
  )];
  if (!texts.length) return;

  // One term renders as a single meaning block. A group renders one row per
  // member, so the same menu entry answers "what does each word mean".
  const isList = texts.length > 1;
  const heading = normalizeSourceText(options.title) || texts.join(", ");

  const panel = document.createElement("div");
  panel.className = "lm-popover lm-trigger-gloss-popover";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", heading);
  // Lets the tags widget's group editor treat this card as one of its own
  // layers instead of dismissing itself (and the anchor) underneath it.
  panel.setAttribute("data-lm-tag-overlay", "true");

  const header = document.createElement("div");
  header.className = "lm-trigger-gloss-popover__header";
  const title = document.createElement("strong");
  title.textContent = heading;
  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "lm-trigger-gloss-icon-button";
  closeButton.textContent = "×";
  closeButton.setAttribute("aria-label", t("tagsWidget.glossClose", "Close"));
  header.append(title, closeButton);

  const body = document.createElement("div");
  body.className = "lm-trigger-gloss-popover__body";
  const detail = document.createElement("div");
  detail.className = "lm-trigger-gloss-popover__detail";

  let meaning = null;
  /** @type {Map<string, HTMLElement>} */
  const rowMeanings = new Map();
  if (isList) {
    const list = document.createElement("div");
    list.className = "lm-trigger-gloss-popover__list";
    for (const text of texts) {
      const row = document.createElement("div");
      row.className = "lm-trigger-gloss-popover__row";
      const term = document.createElement("div");
      term.className = "lm-trigger-gloss-popover__term";
      term.textContent = text;
      term.title = text;
      const rowMeaning = document.createElement("div");
      rowMeaning.className = "lm-trigger-gloss-popover__meaning is-pending";
      row.append(term, rowMeaning);
      list.appendChild(row);
      rowMeanings.set(text, rowMeaning);
    }
    body.append(list, detail);
  } else {
    meaning = document.createElement("div");
    meaning.className = "lm-trigger-gloss-popover__meaning";
    body.append(meaning, detail);
  }

  const actions = document.createElement("div");
  actions.className = "lm-trigger-gloss-popover__actions";
  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.textContent = t("tagsWidget.copy", "Copy");
  copyButton.addEventListener("click", () => {
    copyToClipboard(texts.join(", "), t("tagsWidget.copied", "Copied to clipboard"));
  });
  const retryButton = document.createElement("button");
  retryButton.type = "button";
  retryButton.textContent = t("tagsWidget.retryGloss", "Resolve again");
  actions.append(copyButton, retryButton);
  panel.append(header, body, actions);
  document.body.appendChild(panel);

  const width = Math.min(360, window.innerWidth - 16);
  panel.style.width = `${width}px`;

  // Anchor on the chip when it is still attached and has a real box. A detached
  // element reports an all-zero rect, which used to clamp the whole card into
  // the top-left corner of the viewport; the pointer position behind the menu
  // is the honest fallback.
  const anchorRect = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
  const usableRect = anchorRect && (anchorRect.width > 0 || anchorRect.height > 0)
    ? anchorRect
    : null;
  const point = options.point;
  let left;
  let top;
  if (usableRect) {
    left = usableRect.left;
    top = usableRect.bottom + 8;
  } else if (point) {
    left = point.x;
    top = point.y + 8;
  } else {
    left = Math.max(8, (window.innerWidth - width) / 2);
    top = Math.max(8, window.innerHeight / 4);
  }

  const height = panel.getBoundingClientRect().height || 220;
  panel.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
  panel.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;

  let requestGeneration = 0;

  const sourceLine = (result) =>
    `${t("tagsWidget.glossSource", "Source")}: ${glossSourceLabel(result?.source)} · ${currentTargetLanguage()}`;

  const render = (result) => {
    const status = result?.status || "pending";
    meaning.className = `lm-trigger-gloss-popover__meaning is-${status}`;
    if (status === "translated") {
      meaning.textContent = result.text;
      detail.textContent = sourceLine(result);
    } else if (status === "unchanged") {
      meaning.textContent = t("tagsWidget.glossSameText", "Same as the original trigger word");
      detail.textContent = currentTargetLanguage();
    } else if (status === "unavailable") {
      meaning.textContent = t("tagsWidget.glossUnavailable", "No reliable meaning available");
      detail.textContent = t(
        "tagsWidget.glossUnknown",
        "This may be a model-specific trigger word. Check the model description instead of forcing a literal translation.",
      );
    } else if (status === "error") {
      meaning.textContent = glossErrorMessage(result.reason, result.source);
      detail.textContent = currentTargetLanguage();
    } else {
      meaning.textContent = t("tagsWidget.glossLoading", "Resolving meaning…");
      detail.textContent = currentTargetLanguage();
    }
  };

  const renderRow = (rowMeaning, result) => {
    const status = result?.status || "pending";
    rowMeaning.className = `lm-trigger-gloss-popover__meaning is-${status}`;
    rowMeaning.removeAttribute("title");
    rowMeaning.removeAttribute("aria-label");

    if (status === "translated") {
      rowMeaning.textContent = result.text;
      if (!detail.textContent) detail.textContent = sourceLine(result);
      return;
    }
    if (status === "unchanged") {
      rowMeaning.textContent = t("tagsWidget.glossSameText", "Same as the original trigger word");
      return;
    }
    if (status === "unavailable") {
      rowMeaning.textContent = t("tagsWidget.glossShortUnavailable", "No meaning available");
      rowMeaning.title = t(
        "tagsWidget.glossUnknown",
        "This may be a model-specific trigger word. Check the model description instead of forcing a literal translation.",
      );
      return;
    }
    if (status === "error") {
      rowMeaning.textContent = glossErrorMessage(result.reason, result.source);
      return;
    }
    rowMeaning.textContent = t("tagsWidget.glossLoading", "Resolving meaning…");
  };

  const resolve = async (force = false) => {
    const generation = ++requestGeneration;
    retryButton.disabled = true;
    detail.textContent = "";
    if (isList) {
      for (const rowMeaning of rowMeanings.values()) renderRow(rowMeaning, null);
    } else {
      render(null);
    }
    await resolveGlosses(texts, {
      force,
      onResult: (text, result) => {
        if (!panel.isConnected || generation !== requestGeneration) return;
        if (isList) renderRow(rowMeanings.get(text), result);
        else render(result);
      },
    });
    if (panel.isConnected && generation === requestGeneration) retryButton.disabled = false;
  };

  /** @type {MutationObserver|null} */
  let anchorObserver = null;

  const onPointerDown = (event) => {
    if (!panel.contains(event.target) && event.target !== anchor) close();
  };
  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  };
  const close = () => {
    requestGeneration += 1;
    anchorObserver?.disconnect();
    anchorObserver = null;
    panel.remove();
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    if (activePopover === close) activePopover = null;
  };
  activePopover = close;
  closeButton.addEventListener("click", close);
  retryButton.addEventListener("click", () => void resolve(true));
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);

  // A re-render (toggling a child tag, a new LoRA message) replaces the chip
  // this card hangs off. Drop the card instead of leaving it at a stale spot.
  if (anchor?.isConnected) {
    anchorObserver = new MutationObserver(() => {
      if (!anchor.isConnected) close();
    });
    anchorObserver.observe(document.body, { childList: true, subtree: true });
  }

  void resolve();
}

function glossSourceLabel(source) {
  return source === "llm" ? "AI Provider" : "Google Translate";
}

export function __resetTriggerGlossForTest() {
  glossCache.clear();
  inflight.clear();
  closeGlossPopover();
}

export { normalizeSourceText, normalizeTargetLanguage, resolveGlosses };
