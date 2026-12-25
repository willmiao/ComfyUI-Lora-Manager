import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import WildcardsView from '@/features/wildcards/WildcardsView.vue'
import WildcardActivateDialog from '@/features/wildcards/components/WildcardActivateDialog.vue'
import WildcardDetailDialog from '@/features/wildcards/components/WildcardDetailDialog.vue'
import { ApiError } from '@/api/http'
import * as wildcardApi from '@/api/wildcards'
import type { WildcardResource } from '@/api/wildcards'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import enCatalog from '../../../../locales/en.json'

vi.mock('@/api/wildcards', () => ({
  fetchWildcards: vi.fn(),
  activateWildcard: vi.fn(),
  deactivateWildcard: vi.fn(),
  bulkActivateWildcards: vi.fn(),
  bulkDeactivateWildcards: vi.fn(),
  fetchWildcardEntries: vi.fn(),
  fetchWildcardContent: vi.fn(),
  fetchActiveWildcards: vi.fn(),
  importWildcardFiles: vi.fn(),
  fetchWildcardFolders: vi.fn(),
  fetchWildcardRoots: vi.fn(),
  scanWildcards: vi.fn(),
  openWildcardLocation: vi.fn(),
  deleteWildcard: vi.fn(),
  excludeWildcard: vi.fn(),
  updateWildcardSettings: vi.fn(),
}))

function buildCatalog(): Record<string, unknown> {
  return enCatalog as Record<string, unknown>
}

function makePackA(): WildcardResource {
  return {
    model_name: 'Pack A',
    file_name: 'packA.txt',
    file_path: '/wild/packA.txt',
    folder: 'styles',
    preview_url: '',
    wildcard_format: 'txt',
    entry_count: 3,
    value_count: 10,
    active: false,
    activation_namespace: '',
    activation_aliases: {},
    entries: [
      { key: 'colors', source_path: 'packA.txt', values_count: 3, reference_problem: null, effective_key: 'colors' },
      { key: 'lighting', source_path: 'packA.txt', values_count: 4, reference_problem: null, effective_key: 'lighting' },
      {
        key: 'bad__key',
        source_path: 'packA.txt',
        values_count: 2,
        reference_problem: "contains '__', which closes the token early",
        effective_key: 'bad__key',
      },
    ],
  }
}

function makePackB(): WildcardResource {
  return {
    model_name: 'Pack B',
    file_name: 'packB.yaml',
    file_path: '/wild/packB.yaml',
    folder: 'characters',
    preview_url: '',
    wildcard_format: 'yaml',
    entry_count: 1,
    value_count: 2,
    active: true,
    activation_namespace: 'ns1',
    activation_aliases: {},
    entries: [
      { key: 'hero', source_path: 'packB.yaml', values_count: 2, reference_problem: null, effective_key: 'ns1/hero' },
    ],
  }
}

let wrapper: VueWrapper | null = null

function q<T extends HTMLElement = HTMLElement>(testid: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`Missing element for testid: ${testid}`)
  return el
}

function exists(testid: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testid}"]`))
}

async function click(testid: string): Promise<void> {
  q(testid).click()
  await flushPromises()
}

