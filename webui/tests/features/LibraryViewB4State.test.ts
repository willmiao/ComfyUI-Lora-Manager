import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import AppHeader from '@/app/AppHeader.vue'
import { serializeLicenseMap } from '@/features/library/filterState'
import { EMPTY_WILDCARD_MARKER } from '@/features/library/filterState'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchLoraDetails: vi.fn(),
  fetchExampleImageFiles: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  fetchLoraRoots: vi.fn(),
  fetchPriorityTags: vi.fn(),
  fetchBaseModels: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  fetchExcludedLoras: vi.fn(),
  saveAppSettings: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const ALPHA: LoraModel = {
  model_name: 'Alpha', file_name: 'alpha', file_path: '/m/alpha.safetensors', folder: '',
  file_size: 1024, sha256: 'a'.repeat(64), preview_nsfw_level: 1,
} as LoraModel

let wrapper: VueWrapper | null = null
let headerWrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router
let roInstances: Array<{ cb: ResizeObserverCallback; trigger: (w: number) => void }> = []

async function mountLibrary(initialUrl = '/loras') {
  pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  Object.assign(ui.settings, { blur_mature_content: false, group_by_model: false })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'library', path: '/loras', component: LibraryView },
      { name: 'library-checkpoints', path: '/checkpoints', component: LibraryView },
    ],
  })
  await router.push(initialUrl)
  await router.isReady()
  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
      stubs: {
        FilterInspector: { template: '<aside data-testid="filter-inspector-stub">Filters</aside>' },
        DuplicatesWorkspace: { template: '<div data-testid="duplicates-stub" />' },
        ModelDetailSheet: true,
      },
    },
  })
  await settle(25)
  return wrapper
}

