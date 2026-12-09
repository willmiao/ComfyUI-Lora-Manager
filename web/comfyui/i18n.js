/**
 * Translation layer for the parts of the UI this extension draws itself.
 *
 * ComfyUI localizes everything it renders itself (node definitions, the
 * settings dialog, commands, LiteGraph context menus) from a custom node's
 * `locales/<lang>/*.json` files, served by `GET /api/i18n`. It does not expose
 * that translator to extension JavaScript, so this module reads the same
 * catalog and translates our own DOM (quick panels, widget menus, tooltips,
 * toasts, ...).
 *
 * The contract mirrors ComfyUI's own `st(key, fallback)` idiom: the English
 * source text is passed at the call site and is used whenever a translation is
 * missing. A missing translation therefore degrades to correct English, never
 * to a raw key.
 *
 * Untranslated entries carry the translation pipeline's
 * `[TODO: Translate] <English>` marker. The marker is stripped when the
 * catalog is flattened, so the UI paints the embedded English source — the
 * same fallback the LoRA Manager web UI applies — and a placeholder never
 * reaches a user.
 *
 *     import { t } from "./i18n.js";
 *     button.textContent = t("quickActions.open", "Open LoRA Manager");
 *
 * Catalog keys are namespaced under `loraManager` in `locales/<lang>/main.json`
 * so they cannot collide with ComfyUI core strings or with another custom
 * node's `main.json` (the backend merges every pack into one object).
 */

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

/** Namespace inside the shared `/api/i18n` catalog. */
const NAMESPACE = "loraManager";

/** Marker the pipeline puts in front of an untranslated English source. */
const TODO_PREFIX = "[TODO: Translate] ";

/** Region/script spellings that map onto the locale ComfyUI ships. */
const LOCALE_ALIASES = {
  "zh-cn": "zh",
  "zh-sg": "zh",
  "zh-hans": "zh",
  "zh-hant": "zh-TW",
  "zh-hk": "zh-TW",
  "zh-mo": "zh-TW",
};

const RTL_LANGUAGES = new Set(["ar", "fa", "he"]);

/** Merged `/api/i18n` payload, fetched at most once per page. */
let allTranslations = null;
let allTranslationsPromise = null;

/** Flattened `loraManager.*` messages for the active locale. */
let catalog = Object.create(null);
let currentLocale = "en";

let observer = null;
const listeners = new Set();

let startPromise = null;

function normalizeLocale(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return LOCALE_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

function configuredLocale() {
  try {
    return app?.extensionManager?.setting?.get?.("Comfy.Locale");
  } catch {
    return null;
  }
}

function documentLocale() {
  try {
    return globalThis.document?.documentElement?.lang;
  } catch {
    return null;
  }
}

function navigatorLocale() {
  try {
    return globalThis.navigator?.languages?.[0];
  } catch {
    return null;
  }
}

/**
 * Resolve the UI language the same way ComfyUI does: the user's stored
 * `Comfy.Locale` wins, then the language the frontend actually applied to
 * `<html lang>`, then the browser preference.
 */
function resolveLocale() {
  return (
    normalizeLocale(configuredLocale()) ??
    normalizeLocale(documentLocale()) ??
    normalizeLocale(navigatorLocale()) ??
    "en"
  );
}

/** Exact locale first, then its base language (`pt-BR` -> `pt`). */
function localeCandidates(locale) {
  const candidates = [locale];
  const base = locale.split("-")[0];
  if (base && base !== locale) candidates.push(base);
  return candidates;
}

/** `en`, `en-US`, `en-GB`, ... all render the English source text. */
function isEnglishLocale(locale) {
  return locale === "en" || locale.startsWith("en-");
}

/** `{ a: { b: "x" } }` -> `{ "a.b": "x" }`. */
function flattenMessages(messages, prefix = "", out = Object.create(null)) {
  if (!messages || typeof messages !== "object" || Array.isArray(messages)) {
    return out;
  }
  for (const [key, value] of Object.entries(messages)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      flattenMessages(value, path, out);
    } else if (typeof value === "string") {
      out[path] = value.startsWith(TODO_PREFIX)
        ? value.slice(TODO_PREFIX.length)
        : value;
    }
  }
  return out;
}

function selectCatalog(locale) {
  for (const candidate of localeCandidates(locale)) {
    const messages = allTranslations?.[candidate]?.[NAMESPACE];
    if (messages && typeof messages === "object") {
      return flattenMessages(messages);
    }
  }
  return Object.create(null);
}

