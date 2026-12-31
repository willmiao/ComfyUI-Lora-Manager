import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'
import { readLibraryFilters } from '@/features/library/libraryQuery'
import { writeStorage } from '@/runtime/theme'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchLoraDetails: vi.fn(),
  fetchExampleImageFiles: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  saveModelMetadata: vi.fn(),
  replacePreview: vi.fn(),
  fetchModelMetadataRefresh: vi.fn(),
  openExampleImagesFolder: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  scanLoras: vi.fn(),
}))
const wf = vi.hoisted(() => ({
  fetchWorkflowRegistry: vi.fn(),
  updateLoraCode: vi.fn(),
  addNodeClassExclusion: vi.fn(),
}))
const clipboard = vi.hoisted(() => ({ copyText: vi.fn() }))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/api/workflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workflow')>()),
  ...wf,
}))
vi.mock('@/lib/clipboard', () => clipboard)

const MODEL_A: LoraModel = {
  model_name: 'Friendly Model',
  file_name: 'friendly_model',
  file_path: '/models/loras/Flux.1 D/style/friendly_model.safetensors',
  folder: 'Flux.1 D/style',
  base_model: 'FLUX.1 D',
  sha256: 'a'.repeat(64),
  quantization: 'FP8',
  preview_url: '/loras_static/images/a.jpg',
  preview_nsfw_level: 4,
  usage_tips: '{"strength":0.8}',
  civitai: { modelId: 667004, id: 100, trainedWords: ['elden ring, gold'] },
} as LoraModel

const MODEL_B: LoraModel = {
  ...MODEL_A,
  model_name: 'Second Model',
  file_name: 'second_model',
  file_path: '/models/loras/Flux.1 D/style/second_model.safetensors',
  quantization: '',
  preview_nsfw_level: 1,
  civitai: { modelId: 668, trainedWords: [] },
}

let wrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router

async function mountLibrary(initialUrl = '/loras', settingsPatch: Record<string, unknown> = {}) {
  pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  Object.assign(ui.settings, { blur_mature_content: false, ...settingsPatch })

  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/loras', component: LibraryView }],
  })
  await router.push(initialUrl)
  await router.isReady()

  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 20))
  await flushPromises()
  return wrapper
}

function byTestId<T extends HTMLElement = HTMLElement>(testId: string): T | null {
  return document.body.querySelector<T>(`[data-testid="${testId}"]`)
}

