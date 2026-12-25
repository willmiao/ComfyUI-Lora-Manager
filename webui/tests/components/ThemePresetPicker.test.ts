import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ThemePresetPicker from '@/components/ThemePresetPicker.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import enCatalog from '../../../locales/en.json'

describe('ThemePresetPicker and preset tokens', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('data-theme-preset')
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    setActivePinia(createPinia())
  })

  it('renders 6 presets with translated labels and applies preset attribute/storage on click', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(ThemePresetPicker, { global: { plugins: [pinia] } })
    const ui = useUiStore(pinia)

    const labels = w.findAll('button').map((b) => b.text())
    expect(labels).toHaveLength(6)
    expect(labels).toEqual(['Default', 'Nord', 'Midnight', 'Monokai', 'Dracula', 'Solarized'])

    await w.get('[data-testid="theme-preset-nord"]').trigger('click')
    expect(ui.themePreset).toBe('nord')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('nord')
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('nord')
    expect(w.get('[data-testid="theme-preset-nord"]').attributes('aria-pressed')).toBe('true')

    ui.setThemeMode('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('nord')

    await w.get('[data-testid="theme-preset-default"]').trigger('click')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBeNull()
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('default')
  })

  it('defines all 5 preset palettes in both light and dark with core --lm tokens', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/theme-presets.css'), 'utf8')
    for (const mode of ['light', 'dark']) {
      for (const id of ['nord', 'midnight', 'monokai', 'dracula', 'solarized']) {
        const selector = `:root[data-theme='${mode}'][data-theme-preset='${id}'] {`
        const at = css.indexOf(selector)
        expect(at, selector).toBeGreaterThan(-1)
        const block = at >= 0 ? css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at)) : ''
        expect(block, `${mode}/${id} block`).toBeTruthy()
        for (const tok of ['--lm-ground', '--lm-surface', '--lm-ink', '--lm-line', '--lm-accent', '--lm-accent-ink', '--lm-accent-soft']) {
          expect(block).toContain(`${tok}:`)
        }
      }
    }
  })
})
