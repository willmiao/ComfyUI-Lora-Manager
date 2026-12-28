import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'
import { useSelectionStore } from '@/stores/selection'
import type { RecipeSummary } from '@/features/recipes/recipeTypes'

const httpMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}))

const loraMocks = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchLoraDetails: vi.fn(),
  fetchExampleImageFiles: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  fetchLoraRoots: vi.fn(),
  fetchPriorityTags: vi.fn(),
  fetchBaseModels: vi.fn(),
  saveModelMetadata: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  scanLoras: vi.fn(),
}))

const recipeApiMocks = vi.hoisted(() => ({
  startRematchAllRecipes: vi.fn().mockResolvedValue(undefined),
  cancelRematchAllRecipes: vi.fn().mockResolvedValue(undefined),
  fetchRematchProgress: vi.fn().mockResolvedValue({ is_running: false }),
  rematchRecipesBulk: vi.fn(),
  restoreRematchMatch: vi.fn().mockResolvedValue(undefined),
}))

const dlMocks = vi.hoisted(() => ({
  runBatchDownloadJobs: vi.fn(),
}))

vi.mock('@/api/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/http')>()),
  http: httpMocks,
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...loraMocks,
}))

vi.mock('@/features/recipes/recipeApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/recipes/recipeApi')>()),
  ...recipeApiMocks,
}))

vi.mock('@/features/download/useDownloadController', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/download/useDownloadController')>()),
  runBatchDownloadJobs: (...args: unknown[]) => dlMocks.runBatchDownloadJobs(...args),
}))

vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const RECIPES: RecipeSummary[] = [
  {
    id: 'r1',
    title: 'Recipe One',
    file_url: '',
    folder: '',
    base_model: 'Flux.1',
    tags: ['existing'],
    favorite: false,
    loras: [
      { name: 'SharedA', modelVersionId: 101, inLibrary: false, strength: 1 },
      { name: 'OnlyInR1', modelVersionId: 202, inLibrary: false, strength: 1 },
    ],
  } as unknown as RecipeSummary,
  {
    id: 'r2',
    title: 'Recipe Two',
    file_url: '',
    folder: '',
    base_model: 'Flux.1',
    tags: [],
    favorite: true,
    loras: [
      { name: 'SharedA dup', modelVersionId: 101, inLibrary: false, strength: 1 },
      { name: 'InLibrary', modelVersionId: 303, inLibrary: true, strength: 1 },
    ],
  } as unknown as RecipeSummary,
]

let wrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router

async function settle(ms = 25): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function mountRecipes(): Promise<VueWrapper> {
  pinia = createPinia()
  setActivePinia(pinia)
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/recipes', component: LibraryView, meta: { apiPrefix: 'recipes', pageType: 'recipes' } }],
  })
  await router.push('/recipes')
  await router.isReady()
  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
      stubs: { FilterInspector: true, DuplicatesWorkspace: true, RecipeDetailSheet: true, ModelDetailSheet: true },
    },
  })
  await settle(50)
  return wrapper
}

function rightClick(el: Element): void {
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 240, clientY: 220, button: 2 }))
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T | null {
  return document.body.querySelector<T>(`[data-testid="${testId}"]`)
}

