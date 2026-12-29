import type { ThemePresetMeta, ThemePresetPalette } from './themePresets'

export const CUSTOM_ACCENT_STORAGE_KEY = 'lora_manager_custom_accent'
export const CUSTOM_ACCENT_CACHE_KEY = 'lora_manager_custom_accent_derived'

export const CUSTOM_ACCENT_SEEDS = [
  '#2756e8',
  '#7c3aed',
  '#0e7490',
  '#0f766e',
  '#15803d',
  '#be185d',
  '#dc2626',
  '#ea580c',
  '#b45309',
  '#c026d3',
] as const

export const CUSTOM_ACCENT_TOKEN_NAMES = [
  '--lm-accent',
  '--lm-accent-strong',
  '--lm-accent-ink',
  '--lm-accent-soft',
  '--lm-accent-softer',
  '--lm-accent-border',
  '--lm-media-border-hover',
  '--lm-focus',
  '--lm-nav-active',
  '--lm-menu-hover',
  '--lm-selection',
  '--lm-glow',
  '--lm-glow-strong',
  '--lm-ambient',
] as const

export type CustomAccentTokenName = (typeof CUSTOM_ACCENT_TOKEN_NAMES)[number]
export type CustomAccentTokenMap = Record<CustomAccentTokenName, string>

export interface CustomAccentDerivation {
  accent: string
  surfaceContrast: number
  tokens: CustomAccentTokenMap
}

interface CustomAccentCache {
  version: 1
  seed: string
  preset: string
  light: CustomAccentTokenMap
  dark: CustomAccentTokenMap
}

const LIGHT_ACCENT_INK = '#ffffff'
const DARK_ACCENT_INK = '#081020'

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())
  if (!match) return null
  const raw = match[1]
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  return `#${full.toLowerCase()}`
}

export function readCustomAccentSeed(): string | null {
  const raw = safeStorage()?.getItem(CUSTOM_ACCENT_STORAGE_KEY) ?? null
  return normalizeHexColor(raw)
}

export function writeCustomAccentSeed(seed: string | null): string | null {
  const normalized = seed === null ? null : normalizeHexColor(seed)
  const store = safeStorage()
  if (store) {
    try {
      if (normalized) store.setItem(CUSTOM_ACCENT_STORAGE_KEY, normalized)
      else {
        store.removeItem(CUSTOM_ACCENT_STORAGE_KEY)
        store.removeItem(CUSTOM_ACCENT_CACHE_KEY)
      }
    } catch {
      /* quota / private mode */
    }
  }
  return normalized
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = normalizeHexColor(hex) ?? '#000000'
  const value = Number.parseInt(normalized.slice(1), 16)
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
}

function rgbToHex(rgb: [number, number, number]): string {
  const channel = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

export function mixHex(a: string, b: string, t: number): string {
  const ca = hexToRgb(a)
  const cb = hexToRgb(b)
  return rgbToHex([
    ca[0] * (1 - t) + cb[0] * t,
    ca[1] * (1 - t) + cb[1] * t,
    ca[2] * (1 - t) + cb[2] * t,
  ])
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function compositeOnSurface(hex: string, alpha: number, surface: string): string {
  const fg = hexToRgb(hex)
  const bg = hexToRgb(surface)
  return rgbToHex([
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ])
}

function rgbToHsl(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l * 100]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h * 60, s * 100, l * 100]
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = Math.max(0, Math.min(100, s)) / 100
  const light = Math.max(0, Math.min(100, l)) / 100
  const hue = (((h % 360) + 360) % 360) / 360
  const hue2rgb = (p: number, q: number, t: number): number => {
    let tn = t
    if (tn < 0) tn += 1
    if (tn > 1) tn -= 1
    if (tn < 1 / 6) return p + (q - p) * 6 * tn
    if (tn < 1 / 2) return q
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6
    return p
  }
  if (sat === 0) return rgbToHex([light * 255, light * 255, light * 255])
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat
  const p = 2 * light - q
  return rgbToHex([
    hue2rgb(p, q, hue + 1 / 3) * 255,
    hue2rgb(p, q, hue) * 255,
    hue2rgb(p, q, hue - 1 / 3) * 255,
  ])
}

