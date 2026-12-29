import { beforeEach, describe, expect, it } from 'vitest'
import {
  CUSTOM_ACCENT_CACHE_KEY,
  CUSTOM_ACCENT_SEEDS,
  CUSTOM_ACCENT_STORAGE_KEY,
  CUSTOM_ACCENT_TOKEN_NAMES,
  applyCustomAccentOverlay,
  contrastRatio,
  deriveCustomAccent,
  normalizeHexColor,
  readCustomAccentSeed,
  writeCustomAccentSeed,
} from '@/runtime/customAccent'
import { applyTheme, normalizeThemePreset, readThemePreset } from '@/runtime/theme'
import { THEME_PRESETS } from '@/runtime/themePresets'

function compositeRgba(rgbaStr: string, bgHex: string): string {
  const nums = rgbaStr.match(/[\d.]+/g)!.map(Number)
  const alpha = nums.length > 3 ? nums[3] : 1
  const bg = [1, 3, 5].map((i) => parseInt(bgHex.slice(i, i + 2), 16))
  const out = [0, 1, 2].map((i) => Math.round(nums[i] * alpha + bg[i] * (1 - alpha)))
  return '#' + out.map((v) => v.toString(16).padStart(2, '0')).join('')
}

const EXTRA_SEEDS = ['#ffff00', '#ffffff', '#000000', '#ff0000', '#00ff00', '#808080']

describe('custom accent derivation and preset validation', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('data-theme-preset')
    document.documentElement.style.cssText = ''
  })

  it('recomputes all 14 accent tokens and passes WCAG floors across presets and seeds', () => {
    expect(CUSTOM_ACCENT_TOKEN_NAMES).toHaveLength(14)
    const seeds = [...CUSTOM_ACCENT_SEEDS, ...EXTRA_SEEDS]
    for (const preset of THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        for (const seed of seeds) {
          const result = deriveCustomAccent(seed, mode, preset[mode])
          const t = result.tokens
          expect(Object.keys(t)).toHaveLength(14)
          const surf = preset[mode].surface
          const softBg = compositeRgba(t['--lm-accent-soft'], surf)
          expect(contrastRatio(t['--lm-accent'], surf)).toBeGreaterThanOrEqual(mode === 'light' ? 5.4 : 6.0)
          expect(contrastRatio(t['--lm-accent'], softBg)).toBeGreaterThanOrEqual(mode === 'light' ? 4.7 : 5.0)
          expect(contrastRatio(t['--lm-accent-ink'], t['--lm-accent'])).toBeGreaterThanOrEqual(mode === 'light' ? 5.2 : 6.8)
          expect(contrastRatio(t['--lm-accent-ink'], t['--lm-accent-strong'])).toBeGreaterThanOrEqual(mode === 'light' ? 5.2 : 6.8)
          expect(contrastRatio('#ffffff', t['--lm-selection'])).toBeGreaterThanOrEqual(4.8)
          expect(contrastRatio(t['--lm-selection'], preset[mode].ground)).toBeGreaterThanOrEqual(1.8)
        }
      }
    }
  })

  it('adapts the same seed to light and dark surfaces', () => {
    const preset = THEME_PRESETS.find((p) => p.id === 'sakura')!
    const light = deriveCustomAccent('#facc15', 'light', preset.light)
    const dark = deriveCustomAccent('#facc15', 'dark', preset.dark)
    expect(light.accent).not.toBe(dark.accent)
    expect(light.surfaceContrast).toBeGreaterThanOrEqual(5.4)
    expect(dark.surfaceContrast).toBeGreaterThanOrEqual(6.0)
  })

  it('applies, switches mode, and clears inline overrides and pre-paint cache', () => {
    const preset = THEME_PRESETS.find((p) => p.id === 'nord')!
    writeCustomAccentSeed('7C3AED')
    expect(readCustomAccentSeed()).toBe('#7c3aed')

    applyCustomAccentOverlay(document.documentElement, 'light', preset)
    expect(document.documentElement.style.getPropertyValue('--lm-accent')).not.toBe('')
    const lightAccent = document.documentElement.style.getPropertyValue('--lm-accent')
    const cache = JSON.parse(localStorage.getItem(CUSTOM_ACCENT_CACHE_KEY) || '{}')
    expect(cache.preset).toBe('nord')
    expect(cache.seed).toBe('#7c3aed')
    expect(cache.light['--lm-accent']).toBe(lightAccent)

    applyCustomAccentOverlay(document.documentElement, 'dark', preset)
    expect(document.documentElement.style.getPropertyValue('--lm-accent')).toBe(cache.dark['--lm-accent'])
    expect(document.documentElement.style.getPropertyValue('--lm-accent')).not.toBe(lightAccent)

    writeCustomAccentSeed(null)
    applyCustomAccentOverlay(document.documentElement, 'dark', preset)
    for (const token of CUSTOM_ACCENT_TOKEN_NAMES) {
      expect(document.documentElement.style.getPropertyValue(token)).toBe('')
    }
    expect(localStorage.getItem(CUSTOM_ACCENT_CACHE_KEY)).toBeNull()
    expect(localStorage.getItem(CUSTOM_ACCENT_STORAGE_KEY)).toBeNull()
  })

  it('validates new UI preset IDs without overwriting a shared unknown storage value', () => {
    localStorage.setItem('lora_manager_theme_preset', 'future-signature-preset')
    expect(readThemePreset()).toBe('default')
    expect(normalizeThemePreset('phosphor')).toBe('phosphor')

    applyTheme('dark', 'future-signature-preset')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBeNull()
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('future-signature-preset')

    applyTheme('light', 'phosphor')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('phosphor')
    expect(normalizeHexColor('xyz')).toBeNull()
  })
})