async function mountHeaderAlongside() {
  headerWrapper = mount(AppHeader, {
    attachTo: document.body,
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await settle(15)
  return headerWrapper
}

function q(testId: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLoras.mockResolvedValue({ items: [ALPHA], total: 1, page: 1, page_size: 60, total_pages: 1 })
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: {} })
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 1, folders: {} } })
  api.fetchCollectionOverview.mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockResolvedValue([])
  api.fetchLoraRoots.mockResolvedValue({ roots: ['/m'] })
  api.fetchPriorityTags.mockResolvedValue([])
  api.fetchBaseModels.mockResolvedValue([])
  api.pushLoraActiveFilters.mockResolvedValue(undefined)
  api.fetchExcludedLoras.mockResolvedValue({ items: [ALPHA], total: 1, total_pages: 1, page: 1 })
  api.saveAppSettings.mockResolvedValue({ success: true })

  roInstances = []
  class MockRO {
    private cb: ResizeObserverCallback
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb
      roInstances.push({
        cb,
        trigger: (w: number) => cb([{ contentRect: { width: w } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver),
      })
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', MockRO)
})

afterEach(() => {
  wrapper?.unmount()
  headerWrapper?.unmount()
  headerWrapper = null
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Batch 4 LibraryView filter/Excluded/Duplicates state', () => {
  it('isolates Excluded search from library URL q and never exits Excluded on input Escape', async () => {
    await mountLibrary('/loras?q=alpha')
    ;(document.querySelector('button[aria-label="More actions"]') as HTMLElement).click()
    await settle(10)
    q('global-menu-global-excluded').click()
    await settle(20)

    expect(document.querySelector('[data-testid="excluded-view"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="excluded-banner"]')).toBeNull()
    expect(document.querySelector('[data-testid="excluded-controls"]')).toBeNull()
    expect(document.querySelector('[data-testid="excluded-refresh"]')).toBeNull()
    await mountHeaderAlongside()

    const input = q('excluded-search-input') as HTMLInputElement
    input.value = 'melkor'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(320)
    expect(router.currentRoute.value.query.q).toBe('alpha')
    expect(api.fetchExcludedLoras.mock.calls.at(-1)).toEqual([1, 100, 'melkor', 'name:asc'])

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle(10)
    expect(document.querySelector('[data-testid="excluded-view"]')).not.toBeNull()

    q('excluded-back').click()
    await settle(10)
    expect(document.querySelector('[data-testid="excluded-view"]')).toBeNull()
    expect(router.currentRoute.value.query.q).toBe('alpha')
  })

  it('renders clean chip labels for __no_tags__ and genServices and Clear filters only clears facets', async () => {
    const licParams = serializeLicenseMap({ genServices: 'include' })
      .map((v) => `lic=${encodeURIComponent(v)}`)
      .join('&')
    await mountLibrary(`/loras?q=keepme&tag_exclude=__no_tags__&tag_include=style&${licParams}`)
    const text = document.body.textContent || ''
    expect(text).toContain('− No tags')
    expect(text).not.toContain('__no_tags__')
    expect(text).toContain('License: Generation Services')
    expect(text).not.toContain('gen services')

    q('active-filter-clear-all').click()
    await settle(20)
    expect(router.currentRoute.value.query.q).toBe('keepme')
    expect(router.currentRoute.value.query.tag_include).toBeUndefined()
    expect(router.currentRoute.value.query.tag_exclude).toBeUndefined()
    expect(router.currentRoute.value.query.lic).toBeUndefined()
  })

  it('short-circuits EMPTY_WILDCARD_RESULT locally with 0 results and friendly chip', async () => {
    await mountLibrary(`/loras?base_model=${encodeURIComponent(EMPTY_WILDCARD_MARKER)}`)
    await settle(30)
    for (const call of api.fetchLoras.mock.calls) {
      const bases = (call[0] as { base_model?: string[] })?.base_model || []
      expect(bases).not.toContain(EMPTY_WILDCARD_MARKER)
    }
    expect(q('library-empty')).toBeTruthy()
    expect(document.querySelectorAll('[data-testid="model-card"]')).toHaveLength(0)
    expect(q('active-filter-chip').textContent).toContain('No preset matches')
    expect(q('active-filter-chip').textContent).not.toContain(EMPTY_WILDCARD_MARKER)
    expect(q('library-empty').textContent).toContain('No matching LoRAs')
    expect(q('library-empty').textContent).not.toContain('No LoRAs here yet')
  })

  it('names the current library and filter state in the checkpoints empty state', async () => {
    api.fetchLoras.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 60, total_pages: 0 })
    await mountLibrary('/checkpoints?base_model=SDXL')
    await settle(30)
    const empty = q('library-empty')
    expect(empty.textContent).toContain('No matching checkpoints')
    expect(empty.textContent).toContain('Clear filters or try another search.')
    expect(empty.textContent).not.toContain('LoRAs')
    expect(empty.textContent).not.toContain('No checkpoints here yet')
    expect(empty.textContent).toContain('Clear filters')
  })

  it('uses replace on Duplicates exit so browser Back cannot bounce back into Duplicates', async () => {
    await mountLibrary('/loras')
    ;(document.querySelector('button[aria-label="More actions"]') as HTMLElement).click()
    await settle(10)
    q('global-menu-global-duplicates').click()
    await settle(20)
    expect(router.currentRoute.value.query.view).toBe('duplicates')

    // Exit via global Escape.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle(20)
    expect(router.currentRoute.value.query.view).toBeUndefined()

    router.back()
    await settle(20)
    expect(router.currentRoute.value.query.view).toBeUndefined()
  })

  it('renders Filter Inspector with backdrop below header in drawer mode when grid container is narrow', async () => {
    await mountLibrary('/loras')
    for (const inst of roInstances) inst.trigger(1400)
    await settle(10)
    useUiStore().filterPanelOpen = true
    await settle(10)
    expect(document.querySelector('[data-testid="filter-inspector-backdrop"]')).toBeNull()

    for (const inst of roInstances) inst.trigger(700)
    await settle(10)
    await settle(10)

    const backdrop = q('filter-inspector-backdrop')
    expect(backdrop.className).toContain('top-[58px]')
    expect(document.querySelector('[data-drawer="true"]')).not.toBeNull()

    backdrop.click()
    await settle(10)
    expect(useUiStore().filterPanelOpen).toBe(false)
  })

  it('swaps grouped sort memory without overwriting normal loras_sort', async () => {
    const { readStorage, writeStorage } = await import('@/runtime/theme')
    writeStorage('loras_sort', 'size:desc')
    writeStorage('loras_sort_grouped', 'name:asc')
    await mountLibrary('/loras?sort=size:desc')
    expect(readStorage('loras_sort')).toBe('size:desc')

    ;(document.querySelector('button[aria-label="More actions"]') as HTMLElement).click()
    await settle(10)
    q('global-menu-global-group-by-model').click()
    await settle(30)
    expect(router.currentRoute.value.query.sort).toBe('name:asc')
    expect(readStorage('loras_sort')).toBe('size:desc')

    ;(document.querySelector('button[aria-label="More actions"]') as HTMLElement).click()
    await settle(10)
    q('global-menu-global-group-by-model').click()
    await settle(30)
    expect(router.currentRoute.value.query.sort).toBe('size:desc')
  })
})
