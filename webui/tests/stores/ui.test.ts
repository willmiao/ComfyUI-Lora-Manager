import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { DEFAULT_SEARCH_OPTIONS, useUiStore } from '@/stores/ui'

describe('UI store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.documentElement.removeAttribute('data-theme')
  })

  it('initializes theme from the legacy localStorage key and applies it to the document', () => {
    localStorage.setItem('lora_manager_theme', 'dark')
    const ui = useUiStore()
    ui.init()
    expect(ui.themeMode).toBe('dark')
    expect(ui.resolvedTheme).toBe('dark')
    expect(ui.isDark).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('persists theme changes under the legacy key', () => {
    const ui = useUiStore()
    ui.init()
    ui.setThemeMode('light')
    expect(localStorage.getItem('lora_manager_theme')).toBe('light')
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    ui.setThemeMode('auto')
    expect(localStorage.getItem('lora_manager_theme')).toBe('auto')
    // jsdom matchMedia stub reports no dark preference, so auto resolves light.
    expect(ui.resolvedTheme).toBe('light')
  })

  it('stores settings and exposes display defaults', () => {
    const ui = useUiStore()
    ui.setSettings({ language: 'en', display_density: 'compact', standalone_mode: true })
    expect(ui.settingsLoaded).toBe(true)
    expect(ui.density).toBe('compact')
    expect(ui.standalone).toBe(true)
  })

  it('controls the root-level Doctor dialog independently from Settings', () => {
    const ui = useUiStore()
    expect(ui.doctorDialogOpen).toBe(false)
    expect(ui.settingsDialogOpen).toBe(false)
    ui.openDoctor()
    expect(ui.doctorDialogOpen).toBe(true)
    expect(ui.settingsDialogOpen).toBe(false)
    ui.closeDoctor()
    expect(ui.doctorDialogOpen).toBe(false)
  })

  it('controls the root-level Help dialog independently from Settings', () => {
    const ui = useUiStore()
    expect(ui.helpDialogOpen).toBe(false)
    expect(ui.settingsDialogOpen).toBe(false)
    ui.openHelp()
    expect(ui.helpDialogOpen).toBe(true)
    expect(ui.settingsDialogOpen).toBe(false)
    ui.closeHelp()
    expect(ui.helpDialogOpen).toBe(false)
  })

  it('normalizes display_density to a supported layout density', () => {
    const ui = useUiStore()
    expect(ui.density).toBe('default')
    ui.setSettings({ display_density: 'compact' })
    expect(ui.density).toBe('compact')
    ui.setSettings({ display_density: 'medium' })
    expect(ui.density).toBe('medium')
    ui.setSettings({ display_density: 'weird-value' })
    expect(ui.density).toBe('default')
  })

  it('defaults search options to filename + model name + tags', () => {
    const ui = useUiStore()
    expect(ui.searchOptions).toEqual(DEFAULT_SEARCH_OPTIONS)
    expect(ui.searchOptions).toEqual({
      filename: true,
      modelname: true,
      tags: true,
      creator: false,
      triggerWords: false,
    })
  })

  it('persists search-field toggles under the legacy loras_search_prefs shape', () => {
    const ui = useUiStore()
    ui.setSearchOption('tags', false)
    ui.setSearchOption('triggerWords', true)
    const raw = JSON.parse(localStorage.getItem('lora_manager_loras_search_prefs') || '{}')
    expect(raw.options).toMatchObject({ filename: true, modelname: true, tags: false, triggerWords: true })
  })

  it('never allows all search fields to be turned off', () => {
    const ui = useUiStore()
    ;(Object.keys(DEFAULT_SEARCH_OPTIONS) as (keyof typeof DEFAULT_SEARCH_OPTIONS)[]).forEach((key) => {
      ui.setSearchOption(key, false)
    })
    const active = Object.values(ui.searchOptions).filter(Boolean)
    expect(active.length).toBeGreaterThanOrEqual(1)
  })

  it('loads saved search options from localStorage', () => {
    localStorage.setItem(
      'lora_manager_loras_search_prefs',
      JSON.stringify({ options: { tags: false, creator: true } }),
    )
    setActivePinia(createPinia())
    const ui = useUiStore()
    expect(ui.searchOptions.tags).toBe(false)
    expect(ui.searchOptions.creator).toBe(true)
    expect(ui.searchOptions.filename).toBe(true)
  })
})