/**
 * Fetch the merged custom-node catalog. Failures are not fatal: older ComfyUI
 * builds do not serve `/api/i18n`, and an English UI is a working UI.
 */
function loadTranslations() {
  if (allTranslationsPromise) return allTranslationsPromise;

  allTranslationsPromise = (async () => {
    try {
      if (typeof api?.fetchApi !== "function") return null;
      const response = await api.fetchApi("/i18n");
      if (!response || response.ok === false) return null;
      allTranslations = await response.json();
      return allTranslations;
    } catch (error) {
      console.warn(
        "[LoRA Manager] Unable to load ComfyUI translations; using English.",
        error
      );
      return null;
    }
  })();

  return allTranslationsPromise;
}

function interpolate(message, params) {
  if (!params || !message) return message;
  return String(message).replace(/\{\{?(\w+)\}?\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : match
  );
}

function notifyLocaleChange() {
  for (const listener of listeners) {
    try {
      listener(currentLocale);
    } catch (error) {
      console.warn("[LoRA Manager] i18n listener failed", error);
    }
  }
}

async function switchLocale(next) {
  if (!next) return;
  const locale = isEnglishLocale(next) ? "en" : next;
  if (locale === currentLocale) return;
  currentLocale = locale;
  let messages = Object.create(null);
  if (locale !== "en") {
    const translations = await loadTranslations();
    // A newer switch may have landed while the catalog was loading; that
    // switch owns the visible locale, so do not clobber its catalog.
    if (currentLocale !== locale) return;
    messages = translations ? selectCatalog(locale) : Object.create(null);
  }
  catalog = messages;
  notifyLocaleChange();
}

/**
 * The frontend switches languages without reloading the page and keeps
 * `<html lang>` in sync, which gives us a framework-free signal for both the
 * initial value and later switches.
 */
function observeDocumentLanguage() {
  if (observer || typeof MutationObserver === "undefined") return;
  const root = globalThis.document?.documentElement;
  if (!root) return;

  observer = new MutationObserver(() => {
    const next = normalizeLocale(documentLocale());
    if (next && next !== currentLocale) void switchLocale(next);
  });
  observer.observe(root, { attributes: true, attributeFilter: ["lang"] });
}

async function start() {
  observeDocumentLanguage();
  const resolved = resolveLocale();
  const locale = isEnglishLocale(resolved) ? "en" : resolved;
  currentLocale = locale;
  if (locale === "en") return;

  const translations = await loadTranslations();
  // The document language can change while the first fetch is in flight.
  if (currentLocale !== locale) return;
  catalog = translations ? selectCatalog(locale) : Object.create(null);
}

/**
 * Load the catalog for the active language. Idempotent and safe to call from
 * any extension `setup()`; `t()` also triggers it lazily.
 */
export function initI18n() {
  startPromise ??= start().catch((error) => {
    console.warn("[LoRA Manager] i18n initialization failed", error);
  });
  return startPromise;
}

/**
 * Translate one key.
 *
 * @param {string} key - Key inside the `loraManager` namespace, dot-separated.
 * @param {string} [fallback] - English source text, shown when the key is missing.
 * @param {Record<string, unknown>} [params] - Values for `{name}` placeholders.
 * @returns {string}
 */
export function t(key, fallback, params) {
  void initI18n();
  return interpolate(catalog[key] ?? fallback ?? key, params);
}

/** The active locale (ComfyUI's code, e.g. `zh` or `zh-TW`). */
export function getLocale() {
  return currentLocale;
}

/** Subscribe to runtime language switches. Returns an unsubscribe function. */
export function onLocaleChange(listener) {
  void initI18n();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the active language reads right-to-left. */
export function isRTL(locale = currentLocale) {
  const base = String(locale).split("-")[0].toLowerCase();
  return RTL_LANGUAGES.has(base);
}

/**
 * Set `lang`/`dir` on one of our own roots. Scoped to an element on purpose:
 * changing `document.documentElement` would re-layout ComfyUI's canvas and
 * every other extension.
 */
export function applyDirection(element, locale = currentLocale) {
  if (!element) return;
  try {
    element.setAttribute("lang", locale);
    element.setAttribute("dir", isRTL(locale) ? "rtl" : "ltr");
  } catch {
    // A detached element still renders; direction is cosmetic.
  }
}

/** Test seam: clear all module state between cases. */
export function __resetI18nForTest() {
  observer?.disconnect();
  observer = null;
  listeners.clear();
  allTranslations = null;
  allTranslationsPromise = null;
  catalog = Object.create(null);
  currentLocale = "en";
  startPromise = null;
}
