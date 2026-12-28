import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { defineComponent } from 'vue'
import LibraryView from '@/features/library/LibraryView.vue'
import QuantizationPopover from '@/features/library/components/QuantizationPopover.vue'
import FilterInspector from '@/features/library/components/FilterInspector.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'
import { useSelectionStore } from '@/stores/selection'
import { useToastStore } from '@/stores/toasts'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchModelListPaths: vi.fn(),
  fetchLoraDetails: vi.fn(),
  fetchExampleImageFiles: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  fetchLoraRoots: vi.fn(),
  fetchPriorityTags: vi.fn(),
  fetchBaseModels: vi.fn(),
  fetchLoraTopTags: vi.fn(),
  fetchLoraModelTypes: vi.fn(),
  searchLoraTags: vi.fn(),
  saveAppSettings: vi.fn(),
  saveModelMetadata: vi.fn(),
  addModelTags: vi.fn(),
  moveModelsToFolderBulk: vi.fn(),
  moveModelToFolder: vi.fn(),
  createModelFolder: vi.fn(),
  bulkDeleteModelsByPath: vi.fn(),
  deleteModelByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
  setModelExcluded: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  replacePreview: vi.fn(),
  scanLoras: vi.fn(),
  startExampleImagesDownload: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const ALPHA: LoraModel = {
  model_name: 'Alpha', file_name: 'alpha', file_path: '/m/alpha.safetensors', folder: '',
  file_size: 1024 * 1024, sha256: 'a'.repeat(64), preview_nsfw_level: 1, favorite: false,
  usage_tips: '{"strength":0.8}', civitai: { modelId: 10, name: 'V1' },
} as LoraModel
const BETA: LoraModel = {
  model_name: 'Beta', file_name: 'beta', file_path: '/m/beta.safetensors', folder: '',
  file_size: 2 * 1024 * 1024, sha256: 'b'.repeat(64), preview_nsfw_level: 1, favorite: false,
  civitai: { modelId: 20, name: 'V1' },
} as LoraModel

const FtdStub = defineComponent({
  props: ['open', 'filePaths', 'folderPaths'],
  template: '<div data-testid="ftd-stub" />',
})

let wrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router

async function mountLibrary(initialQuery = '', options: { realFilterInspector?: boolean } = {}) {
  pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  Object.assign(ui.settings, { blur_mature_content: false, example_images_path: '/tmp/examples' })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/loras', component: LibraryView }],
  })
  await router.push(`/loras${initialQuery}`)
  await router.isReady()
  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
      stubs: {
        FilterInspector: options.realFilterInspector
          ? FilterInspector
          : { template: '<aside data-testid="filter-inspector-stub"><button data-testid="stub-chip">chip</button></aside>' },
        DuplicatesWorkspace: { template: '<div data-testid="duplicates-stub">dups</div>' },
        ModelDetailSheet: true,
        FilenameTemplateDialog: FtdStub,
      },
    },
  })
  await settle(25)
  return wrapper
}

