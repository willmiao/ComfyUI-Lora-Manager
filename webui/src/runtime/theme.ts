/**
 * Theme + preference storage. Keys intentionally match the legacy WebUI so
 * theme choices and folder/sort preferences survive the migration.
 */

export const STORAGE_PREFIX = 'lora_manager_'
export const THEME_KEY = `${STORAGE_PREFIX}theme`
export const THEME_PRESET_KEY = `${STORAGE_PREFIX}theme_preset`

export type ThemeMode = 'auto' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const THEME_MODES: ThemeMode[] = ['auto', 'light', 'dark']

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function readStorage(key: string): string | null {
  const store = safeLocalStorage()
  if (!store) return null
  try {
    const prefixed = store.getItem(`${STORAGE_PREFIX}${key}`)
    if (prefixed !== null) return prefixed
    // Legacy fallback for keys written before namespacing.
    return store.getItem(key)
  } catch {
    return null
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    const store = safeLocalStorage()
    if (!store) return
    store.setItem(`${STORAGE_PREFIX}${key}`, value)
  } catch {
    /* quota / private mode — preferences are best-effort */
  }
}

export function readThemeMode(): ThemeMode {
  const raw = readStorage('theme') || 'auto'
  return (THEME_MODES as string[]).includes(raw) ? (raw as ThemeMode) : 'auto'
}

export function readThemePreset(): string {
  return readStorage('theme_preset') || 'default'
}

export function prefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : true
}

export function resolveTheme(mode: ThemeMode, systemPrefersDark = prefersDark()): ResolvedTheme {
  if (mode === 'auto') return systemPrefersDark ? 'dark' : 'light'
  return mode
}

export function applyTheme(mode: ThemeMode, preset = readThemePreset()): ResolvedTheme {
  const resolved = resolveTheme(mode)
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    root.setAttribute('data-theme', resolved)
    if (preset && preset !== 'default') root.setAttribute('data-theme-preset', preset)
    else root.removeAttribute('data-theme-preset')
  }
  return resolved
}

export function setThemeMode(mode: ThemeMode, preset = readThemePreset()): ResolvedTheme {
  writeStorage('theme', mode)
  return applyTheme(mode, preset)
}

export function initTheme(): { mode: ThemeMode; resolved: ResolvedTheme } {
  const mode = readThemeMode()
  const resolved = applyTheme(mode)
  return { mode, resolved }
}
