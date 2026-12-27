import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SupportDialog from '@/components/support/SupportDialog.vue'
import ExtensionDialog from '@/components/support/ExtensionDialog.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'
import zhCNCatalog from '../../../locales/zh-CN.json'
import zhTWCatalog from '../../../locales/zh-TW.json'
import deCatalog from '../../../locales/de.json'
import { fetchSupporters } from '@/api/support'
import { probeExtension } from '@/lib/extensionProbe'
import {
  buildChromeStoreUrl,
  extensionStatusFromProbe,
  type ExtensionProbeResult,
} from '@/lib/extensionProbe'
import { useUiStore } from '@/stores/ui'

vi.mock('@/api/support', () => ({
  fetchSupporters: vi.fn(),
}))

vi.mock('@/lib/extensionProbe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/extensionProbe')>()
  return {
    ...mod,
    probeExtension: vi.fn(),
  }
})

const catalog = enCatalog as Record<string, unknown>
const mockedFetch = fetchSupporters as unknown as {
  mockReset: () => void
  mockResolvedValue: (value: Awaited<ReturnType<typeof fetchSupporters>>) => void
}
const mockedProbe = probeExtension as unknown as {
  mockReset: () => void
  mockResolvedValue: (value: ExtensionProbeResult | null) => void
}

let wrapper: VueWrapper | null = null

beforeEach(() => {
  document.body.innerHTML = ''
  setI18nMessagesForTests('en', catalog, catalog)
  mockedFetch.mockReset()
  mockedProbe.mockReset()
  mockedFetch.mockResolvedValue({
    specialThanks: ['dispenser', 'EbonEagle'],
    allSupporters: ['2018cfh', 'Charles Blakemore', 'DanielMagPizzaFan', 'Rob Williams'],
    totalCount: 6,
  })
  mockedProbe.mockResolvedValue(null)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.useRealTimers()
})

