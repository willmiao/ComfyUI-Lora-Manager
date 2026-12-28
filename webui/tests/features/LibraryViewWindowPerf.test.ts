import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { defineComponent } from 'vue'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'
import { useSelectionStore } from '@/stores/selection'

const TOTAL = 20_000
const PAGE_SIZE = 60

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

const httpMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  postForm: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))

vi.mock('@/api/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/http')>()),
  http: httpMocks,
}))

vi.mock('@/features/recipes/recipeApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/recipes/recipeApi')>()),
  startRematchAllRecipes: vi.fn().mockResolvedValue(undefined),
  fetchRematchProgress: vi.fn().mockResolvedValue({ is_running: false }),
}))

vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const ModelDetailSheetStub = defineComponent({
  props: ['open', 'filePath', 'hasPrev', 'hasNext'],
  emits: ['close', 'prev', 'next'],
  template: `
    <div data-testid="detail-stub">
      <span data-testid="detail-path">{{ filePath }}</span>
      <button data-testid="detail-prev" :disabled="!hasPrev" @click="$emit('prev')">prev</button>
      <button data-testid="detail-next" :disabled="!hasNext" @click="$emit('next')">next</button>
    </div>
  `,
})

const RecipeDetailSheetStub = defineComponent({
  props: ['recipeId', 'hasPrev', 'hasNext'],
  emits: ['close', 'deleted', 'prev', 'next'],
  template: `
    <div data-testid="recipe-detail-stub">
      <span data-testid="recipe-detail-path">{{ recipeId }}</span>
      <button data-testid="recipe-detail-prev" :disabled="!hasPrev" @click="$emit('prev')">prev</button>
      <button data-testid="recipe-detail-next" :disabled="!hasNext" @click="$emit('next')">next</button>
    </div>
  `,
})

let wrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router
let favoriteItemsDefault = false
let hiddenRecipeId: string | null = null

function makeItem(index: number, patch: Partial<LoraModel> = {}): LoraModel {
  return {
    model_name: `Model ${index}`,
    file_name: `model_${index}`,
    file_path: `/m/model_${index}.safetensors`,
    folder: '',
    file_size: 1024 * 1024,
    sha256: String(index).padStart(64, '0'),
    preview_nsfw_level: 1,
    favorite: favoriteItemsDefault,
    width: 800,
    height: 800 + ((index * 53) % 800),
    ...patch,
  } as LoraModel
}

async function settle(ms = 25): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function mountLibrary(path = '/loras', initialQuery = '', settingsPatch: Record<string, unknown> = {}) {
  pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  Object.assign(ui.settings, { blur_mature_content: false, example_images_path: '/tmp/examples', group_by_model: false }, settingsPatch)
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const apiPrefix = path.startsWith('/recipes') ? 'recipes' : 'loras'
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path, component: LibraryView, meta: { apiPrefix, pageType: apiPrefix } }],
  })
  await router.push(`${path}${initialQuery}`)
  await router.isReady()
  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
      stubs: {
        FilterInspector: true,
        DuplicatesWorkspace: true,
        RecipeDetailSheet: RecipeDetailSheetStub,
        ModelDetailSheet: ModelDetailSheetStub,
      },
    },
  })
  await settle(50)
  return wrapper
}

function listCalls(): number[] {
  return vi.mocked(api.fetchLoras).mock.calls
    .filter((c) => !(c[0] as { update_available_only?: boolean })?.update_available_only)
    .map((c) => Number((c[0] as { page?: number })?.page ?? 1))
}

function recipePages(): number[] {
  return httpMocks.get.mock.calls
    .filter((c) => c[0] === '/api/lm/recipes')
    .map((c) => Number((c[1] as { query?: URLSearchParams })?.query?.get('page') ?? 1))
}