function accentStrongFor(accent: string, accentInk: string, darkMode: boolean): string {
  const [h, s, l] = rgbToHsl(accent)
  if (!darkMode) {
    for (let dl = 4; dl <= 15; dl++) {
      const candidate = hslToHex(h, Math.min(100, s + 4), l - dl)
      if (contrastRatio(candidate, accentInk) >= 5.4) return candidate
    }
    return hslToHex(h, s, l - 14)
  }
  for (const minContrast of [7.2, 6.8]) {
    for (let dl = 3; dl < 20; dl++) {
      const candidate = hslToHex(h, Math.min(100, s + 5), Math.max(20, l - dl))
      if (contrastRatio(candidate, accentInk) >= minContrast && candidate !== accent) return candidate
    }
  }
  return accent
}

function selectionForDark(accent: string, ground: string): string {
  const [h, s] = rgbToHsl(accent)
  const sat = Math.max(42, Math.min(68, s * 0.85))
  let best = hslToHex(h, sat, 24)
  for (let l = 12; l < 60; l++) {
    const candidate = hslToHex(h, sat, l)
    if (contrastRatio('#ffffff', candidate) >= 5.0 && contrastRatio(candidate, ground) >= 2.0) best = candidate
  }
  return best
}

function ambientGradient(accent: string, mode: 'light' | 'dark'): string {
  const first = mode === 'light' ? 0.12 : 0.13
  const second = mode === 'light' ? 0.08 : 0.09
  return `radial-gradient(1100px 620px at 88% -8%, ${rgba(accent, first)}, transparent 70%), radial-gradient(900px 560px at -6% 104%, ${rgba(accent, second)}, transparent 72%)`
}

function deriveAtLightness(
  hue: number,
  saturation: number,
  lightness: number,
  mode: 'light' | 'dark',
  palette: ThemePresetPalette,
): CustomAccentDerivation {
  const accentInk = mode === 'light' ? LIGHT_ACCENT_INK : DARK_ACCENT_INK
  const accent = hslToHex(hue, saturation, lightness)
  const accentStrong = accentStrongFor(accent, accentInk, mode === 'dark')
  const softAlpha = mode === 'light' ? 0.09 : 0.14
  const selection = mode === 'light'
    ? (contrastRatio('#ffffff', accent) >= 4.8 ? accent : mixHex(accent, '#000000', 0.12))
    : selectionForDark(accent, palette.ground)

  const tokens: CustomAccentTokenMap = {
    '--lm-accent': accent,
    '--lm-accent-strong': accentStrong,
    '--lm-accent-ink': accentInk,
    '--lm-accent-soft': rgba(accent, softAlpha),
    '--lm-accent-softer': rgba(accent, mode === 'light' ? 0.055 : 0.08),
    '--lm-accent-border': rgba(accent, mode === 'light' ? 0.3 : 0.35),
    '--lm-media-border-hover': rgba(accent, mode === 'light' ? 0.52 : 0.62),
    '--lm-focus': rgba(accent, mode === 'light' ? 0.52 : 0.62),
    '--lm-nav-active': mode === 'light' ? accentStrong : mixHex(accent, '#ffffff', 0.36),
    '--lm-menu-hover': rgba(accent, mode === 'light' ? 0.09 : 0.15),
    '--lm-selection': selection,
    '--lm-glow': rgba(accent, mode === 'light' ? 0.11 : 0.14),
    '--lm-glow-strong': rgba(accent, mode === 'light' ? 0.16 : 0.18),
    '--lm-ambient': ambientGradient(accent, mode),
  }
  return { accent, surfaceContrast: contrastRatio(accent, palette.surface), tokens }
}