async function mountWithPinia(comp: unknown, props: Record<string, unknown>) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  wrapper = mount(comp as never, {
    props: props as never,
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await flushPromises()
  return { wrapper: wrapper!, ui }
}

describe('extensionProbe protocol & pure helpers', () => {
  it('resolves probe result from JSON-string CustomEvent detail and cleans up listener', async () => {
    const realMod = await vi.importActual<typeof import('@/lib/extensionProbe')>('@/lib/extensionProbe')
    const p = realMod.probeExtension(500)
    document.dispatchEvent(
      new CustomEvent('lm:reimportProbeResult', {
        detail: JSON.stringify({ supported: true, licenseValid: true, extensionVersion: '1.4.2' }),
      }),
    )
    const res = await p
    expect(res).toEqual({ supported: true, licenseValid: true, extensionVersion: '1.4.2', reason: undefined })
  })

  it('resolves null on timeout when extension does not respond', async () => {
    const realMod = await vi.importActual<typeof import('@/lib/extensionProbe')>('@/lib/extensionProbe')
    vi.useFakeTimers()
    const p = realMod.probeExtension(500)
    vi.advanceTimersByTime(510)
    expect(await p).toBeNull()
  })

  it('maps probe results to the 4 resolved states', () => {
    expect(extensionStatusFromProbe(null)).toBe('notDetected')
    expect(extensionStatusFromProbe({ supported: true, licenseValid: true })).toBe('connected')
    expect(extensionStatusFromProbe({ supported: true, licenseValid: false })).toBe('licenseInactive')
    expect(extensionStatusFromProbe({ supported: false, licenseValid: false })).toBe('updateRequired')
  })

  it('builds Chrome store URL with utm params and sanitized source utm_content', () => {
    const u = new URL(buildChromeStoreUrl('settings about!'))
    expect(u.searchParams.get('utm_source')).toBe('lora_manager')
    expect(u.searchParams.get('utm_medium')).toBe('web_ui')
    expect(u.searchParams.get('utm_campaign')).toBe('lm_civitai_extension')
    expect(u.searchParams.get('utm_content')).toBe('settings_about_')
  })
})

describe('SupportDialog', () => {
  it('renders Ko-fi subscription+tip subtitle, Patreon, WeChat disclosure; no Afdian in en', async () => {
    const { wrapper: w } = await mountWithPinia(SupportDialog, { open: true })
    expect(document.querySelector('[data-testid="support-channel-kofi"]')?.textContent).toContain('Monthly subscription or one-time tip')
    expect(document.querySelector('[data-testid="support-channel-patreon"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="support-channel-afdian"]')).toBeNull()
    expect(document.querySelector('[data-testid="support-note"]')?.textContent).toBe('Made with care. Supported by you.')
    expect(document.querySelector('[data-testid="support-note"]')?.classList.contains('support-note--italic')).toBe(true)
    expect(document.querySelector('[data-testid="support-note"]')?.classList.contains('lm-t-note-italic')).toBe(true)
    expect(document.querySelector('[data-testid="support-panel-support"]')?.firstElementChild?.getAttribute('data-testid')).toBe('support-note')
    expect(document.body.textContent).not.toContain('License keys go to active supporters')

    const qrImgBefore = document.querySelector('[data-testid="support-wechat-qr"]')
    expect(qrImgBefore).toBeNull()
    ;(document.querySelector('[data-testid="support-wechat-toggle"]') as HTMLButtonElement).click()
    await w.vm.$nextTick()
    const qrImg = document.querySelector('[data-testid="support-wechat-qr"]') as HTMLImageElement
    expect(qrImg).not.toBeNull()
    expect(qrImg.getAttribute('src')).toContain('wechat-qr-code.png')
  })

  it('renders Afdian row only when locale is zh-CN', async () => {
    setI18nMessagesForTests('zh-CN', zhCNCatalog as Record<string, unknown>, catalog)
    const { wrapper: w } = await mountWithPinia(SupportDialog, { open: true })
    expect(document.querySelector('[data-testid="support-channel-afdian"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="support-note"]')?.textContent).toBe('用心打磨，因你而在。')
    expect(document.querySelector('[data-testid="support-note"]')?.classList.contains('support-note--cjk')).toBe(true)
    expect(document.querySelector('[data-testid="support-note"]')?.classList.contains('lm-t-note')).toBe(true)
    const href = document.querySelector('[data-testid="support-channel-afdian"]')?.getAttribute('href')
    expect(href).toBe('https://afdian.com/a/pixelpawsai')
    expect(document.querySelector('[data-testid="support-dialog"]')).not.toBeNull()
    void w
  })

  it('uses the upright CJK note for zh-TW and no Afdian row', async () => {
    setI18nMessagesForTests('zh-TW', zhTWCatalog as Record<string, unknown>, catalog)
    await mountWithPinia(SupportDialog, { open: true })
    const note = document.querySelector('[data-testid="support-note"]')
    expect(note?.textContent).toBe('用心打磨，因您而在。')
    expect(note?.classList.contains('support-note--cjk')).toBe(true)
    expect(note?.classList.contains('lm-t-note')).toBe(true)
    expect(note?.classList.contains('support-note--italic')).toBe(false)
    expect(document.querySelector('[data-testid="support-channel-afdian"]')).toBeNull()
  })

  it('keeps the plain sans note for other locales', async () => {
    setI18nMessagesForTests('de', deCatalog as Record<string, unknown>, catalog)
    await mountWithPinia(SupportDialog, { open: true })
    const note = document.querySelector('[data-testid="support-note"]')
    expect(note?.textContent).toBe('Mit Sorgfalt gemacht. Von Ihnen unterstützt.')
    expect(note?.classList.contains('lm-t-note')).toBe(true)
    expect(note?.classList.contains('lm-t-note-italic')).toBe(false)
    expect(note?.classList.contains('support-note--italic')).toBe(false)
    expect(note?.classList.contains('support-note--cjk')).toBe(false)
  })

  it('switches tabs and filters supporters by query', async () => {
    const { wrapper: w } = await mountWithPinia(SupportDialog, { open: true })
    ;(document.querySelector('[data-testid="support-tab-community"]') as HTMLButtonElement).click()
    await w.vm.$nextTick()
    expect(document.querySelector('[data-testid="support-link-github"]')?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(document.querySelector('[data-testid="support-link-discord"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="support-civitai-icon"]')).not.toBeNull()

    ;(document.querySelector('[data-testid="support-tab-supporters"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(document.querySelectorAll('[data-testid="support-name-row"]').length).toBe(4)
    expect(document.querySelector('[data-testid="support-dialog"]')?.textContent).toContain('6')

    const input = document.querySelector('[data-testid="support-search-input"]') as HTMLInputElement
    input.value = 'daniel'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await w.vm.$nextTick()
    const rows = Array.from(document.querySelectorAll('[data-testid="support-name-row"]')).map((n) => n.textContent)
    expect(rows).toEqual(['DanielMagPizzaFan'])

    input.value = 'no-such-person-xyz'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await w.vm.$nextTick()
    expect(document.querySelector('[data-testid="support-no-matches"]')).not.toBeNull()
  })

  it('Learn more & install replaces Support with ExtensionDialog and returns on close', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const ui = useUiStore()
    ui.openSupport()
    wrapper = mount({
      components: { SupportDialog, ExtensionDialog },
      template: '<SupportDialog :open="ui.supportDialogOpen" @close="ui.closeSupport()" /><ExtensionDialog :open="ui.extensionDialogOpen" @close="ui.closeExtension()" />',
      setup() {
        return { ui }
      },
    }, { attachTo: document.body, global: { plugins: [pinia] } })
    await flushPromises()

    expect(document.querySelector('[data-testid="support-dialog"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="extension-dialog"]')).toBeNull()

    ;(document.querySelector('[data-testid="support-learn-more"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(document.querySelectorAll('[role="dialog"]').length).toBe(1)
    expect(document.querySelector('[data-testid="extension-dialog"]')).not.toBeNull()

    ui.closeExtension()
    await flushPromises()
    expect(document.querySelectorAll('[role="dialog"]').length).toBe(1)
    expect(document.querySelector('[data-testid="support-dialog"]')).not.toBeNull()
  })
})

describe('Support <-> Extension store transitions', () => {
  it('openExtension closes Support and remembers return; closeExtension restores Support; Settings path does not', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const ui = useUiStore()

    ui.openSupport()
    expect(ui.supportDialogOpen).toBe(true)
    ui.openExtension('support')
    expect(ui.supportDialogOpen).toBe(false)
    expect(ui.extensionDialogOpen).toBe(true)
    expect(ui.extensionDialogSource).toBe('support')
    ui.closeExtension()
    expect(ui.extensionDialogOpen).toBe(false)
    expect(ui.supportDialogOpen).toBe(true)

    ui.closeSupport()
    ui.openExtension('settings_about')
    ui.closeExtension()
    expect(ui.extensionDialogOpen).toBe(false)
    expect(ui.supportDialogOpen).toBe(false)
  })
})

describe('ExtensionDialog status states', () => {
  it('Not detected (Chrome UA default): Chrome primary, guide secondary, Firefox alt link', async () => {
    mockedProbe.mockResolvedValue(null)
    const { wrapper: w } = await mountWithPinia(ExtensionDialog, { open: true })
    const root = document.querySelector('[data-testid="extension-dialog"]')!
    expect(root.getAttribute('data-ext-status')).toBe('notDetected')
    const chromeBtn = document.querySelector('[data-testid="extension-chrome-primary"]') as HTMLAnchorElement
    expect(chromeBtn.textContent).toBe('Install for Chrome')
    expect(new URL(chromeBtn.href).searchParams.get('utm_content')).toBe('support')
    expect(document.querySelector('[data-testid="extension-firefox-primary"]')).toBeNull()
    expect(document.querySelector('[data-testid="extension-guide-secondary"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="extension-supporter-primary"]')).toBeNull()
    expect(document.querySelector('[data-testid="extension-dialog"]')).not.toBeNull()
    void w
  })

  it('Connected: hides install buttons and shows single guide primary', async () => {
    mockedProbe.mockResolvedValue({ supported: true, licenseValid: true, extensionVersion: '1.4.2' } satisfies ExtensionProbeResult)
    await mountWithPinia(ExtensionDialog, { open: true })
    expect(document.querySelector('[data-testid="extension-dialog"]')?.getAttribute('data-ext-status')).toBe('connected')
    expect(document.querySelector('[data-testid="extension-status-badge"]')?.textContent).toBe('Connected · v1.4.2')
    expect(document.querySelector('[data-testid="extension-chrome-primary"]')).toBeNull()
    expect(document.querySelector('[data-testid="extension-firefox-primary"]')).toBeNull()
    expect(document.querySelector('[data-testid="extension-guide-primary"]')).not.toBeNull()
  })

  it('License inactive: View supporter options -> Ko-fi in en, Afdian in zh-CN', async () => {
    mockedProbe.mockResolvedValue({ supported: true, licenseValid: false })
    await mountWithPinia(ExtensionDialog, { open: true })
    const sup = document.querySelector('[data-testid="extension-supporter-primary"]') as HTMLAnchorElement
    expect(sup.textContent).toContain('View supporter options')
    expect(sup.getAttribute('href')).toBe('https://ko-fi.com/pixelpawsai')

    wrapper?.unmount()
    document.body.innerHTML = ''
    mockedProbe.mockResolvedValue({ supported: true, licenseValid: false })
    setI18nMessagesForTests('zh-CN', catalog, catalog)
    await mountWithPinia(ExtensionDialog, { open: true })
    const supZh = document.querySelector('[data-testid="extension-supporter-primary"]') as HTMLAnchorElement
    expect(supZh.getAttribute('href')).toBe('https://afdian.com/a/pixelpawsai')
  })

  it('Update required: install buttons shown', async () => {
    mockedProbe.mockResolvedValue({ supported: false, licenseValid: false })
    await mountWithPinia(ExtensionDialog, { open: true })
    expect(document.querySelector('[data-testid="extension-dialog"]')?.getAttribute('data-ext-status')).toBe('updateRequired')
    expect(document.querySelector('[data-testid="extension-chrome-primary"]')).not.toBeNull()
  })
})
