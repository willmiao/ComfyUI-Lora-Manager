import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ThemePresetPicker from '@/components/ThemePresetPicker.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { THEME_PRESETS } from '@/runtime/themePresets'
import enCatalog from '../../../locales/en.json'

function readCssBlock(css: string, mode: 'light' | 'dark', id: string): Record<string, string> {
  const selector = `:root[data-theme='${mode}'][data-theme-preset='${id}'] {`
  const at = css.indexOf(selector)
  if (at < 0) return {}
  const block = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
  const tokens: Record<string, string> = {}
  for (const m of block.matchAll(/(--lm-[\w-]+):\s*([^;]+);/g)) {
    tokens[m[1]] = m[2].trim()
  }
  return tokens
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]
}

function relLum(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const la = relLum(a)
  const lb = relLum(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

function compositeRgba(rgbaStr: string, bgHex: string): string {
  const nums = rgbaStr.match(/[\d.]+/g)!.map(Number)
  const [r, g, b] = [nums[0], nums[1], nums[2]].map((v) => v / 255)
  const a = nums.length > 3 ? nums[3] : 1
  const [br, bg, bb] = hexToRgb(bgHex)
  const ch = [r, g, b].map((c, i) => Math.round(([br, bg, bb][i] * (1 - a) + c * a) * 255))
  return '#' + ch.map((v) => v.toString(16).padStart(2, '0')).join('')
}

const NON_DEFAULT_PRESETS = THEME_PRESETS.filter((p) => p.id !== 'default')

describe('ThemePresetPicker and preset tokens', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('data-theme-preset')
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    setActivePinia(createPinia())
  })

  it('renders 15 presets with labels and applies preset attribute/storage on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(ThemePresetPicker, { global: { plugins: [pinia] } })
    const ui = useUiStore(pinia)

    // Settings opens collapsed; expanding reveals every preset.
    await w.get('[data-testid="theme-preset-collapse-toggle"]').trigger('click')

    const group = w.get('[data-testid="theme-preset-picker"]')
    const labels = group.findAll('button').map((b) => b.text())
    expect(group.classes()).toContain('flex-wrap')
    expect(labels).toEqual([
      'Default',
      'Nord',
      'Midnight',
      'Monokai',
      'Dracula',
      'Solarized',
      'Terracotta',
      'Obsidian',
      'Linen',
      'Celadon',
      'Matcha',
      'Sakura',
      'Sumi',
      'Dusk',
      'Phosphor',
    ])

    await w.get('[data-testid="theme-preset-nord"]').trigger('click')
    expect(ui.themePreset).toBe('nord')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('nord')
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('nord')
    expect(w.get('[data-testid="theme-preset-nord"]').attributes('aria-pressed')).toBe('true')

    ui.setThemeMode('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('nord')

    await w.get('[data-testid="theme-preset-sakura"]').trigger('click')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('sakura')
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('sakura')
    expect(w.get('[data-testid="theme-preset-sakura"]').attributes('aria-pressed')).toBe('true')

    await w.get('[data-testid="theme-preset-default"]').trigger('click')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBeNull()
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('default')
  })

  it('renders compact mode as 28px multi-color preview chips without a collapse toggle', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    // Compact header mode ignores a collapsed Settings preference and always shows every preset.
    localStorage.setItem('lora_manager_theme_chips_collapsed', '1')
    const w = mount(ThemePresetPicker, {
      props: { compact: true },
      global: { plugins: [pinia] },
    })

    expect(w.find('[data-testid="theme-preset-collapse-toggle"]').exists()).toBe(false)
    const group = w.get('[data-testid="theme-preset-picker"]')
    expect(group.classes()).toEqual(expect.arrayContaining(['flex', 'flex-wrap']))
    const chips = group.findAll('button')
    expect(chips).toHaveLength(15)
    expect(chips.every((b) => b.classes().includes('h-7'))).toBe(true)
    expect(w.find('[data-testid="custom-accent-control"]').exists()).toBe(false)
    const nordPalette = THEME_PRESETS.find((p) => p.id === 'nord')!.light
    const nordSwatch = w.get('[data-testid="theme-preset-nord"]').find('span[aria-hidden="true"]')
    const toRgb = (hex: string) =>
      `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
    expect(nordSwatch.attributes('style')).toContain(toRgb(nordPalette.ground))
    expect(nordSwatch.attributes('style')).toContain(toRgb(nordPalette.surface))
    expect(nordSwatch.attributes('style')).toContain(toRgb(nordPalette.accent))

    await w.get('[data-testid="theme-preset-nord"]').trigger('click')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('nord')
    expect(w.get('[data-testid="theme-preset-nord"]').attributes('aria-pressed')).toBe('true')
  })

  it('collapses Settings chips to common presets by default while keeping the active preset visible', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(ThemePresetPicker, { global: { plugins: [pinia] } })
    const ui = useUiStore(pinia)
    expect(w.find('[data-testid="custom-accent-control"]').exists()).toBe(true)

    const chipIds = () =>
      w.get('[data-testid="theme-preset-picker"]').findAll('button[aria-pressed]').map((b) => b.attributes('data-testid'))

    // Fresh Settings state: five common presets plus the overflow chip.
    expect(chipIds()).toEqual([
      'theme-preset-default',
      'theme-preset-nord',
      'theme-preset-midnight',
      'theme-preset-monokai',
      'theme-preset-dracula',
    ])
    expect(w.get('[data-testid="theme-preset-more-chip"]').text()).toBe('+10')
    expect(w.get('[data-testid="theme-preset-collapse-toggle"]').attributes('aria-expanded')).toBe('false')
    expect(localStorage.getItem('lora_manager_theme_chips_collapsed')).toBeNull()

    // The active preset stays visible even when it lives outside the common set.
    await ui.setThemePreset('sakura')
    await nextTick()
    expect(chipIds()).toEqual([
      'theme-preset-default',
      'theme-preset-nord',
      'theme-preset-midnight',
      'theme-preset-monokai',
      'theme-preset-dracula',
      'theme-preset-sakura',
    ])
    expect(w.get('[data-testid="theme-preset-sakura"]').attributes('aria-pressed')).toBe('true')
    expect(w.find('[data-testid="theme-preset-more-chip"]').text()).toBe('+9')

    await ui.setThemePreset('default')
  })

  it('remembers an explicit expand or collapse in Settings', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(ThemePresetPicker, { global: { plugins: [pinia] } })
    const chipIds = (wrap: typeof w) =>
      wrap.get('[data-testid="theme-preset-picker"]').findAll('button[aria-pressed]').map((b) => b.attributes('data-testid'))

    expect(chipIds(w)).toHaveLength(5)

    await w.get('[data-testid="theme-preset-more-chip"]').trigger('click')
    expect(chipIds(w)).toHaveLength(15)
    expect(w.get('[data-testid="theme-preset-collapse-toggle"]').attributes('aria-expanded')).toBe('true')
    expect(localStorage.getItem('lora_manager_theme_chips_collapsed')).toBe('0')

    // Remount keeps the expanded preference.
    const w2 = mount(ThemePresetPicker, { global: { plugins: [pinia] } })
    expect(chipIds(w2)).toHaveLength(15)

    await w2.get('[data-testid="theme-preset-collapse-toggle"]').trigger('click')
    expect(chipIds(w2)).toHaveLength(5)
    expect(w2.get('[data-testid="theme-preset-collapse-toggle"]').attributes('aria-expanded')).toBe('false')
    expect(localStorage.getItem('lora_manager_theme_chips_collapsed')).toBe('1')

    // Remount keeps the collapsed preference as well.
    const w3 = mount(ThemePresetPicker, { global: { plugins: [pinia] } })
    expect(chipIds(w3)).toHaveLength(5)
  })

  it('defines complete Studio Console tokens for every preset in light and dark, synced with preview palettes', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/theme-presets.css'), 'utf8')
    const mainCss = readFileSync(resolve(process.cwd(), 'src/styles/main.css'), 'utf8')
    const requiredTokens = [
      '--lm-ground',
      '--lm-surface',
      '--lm-surface-2',
      '--lm-surface-3',
      '--lm-media-bg',
      '--lm-line',
      '--lm-line-strong',
      '--lm-ink',
      '--lm-muted',
      '--lm-faint',
      '--lm-accent',
      '--lm-accent-ink',
      '--lm-accent-soft',
      '--lm-menu-bg',
      '--lm-menu-border',
      '--lm-menu-sep',
      '--lm-menu-shadow',
      '--lm-shadow',
      '--lm-skeleton',
      '--lm-ambient',
      '--lm-selection',
    ]

    const defMeta = THEME_PRESETS[0]
    expect(defMeta.id).toBe('default')
    for (const [mode, selector] of [
      ['light', ':root {'],
      ['dark', ":root[data-theme='dark'] {"],
    ] as const) {
      const at = mainCss.indexOf(selector)
      const body = mainCss.slice(mainCss.indexOf('{', at) + 1, mainCss.indexOf('}', at))
      for (const key of ['ground', 'surface', 'accent', 'ink'] as const) {
        expect(body).toContain(`--lm-${key}: ${defMeta[mode][key]};`)
      }
    }

    for (const preset of NON_DEFAULT_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        const label = `${mode}/${preset.id}`
        const tokens = readCssBlock(css, mode, preset.id)
        expect(Object.keys(tokens).length, label).toBeGreaterThanOrEqual(40)
        for (const tok of requiredTokens) {
          expect(tokens[tok], `${label} ${tok}`).toBeTruthy()
        }
        for (const key of ['ground', 'surface', 'accent', 'ink'] as const) {
          expect(preset[mode][key]).toBe(tokens[`--lm-${key}`])
        }

        // WCAG AA text/button contrast and quiet hairline discipline.
        const surf = tokens['--lm-surface']
        const softBg = compositeRgba(tokens['--lm-accent-soft'], surf)
        expect(contrast(tokens['--lm-accent'], surf)).toBeGreaterThanOrEqual(mode === 'light' ? 5.4 : 6.0)
        expect(contrast(tokens['--lm-accent'], softBg)).toBeGreaterThanOrEqual(mode === 'light' ? 4.7 : 5.0)
        expect(contrast(tokens['--lm-accent-ink'], tokens['--lm-accent'])).toBeGreaterThanOrEqual(mode === 'light' ? 5.2 : 6.8)
        expect(contrast(tokens['--lm-accent-ink'], tokens['--lm-accent-strong'])).toBeGreaterThanOrEqual(mode === 'light' ? 5.2 : 6.8)
        expect(contrast(tokens['--lm-muted'], tokens['--lm-surface-2'])).toBeGreaterThanOrEqual(5.5)
        expect(contrast(tokens['--lm-faint'], tokens['--lm-surface-3'])).toBeGreaterThanOrEqual(4.5)
        expect(contrast('#ffffff', tokens['--lm-selection'])).toBeGreaterThanOrEqual(4.8)
        expect(contrast(tokens['--lm-selection'], tokens['--lm-ground'])).toBeGreaterThanOrEqual(1.8)
        // Hairlines stay Studio-quiet rather than heavy grey frames.
        expect(contrast(tokens['--lm-line'], surf)).toBeLessThan(1.6)
        // Menu surfaces are lifted away from surface; menu separators are tuned
        // against menu-bg itself so they never blend into the menu background.
        expect(contrast(tokens['--lm-menu-sep'], tokens['--lm-menu-bg'])).toBeGreaterThanOrEqual(1.25)
      }
    }
  })
})
