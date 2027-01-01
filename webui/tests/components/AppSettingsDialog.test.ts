import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import { saveAppSettings } from '@/api/lora'
import { useUiStore } from '@/stores/ui'
import { setI18nMessagesForTests } from '@/i18n'
import { UI_MODE_COOKIE, uiModeNavigation } from '@/lib/uiModeSwitch'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  saveAppSettings: vi.fn(),
}))

let wrapper: VueWrapper | null = null

async function mountDialog() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  ui.setSettings({ language: 'en', civitai_host: 'civitai.com' })
  wrapper = mount(AppSettingsDialog, {
    props: { open: true },
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await flushPromises()
  if (document.body.querySelector('[data-testid="settings-nav-general"]')) {
    for (const section of ['general', 'interface', 'library', 'organization'] as const) {
      document.body.querySelector<HTMLElement>(`[data-testid="settings-nav-${section}"]`)?.click()
      await flushPromises()
      const toggle = document.body.querySelector<HTMLElement>(`[data-testid="settings-advanced-toggle-${section}"]`)
      if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click()
      await flushPromises()
    }
    document.body.querySelector<HTMLElement>('[data-testid="settings-nav-general"]')?.click()
    await flushPromises()
  }
  return { wrapper, ui }
}

function el<T extends HTMLElement = HTMLElement>(testId: string): T {
  const found = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!found) throw new Error(`Missing ${testId}`)
  return found
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
  document.cookie = `${UI_MODE_COOKIE}=; path=/; max-age=0`
  vi.spyOn(uiModeNavigation, 'assign').mockImplementation(() => {})
  vi.mocked(saveAppSettings).mockReset()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  document.cookie = `${UI_MODE_COOKIE}=; path=/; max-age=0`
  vi.restoreAllMocks()
})

describe('AppSettingsDialog', () => {
  it('saves changed settings on apply', async () => {
    vi.mocked(saveAppSettings).mockResolvedValue({ success: true })
    const { wrapper: w } = await mountDialog()
    expect(el<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)

    const host = el<HTMLSelectElement>('settings-field-civitai_host')
    host.value = 'civitai.red'
    host.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(el<HTMLButtonElement>('app-settings-apply').disabled).toBe(false)
    el('app-settings-apply').click()
    await flushPromises()

    expect(saveAppSettings).toHaveBeenCalledWith({ civitai_host: 'civitai.red' })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('keeps dialog open and surfaces error when save fails', async () => {
    vi.mocked(saveAppSettings).mockRejectedValue(new Error('permission denied'))
    const { ui } = await mountDialog()
    const host = el<HTMLSelectElement>('settings-field-civitai_host')
    host.value = 'civitai.red'
    host.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    el('app-settings-apply').click()
    await flushPromises()

    expect(document.body.querySelector('[data-testid="app-settings-dialog"]')).not.toBeNull()
    expect(el('app-settings-error').textContent).toContain('permission denied')
    expect(ui.settings.civitai_host).toBe('civitai.com')
  })

  it('provides native Help / Doctor / Updates buttons with zero classic links', async () => {
    await mountDialog()
    el('settings-nav-about').click()
    await flushPromises()
    expect(document.querySelector('[data-testid="settings-open-full"]')).toBeNull()
    for (const id of ['settings-open-help', 'settings-open-doctor', 'settings-open-update', 'settings-open-extension']) {
      const b = el<HTMLButtonElement>(id)
      expect(b.tagName).toBe('BUTTON')
      expect(b.getAttribute('href')).toBeNull()
    }
    expect(document.querySelector('[data-testid="settings-open-location"]')).toBeNull()
    expect(document.querySelector('[data-testid="settings-header-location"]')).toBeNull()
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-testid="app-settings-dialog"] a'))
    expect(links.length).toBe(4)
    for (const a of links) {
      expect(a.target).toBe('_blank')
      expect(a.rel).toContain('noopener')
      expect(a.href).toMatch(/^https:\/\/(github\.com\/willmiao\/ComfyUI-Lora-Manager|discord\.gg\/)/)
    }
  })

  it('renders native About rows active while Apply is disabled on a clean form', async () => {
    await mountDialog()
    expect(el<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
    expect(document.querySelector('[data-testid="ui-mode-next"]')).toBeNull()
    expect(document.querySelector('[data-testid="ui-mode-legacy"]')).toBeNull()

    el('settings-nav-about').click()
    await flushPromises()
    for (const id of ['settings-open-help', 'settings-open-doctor', 'settings-open-update']) {
      const btn = el<HTMLButtonElement>(id)
      expect(btn.tagName).toBe('BUTTON')
      expect(btn.disabled).toBe(false)
      expect(btn.getAttribute('aria-disabled')).toBeNull()
      expect(btn.className).toContain('hover:bg-hover')
      expect(btn.textContent).not.toContain('Opens in a new tab')
    }
  })

  it('renders the interface-version switch in General under language with tooltip-only help', async () => {
    await mountDialog()

    const card = el('settings-ui-mode-card')
    expect(el('settings-panel-general').contains(card)).toBe(true)
    expect(el('settings-field-language').compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(card.querySelector('p')).toBeNull()
    const switchEl = el<HTMLButtonElement>('settings-ui-mode-switch')
    expect(switchEl.getAttribute('role')).toBe('switch')
    expect(switchEl.getAttribute('aria-checked')).toBe('true')
    expect(switchEl.getAttribute('title')).toContain('Applies to this browser only')
    expect(card.textContent).toContain('New UI')
    expect(card.textContent).toContain('Beta')

    el('settings-nav-interface').click()
    await flushPromises()
    expect(document.querySelector('[data-testid="settings-ui-mode-card"]')).toBeNull()
    el('settings-nav-general').click()
    await flushPromises()

    el('settings-ui-mode-switch').click()
    await flushPromises()

    expect(document.cookie).toContain(`${UI_MODE_COOKIE}=legacy`)
    expect(uiModeNavigation.assign).toHaveBeenCalledWith(window.location.href)
  })

  it('asks before switching when the form has unsaved changes', async () => {
    await mountDialog()
    const language = el<HTMLSelectElement>('settings-field-language')
    language.value = 'zh-CN'
    language.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()

    el('settings-ui-mode-switch').click()
    await flushPromises()
    expect(el('settings-discard-confirm').textContent).toContain('Switch to Classic UI?')
    expect(document.cookie).not.toContain(`${UI_MODE_COOKIE}=legacy`)
    expect(uiModeNavigation.assign).not.toHaveBeenCalled()

    el('settings-discard-cancel').click()
    await flushPromises()
    expect(document.cookie).not.toContain(`${UI_MODE_COOKIE}=legacy`)

    el('settings-ui-mode-switch').click()
    await flushPromises()
    el('settings-discard-accept').click()
    await flushPromises()
    expect(document.cookie).toContain(`${UI_MODE_COOKIE}=legacy`)
    expect(uiModeNavigation.assign).toHaveBeenCalledWith(window.location.href)
  })
})
