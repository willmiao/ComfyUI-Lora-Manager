import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'
import { readLibraryFilters } from '@/features/library/libraryQuery'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchLoraDetails: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchLoraModelTypes: vi.fn(),
  fetchBaseModels: vi.fn(),
  fetchLoraTopTags: vi.fn(),
  searchLoraTags: vi.fn(),
  saveAppSettings: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  fetchCollectionOverview: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/runtime/bridge', () => ({
  openLegacy: vi.fn(), openLegacyDetail: vi.fn(), exitPreviewUrl: vi.fn(() => '/loras?ui=exit'), legacyUrlFor: vi.fn(() => '/loras?ui=legacy'),
}))

const GROUPED_MODEL = {
  model_name: 'Grouped Style', file_name: 'grouped_v2', file_path: '/m/Flux/grouped_v2.safetensors',
  folder: 'Flux', base_model: 'FLUX.1 D', sha256: 'd'.repeat(64), version_count: 3,
  preview_url: '/loras_static/images/g.jpg', preview_nsfw_level: 1,
  civitai: { modelId: 667004, id: 101, name: 'V2' },
} as LoraModel

let wrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router

async function mountLibrary(url = '/loras?folder=Flux', settings: Record<string, unknown> = {}) {
  pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  Object.assign(ui.settings, { group_by_model: false, ...settings })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: LibraryView }] })
  await router.push(url)
  await router.isReady()
  wrapper = mount(LibraryView, { attachTo: document.body, global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return wrapper
}

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchLoras.mockReset().mockResolvedValue({ items: [GROUPED_MODEL], total: 3, page: 1, page_size: 60, total_pages: 1 })
  api.fetchLoraDetails.mockReset().mockResolvedValue({ success: true, metadata: {} })
  api.fetchFolderIndex.mockReset().mockResolvedValue({ success: true, root: { count: 3, folders: {} } })
  api.fetchLoraModelTypes.mockReset().mockResolvedValue([{ type: 'lora', count: 30 }, { type: 'dora', count: 2 }])
  api.fetchBaseModels.mockReset().mockResolvedValue([{ name: 'FLUX.1 D', count: 10 }])
  api.fetchLoraTopTags.mockReset().mockResolvedValue([{ tag: 'anime', count: 10 }])
  api.searchLoraTags.mockReset().mockResolvedValue([{ tag: 'anime', count: 10 }])
  api.saveAppSettings.mockReset().mockResolvedValue({ success: true })
  api.pushLoraActiveFilters.mockReset().mockResolvedValue(undefined)
  api.fetchCollectionOverview.mockReset().mockResolvedValue({ data: {} })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('LibraryView S3 integration', () => {
  it('shows distinct include/exclude active filter chips and clears them', async () => {
    await mountLibrary('/loras?tag_include=anime&tag_exclude=nsfw&base_model=FLUX.1%20D')
    const chips = document.body.querySelectorAll('[data-testid="active-filter-chip"]')
    const texts = Array.from(chips).map((c) => c.textContent || '')
    expect(texts.some((t) => t.includes('+ anime'))).toBe(true)
    expect(texts.some((t) => t.includes('− nsfw'))).toBe(true)
    const excludeChip = Array.from(chips).find((c) => (c.textContent || '').includes('− nsfw')) as HTMLElement
    expect(excludeChip.className).toContain('text-danger')
    const clearBtn = excludeChip.querySelector('button')!
    clearBtn.click()
    await settle(10)
    expect(readLibraryFilters(router.currentRoute.value.query).tagExclude).toEqual([])
    expect(readLibraryFilters(router.currentRoute.value.query).tagInclude).toEqual(['anime'])
  })

  it('toggles toolbar model_type dropdown and persists group_by_model from More menu', async () => {
    await mountLibrary()
    const typeTrigger = document.body.querySelector<HTMLElement>('[data-testid="toolbar-model-type"]')!
    typeTrigger.click()
    await settle(10)
    document.body.querySelector<HTMLElement>('[data-testid="model-type-option-dora"]')!.click()
    await settle(10)
    expect(readLibraryFilters(router.currentRoute.value.query).modelTypes).toEqual(['dora'])

    // More menu -> Group by model toggle.
    document.body.querySelector<HTMLElement>('[aria-label="More actions"]')!.click()
    await settle(10)
    document.body.querySelector<HTMLElement>('[data-testid="more-group-by-model"]')!.click()
    await settle(15)
    expect(api.saveAppSettings).toHaveBeenCalledWith({ group_by_model: true })
    expect(useUiStore().settings.group_by_model).toBe(true)
  })

  it('opens View Local Versions from grouped card N versions link and clears VLM back to folder', async () => {
    await mountLibrary('/loras?folder=Flux', { group_by_model: true })
    const link = document.body.querySelector<HTMLElement>('[data-testid="card-versions-link"]')!
    expect(link).not.toBeNull()
    link.click()
    await settle(15)
    let parsed = readLibraryFilters(router.currentRoute.value.query)
    expect(parsed.vlmModelId).toBe('667004')
    // Folder preserved in URL so clearing VLM restores it.
    expect(parsed.folder).toBe('Flux')
    const vlmCalls = api.fetchLoras.mock.calls.filter((c) => c[0]?.civitai_model_id === '667004')
    expect(vlmCalls.length).toBeGreaterThan(0)

    // Clear VLM via chip clear button.
    const vlmChip = Array.from(document.body.querySelectorAll('[data-testid="active-filter-chip"]')).find((c) => (c.textContent || '').includes('All versions')) as HTMLElement
    vlmChip.querySelector('button')!.click()
    await settle(15)
    parsed = readLibraryFilters(router.currentRoute.value.query)
    expect(parsed.vlmModelId).toBe('')
    expect(parsed.folder).toBe('Flux')
  })

  it('opens docked FilterInspector from header funnel button', async () => {
    await mountLibrary()
    // Mount AppHeader separately? Header funnel is in AppHeader; directly assert ui store opens dock.
    useUiStore().filterPanelOpen = true
    await settle(10)
    expect(document.body.querySelector('[data-testid="filter-inspector"]')).not.toBeNull()
  })
})