function updateBadgeCalls(): number {
  return vi.mocked(api.fetchLoras).mock.calls.filter(
    (c) => (c[0] as { update_available_only?: boolean })?.update_available_only === true,
  ).length
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
  favoriteItemsDefault = false
  hiddenRecipeId = null
  for (const fn of Object.values(api)) fn.mockReset()
  for (const fn of Object.values(httpMocks)) fn.mockReset()

  api.fetchLoras.mockImplementation(async (params?: { page?: number; page_size?: number; update_available_only?: boolean }) => {
    const page = Number(params?.page ?? 1)
    const size = Number(params?.page_size ?? PAGE_SIZE)
    if (params?.update_available_only) {
      return { items: [makeItem(0)], total: 1, page: 1, page_size: size, total_pages: 1 }
    }
    const start = (page - 1) * PAGE_SIZE
    const items: LoraModel[] = []
    for (let i = 0; i < size && start + i < TOTAL; i++) items.push(makeItem(start + i))
    return { items, total: TOTAL, page, page_size: size, total_pages: Math.ceil(TOTAL / PAGE_SIZE) }
  })

  httpMocks.get.mockImplementation(async (url: string, opts?: { query?: URLSearchParams }) => {
    if (url === '/api/lm/recipes') {
      const page = Number(opts?.query?.get('page') || 1)
      const start = (page - 1) * PAGE_SIZE
      const items = []
      let idx = start
      for (let i = 0; i < PAGE_SIZE && idx < TOTAL; i++) {
        if (`r-${idx}` === hiddenRecipeId) {
          i--
          idx++
          continue
        }
        items.push({
          id: `r-${idx}`,
          title: `Recipe ${idx}`,
          base_model: 'Flux.1',
          folder: '',
          tags: [],
          width: 800,
          height: 600 + ((idx * 71) % 900),
        })
        idx++
      }
      return { items, total: TOTAL, page, page_size: PAGE_SIZE, total_pages: Math.ceil(TOTAL / PAGE_SIZE) }
    }
    if (url.includes('folder')) {
      return { success: true, tree: {}, folders: {}, counts: {}, root: { count: TOTAL, folders: {} } }
    }
    if (url.includes('roots')) return { roots: [] }
    return { success: true, data: {} }
  })
  httpMocks.post.mockResolvedValue({ success: true })
  httpMocks.put.mockResolvedValue({ success: true })

  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: {} })
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: TOTAL, folders: {} } })
  api.fetchCollectionOverview.mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockResolvedValue([])
  api.fetchLoraRoots.mockResolvedValue({ roots: ['/m'] })
  api.fetchPriorityTags.mockResolvedValue([])
  api.fetchBaseModels.mockResolvedValue([])
  api.saveModelMetadata.mockResolvedValue({ success: true })
  api.pushLoraActiveFilters.mockResolvedValue(undefined)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('LibraryView windowed performance regressions', () => {
  it('detail next stays enabled past loaded window end and steps into adjacent item; prev uses global indices', async () => {
    await mountLibrary('/loras')
    const renderedIndices = [...document.querySelectorAll<HTMLElement>('[data-testid="model-card"]')]
      .map((el) => Number(el.getAttribute('data-file-path')?.match(/model_(\d+)\.safetensors/)?.[1] ?? -1))
      .filter((n) => n >= 0)
    const lastWindowIdx = Math.max(...renderedIndices)
    expect(lastWindowIdx).toBeGreaterThan(0)
    expect(lastWindowIdx).toBeLessThan(TOTAL - 1)

    await router.replace({ path: '/loras', query: { model: `/m/model_${lastWindowIdx}.safetensors` } })
    await settle(40)

    const nextBtn = document.querySelector<HTMLButtonElement>('[data-testid="detail-next"]')!
    expect(nextBtn).not.toBeNull()
    expect(nextBtn.disabled).toBe(false)

    nextBtn.click()
    await settle(40)
    expect(document.querySelector('[data-testid="detail-path"]')?.textContent).toBe(
      `/m/model_${lastWindowIdx + 1}.safetensors`,
    )

    // Prev from index 60 (page 2 first item) goes to index 59 (global, not window-relative).
    await router.replace({ path: '/loras', query: { model: '/m/model_60.safetensors' } })
    await settle(30)
    const prevBtn = document.querySelector<HTMLButtonElement>('[data-testid="detail-prev"]')!
    expect(prevBtn.disabled).toBe(false)
    prevBtn.click()
    await settle(30)
    expect(document.querySelector('[data-testid="detail-path"]')?.textContent).toBe('/m/model_59.safetensors')
  })

  it('detail prev works at page boundaries after deep window jump', async () => {
    await mountLibrary('/loras')
    const scrollArea = document.querySelector<HTMLElement>('[data-testid="library-scroll-area"]')!
    Object.defineProperty(scrollArea, 'clientHeight', { configurable: true, get: () => 1000 })
    scrollArea.scrollTop = 390 * 60
    scrollArea.dispatchEvent(new Event('scroll'))
    await settle(80)

    const cards = [...document.querySelectorAll<HTMLElement>('[data-file-path]')]
      .map((el) => el.getAttribute('data-file-path') || '')
      .map((p) => Number(/model_(\d+)\./.exec(p)?.[1] ?? -1))
      .filter((n) => n > 0)
    const sampleIdx = Math.min(...cards)
    await router.replace({ path: '/loras', query: { model: `/m/model_${sampleIdx}.safetensors` } })
    await settle(30)
    document.querySelector<HTMLButtonElement>('[data-testid="detail-prev"]')!.click()
    await settle(30)
    expect(document.querySelector('[data-testid="detail-path"]')?.textContent).toBe(`/m/model_${sampleIdx - 1}.safetensors`)
  })

  it('recipe detail prev/next navigates the recipe grid list', async () => {
    await mountLibrary('/recipes')
    await router.replace({ path: '/recipes', query: { model: 'r-5' } })
    await settle(40)
    expect(document.querySelector('[data-testid="recipe-detail-path"]')?.textContent).toBe('r-5')

    const nextBtn = document.querySelector<HTMLButtonElement>('[data-testid="recipe-detail-next"]')!
    const prevBtn = document.querySelector<HTMLButtonElement>('[data-testid="recipe-detail-prev"]')!
    expect(nextBtn.disabled).toBe(false)
    expect(prevBtn.disabled).toBe(false)

    nextBtn.click()
    await settle(40)
    expect(document.querySelector('[data-testid="recipe-detail-path"]')?.textContent).toBe('r-6')

    prevBtn.click()
    await settle(40)
    expect(document.querySelector('[data-testid="recipe-detail-path"]')?.textContent).toBe('r-5')
  })

  it('recipe detail next loads the next masonry page on demand', async () => {
    localStorage.setItem('lm-recipes-layout', 'masonry')
    await mountLibrary('/recipes')
    await router.replace({ path: '/recipes', query: { model: 'r-59' } })
    await settle(60)
    expect(document.querySelector('[data-testid="recipe-detail-path"]')?.textContent).toBe('r-59')

    const nextBtn = document.querySelector<HTMLButtonElement>('[data-testid="recipe-detail-next"]')!
    expect(nextBtn.disabled).toBe(false)
    nextBtn.click()
    await settle(80)
    expect(document.querySelector('[data-testid="recipe-detail-path"]')?.textContent).toBe('r-60')
    expect(recipePages()).toContain(2)
  })

  it('recipe detail keeps prev/next navigation when an edit drops the recipe from the filtered list', async () => {
    await mountLibrary('/recipes')
    await router.replace({ path: '/recipes', query: { model: 'r-5' } })
    await settle(40)
    expect(document.querySelector('[data-testid="recipe-detail-path"]')?.textContent).toBe('r-5')

    hiddenRecipeId = 'r-5'
    await queryClient.invalidateQueries({ queryKey: ['recipes'] })
    await settle(80)

    // The recipe is no longer in the list but the detail stays open.
    expect(document.querySelector('[data-testid="recipe-detail-path"]')?.textContent).toBe('r-5')
    const prevBtn = document.querySelector<HTMLButtonElement>('[data-testid="recipe-detail-prev"]')!
    const nextBtn = document.querySelector<HTMLButtonElement>('[data-testid="recipe-detail-next"]')!
    expect(prevBtn.disabled).toBe(false)
    expect(nextBtn.disabled).toBe(false)

    nextBtn.click()
    await settle(40)
    expect(document.querySelector('[data-testid="recipe-detail-path"]')?.textContent).toBe('r-6')
  })

  it('scrolling selected cards out of window does not mark them outside filter; exact favorites filter does', async () => {
    await mountLibrary('/loras')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }))
    await settle(10)
    const selection = useSelectionStore()
    document.querySelector<HTMLElement>('[data-testid="model-card"]')!.click()
    await settle(10)
    expect(selection.count).toBe(1)
    expect(document.querySelector('[data-testid="bulk-outside-filter-count"]')).toBeNull()

    const scrollArea = document.querySelector<HTMLElement>('[data-testid="library-scroll-area"]')!
    Object.defineProperty(scrollArea, 'clientHeight', { configurable: true, get: () => 1000 })
    scrollArea.scrollTop = 390 * 100
    scrollArea.dispatchEvent(new Event('scroll'))
    await settle(80)

    expect(document.querySelector('[data-testid="bulk-outside-filter-count"]')).toBeNull()

    await router.replace({ path: '/loras', query: { fav: '1' } })
    await settle(60)
    const badge = document.querySelector('[data-testid="bulk-outside-filter-count"]')
    expect(badge).not.toBeNull()
    expect(badge?.textContent).toContain('1')
  })

  it('Ctrl+A still selects loaded recipes while the filter inspector is open', async () => {
    await mountLibrary('/recipes')
    const ui = useUiStore()
    ui.filterPanelOpen = true

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }))
    await settle(20)

    const selection = useSelectionStore()
    expect(selection.bulkMode).toBe(true)
    expect(selection.count).toBeGreaterThan(0)
  })

  it('list invalidations on favorite toggle do not refetch updates-count badge query', async () => {
    favoriteItemsDefault = true
    await mountLibrary('/loras', '?fav=1')
    await settle(30)
    const badgeBefore = updateBadgeCalls()
    expect(badgeBefore).toBeGreaterThan(0)
    const listBefore = listCalls().length

    document.querySelector<HTMLElement>('[data-testid="card-favorite"]')!.click()
    await settle(60)

    expect(listCalls().length).toBeGreaterThan(listBefore)
    expect(updateBadgeCalls()).toBe(badgeBefore)
  })

  it('recipes layout defaults to backend recipes_layout=masonry unless local preference overrides', async () => {
    await mountLibrary('/recipes', '', { recipes_layout: 'masonry' })
    expect(document.querySelector('[data-testid="recipes-masonry-grid"]')).not.toBeNull()
  })

  it('stored recipe layout preference overrides backend recipes_layout default', async () => {
    localStorage.setItem('lora_manager_lm-recipes-layout', 'grid')
    await mountLibrary('/recipes', '', { recipes_layout: 'masonry' })
    expect(document.querySelector('[data-testid="recipes-masonry-grid"]')).toBeNull()
  })

  it('toggles card star aria-pressed optimistically via list cache without refetching list pages', async () => {
    await mountLibrary('/loras')
    const before = document.querySelector<HTMLElement>('[data-testid="card-favorite"]')!
    expect(before.getAttribute('aria-pressed')).toBe('false')
    const listBefore = listCalls().length

    before.click()
    await settle(30)

    const after = document.querySelector<HTMLElement>('[data-testid="card-favorite"]')!
    expect(after.getAttribute('aria-pressed')).toBe('true')
    expect(api.saveModelMetadata).toHaveBeenCalledWith(expect.any(String), { favorite: true })
    expect(listCalls().length).toBe(listBefore)
  })

  it('recipes masonry virtualizes DOM cards, disables hidden grid cards, and loads pages sequentially on scroll', async () => {
    localStorage.setItem('lm-recipes-layout', 'masonry')
    await mountLibrary('/recipes')

    // Only sequential page 1 requested initially (no window prefetch burst).
    const initialPages = recipePages()
    expect(initialPages.length).toBeGreaterThan(0)
    expect(Math.max(...initialPages)).toBeLessThanOrEqual(2)
    expect(Math.min(...initialPages)).toBe(1)

    // Hidden fixed-pitch grid section renders zero cards while masonry is active.
    const hiddenGrid = document.querySelector('[data-testid="library-grid"]')!
    expect(hiddenGrid.querySelectorAll('[data-testid="model-card"]').length).toBe(0)

    const masonryGrid = document.querySelector<HTMLElement>('[data-testid="recipes-masonry-grid"]')!
    expect(masonryGrid).not.toBeNull()
    expect(Number.parseFloat(masonryGrid.style.height)).toBeGreaterThan(0)

    const initialCards = document.querySelectorAll('[data-testid="recipes-masonry-grid"] [data-testid="model-card"]').length
    expect(initialCards).toBeGreaterThan(0)
    expect(initialCards).toBeLessThan(120)

    // Scroll near bottom -> sequential infinite fetch of next page(s), still bounded DOM.
    const scrollArea = document.querySelector<HTMLElement>('[data-testid="library-scroll-area"]')!
    Object.defineProperty(scrollArea, 'clientHeight', { configurable: true, get: () => 1000 })
    scrollArea.scrollTop = 6000
    scrollArea.dispatchEvent(new Event('scroll'))
    await settle(150)

    const uniquePages = [...new Set(recipePages())].sort((a, b) => a - b)
    expect(Math.max(...uniquePages)).toBeGreaterThan(1)
    expect(uniquePages).toEqual(Array.from({ length: uniquePages.length }, (_, i) => i + 1))

    const laterCards = document.querySelectorAll('[data-testid="recipes-masonry-grid"] [data-testid="model-card"]').length
    expect(laterCards).toBeLessThan(150)
  })
})