function passesFloors(derivation: CustomAccentDerivation, mode: 'light' | 'dark', palette: ThemePresetPalette): boolean {
  const accentInk = derivation.tokens['--lm-accent-ink']
  const accentStrong = derivation.tokens['--lm-accent-strong']
  const selection = derivation.tokens['--lm-selection']
  const softBg = compositeOnSurface(derivation.accent, mode === 'light' ? 0.09 : 0.14, palette.surface)
  return (
    contrastRatio(derivation.accent, palette.surface) >= (mode === 'light' ? 5.5 : 6.1)
    && contrastRatio(derivation.accent, softBg) >= (mode === 'light' ? 4.7 : 5.0)
    && contrastRatio(accentInk, derivation.accent) >= (mode === 'light' ? 5.3 : 8.0)
    && contrastRatio(accentInk, accentStrong) >= (mode === 'light' ? 5.2 : 6.8)
    && contrastRatio('#ffffff', selection) >= 4.8
    && contrastRatio(selection, palette.ground) >= 1.8
  )
}

/**
 * Derive the full Studio Console accent surface from one seed color, adapting
 * lightness to the target mode while keeping hue/saturation recognizable.
 */
export function deriveCustomAccent(
  seedInput: string,
  mode: 'light' | 'dark',
  palette: ThemePresetPalette,
): CustomAccentDerivation {
  const seed = normalizeHexColor(seedInput) ?? '#2756e8'
  const [hue, saturation, seedLightness] = rgbToHsl(seed)

  if (mode === 'light') {
    let lo = 8
    let hi = 95
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2
      if (passesFloors(deriveAtLightness(hue, saturation, mid, mode, palette), mode, palette)) lo = mid
      else hi = mid
    }
    const targetL = Math.min(Math.max(seedLightness, 20), lo)
    const result = deriveAtLightness(hue, saturation, targetL, mode, palette)
    return passesFloors(result, mode, palette)
      ? result
      : deriveAtLightness(hue, saturation, lo, mode, palette)
  }

  let lo = 10
  let hi = 100
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (passesFloors(deriveAtLightness(hue, saturation, mid, mode, palette), mode, palette)) hi = mid
    else lo = mid
  }
  const targetL = Math.min(96, Math.max(seedLightness, hi))
  const result = deriveAtLightness(hue, saturation, targetL, mode, palette)
  return passesFloors(result, mode, palette)
    ? result
    : deriveAtLightness(hue, saturation, hi, mode, palette)
}

function clearInlineTokens(root: HTMLElement): void {
  for (const token of CUSTOM_ACCENT_TOKEN_NAMES) root.style.removeProperty(token)
}

/** Apply or clear the custom accent inline overlay for the active preset/mode. */
export function applyCustomAccentOverlay(
  root: HTMLElement,
  mode: 'light' | 'dark',
  preset: ThemePresetMeta,
  seedInput: string | null = readCustomAccentSeed(),
): CustomAccentDerivation | null {
  const seed = normalizeHexColor(seedInput)
  clearInlineTokens(root)
  if (!seed) {
    safeStorage()?.removeItem(CUSTOM_ACCENT_CACHE_KEY)
    return null
  }

  const light = deriveCustomAccent(seed, 'light', preset.light)
  const dark = deriveCustomAccent(seed, 'dark', preset.dark)
  const active = mode === 'dark' ? dark : light
  for (const token of CUSTOM_ACCENT_TOKEN_NAMES) root.style.setProperty(token, active.tokens[token])

  const cache: CustomAccentCache = {
    version: 1,
    seed,
    preset: preset.id,
    light: light.tokens,
    dark: dark.tokens,
  }
  try {
    safeStorage()?.setItem(CUSTOM_ACCENT_CACHE_KEY, JSON.stringify(cache))
  } catch {
    /* best-effort pre-paint cache */
  }
  return active
}
