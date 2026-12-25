import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import { saveAppSettings } from '@/api/lora'
import { useUiStore } from '@/stores/ui'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  saveAppSettings: vi.fn(),
}))
vi.mock('@/api/settingsExtras', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/settingsExtras')>()),
}))

let wrapper: VueWrapper | null = null

async function mountLibrary(initialSettings: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  ui.setSettings({ webui_ui_mode: 'next', ...initialSettings })
  wrapper = mount(AppSettingsDialog, {
    props: { open: true },
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await flushPromises()
  el('settings-nav-library').click()
  await flushPromises()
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
  vi.mocked(saveAppSettings).mockReset()
  vi.mocked(saveAppSettings).mockResolvedValue({ success: true, settings: {} } as never)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('Settings Library module libraries card', () => {
  it('toggles native module switches and saves paths without any classic links', async () => {
    await mountLibrary({ enable_workflows: false, enable_wildcards: false, enable_other_models: false })
    expect(el('settings-card-module-libraries')).toBeTruthy()
    expect(el('settings-panel-library').querySelectorAll('a').length).toBe(0)

    ;(el<HTMLButtonElement>('settings-field-enable_workflows')).click()
    ;(el<HTMLButtonElement>('settings-field-enable_wildcards')).click()
    await flushPromises()
    expect(el('settings-field-enable_workflows').getAttribute('aria-checked')).toBe('true')
    expect(el('settings-field-enable_wildcards').getAttribute('aria-checked')).toBe('true')

    const wfPath = el<HTMLInputElement>('settings-field-workflow_path')
    const wcPath = el<HTMLInputElement>('settings-field-wildcard_path')
    wfPath.value = '/tmp/sandbox/workflows'
    wfPath.dispatchEvent(new Event('input', { bubbles: true }))
    wcPath.value = '/tmp/sandbox/wildcards'
    wcPath.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()

    ;(el<HTMLButtonElement>('app-settings-apply')).click()
    await flushPromises()

    expect(saveAppSettings).toHaveBeenCalledTimes(1)
    const payload = vi.mocked(saveAppSettings).mock.calls[0][0] as Record<string, unknown>
    expect(payload.enable_workflows).toBe(true)
    expect(payload.enable_wildcards).toBe(true)
    expect(payload.workflow_path).toBe('/tmp/sandbox/workflows')
    expect(payload.wildcard_path).toBe('/tmp/sandbox/wildcards')
  })

  it('hydrates existing enabled Other module setting and path values from store', async () => {
    await mountLibrary({ enable_other_models: true, wildcard_path: '/existing/wildcards' })
    expect(el('settings-field-enable_other_models').getAttribute('aria-checked')).toBe('true')
    expect(el<HTMLInputElement>('settings-field-wildcard_path').value).toBe('/existing/wildcards')
  })
})
