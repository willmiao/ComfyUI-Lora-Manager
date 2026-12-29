import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { AppSettings } from '@/api/types'
import {
  applyTheme,
  initTheme,
  normalizeThemePreset,
  readStorage,
  readThemeMode,
  readThemePreset,
  resolveTheme,
  setThemeMode as persistThemeMode,
  writeStorage,
  type ResolvedTheme,
  type ThemeMode,
} from '@/runtime/theme'
import { readCustomAccentSeed, writeCustomAccentSeed } from '@/runtime/customAccent'
import { STORAGE_KEYS } from '@/lib/storageKeys'

export interface SearchOptions {
  filename: boolean
  modelname: boolean
  tags: boolean
  creator: boolean
  triggerWords: boolean
}

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  filename: true,
  modelname: true,
  tags: true,
  creator: false,
  triggerWords: false,
}

function readSearchOptions(): SearchOptions {
  try {
    const raw = readStorage(STORAGE_KEYS.loraSearchPrefs)
    if (!raw) return { ...DEFAULT_SEARCH_OPTIONS }
    const parsed = JSON.parse(raw) as { options?: Partial<SearchOptions> }
    return { ...DEFAULT_SEARCH_OPTIONS, ...(parsed.options || {}) }
  } catch {
    return { ...DEFAULT_SEARCH_OPTIONS }
  }
}

export type LayoutDensity = 'default' | 'medium' | 'compact'

function normalizeDensity(value: unknown): LayoutDensity {
  return value === 'medium' || value === 'compact' ? value : 'default'
}

let mediaListenerBound = false

export const useUiStore = defineStore('ui', () => {
  const themeMode = ref<ThemeMode>(readThemeMode())
  const resolvedTheme = ref<ResolvedTheme>(resolveTheme(themeMode.value))
  const themePreset = ref(readThemePreset())
  const customAccent = ref<string | null>(readCustomAccentSeed())
  const settings = ref<AppSettings>({})
  const settingsLoaded = ref(false)
  const searchOptions = ref<SearchOptions>(readSearchOptions())
  const filterPanelOpen = ref(false)
  const settingsDialogOpen = ref(false)
  const helpDialogOpen = ref(false)
  const doctorDialogOpen = ref(false)
  const logsDialogOpen = ref(false)
  const supportDialogOpen = ref(false)
  const extensionDialogOpen = ref(false)
  const extensionDialogSource = ref('support')
  const extensionReturnToSupport = ref(false)
  const filenameOrganizerOpen = ref(false)
  const settingsNavRequest = ref({ seq: 0, section: 'general', fieldId: '' })
  const detailOverlayOpen = ref(false)
  const taskCenterOpen = ref(false)
  const excludedModeActive = ref(false)
  const excludedSearchDraft = ref('')
  const duplicatesModeActive = ref(false)
  const isDark = computed(() => resolvedTheme.value === 'dark')
  const density = computed<LayoutDensity>(() => normalizeDensity(settings.value.display_density))
  const standalone = computed(() => Boolean(settings.value.standalone_mode))

  function syncSystemTheme(): void {
    if (themeMode.value !== 'auto') return
    resolvedTheme.value = applyTheme('auto', themePreset.value)
  }

  function init(): void {
    const initial = initTheme()
    themeMode.value = initial.mode
    resolvedTheme.value = initial.resolved
    themePreset.value = readThemePreset()
    customAccent.value = readCustomAccentSeed()
    if (!mediaListenerBound && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-color-scheme: dark)')
      query.addEventListener?.('change', syncSystemTheme)
      mediaListenerBound = true
    }
  }

  function setThemeMode(mode: ThemeMode): void {
    themeMode.value = mode
    resolvedTheme.value = persistThemeMode(mode)
  }

  function openFilenameOrganizer(): void {
    filenameOrganizerOpen.value = true
  }

  function openSettings(section = 'general', fieldId = ''): void {
    settingsNavRequest.value = { seq: settingsNavRequest.value.seq + 1, section, fieldId }
    settingsDialogOpen.value = true
  }

  function openHelp(): void {
    helpDialogOpen.value = true
  }

  function closeHelp(): void {
    helpDialogOpen.value = false
  }

  function openDoctor(): void {
    doctorDialogOpen.value = true
  }

  function closeDoctor(): void {
    doctorDialogOpen.value = false
  }

  function openLogs(): void {
    doctorDialogOpen.value = false
    logsDialogOpen.value = true
  }

  function closeLogs(): void {
    logsDialogOpen.value = false
  }

  function openSupport(): void {
    extensionDialogOpen.value = false
    supportDialogOpen.value = true
  }

  function closeSupport(): void {
    supportDialogOpen.value = false
  }

  /** Open Extension details; replaces Support modal when coming from it (single modal host). */
  function openExtension(source = 'support'): void {
    extensionReturnToSupport.value = supportDialogOpen.value
    supportDialogOpen.value = false
    extensionDialogSource.value = source
    extensionDialogOpen.value = true
  }

  function closeExtension(): void {
    extensionDialogOpen.value = false
    if (extensionReturnToSupport.value) {
      extensionReturnToSupport.value = false
      supportDialogOpen.value = true
    }
  }

  function setThemePreset(preset: string): void {
    themePreset.value = normalizeThemePreset(preset)
    writeStorage('theme_preset', themePreset.value)
    resolvedTheme.value = applyTheme(themeMode.value, themePreset.value)
  }

  function setCustomAccent(seed: string | null): void {
    customAccent.value = writeCustomAccentSeed(seed)
    resolvedTheme.value = applyTheme(themeMode.value, themePreset.value)
  }

  function setSettings(next: AppSettings): void {
    settings.value = next || {}
    settingsLoaded.value = true
  }

  function setSearchOption(key: keyof SearchOptions, value: boolean): void {
    // The legacy UI refuses to deselect the last search field; mirror that.
    const next = { ...searchOptions.value, [key]: value }
    if (!next.filename && !next.modelname && !next.tags && !next.creator && !next.triggerWords) return
    searchOptions.value = next
    writeStorage(STORAGE_KEYS.loraSearchPrefs, JSON.stringify({ options: next }))
  }

  return {
    themeMode,
    resolvedTheme,
    themePreset,
    customAccent,
    settings,
    settingsLoaded,
    searchOptions,
    filterPanelOpen,
    settingsDialogOpen,
    helpDialogOpen,
    openHelp,
    closeHelp,
    doctorDialogOpen,
    openDoctor,
    closeDoctor,
    logsDialogOpen,
    openLogs,
    closeLogs,
    supportDialogOpen,
    openSupport,
    closeSupport,
    extensionDialogOpen,
    extensionDialogSource,
    openExtension,
    closeExtension,
    filenameOrganizerOpen,
    openFilenameOrganizer,
    settingsNavRequest,
    openSettings,
    detailOverlayOpen,
    taskCenterOpen,
    excludedModeActive,
    excludedSearchDraft,
    duplicatesModeActive,
    isDark,
    density,
    standalone,
    init,
    setThemeMode,
    setThemePreset,
    setCustomAccent,
    setSettings,
    setSearchOption,
    syncSystemTheme,
  }
})
