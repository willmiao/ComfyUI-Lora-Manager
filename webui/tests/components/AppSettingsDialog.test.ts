import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import { saveAppSettings } from '@/api/lora'
import { assignLocation } from '@/lib/navigation'
import { useUiStore } from '@/stores/ui'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  saveAppSettings: vi.fn(),
}))
vi.mock('@/lib/navigation', () => ({ assignLocation: vi.fn() }))

let wrapper: VueWrapper | null = null

async function mountDialog(initialMode: 'next' | 'legacy' = 'next') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  ui.setSettings({ webui_ui_mode: initialMode })
  wrapper = mount(AppSettingsDialog, {
    props: { open: true },
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await flushPromises()
  return { wrapper, ui }
}

function el<T extends HTMLElement = HTMLElement>(testId: string): T {
  const found = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!found) throw new Error(`Missing ${testId}`)
  return found
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, {})
  localStorage.clear()
  document.body.innerHTML = ''
  vi.mocked(saveAppSettings).mockReset()
  vi.mocked(assignLocation).mockReset()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('AppSettingsDialog', () => {
  it('saves webui_ui_mode and navigates to clean /loras on apply', async () => {
    vi.mocked(saveAppSettings).mockResolvedValue({ success: true })
    const { ui } = await mountDialog('next')
    expect(el<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)

    el('ui-mode-legacy').click()
    await flushPromises()
    expect(el<HTMLButtonElement>('app-settings-apply').disabled).toBe(false)
    el('app-settings-apply').click()
    await flushPromises()

    expect(saveAppSettings).toHaveBeenCalledWith({ webui_ui_mode: 'legacy' })
    expect(ui.settings.webui_ui_mode).toBe('legacy')
    expect(assignLocation).toHaveBeenCalledWith('/loras')
  })

  it('preserves current module page when switching UI mode via Settings', async () => {
    window.history.replaceState({}, '', '/statistics?tab=downloads&days=30')
    try {
      vi.mocked(saveAppSettings).mockResolvedValue({ success: true })
      await mountDialog('next')
      el('ui-mode-legacy').click()
      await flushPromises()
      el('app-settings-apply').click()
      await flushPromises()
      expect(assignLocation).toHaveBeenCalledWith('/statistics?tab=downloads&days=30')
    } finally {
      window.history.replaceState({}, '', '/')
    }
  })

  it('keeps dialog open and surfaces error when save fails', async () => {
    vi.mocked(saveAppSettings).mockRejectedValue(new Error('permission denied'))
    const { ui } = await mountDialog('next')
    el('ui-mode-legacy').click()
    await flushPromises()
    el('app-settings-apply').click()
    await flushPromises()

    expect(document.body.querySelector('[data-testid="app-settings-dialog"]')).not.toBeNull()
    expect(el('app-settings-error').textContent).toContain('permission denied')
    expect(ui.settings.webui_ui_mode).toBe('next')
    expect(assignLocation).not.toHaveBeenCalled()
  })

  it('provides native Help / Doctor / Updates buttons with zero classic links', async () => {
    await mountDialog('next')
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
    // Only public external community links may use <a>; no classic UI bridges.
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-testid="app-settings-dialog"] a'))
    expect(links.length).toBe(4)
    for (const a of links) {
      expect(a.target).toBe('_blank')
      expect(a.rel).toContain('noopener')
      expect(a.href).toMatch(/^https:\/\/(github\.com\/willmiao\/ComfyUI-Lora-Manager|discord\.gg\/)/)
      expect(a.href).not.toContain('ui=legacy')
    }
  })

  it('renders clean radio labels without restated descriptions and native About rows while Apply is disabled', async () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    await mountDialog('next')
    expect(el<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
    const dialog = el('app-settings-dialog')
    expect(dialog.textContent).not.toContain('Modern single-page library interface')
    expect(dialog.textContent).not.toContain('Original page-based LoRA Manager UI')
    expect(el('ui-mode-next').textContent).toBe('New UI Beta')
    expect(el('ui-mode-legacy').textContent).toBe('Classic UI')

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
})
