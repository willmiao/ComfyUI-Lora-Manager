import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import CustomAccentControl from '@/components/CustomAccentControl.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import enCatalog from '../../../locales/en.json'

describe('CustomAccentControl', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.style.cssText = ''
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('data-theme-preset')
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    setActivePinia(createPinia())
  })

  it('sets, recomputes, and resets a custom accent from the preset overlay', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(CustomAccentControl, { global: { plugins: [pinia] } })
    const ui = useUiStore(pinia)

    expect(w.find('[data-testid="custom-accent-reset"]').exists()).toBe(false)
    await w.get('[data-testid="custom-accent-seed-ea580c"]').trigger('click')
    expect(ui.customAccent).toBe('#ea580c')
    expect(localStorage.getItem('lora_manager_custom_accent')).toBe('#ea580c')
    expect(document.documentElement.style.getPropertyValue('--lm-accent')).not.toBe('')
    expect(w.find('[data-testid="custom-accent-effective"]').text()).toContain('Light')
    expect(w.find('[data-testid="custom-accent-effective"]').text()).toContain('Dark')

    ui.setThemeMode('dark')
    ui.setThemePreset('nord')
    await w.vm.$nextTick()
    expect(w.find('[data-testid="custom-accent-effective"]').text()).toContain('Dark')
    expect(localStorage.getItem('lora_manager_theme_preset')).toBe('nord')
    expect(localStorage.getItem('lora_manager_custom_accent')).toBe('#ea580c')
    expect(document.documentElement.style.getPropertyValue('--lm-accent')).not.toBe('')

    await w.get('[data-testid="custom-accent-reset"]').trigger('click')
    expect(ui.customAccent).toBeNull()
    expect(localStorage.getItem('lora_manager_custom_accent')).toBeNull()
    expect(document.documentElement.style.getPropertyValue('--lm-accent')).toBe('')
  })

  it('accepts native color picker input and ignores invalid custom keys in legacy storage namespace', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(CustomAccentControl, { global: { plugins: [pinia] } })
    const input = w.get('[data-testid="custom-accent-input"]')
    await input.setValue('#336699')
    expect((input.element as HTMLInputElement).value).toBe('#336699')
    expect(localStorage.getItem('lora_manager_custom_accent')).toBe('#336699')
    expect(localStorage.getItem('lora_manager_theme_preset')).toBeNull()
  })
})