function q(testId: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

async function settle(ms = 15): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function clickBulkExamplesMissing(): Promise<void> {
  q('bulk-menu-bulk-examples').click()
  await settle(10)
  q('bulk-menu-bulk-examples-missing').click()
}

function keydown(key: string, init: KeyboardEventInit = {}): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLoras.mockImplementation((params?: { search?: string }) => {
    const items = params?.search ? [BETA] : [ALPHA, BETA]
    return Promise.resolve({ items, total: items.length, page: 1, page_size: 60, total_pages: 1 })
  })
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: {} })
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 2, folders: {} } })
  api.fetchCollectionOverview.mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockResolvedValue([])
  api.fetchLoraRoots.mockResolvedValue({ roots: ['/m'] })
  api.fetchPriorityTags.mockResolvedValue([])
  api.fetchBaseModels.mockResolvedValue([])
  api.fetchLoraTopTags.mockResolvedValue([])
  api.fetchLoraModelTypes.mockResolvedValue([])
  api.searchLoraTags.mockResolvedValue([])
  api.saveAppSettings.mockResolvedValue({ success: true })
  api.saveModelMetadata.mockResolvedValue({ success: true })
  api.addModelTags.mockResolvedValue({ success: true })
  api.moveModelsToFolderBulk.mockResolvedValue({ results: [], success_count: 1, failure_count: 0 })
  api.moveModelToFolder.mockResolvedValue({ success: true })
  api.createModelFolder.mockResolvedValue({ success: true })
  api.bulkDeleteModelsByPath.mockResolvedValue({ success: true, deleted_count: 1, batch_id: 'b1' })
  api.deleteModelByPath.mockResolvedValue({ success: true, batch_id: 'b2' })
  api.undoDeleteBatch.mockResolvedValue({ success: true })
  api.setModelExcluded.mockResolvedValue({ success: true })
  api.pushLoraActiveFilters.mockResolvedValue(undefined)
  api.replacePreview.mockResolvedValue({ success: true })
  api.scanLoras.mockResolvedValue({ status: 'success' })
  api.startExampleImagesDownload.mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('Batch 1 LibraryView guards', () => {
  it('never sends empty hash array for bulk Download missing examples when selected model has no hash', async () => {
    const noHash = { ...ALPHA, sha256: '' }
    api.fetchLoras.mockResolvedValueOnce({ items: [noHash], total: 1, page: 1, page_size: 60, total_pages: 1 })
    await mountLibrary()
    const selection = useSelectionStore()
    keydown('b')
    await settle(5)
    q('bulk-select-all').click()
    await settle(5)
    expect(selection.count).toBe(1)
    q('bulk-actions-trigger').click()
    await settle(5)
    await clickBulkExamplesMissing()
    await settle(20)
    expect(api.startExampleImagesDownload).not.toHaveBeenCalled()
  })

  it('uses cached model hashes for cross-filter hidden selections instead of falling back to empty array', async () => {
    await mountLibrary()
    const selection = useSelectionStore()
    keydown('b')
    await settle(5)
    ;(document.querySelectorAll('[data-testid="model-card"]')[0] as HTMLElement).click()
    await settle(5)
    expect(selection.count).toBe(1)

    // Narrow filter to Beta so Alpha is no longer in visible modelByPath.
    await router.replace({ path: '/loras', query: { q: 'beta' } })
    await settle(40)
    expect(document.body.textContent).toContain('Beta')

    q('bulk-actions-trigger').click()
    await settle(5)
    await clickBulkExamplesMissing()
    await settle(25)
    expect(api.startExampleImagesDownload).toHaveBeenCalledWith(['a'.repeat(64)], false)
  })

  it('global Apply filename template passes explicit all-library empty filePaths array', async () => {
    await mountLibrary()
    // Trigger global menu via grid contextmenu on gap (not on a card)
    const grid = document.querySelector<HTMLElement>('.library-grid') || document.querySelector('main')!
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
    // dispatch directly on grid background using handler target (section itself)
    grid.dispatchEvent(ev)
    await settle(10)
    const item = document.querySelector<HTMLElement>('[data-testid="global-menu-global-apply-template"]') || document.querySelector<HTMLElement>('[data-testid="global-menu-global-apply-template"], [data-testid="global-apply-template"]')
    expect(item).not.toBeNull()
    item!.click()
    await settle(20)
    const dlg = wrapper!.findComponent(FtdStub)
    expect(dlg.exists()).toBe(true)
    expect(dlg.props('filePaths')).toEqual([])
  })

  it('blocks background R / B shortcuts while Filter Inspector is open but still allows Ctrl+A', async () => {
    await mountLibrary()
    const selection = useSelectionStore()
    const ui = useUiStore()
    ui.filterPanelOpen = true
    await settle(10)
    keydown('r')
    keydown('b')
    await settle(15)
    expect(api.scanLoras).not.toHaveBeenCalled()
    expect(selection.bulkMode).toBe(false)
    expect(selection.count).toBe(0)

    keydown('a', { ctrlKey: true })
    await settle(15)
    expect(selection.bulkMode).toBe(true)
    expect(selection.count).toBeGreaterThan(0)
  })

  it('docked filters panel: Escape exits bulk selection before closing the panel', async () => {
    const originalWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1600 })
    try {
      await mountLibrary('', { realFilterInspector: true })
      const selection = useSelectionStore()
      const ui = useUiStore()
      ui.filterPanelOpen = true
      selection.enterBulk()
      selection.selectIds([ALPHA.file_path], false)
      await settle(30)
      expect(document.querySelector('[data-testid="filter-inspector"]')).not.toBeNull()
      expect(document.querySelector('[data-drawer="true"]')).toBeNull()
      expect(document.querySelector('[data-testid="filter-inspector-backdrop"]')).toBeNull()

      keydown('Escape')
      await settle(10)
      expect(selection.bulkMode).toBe(false)
      expect(selection.count).toBe(0)
      expect(ui.filterPanelOpen).toBe(true)

      keydown('Escape')
      await settle(10)
      expect(ui.filterPanelOpen).toBe(false)
    } finally {
      if (originalWidth) Object.defineProperty(window, 'innerWidth', originalWidth)
    }
  })

  it('drawer filters panel: Escape closes the drawer before exiting bulk selection', async () => {
    const originalWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 700 })
    try {
      await mountLibrary('', { realFilterInspector: true })
      const selection = useSelectionStore()
      const ui = useUiStore()
      ui.filterPanelOpen = true
      selection.enterBulk()
      selection.selectIds([ALPHA.file_path], false)
      await settle(30)
      expect(document.querySelector('[data-drawer="true"]')).not.toBeNull()

      keydown('Escape')
      await settle(10)
      expect(ui.filterPanelOpen).toBe(false)
      expect(selection.bulkMode).toBe(true)
      expect(selection.count).toBe(1)

      keydown('Escape')
      await settle(10)
      expect(selection.bulkMode).toBe(false)
      expect(selection.count).toBe(0)
    } finally {
      if (originalWidth) Object.defineProperty(window, 'innerWidth', originalWidth)
    }
  })

  it('Ctrl+A selects all matching filters beyond loaded pages and resolves paths lazily on action', async () => {
    const allPaths = Array.from({ length: 120 }, (_, index) => `/m/model-${index}.safetensors`)
    api.fetchLoras.mockResolvedValue({ items: [ALPHA, BETA], total: 120, page: 1, page_size: 60, total_pages: 2 })
    api.fetchModelListPaths.mockResolvedValue({ paths: allPaths, total: 120 })
    await mountLibrary()
    const selection = useSelectionStore()

    keydown('a', { ctrlKey: true })
    await settle(15)
    expect(selection.allMatching).toBe(true)
    expect(selection.count).toBe(120)
    expect(api.fetchModelListPaths).not.toHaveBeenCalled()
    expect((q('bulk-select-all') as HTMLButtonElement).disabled).toBe(true)

    q('bulk-actions-trigger').click()
    await settle(5)
    q('bulk-menu-bulk-delete').click()
    await settle(20)
    expect(api.fetchModelListPaths).toHaveBeenCalledTimes(1)
    q('model-confirm-accept').click()
    await settle(20)
    expect(api.bulkDeleteModelsByPath).toHaveBeenCalledWith(allPaths)
  })

  it('blocks background shortcuts and handles Escape in Duplicates mode', async () => {
    await mountLibrary('?view=duplicates')
    await settle(30)
    expect(wrapper!.find('[data-testid="duplicates-stub"]').exists()).toBe(true)
    const selection = useSelectionStore()
    keydown('b')
    keydown('a', { ctrlKey: true })
    keydown('r')
    await settle(15)
    expect(api.scanLoras).not.toHaveBeenCalled()
    expect(selection.bulkMode).toBe(false)
    keydown('Escape')
    await settle(15)
    expect(router.currentRoute.value.query.view).toBeUndefined()
  })

  it('keeps Quantization popover open on save failure and closes on success', async () => {
    api.saveModelMetadata.mockRejectedValueOnce(new Error('disk locked'))
    await mountLibrary()
    const card = document.querySelector<HTMLElement>('[data-testid="model-card"]')!
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(10)
    q('card-menu-edit-precision').click()
    await settle(10)
    const pop = wrapper!.findComponent(QuantizationPopover)
    expect(pop.props('open')).toBe(true)
    pop.vm.$emit('save', 'FP8')
    await settle(20)
    expect(wrapper!.findComponent(QuantizationPopover).props('open')).toBe(true)

    wrapper!.findComponent(QuantizationPopover).vm.$emit('save', 'FP8')
    await settle(20)
    expect(wrapper!.findComponent(QuantizationPopover).props('open')).toBe(false)
    expect(useToastStore().items.some((t) => t.message.includes('disk locked'))).toBe(true)
  })
})
