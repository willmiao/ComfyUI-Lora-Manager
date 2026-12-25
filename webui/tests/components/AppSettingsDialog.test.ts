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

  it('provides Settings / Help / Doctor / Updates classic modal links only inside Settings', async () => {
    await mountDialog('next')
    el('settings-nav-about').click()
    await flushPromises()
    const href = (id: string) => el<HTMLAnchorElement>(id).getAttribute('href') || ''
    expect(href('settings-open-full')).toContain('ui=legacy')
    expect(href('settings-open-full')).toContain('open=settings')
    expect(href('settings-open-help')).toContain('open=help')
    expect(href('settings-open-doctor')).toContain('open=doctor')
    expect(href('settings-open-update')).toContain('open=update')
  })

  it('renders clean radio labels without restated descriptions and Bridge rows active while Apply is disabled', async () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    await mountDialog('next')
    // Apply is disabled because draftMode === activeMode, but bridge links stay clickable.
    expect(el<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
    const dialog = el('app-settings-dialog')
    expect(dialog.textContent).not.toContain('Modern single-page library interface')
    expect(dialog.textContent).not.toContain('Original page-based LoRA Manager UI')
    expect(dialog.textContent).not.toContain('Open advanced settings and maintenance tools in a classic page tab.')
    expect(el('ui-mode-next').textContent).toContain('Studio Console (new UI)')
    expect(el('ui-mode-legacy').textContent).toContain('Classic interface')

    el('settings-nav-about').click()
    await flushPromises()
    for (const id of ['settings-open-full', 'settings-open-help', 'settings-open-doctor', 'settings-open-update']) {
      const link = el<HTMLAnchorElement>(id)
      expect(link.tagName).toBe('A')
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toContain('noopener')
      expect(link.getAttribute('aria-disabled')).toBeNull()
      expect(link.className).toContain('hover:bg-hover')
      expect(link.className).toContain('text-ink')
      expect(link.getAttribute('title')).toContain('Opens in a new tab · keeps current interface')
      expect(link.textContent).not.toContain('Opens in a new tab')
    }
  })
})