function allByTestId(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog)
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchLoras.mockReset()
  api.fetchLoras.mockResolvedValue({ items: [MODEL_A, MODEL_B], total: 2, page: 1, page_size: 60, total_pages: 1 })
  api.fetchLoraDetails.mockReset()
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: {} })
  api.fetchExampleImageFiles.mockReset()
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchFolderIndex.mockReset()
  api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 2, folders: {} } })
  api.fetchCollectionOverview.mockReset()
  api.fetchCollectionOverview.mockResolvedValue({ data: { total_models: 2, total_size: 1000 } })
  api.saveModelMetadata.mockReset()
  api.saveModelMetadata.mockResolvedValue({ success: true })
  api.replacePreview.mockReset()
  api.replacePreview.mockResolvedValue({ success: true, preview_url: '/loras_static/images/new.webp', preview_nsfw_level: 4 })
  api.fetchModelMetadataRefresh.mockReset()
  api.fetchModelMetadataRefresh.mockResolvedValue({ success: true })
  api.openExampleImagesFolder.mockReset()
  api.openExampleImagesFolder.mockResolvedValue({ success: true, mode: 'system' })
  api.pushLoraActiveFilters.mockReset()
  api.pushLoraActiveFilters.mockResolvedValue(undefined)
  api.scanLoras.mockReset()
  api.scanLoras.mockResolvedValue({ success: true })

  wf.fetchWorkflowRegistry.mockReset()
  wf.fetchWorkflowRegistry.mockResolvedValue({
    '12': { id: 12, title: 'Lora Loader', comfy_class: 'LoraLoader', capabilities: { supports_lora: true } },
  })
  wf.updateLoraCode.mockReset()
  wf.updateLoraCode.mockResolvedValue({ success: true })
  wf.addNodeClassExclusion.mockReset()
  wf.addNodeClassExclusion.mockResolvedValue({ node_classes: ['LoraLoader'], title_patterns: [] })

  clipboard.copyText.mockReset()
  clipboard.copyText.mockResolvedValue(undefined)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('LibraryView S1 integration', () => {
  it('honors ?base_model= deep link and ?rec=0 URL filters in list query and chips', async () => {
    await mountLibrary('/loras?base_model=FLUX.1%20D&rec=0')
    const firstParams = api.fetchLoras.mock.calls[0]![0]
    expect(firstParams.base_model).toEqual(['FLUX.1 D'])
    expect(firstParams.recursive).toBe(false)
    expect(document.body.textContent).toContain('Base: FLUX.1 D')

    // Breadcrumb is pure location hierarchy; non-recursive scope lives in filter chips.
    const nav = byTestId('library-location-bar')!.querySelector('nav')!
    expect(nav.textContent).toContain('LoRA root')
    expect(nav.textContent).not.toContain('All folders')
    expect(nav.textContent).not.toContain('Root files only')

    const scopeChip = document.body.querySelector<HTMLElement>('[data-chip-key="recursive-off"]')!
    expect(scopeChip.textContent).toContain('Root files only')
    expect(byTestId('location-filter-active-dot')).toBeTruthy()

    // Chip Clear filters also clears non-recursive scope.
    byTestId('active-filter-clear-all')!.click()
    await flushPromises()
    expect(readLibraryFilters(router.currentRoute.value.query).recursive).toBe(true)
    expect(document.body.querySelector('[data-chip-key="recursive-off"]')).toBeNull()
  })

  it('keeps nested breadcrumbs as pure path and toggles recursion via removable chip without leaving folder', async () => {
    await mountLibrary('/loras?folder=Anima%2Fanime')
    const nav = byTestId('library-location-bar')!.querySelector('nav')!
    expect(nav.textContent).toContain('LoRA root')
    expect(nav.textContent).toContain('Anima')
    expect(nav.textContent).toContain('anime')
    expect(nav.textContent).not.toContain('All folders')
    expect(document.body.querySelector('[data-chip-key="recursive-off"]')).toBeNull()

    // Remove an unrelated facet chip first to set up faceted state, then navigate with rec=0.
    await router.push('/loras?folder=Anima%2Fanime&rec=0')
    await flushPromises()
    const scopeChip = document.body.querySelector<HTMLElement>('[data-chip-key="recursive-off"]')!
    expect(scopeChip).toBeTruthy()
    expect(scopeChip.textContent).toContain('Direct files only')
    expect(nav.textContent).not.toContain('Direct files only')
    expect(byTestId('location-filter-active-dot')).toBeTruthy()

    scopeChip.querySelector('button')!.click()
    await flushPromises()
    const nextFilters = readLibraryFilters(router.currentRoute.value.query)
    expect(nextFilters.folder).toBe('Anima/anime')
    expect(nextFilters.recursive).toBe(true)
    expect(document.body.querySelector('[data-chip-key="recursive-off"]')).toBeNull()
    expect(byTestId('location-filter-active-dot')).toBeNull()
  })

  it('suppresses non-recursive scope chip and narrowing dot in sidebar List view', async () => {
    writeStorage('loras_displayMode', 'list')
    await mountLibrary('/loras?rec=0')
    expect(api.fetchLoras.mock.calls[0]![0].recursive).toBe(false)
    expect(document.body.querySelector('[data-chip-key="recursive-off"]')).toBeNull()
    expect(byTestId('location-filter-active-dot')).toBeNull()
    expect(byTestId('active-filter-clear-all')).toBeNull()

    const { useSidebarStore } = await import('@/stores/sidebar')
    useSidebarStore().setViewMode('tree')
    await flushPromises()
    expect(document.body.querySelector<HTMLElement>('[data-chip-key="recursive-off"]')?.textContent).toContain('Root files only')
  })

  it('explains the direct-files List scope instead of showing an empty library when subfolders hold items', async () => {
    writeStorage('loras_displayMode', 'list')
    api.fetchLoras.mockImplementation((params: { recursive?: boolean }) =>
      Promise.resolve(
        params.recursive === false
          ? { items: [], total: 0, page: 1, page_size: 60, total_pages: 0 }
          : { items: [MODEL_A, MODEL_B], total: 2, page: 1, page_size: 60, total_pages: 1 },
      ),
    )
    api.fetchFolderIndex.mockResolvedValue({
      success: true,
      root: { count: 5, folders: { SDXL: { count: 5, folders: {} } } },
    })
    await mountLibrary('/loras?rec=0')

    const empty = byTestId('library-empty')!
    expect(empty.textContent).toContain('No LoRAs directly here')
    expect(empty.textContent).toContain('Subfolders contain LoRAs')
    expect(empty.textContent).not.toContain('No LoRAs here yet')
    expect(empty.textContent).not.toContain('Download a model')

    const button = byTestId('library-empty-include-subfolders')!
    expect(button.textContent).toContain('Include subfolders')
    button.click()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 20))
    await flushPromises()

    const { useSidebarStore } = await import('@/stores/sidebar')
    expect(useSidebarStore().viewMode).toBe('tree')
    expect(readLibraryFilters(router.currentRoute.value.query).recursive).toBe(true)
    expect(api.fetchLoras.mock.calls.some((call) => call[0]?.recursive === true)).toBe(true)
  })

  it('merges location, filters and actions into one compact bar without trailing count/size text', async () => {
    api.fetchCollectionOverview.mockResolvedValue({
      success: true,
      data: {
        total_models: 500,
        lora_count: 2,
        checkpoint_count: 490,
        embedding_count: 8,
        total_size: 999 * 1024 * 1024 * 1024,
        lora_size: 512 * 1024 * 1024,
      },
    })
    await mountLibrary('/loras')

    const bar = byTestId('library-location-bar')!
    expect(bar).toBeTruthy()
    expect(bar.querySelector('h1')?.className).toContain('sr-only')
    expect(bar.querySelector('nav[aria-label]')).toBeTruthy()
    expect(bar.querySelector('[data-testid="toolbar-download"]')).toBeTruthy()
    expect(bar.textContent).toContain('Favorites')
    expect(bar.textContent).toContain('Updates')

    expect(byTestId('library-count')).toBeNull()
    expect(byTestId('library-disk-size')).toBeNull()
    expect(bar.textContent).not.toContain('MB')
    expect(bar.textContent).not.toContain('GB')
  })

  it('enables sticky location bar in normal mode, disables it in bulk mode, and embeds the fetch progress bar', async () => {
    let resolveList!: (value: unknown) => void
    api.fetchLoras.mockReturnValueOnce(new Promise((resolve) => { resolveList = resolve }))
    await mountLibrary('/loras')

    const bar = byTestId('library-location-bar')!
    expect(bar.classList.contains('location-bar--sticky')).toBe(true)
    // Cold load shows skeletons only — no full-width progress line flashing on page refresh.
    expect(byTestId('library-fetch-progress')).toBeNull()

    resolveList({ items: [MODEL_A], total: 1, page: 1, page_size: 60, total_pages: 1 })
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 20))
    await flushPromises()

    // Background refetch with loaded models shows the inset progress bar inside the bar.
    let resolveBg!: (value: unknown) => void
    api.fetchLoras.mockReturnValueOnce(new Promise((resolve) => { resolveBg = resolve }))
    void queryClient.invalidateQueries({ queryKey: ['loras', 'list'] })
    await flushPromises()
    const progress = byTestId('library-fetch-progress')!
    expect(progress).toBeTruthy()
    expect(bar.contains(progress)).toBe(true)
    expect(progress.classList.contains('location-progress')).toBe(true)
    expect(progress.classList.contains('inset-x-0')).toBe(false)
    resolveBg({ items: [MODEL_A], total: 1, page: 1, page_size: 60, total_pages: 1 })
    await flushPromises()

    const { useSelectionStore } = await import('@/stores/selection')
    const selection = useSelectionStore()
    selection.bulkMode = true
    await flushPromises()
    expect(byTestId('library-location-bar')!.classList.contains('location-bar--sticky')).toBe(false)
  })

  it('shows a subtle active-filter dot on the sticky bar only when narrowing filters apply', async () => {
    await mountLibrary('/loras?fav=1')
    const dot = byTestId('location-filter-active-dot')!
    expect(dot).toBeTruthy()
    expect(dot.getAttribute('aria-label')).toBeTruthy()

    wrapper?.unmount()
    await mountLibrary('/loras')
    expect(byTestId('location-filter-active-dot')).toBeNull()
  })

  it('copies folder-path syntax with trigger words (D1)', async () => {
    await mountLibrary('/loras', { include_trigger_words: true, lora_syntax_format: 'path' })
    allByTestId('card-copy-syntax')[0]!.click()
    await flushPromises()
    expect(clipboard.copyText).toHaveBeenCalledWith('<lora:Flux.1 D/style/friendly_model:0.8>, elden ring, gold')
  })

  it('sends LoRA to single workflow node on Send click and Replace on Shift+click', async () => {
    await mountLibrary()
    allByTestId('card-send')[0]!.click()
    await flushPromises()
    expect(wf.updateLoraCode).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'append', node_ids: [{ node_id: 12, graph_id: null }] }),
    )
    // updateLoraCode called with (body) only or (body, client) depending mock signature — check body arg:
    expect(wf.updateLoraCode.mock.calls[0]![0].lora_code).toContain('friendly_model')

    wf.updateLoraCode.mockClear()
    allByTestId('card-send')[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    await flushPromises()
    expect(wf.updateLoraCode.mock.calls[0]![0].mode).toBe('replace')
  })

  it('opens NodeSelectorPopover for multiple target nodes and Send to All sends all refs', async () => {
    wf.fetchWorkflowRegistry.mockResolvedValue({
      '12': { id: 12, title: 'Node A', capabilities: { supports_lora: true } },
      '20': { id: 20, title: 'Node B', graph_id: 'sub1', capabilities: { supports_lora: true } },
    })
    await mountLibrary()
    allByTestId('card-send')[0]!.click()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(byTestId('node-selector')).not.toBeNull()
    expect(wf.updateLoraCode).not.toHaveBeenCalled()

    byTestId('node-selector-send-all')!.click()
    await flushPromises()
    expect(wf.updateLoraCode).toHaveBeenCalledTimes(1)
    expect(wf.updateLoraCode.mock.calls[0]![0].node_ids).toEqual([
      { node_id: 12, graph_id: null },
      { node_id: 20, graph_id: 'sub1' },
    ])
  })

  it('keeps current preview NSFW level on replace-preview upload (D8)', async () => {
    await mountLibrary()
    // Open card context menu on first card and choose Replace preview.
    document.body.querySelector('[data-testid="model-card"]')!.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }),
    )
    await flushPromises()
    byTestId('card-menu-replace-preview')!.click()
    await flushPromises()

    const input = byTestId<HTMLInputElement>('card-preview-file-input') as HTMLInputElement
    const file = new File(['png-bytes'], 'cover.png', { type: 'image/png' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()

    expect(api.replacePreview).toHaveBeenCalledTimes(1)
    const args = api.replacePreview.mock.calls[0]!
    expect(args[0]).toBe(MODEL_A.file_path)
    expect(args[2]).toBe(4)
    expect(args[5]).toEqual({ type: 'upload' })
  })

  it('sets model-level content rating from menu rating popover', async () => {
    await mountLibrary()
    document.body.querySelector('[data-testid="model-card"]')!.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }),
    )
    await flushPromises()
    byTestId('card-menu-set-rating')!.click()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 10))
    const option = document.body.querySelector<HTMLButtonElement>('[data-testid="model-rating-option"][data-level="16"]')!
    expect(option).not.toBeNull()
    option.click()
    await flushPromises()
    expect(api.saveModelMetadata).toHaveBeenCalledWith(MODEL_A.file_path, { preview_nsfw_level: 16 })
  })

  it('resets quantization to Auto from card quant badge popover', async () => {
    await mountLibrary()
    byTestId('card-quant-badge')!.click()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 10))
    byTestId('quant-reset-auto')!.click()
    await flushPromises()
    expect(api.saveModelMetadata).toHaveBeenCalledWith(MODEL_A.file_path, { quantization: null })
  })
})
