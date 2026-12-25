/** Theme preset catalog and preview palettes derived from theme-presets.css. */
export type ThemePresetId = 'default' | 'nord' | 'midnight' | 'monokai' | 'dracula' | 'solarized'

export interface ThemePresetMeta {
  id: ThemePresetId
  labelKey: string
  fallback: string
  light: { ground: string; surface: string; accent: string }
  dark: { ground: string; surface: string; accent: string }
}

const PALETTES: Record<string, { light: { ground: string; surface: string; accent: string }; dark: { ground: string; surface: string; accent: string } }> = {
  "nord": {
    "light": {
      "ground": "#ecf3f8",
      "surface": "#eff6fb",
      "accent": "#009ec6"
    },
    "dark": {
      "ground": "#0e1624",
      "surface": "#1b2433",
      "accent": "#00b2da"
    }
  },
  "midnight": {
    "light": {
      "ground": "#edf2f9",
      "surface": "#f1f6fc",
      "accent": "#7750b1"
    },
    "dark": {
      "ground": "#0a121f",
      "surface": "#171f2e",
      "accent": "#a682e1"
    }
  },
  "monokai": {
    "light": {
      "ground": "#f5f1ea",
      "surface": "#f8f5ef",
      "accent": "#00cfc6"
    },
    "dark": {
      "ground": "#141207",
      "surface": "#212015",
      "accent": "#00cfc6"
    }
  },
  "dracula": {
    "light": {
      "ground": "#f1f1f8",
      "surface": "#f5f4fc",
      "accent": "#4d89ff"
    },
    "dark": {
      "ground": "#120e22",
      "surface": "#1f1c31",
      "accent": "#5997ff"
    }
  },
  "solarized": {
    "light": {
      "ground": "#f8edd8",
      "surface": "#faf1df",
      "accent": "#00906b"
    },
    "dark": {
      "ground": "#00171a",
      "surface": "#002629",
      "accent": "#00a07a"
    }
  }
} as const

export const THEME_PRESETS: readonly ThemePresetMeta[] = [
  { id: 'default', labelKey: 'header.theme.default', fallback: 'Default', light: { ground: '#f4f2ed', surface: '#fbfaf7', accent: '#2756e8' }, dark: { ground: '#090b0e', surface: '#0c0f13', accent: '#95b3ff' } },
  { id: 'nord', labelKey: 'header.theme.nord', fallback: 'Nord', light: PALETTES['nord'].light, dark: PALETTES['nord'].dark },
  { id: 'midnight', labelKey: 'header.theme.midnight', fallback: 'Midnight', light: PALETTES['midnight'].light, dark: PALETTES['midnight'].dark },
  { id: 'monokai', labelKey: 'header.theme.monokai', fallback: 'Monokai', light: PALETTES['monokai'].light, dark: PALETTES['monokai'].dark },
  { id: 'dracula', labelKey: 'header.theme.dracula', fallback: 'Dracula', light: PALETTES['dracula'].light, dark: PALETTES['dracula'].dark },
  { id: 'solarized', labelKey: 'header.theme.solarized', fallback: 'Solarized', light: PALETTES['solarized'].light, dark: PALETTES['solarized'].dark },
]

