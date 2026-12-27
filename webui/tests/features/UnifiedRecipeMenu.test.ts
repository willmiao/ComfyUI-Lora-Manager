import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { copyText } from '@/lib/clipboard'
import enCatalog from '../../../locales/en.json'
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

vi.mock('@/api/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/http')>()),
  http: httpMocks,
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...loraMocks,
}))

vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const RECIPES: RecipeSummary[] = [
  {
    id: 'r1',
    title: 'Recipe One',
    file_url: 'https://example.com/r1.png',
    folder: '',
    base_model: 'Flux.1',
    tags: [],
    favorite: false,
    loras: [{ name: 'MissingOne', modelVersionId: 101, inLibrary: false, strength: 1 }],
  } as unknown as RecipeSummary,
]

let wrapper: VueWrapper | null = null
let queryClient: QueryClient
let router: Router

async function settle(ms = 25): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function mountRecipes(): Promise<VueWrapper> {
  const pinia: Pinia = createPinia()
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
  vi.mocked(copyText).mockClear().mockResolvedValue(undefined)

  for (const fn of Object.values(httpMocks)) fn.mockReset()
  for (const fn of Object.values(loraMocks)) fn.mockReset()

  loraMocks.fetchLoras.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 60, total_pages: 1 })
  loraMocks.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 0, folders: {} } })
  loraMocks.fetchLoraRoots.mockResolvedValue({ roots: [] })
  loraMocks.fetchUnifiedFolderNodes.mockResolvedValue([])
  loraMocks.fetchPriorityTags.mockResolvedValue([])
  loraMocks.fetchBaseModels.mockResolvedValue([])
  loraMocks.fetchCollectionOverview.mockResolvedValue({})

  httpMocks.get.mockImplementation(async (url: string) => {
    if (url === '/api/lm/recipes') return { items: RECIPES, total: 1, page: 1, page_size: 60, total_pages: 1 }
    if (url === '/api/lm/recipe/r1/syntax') return { success: true, syntax: '<lora:missing_one:0.8>' }
    if (url === '/api/lm/recipes/folder-tree') return { success: true, tree: {}, folder_counts: {} }
    if (url === '/api/lm/recipes/roots') return { success: true, roots: ['/tmp/recipes'] }
    if (url === '/api/lm/recipes/base-models') return { base_models: [{ name: 'Flux.1', value: 'Flux.1', count: 1 }] }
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

describe('Unified recipe single-card menu via ModelContextMenu', () => {
  it('opens unified ModelContextMenu with recipe testids and flyout items on non-bulk right-click', async () => {
    await mountRecipes()
    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)

    expect(q('recipe-context-menu')).not.toBeNull()
    expect(q('card-context-menu')).toBeNull()
    expect(q('bulk-context-menu')).toBeNull()
    expect(q('global-context-menu')).toBeNull()

    for (const id of [
      'recipe-menu-rematch',
      'recipe-menu-reimport',
      'recipe-menu-share',
      'recipe-menu-copy-syntax',
      'recipe-menu-send-workflow',
      'recipe-menu-send-image',
      'recipe-menu-view-recipe',
      'recipe-menu-download-missing',
      'recipe-menu-rating',
      'recipe-menu-move',
      'recipe-menu-delete',
    ]) {
      expect(q(id), `expected ${id}`).not.toBeNull()
    }
    expect(q('recipe-menu-delete')?.className).toContain('ctx-item-danger')

    // Send flyout children keep legacy recipe-menu testids.
    q('recipe-menu-send-workflow')!.click()
    await settle(10)
    expect(q('recipe-menu-send-append')).not.toBeNull()
    expect(q('recipe-menu-send-replace')).not.toBeNull()
    q('recipe-menu-send-replace')!.click()
    await settle(20)
    expect(httpMocks.get).toHaveBeenCalledWith('/api/lm/recipe/r1/syntax', undefined)
    expect(q('recipe-context-menu')).toBeNull()
  })

  it('routes view-recipe and copy-syntax through recipe actions', async () => {
    await mountRecipes()
    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)
    q('recipe-menu-copy-syntax')!.click()
    await settle(20)
    expect(httpMocks.get).toHaveBeenCalledWith('/api/lm/recipe/r1/syntax', undefined)
    expect(copyText).toHaveBeenCalledWith('<lora:missing_one:0.8>')

    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)
    q('recipe-menu-view-recipe')!.click()
    await settle(20)
    expect(router.currentRoute.value.query.model).toBe('r1')
    expect(q('recipe-context-menu')).toBeNull()
  })

  it('opens ModelRatingPopover from set-rating and persists NSFW level to recipe update endpoint', async () => {
    await mountRecipes()
    rightClick(document.body.querySelector('[data-file-path="r1"]')!)
    await settle(10)

    q('recipe-menu-rating')!.click()
    await settle(10)
    expect(q('context-menu-flyout')).toBeNull()
    expect(q('recipe-context-menu')).toBeNull()
    expect(q('model-rating-popover')).not.toBeNull()

    document.body.querySelector<HTMLElement>('[data-testid="model-rating-option"][data-level="4"]')!.click()
    await settle(30)

    expect(httpMocks.put).toHaveBeenCalledWith('/api/lm/recipe/r1/update', {
      body: { preview_nsfw_level: 4 },
    })
  })
})
