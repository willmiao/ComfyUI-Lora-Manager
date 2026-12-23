import { reactive } from 'vue'
import { runtime, type RuntimeAdapter } from '@/runtime/adapter'

/**
 * Client-side i18n. Reuses the backend's `/locales/<locale>.json` files and
 * nested keys (e.g. `header.navigation.loras`) so the migration does not fork
 * the translation catalog. `[TODO: Translate] ` placeholders from untranslated
 * locales fall back to English, matching server-side rendering.
 */

export interface AvailableLocale {
  code: string
  name: string
  nativeName: string
}

export const AVAILABLE_LOCALES: AvailableLocale[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'zh-CN', name: 'Chinese (Simplified)', nativeName: '简体中文' },
  { code: 'zh-TW', name: 'Chinese (Traditional)', nativeName: '繁體中文' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
]

const TODO_PREFIX = '[TODO: Translate] '

export type MessageTree = Record<string, unknown>

export const i18nState = reactive({
  locale: 'en',
  messages: {} as MessageTree,
  fallback: {} as MessageTree,
  loaded: false,
  loadError: null as string | null,
})

export function normalizeLocale(locale: string | null | undefined): string {
  if (!locale) return 'en'
  if (locale === 'zh') return 'zh-CN'
  return AVAILABLE_LOCALES.some((item) => item.code === locale) ? locale : 'en'
}

export function stripTodoPlaceholders(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.startsWith(TODO_PREFIX) ? value.slice(TODO_PREFIX.length) : value
  }
  if (Array.isArray(value)) return value.map(stripTodoPlaceholders)
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = stripTodoPlaceholders(item)
    }
    return result
  }
  return value
}

function lookup(tree: MessageTree, key: string): unknown {
  if (!key) return undefined
  if (key in tree) return tree[key]
  const parts = key.split('.')
  let cursor: unknown = tree
  for (const part of parts) {
    if (cursor && typeof cursor === 'object' && part in (cursor as Record<string, unknown>)) {
      cursor = (cursor as Record<string, unknown>)[part]
    } else {
      return undefined
    }
  }
  return cursor
}

function interpolate(template: string, params?: Record<string, unknown>): string {
  if (!params) return template
  // Some classic keys use i18next `{{param}}` (e.g. uiHelpers.exampleImages.copiedPath)
  // while most use single-brace `{param}` — support both. Unknown placeholders
  // are left intact (callers like ExampleDeleteDialog split on literal `{name}`).
  return template.replace(/\{\{(\w+)\}\}|\{(\w+)\}/g, (match, doubleName: string | undefined, singleName: string | undefined) => {
    const name = doubleName ?? singleName ?? ''
    const value = params[name]
    return value === undefined || value === null ? match : String(value)
  })
}

async function fetchLocale(
  locale: string,
  adapter: RuntimeAdapter,
  fetchImpl: typeof fetch,
): Promise<MessageTree> {
  const response = await fetchImpl(adapter.localeUrl(locale), { cache: 'no-cache' })
  if (!response.ok) throw new Error(`Locale ${locale} failed to load (${response.status})`)
  return stripTodoPlaceholders(await response.json()) as MessageTree
}

export async function loadI18n(
  localeInput: string | null | undefined,
  adapter: RuntimeAdapter = runtime,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const locale = normalizeLocale(localeInput)
  try {
    const [messages, fallback] = await Promise.all([
      locale === 'en' ? fetchLocale('en', adapter, fetchImpl) : fetchLocale(locale, adapter, fetchImpl),
      locale === 'en' ? Promise.resolve(null) : fetchLocale('en', adapter, fetchImpl),
    ])
    i18nState.locale = locale
    i18nState.messages = messages
    i18nState.fallback = fallback || messages
    i18nState.loaded = true
    i18nState.loadError = null
    if (typeof document !== 'undefined') document.documentElement.lang = locale
  } catch (error) {
    // A missing/broken locale must never prevent the app from rendering.
    if (locale !== 'en') {
      try {
        const en = await fetchLocale('en', adapter, fetchImpl)
        i18nState.locale = 'en'
        i18nState.messages = en
        i18nState.fallback = en
        i18nState.loaded = true
        i18nState.loadError = (error as Error).message
        if (typeof document !== 'undefined') document.documentElement.lang = 'en'
        return
      } catch {
        /* fall through to key/fallback rendering */
      }
    }
    i18nState.locale = 'en'
    i18nState.messages = {}
    i18nState.fallback = {}
    i18nState.loaded = false
    i18nState.loadError = (error as Error).message
  }
}

/**
 * Translate a nested key. Reads reactive state so components update when the
 * locale changes. Falls back to `fallback`, then English, then the key itself.
 */
export function t(key: string, params?: Record<string, unknown>, fallback?: string): string {
  const local = lookup(i18nState.messages, key)
  if (typeof local === 'string') return interpolate(local, params)
  const english = lookup(i18nState.fallback, key)
  if (typeof english === 'string') return interpolate(english, params)
  if (fallback !== undefined) return interpolate(fallback, params)
  return key
}

/** Non-reactive fallback used by module-level helpers/tests. */
export function translateWith(tree: MessageTree, key: string, fallback?: string): string {
  const value = lookup(tree, key)
  return typeof value === 'string' ? value : (fallback ?? key)
}

/** Test helper: inject a small message catalog without network access. */
export function setI18nMessagesForTests(locale: string, messages: MessageTree, fallback?: MessageTree): void {
  i18nState.locale = locale
  i18nState.messages = messages
  i18nState.fallback = fallback || messages
  i18nState.loaded = true
  i18nState.loadError = null
}