async function inputText(testid: string, value: string): Promise<void> {
  const el = q<HTMLInputElement>(testid)
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

async function mountView(settings: Record<string, unknown> = { enable_wildcards: true, wildcard_path: '/wild' }) {
  if (wrapper) wrapper.unmount()
  wrapper = null
  document.body.innerHTML = ''
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  ui.setSettings({ language: 'en', ...settings })
  wrapper = mount(WildcardsView, {
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await flushPromises()
  return { wrapper: wrapper, ui }
}

beforeEach(() => {
  setI18nMessagesForTests('en', buildCatalog(), buildCatalog())
  document.body.innerHTML = ''

  vi.mocked(wildcardApi.fetchWildcards).mockReset().mockImplementation(async (params) => ({
    items: [makePackA(), makePackB()],
    total: 2,
    page: params?.page ?? 1,
    page_size: 36,
    total_pages: 1,
  }))
  vi.mocked(wildcardApi.fetchWildcardFolders).mockReset().mockResolvedValue({ folders: ['styles', 'characters'] })
  vi.mocked(wildcardApi.activateWildcard).mockReset()
  vi.mocked(wildcardApi.deactivateWildcard).mockReset().mockImplementation(async (filePath) => ({
    success: true,
    resource: { ...makePackB(), file_path: filePath, active: false },
  }))
  vi.mocked(wildcardApi.bulkActivateWildcards).mockReset().mockResolvedValue({
    success: true,
    action: 'activate',
    total: 2,
    success_count: 2,
    failure_count: 0,
    results: [],
  })
  vi.mocked(wildcardApi.bulkDeactivateWildcards).mockReset().mockResolvedValue({
    success: true,
    action: 'deactivate',
    total: 2,
    success_count: 2,
    failure_count: 0,
    results: [],
  })
  vi.mocked(wildcardApi.fetchWildcardEntries).mockReset().mockImplementation(async (_filePath, key, offset = 0) => {
    const values = key === 'lighting' ? ['soft light', 'rim light'] : ['red', 'blue', 'green']
    return {
      key,
      source_key: key,
      source_path: 'packA.txt',
      values,
      total: values.length,
      offset,
    }
  })
  vi.mocked(wildcardApi.fetchWildcardContent).mockReset().mockResolvedValue({
    source_path: 'packA.txt',
    content: 'red\nblue\ngreen\n',
    size: 15,
  })
  vi.mocked(wildcardApi.fetchActiveWildcards).mockReset().mockResolvedValue({
    success: true,
    resources: [],
    manual: {
      entries: [{ key: 'manual_style', values_count: 4, source_path: 'manual.txt', sample_values: ['ink', 'oil'], reference_problem: null }],
    },
    runtime_conflicts: [],
  })
  vi.mocked(wildcardApi.importWildcardFiles).mockReset().mockResolvedValue({ success: true, resources: [makePackA()] })
  vi.mocked(wildcardApi.scanWildcards).mockReset().mockResolvedValue({ status: 'success' })
  vi.mocked(wildcardApi.openWildcardLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(wildcardApi.deleteWildcard).mockReset().mockResolvedValue({ success: true })
  vi.mocked(wildcardApi.updateWildcardSettings).mockReset().mockResolvedValue({ success: true })

  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('WildcardsView', () => {
  it('shows disabled onboarding card, enables settings, and loads the list', async () => {
    const { ui } = await mountView({ enable_wildcards: false, wildcard_path: '/wild' })
    expect(exists('wildcards-disabled-card')).toBe(true)
    expect(wildcardApi.fetchWildcards).not.toHaveBeenCalled()

    await click('wildcards-enable-btn')
    expect(wildcardApi.updateWildcardSettings).toHaveBeenCalledWith({ enable_wildcards: true })
    expect(ui.settings.enable_wildcards).toBe(true)
    expect(wildcardApi.fetchWildcards).toHaveBeenCalledTimes(1)
    expect(exists('wildcards-grid')).toBe(true)
  })

  it('shows folder configuration card when enabled without path, disables import, and saves path', async () => {
    const { ui } = await mountView({ enable_wildcards: true, wildcard_path: '' })
    expect(exists('wildcards-no-paths-card')).toBe(true)
    const importBtn = q<HTMLButtonElement>('wildcards-import-btn')
    expect(importBtn.disabled).toBe(true)
    expect(importBtn.title).toBeTruthy()

    await inputText('wildcards-path-input', '/mnt/wildcards')
    await click('wildcards-path-save')
    expect(wildcardApi.updateWildcardSettings).toHaveBeenCalledWith({ wildcard_path: '/mnt/wildcards' })
    expect(ui.settings.wildcard_path).toBe('/mnt/wildcards')
    expect(wildcardApi.fetchWildcards).toHaveBeenCalled()
  })

  it('renders cards with key count, active badge and format; switches search mode and page', async () => {
    vi.mocked(wildcardApi.fetchWildcards).mockImplementation(async (params) => ({
      items: [makePackA(), makePackB()],
      total: 72,
      page: params?.page ?? 1,
      page_size: 36,
      total_pages: 2,
    }))
    await mountView()
    const cards = document.body.querySelectorAll('[data-testid="wildcard-card"]')
    expect(cards.length).toBe(2)
    const firstCard = cards[0] as HTMLElement
    const secondCard = cards[1] as HTMLElement
    expect(firstCard.textContent).toContain('3 keys')
    expect(firstCard.textContent).toContain('TXT')
    expect(secondCard.textContent).toContain('Active')
    expect(secondCard.textContent).toContain('YAML')

    await click('wildcards-search-mode-keys')
    expect(wildcardApi.fetchWildcards).toHaveBeenLastCalledWith(expect.objectContaining({ search_wildcard_keys: true }))

    await click('wildcards-page-next')
    expect(wildcardApi.fetchWildcards).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))

    await click('wildcards-page-prev')
    expect(wildcardApi.fetchWildcards).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }))
  })

  it('activates via card button, opens activation dialog on 409 with conflicts, and deactivates', async () => {
    const activeA = { ...makePackA(), active: true }
    vi.mocked(wildcardApi.activateWildcard)
      .mockResolvedValueOnce({ success: true, resource: activeA })
      .mockRejectedValueOnce(
        new ApiError('Activation would replace an existing wildcard key', 409, {
          success: false,
          error: 'Activation would replace an existing wildcard key',
          conflicts: [
            { key: 'colors', owners: [{ resource_id: '/other.txt', source: 'colors' }] },
          ],
        }),
      )
    await mountView()
    const activateButtons = document.body.querySelectorAll<HTMLButtonElement>('[data-testid="wildcard-card-activate"]')
    activateButtons[0]!.click()
    await flushPromises()
    expect(wildcardApi.activateWildcard).toHaveBeenNthCalledWith(1, '/wild/packA.txt')
    expect(document.body.querySelector('[data-testid="wildcard-card-activate"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="wildcard-card-deactivate"]')).not.toBeNull()

    // Trigger conflict on another inactive card rendered fresh
    await mountView()
    document.body.querySelectorAll<HTMLButtonElement>('[data-testid="wildcard-card-activate"]')[0]!.click()
    await flushPromises()
    expect(exists('wildcard-activate-dialog')).toBe(true)
    expect(q('wildcard-activate-error').textContent).toContain('Activation would replace an existing wildcard key')
    expect(document.body.querySelectorAll('[data-testid="wildcard-conflict-item"]').length).toBe(1)
    expect(q('wildcard-activate-conflicts').textContent).toContain('colors')

    await click('wildcard-activate-cancel')
    expect(exists('wildcard-activate-dialog')).toBe(false)

    // Deactivate active card B
    await click('wildcard-card-deactivate')
    expect(wildcardApi.deactivateWildcard).toHaveBeenCalledWith('/wild/packB.yaml')
  })

  it('opens detail dialog, loads values per key, copies reference, disables copy for reference_problem', async () => {
    await mountView()
    document.body.querySelectorAll<HTMLButtonElement>('[data-testid="wildcard-card-details"]')[0]!.click()
    await flushPromises()

    expect(exists('wildcard-detail-dialog')).toBe(true)
    expect(wildcardApi.fetchWildcardEntries).toHaveBeenCalledWith('/wild/packA.txt', 'colors', 0, expect.any(Number))
    expect(document.body.querySelectorAll('[data-testid="detail-value-item"]').length).toBe(3)

    const items = document.body.querySelectorAll<HTMLElement>('[data-testid="detail-key-item"]')
    items[1]!.click()
    await flushPromises()
    expect(wildcardApi.fetchWildcardEntries).toHaveBeenLastCalledWith('/wild/packA.txt', 'lighting', 0, expect.any(Number))
    expect(q('detail-values-list').textContent).toContain('soft light')

    // Select colors again and copy reference
    items[0]!.click()
    await flushPromises()
    expect(q('detail-reference').textContent?.trim()).toBe('__colors__')
    const copyBtn = q<HTMLButtonElement>('detail-copy-ref')
    expect(copyBtn.disabled).toBe(false)
    copyBtn.click()
    await flushPromises()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('__colors__')
    expect(q('detail-copy-ref').getAttribute('data-copied')).toBe('true')

    // Random sample renders a value from loaded list
    await click('detail-random-sample')
    expect(q('detail-random-value').textContent?.length || 0).toBeGreaterThan(0)

    // Unreferenceable key disables copy with reason in title
    document.body.querySelectorAll<HTMLElement>('[data-testid="detail-key-item"]')[2]!.click()
    await flushPromises()
    const disabledCopy = q<HTMLButtonElement>('detail-copy-ref')
    expect(disabledCopy.disabled).toBe(true)
    expect(disabledCopy.title).toContain("contains '__'")
  })

  it('opens manual entries panel from active endpoint', async () => {
    await mountView()
    await click('wildcards-manual-btn')
    expect(exists('wildcard-manual-panel')).toBe(true)
    expect(wildcardApi.fetchActiveWildcards).toHaveBeenCalled()
    expect(q('wildcard-manual-list').textContent).toContain('__manual_style__')
    await click('wildcard-manual-close')
    expect(exists('wildcard-manual-panel')).toBe(false)
  })

  it('imports files via import API and refreshes list', async () => {
    await mountView()
    const beforeCalls = vi.mocked(wildcardApi.fetchWildcards).mock.calls.length
    const input = q<HTMLInputElement>('wildcards-import-input')
    const file = new File(['red,blue'], 'imported.txt', { type: 'text/plain' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()

    expect(wildcardApi.importWildcardFiles).toHaveBeenCalledTimes(1)
    const passed = vi.mocked(wildcardApi.importWildcardFiles).mock.calls[0]![0]
    expect(Array.from(passed as File[]).map((f) => f.name)).toEqual(['imported.txt'])
    expect(vi.mocked(wildcardApi.fetchWildcards).mock.calls.length).toBeGreaterThan(beforeCalls)
  })

  it('supports bulk selection, bulk activate and bulk deactivate', async () => {
    await mountView()
    await click('wildcards-bulk-toggle')
    const checkboxes = document.body.querySelectorAll<HTMLButtonElement>('[data-testid="wildcard-card-select"]')
    checkboxes[0]!.click()
    checkboxes[1]!.click()
    await flushPromises()
    expect(q('wildcards-selected-count').textContent).toContain('2')

    await click('wildcards-bulk-activate')
    expect(wildcardApi.bulkActivateWildcards).toHaveBeenCalledWith(['/wild/packA.txt', '/wild/packB.yaml'])

    const checkboxesAfter = document.body.querySelectorAll<HTMLButtonElement>('[data-testid="wildcard-card-select"]')
    checkboxesAfter[0]!.click()
    await flushPromises()
    await click('wildcards-bulk-deactivate')
    expect(wildcardApi.bulkDeactivateWildcards).toHaveBeenCalledWith(['/wild/packA.txt'])
  })

  it('closes dialogs on Escape without leaking to outer listeners', async () => {
    const outerSpy = vi.fn()
    document.addEventListener('keydown', outerSpy)
    try {
      await mountView()
      document.body.querySelectorAll<HTMLButtonElement>('[data-testid="wildcard-card-details"]')[0]!.click()
      await flushPromises()
      expect(exists('wildcard-detail-dialog')).toBe(true)

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await flushPromises()
      expect(exists('wildcard-detail-dialog')).toBe(false)
      expect(outerSpy).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', outerSpy)
    }
  })
})

describe('WildcardActivateDialog', () => {
  it('previews namespace/alias reference, sends clean payload, and orders Cancel before Confirm', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    wrapper = mount(WildcardActivateDialog, {
      props: { resource: makePackA() },
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await flushPromises()

    await inputText('wildcard-namespace-input', 'fantasy/characters')
    expect(q('wildcard-reference-preview').textContent?.trim()).toBe('__fantasy/characters/colors__')

    const aliasInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="wildcard-alias-input"][data-key="colors"]',
    )!
    aliasInput.value = 'palette'
    aliasInput.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    expect(q('wildcard-reference-preview').textContent?.trim()).toBe('__fantasy/characters/palette__')

    const cancel = q<HTMLButtonElement>('wildcard-activate-cancel')
    const save = q<HTMLButtonElement>('wildcard-activate-save')
    expect((cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true)
    expect(cancel.parentElement?.className || '').not.toContain('flex-row-reverse')

    vi.mocked(wildcardApi.activateWildcard).mockResolvedValueOnce({
      success: true,
      resource: { ...makePackA(), active: true },
    })
    save.click()
    await flushPromises()
    expect(wildcardApi.activateWildcard).toHaveBeenCalledWith('/wild/packA.txt', 'fantasy/characters', { colors: 'palette' })
    expect(wrapper.emitted('activated')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('keeps dialog open and shows conflicts when save fails with 409', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    wrapper = mount(WildcardActivateDialog, {
      props: { resource: makePackA() },
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await flushPromises()

    vi.mocked(wildcardApi.activateWildcard).mockRejectedValueOnce(
      new ApiError('Conflict', 409, {
        success: false,
        error: 'Key conflict with manual',
        conflicts: [{ key: 'colors', owners: [{ resource_id: 'manual', source: 'colors' }] }],
      }),
    )
    q<HTMLButtonElement>('wildcard-activate-save').click()
    await flushPromises()

    expect(exists('wildcard-activate-error')).toBe(true)
    expect(q('wildcard-activate-error').textContent).toContain('Key conflict with manual')
    expect(document.body.querySelectorAll('[data-testid="wildcard-conflict-item"]').length).toBe(1)
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})

describe('WildcardDetailDialog standalone', () => {
  it('supports pagination of entry values via Load more and source tab preview', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const manyValues = Array.from({ length: 100 }, (_, i) => `value-${i}`)
    vi.mocked(wildcardApi.fetchWildcardEntries)
      .mockResolvedValueOnce({
        key: 'colors',
        source_key: 'colors',
        source_path: 'packA.txt',
        values: manyValues,
        total: 150,
        offset: 0,
      })
      .mockResolvedValueOnce({
        key: 'colors',
        source_key: 'colors',
        source_path: 'packA.txt',
        values: Array.from({ length: 50 }, (_, i) => `value-${100 + i}`),
        total: 150,
        offset: 100,
      })

    wrapper = mount(WildcardDetailDialog, {
      props: { resource: makePackA() },
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await flushPromises()
    expect(document.body.querySelectorAll('[data-testid="detail-value-item"]').length).toBe(100)

    await click('detail-load-more')
    expect(document.body.querySelectorAll('[data-testid="detail-value-item"]').length).toBe(150)

    await click('detail-tab-source')
    expect(wildcardApi.fetchWildcardContent).toHaveBeenCalledWith('/wild/packA.txt', 'packA.txt')
    expect(q('detail-source-content').textContent).toContain('red')
  })
})