beforeEach(() => {
  setI18nMessagesForTests('en', enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''

  for (const fn of Object.values(httpMocks)) fn.mockReset()
  for (const fn of Object.values(loraMocks)) fn.mockReset()
  recipeApiMocks.rematchRecipesBulk.mockReset().mockResolvedValue({
    success: true,
    total: 2,
    matched_recipes: 1,
    matched_entries: 4,
    unresolved_recipes: 1,
    unresolved_entries: 2,
    skipped: 0,
    errors: 0,
    l4_matches: [{ recipe_id: 'r1', type: 'lora', entry: 'LoraOld', file_name: 'lora_new.safetensors', lora_index: 0 }],
  })
  recipeApiMocks.restoreRematchMatch.mockClear().mockResolvedValue(undefined)
  dlMocks.runBatchDownloadJobs.mockReset().mockResolvedValue({
    succeeded: 2,
    failed: 0,
    skipped: 0,
    cancelled: 0,
    results: [
      { key: 'recipe-missing-101', ok: true },
      { key: 'recipe-missing-202', ok: true },
    ],
  })

  loraMocks.fetchLoras.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 60, total_pages: 1 })
  loraMocks.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 0, folders: {} } })
  loraMocks.fetchLoraRoots.mockResolvedValue({ roots: [] })
  loraMocks.fetchUnifiedFolderNodes.mockResolvedValue([])
  loraMocks.fetchPriorityTags.mockResolvedValue([])
  loraMocks.fetchBaseModels.mockResolvedValue([])
  loraMocks.fetchCollectionOverview.mockResolvedValue({})

  httpMocks.get.mockImplementation(async (url: string) => {
    if (url === '/api/lm/recipes') return { items: RECIPES, total: 2, page: 1, page_size: 60, total_pages: 1 }
    if (url === '/api/lm/recipes/folder-tree') return { success: true, tree: {}, folder_counts: {} }
    if (url === '/api/lm/recipes/roots') return { success: true, roots: ['/tmp/recipes'] }
    if (url === '/api/lm/recipes/base-models') return { base_models: [{ name: 'Flux.1', value: 'Flux.1', count: 2 }] }
    if (url.includes('/top-tags') || url.includes('/search-tags')) return { tags: [] }
    if (url === '/api/lm/recipe/r1') return RECIPES[0]
    return { success: true }
  })
  httpMocks.put.mockResolvedValue({ success: true })
  httpMocks.post.mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('LibraryView recipe bulk context menu parity', () => {
  it('opens bulk menu on right-clicking selected card in bulk mode with classic recipe items', async () => {
    await mountRecipes()
    const sel = useSelectionStore()
    sel.enterBulk()
    sel.selectIds(['r1'], false)
    await settle()

    const card = document.body.querySelector('[data-file-path="r1"]')!
    expect(card).not.toBeNull()
    rightClick(card)
    await settle(10)

    expect(q('bulk-context-menu')).not.toBeNull()
    expect(q('recipe-context-menu')).toBeNull()
    for (const id of [
      'bulk-menu-bulk-rematch',
      'bulk-menu-bulk-reimport',
      'bulk-menu-bulk-tags',
      'bulk-menu-bulk-base-model',
      'bulk-menu-bulk-favorite',
      'bulk-menu-bulk-rating',
      'bulk-menu-bulk-download-missing-loras',
      'bulk-menu-bulk-move',
      'bulk-menu-bulk-delete',
    ]) {
      expect(q(id), `expected ${id}`).not.toBeNull()
    }
    expect(q('bulk-menu-bulk-refresh')).toBeNull()
    expect(q('bulk-menu-bulk-send')).toBeNull()

    // Right-click on an UNSELECTED card in bulk mode must not open single or bulk menu.
    const otherCard = document.body.querySelector('[data-file-path="r2"]')!
    rightClick(otherCard)
    await settle(10)
    expect(q('bulk-context-menu')).toBeNull()
    expect(q('recipe-context-menu')).toBeNull()
  })

  it('runs bulk rematch with relaxed option and renders summary with undo', async () => {
    await mountRecipes()
    const sel = useSelectionStore()
    sel.enterBulk()
    sel.selectIds(['r1', 'r2'], false)
    await settle()

    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)
    q('bulk-menu-bulk-rematch')!.click()
    await settle(10)

    expect(q('recipe-rematch-options-dialog')).not.toBeNull()
    const checkbox = q<HTMLInputElement>('recipe-rematch-relaxed')!
    checkbox.checked = true
    checkbox.dispatchEvent(new Event('change'))
    await settle(5)
    q('recipe-rematch-options-accept')!.click()
    await settle(20)

    expect(recipeApiMocks.rematchRecipesBulk).toHaveBeenCalledWith(['r1', 'r2'], true)
    expect(q('recipe-rematch-summary-dialog')).not.toBeNull()
    expect(q('recipe-rematch-stat-matched')?.textContent).toBe('4')

    q('recipe-rematch-undo-0')!.click()
    await settle(10)
    expect(recipeApiMocks.restoreRematchMatch).toHaveBeenCalledTimes(1)
  })

  it('opens bulk download missing confirmation and starts deduplicated multi-recipe batch', async () => {
    await mountRecipes()
    const sel = useSelectionStore()
    sel.enterBulk()
    sel.selectIds(['r1', 'r2'], false)
    await settle()

    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)
    q('bulk-menu-bulk-download-missing-loras')!.click()
    await settle(10)

    expect(q('recipe-bulk-download-dialog')).not.toBeNull()
    // 2 unique LoRAs (101 deduped + 202) from 3 total missing occurrences.
    expect(q('recipe-bulk-download-body')?.textContent).toContain('2')
    expect(q('recipe-bulk-download-body')?.textContent).toContain('3')

    q('recipe-bulk-download-accept')!.click()
    await settle(30)
    expect(dlMocks.runBatchDownloadJobs).toHaveBeenCalledTimes(1)
    const jobs = dlMocks.runBatchDownloadJobs.mock.calls[0]![0] as Array<{ key: string }>
    expect(jobs.map((j) => j.key)).toEqual(['recipe-missing-101', 'recipe-missing-202'])
  })

  it('applies bulk content rating through recipe update endpoint', async () => {
    await mountRecipes()
    const sel = useSelectionStore()
    sel.enterBulk()
    sel.selectIds(['r1'], false)
    await settle()

    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)
    q('bulk-menu-bulk-rating')!.click()
    await settle(10)

    expect(q('model-rating-popover')).not.toBeNull()
    const option = document.body.querySelector<HTMLElement>('[data-testid="model-rating-option"][data-level="4"]')!
    option.click()
    await settle(30)

    expect(httpMocks.put).toHaveBeenCalledWith('/api/lm/recipe/r1/update', {
      body: { preview_nsfw_level: 4 },
    })
  })

  it('runs bulk native re-import for selected recipes and omits clear from the bulk menu', async () => {
    await mountRecipes()
    const sel = useSelectionStore()
    sel.enterBulk()
    sel.selectIds(['r1', 'r2'], false)
    await settle()

    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)
    q('bulk-menu-bulk-reimport')!.click()
    await settle(40)

    expect(httpMocks.post).toHaveBeenCalledWith('/api/lm/recipe/r1/reimport', { body: {} })
    expect(httpMocks.post).toHaveBeenCalledWith('/api/lm/recipe/r2/reimport', { body: {} })
    expect(sel.bulkMode).toBe(false)

    // Clear lives in the bulk toolbar, not the bulk context menu.
    sel.enterBulk()
    sel.selectIds(['r1'], false)
    await settle(10)
    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)
    expect(q('bulk-menu-bulk-clear-selection')).toBeNull()
    q('bulk-clear-selection-top')!.click()
    await settle(10)
    expect(sel.count).toBe(0)
  })

  it('opens recipe global menu on blank right-click and labels detail entry as View recipe details', async () => {
    await mountRecipes()
    const scrollArea = q('library-scroll-area')!
    rightClick(scrollArea)
    await settle(10)
    expect(q('global-context-menu')).not.toBeNull()
    expect(q('global-menu-global-rematch-recipes')).not.toBeNull()
    expect(q('global-menu-global-examples')).toBeNull()
    expect(q('global-menu-global-apply-template')).toBeNull()
    q('global-menu-global-rematch-recipes')!.click()
    await settle(10)
    expect(recipeApiMocks.startRematchAllRecipes).toHaveBeenCalled()

    // Non-bulk right-click on a card shows accurate label (opens detail, not "View all LoRAs").
    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)
    expect(q('recipe-context-menu')).not.toBeNull()
    expect(q('card-context-menu')).toBeNull()
    expect(q('bulk-context-menu')).toBeNull()
    const viewItem = q('recipe-menu-view-recipe')!
    expect(viewItem).not.toBeNull()
    expect(viewItem.textContent).toContain('View recipe details')
    viewItem.click()
    await settle(20)
    expect(router.currentRoute.value.query.model).toBe('r1')
  })

  it('tracks Rematch All progress in Task Dock and cancels via backend cancel endpoint', async () => {
    recipeApiMocks.fetchRematchProgress.mockReset()
    recipeApiMocks.fetchRematchProgress
      .mockResolvedValueOnce({ status: 'processing', progress: 40, processed: 2, total: 5 })
      .mockResolvedValue({ status: 'processing', progress: 40, processed: 2, total: 5 })

    await mountRecipes()
    const scrollArea = q('library-scroll-area')!
    rightClick(scrollArea)
    await settle(10)
    q('global-menu-global-rematch-recipes')!.click()
    await settle(10)

    const taskStore = (await import('@/stores/tasks')).useTaskStore()
    const card = taskStore.items.find((item) => item.id === 'recipe-rematch-all')
    expect(card?.status).toBe('running')
    expect(card?.canCancel).toBe(true)

    // Cancel through registered handler -> hits cancel endpoint and marks task cancelled.
    taskStore.cancelTask('recipe-rematch-all')
    await settle(20)
    expect(recipeApiMocks.cancelRematchAllRecipes).toHaveBeenCalled()
    expect(taskStore.items.find((item) => item.id === 'recipe-rematch-all')?.status).toBe('cancelled')
  })
})
