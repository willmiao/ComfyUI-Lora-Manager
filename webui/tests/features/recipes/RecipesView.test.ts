import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import RecipesView from '@/features/recipes/RecipesView.vue'
import * as recipesApi from '@/api/recipes'
import { updateLoraCode } from '@/api/workflow'
import { useUiStore } from '@/stores/ui'
import { makeItem, q, qAll, setupRecipesI18n } from './helpers'

vi.mock('@/api/recipes', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchRecipes: vi.fn(),
  fetchTopTags: vi.fn(),
  fetchBaseModels: vi.fn(),
  fetchFolders: vi.fn(),
  scanRecipes: vi.fn(),
  updateRecipe: vi.fn(),
  deleteRecipe: vi.fn(),
  undoDelete: vi.fn(),
  bulkDeleteRecipes: vi.fn(),
  fetchRecipe: vi.fn(),
  recordRecipeOpened: vi.fn(),
  fetchRecipeSyntax: vi.fn(),
  sendRecipeWorkflow: vi.fn(),
  shareRecipe: vi.fn(),
  analyzeRecipeImageFile: vi.fn(),
  analyzeRecipeImageUrl: vi.fn(),
  analyzeLocalRecipeImage: vi.fn(),
  saveRecipe: vi.fn(),
}))

vi.mock('@/api/workflow', () => ({
  updateLoraCode: vi.fn().mockResolvedValue({ success: true }),
}))

const mockFetchRecipes = vi.mocked(recipesApi.fetchRecipes)
const mockFetchTopTags = vi.mocked(recipesApi.fetchTopTags)
const mockFetchBaseModels = vi.mocked(recipesApi.fetchBaseModels)
const mockFetchFolders = vi.mocked(recipesApi.fetchFolders)
const mockUpdateRecipe = vi.mocked(recipesApi.updateRecipe)
const mockFetchRecipe = vi.mocked(recipesApi.fetchRecipe)
const mockRecordOpened = vi.mocked(recipesApi.recordRecipeOpened)
const mockScanRecipes = vi.mocked(recipesApi.scanRecipes)
const mockBulkDelete = vi.mocked(recipesApi.bulkDeleteRecipes)

let pinia: Pinia

function lastListQuery() {
  const calls = mockFetchRecipes.mock.calls
  return calls[calls.length - 1]?.[0]
}

async function mountView() {
  const wrapper = mount(RecipesView, {
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setupRecipesI18n()
  pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  ui.setSettings({ blur_mature_content: true, standalone_mode: false })

  mockFetchRecipes.mockReset()
  mockFetchRecipes.mockResolvedValue({
    items: [
      makeItem('r1', { title: 'First Recipe', favorite: false }),
      makeItem('r2', { title: 'Second Recipe', has_workflow: true, base_model: 'Pony', loras: [
        { name: 'One', inLibrary: true },
        { name: 'Two', inLibrary: false },
      ] }),
      makeItem('r3', { title: 'Long Base Model Recipe', base_model: 'X'.repeat(60) }),
    ],
    total: 45,
    page: 1,
    page_size: 40,
    total_pages: 2,
  })
  mockFetchTopTags.mockReset().mockResolvedValue([{ tag: 'portrait', count: 9 }, { tag: 'anime', count: 5 }])
  mockFetchBaseModels.mockReset().mockResolvedValue([
    { name: 'SDXL 1.0', count: 20 },
    { name: 'Pony', count: 10 },
  ])
  mockFetchFolders.mockReset().mockResolvedValue(['anime', 'anime/sub', 'photo'])
  mockUpdateRecipe.mockReset().mockResolvedValue({ success: true })
  mockFetchRecipe.mockReset().mockImplementation(async (id: string) => makeItem(id))
  mockRecordOpened.mockReset().mockResolvedValue({ success: true })
  mockScanRecipes.mockReset().mockResolvedValue({ success: true })
  mockBulkDelete.mockReset().mockResolvedValue({ success: true, batch_id: 'bulk-1' })
  vi.mocked(updateLoraCode).mockClear()
  vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('RecipesView', () => {
  it('loads first page and renders card titles, badges and LoRA availability counts', async () => {
    const wrapper = await mountView()

    expect(mockFetchRecipes).toHaveBeenCalledWith({
      page: 1,
      page_size: 40,
      sort_by: 'date:desc',
    })
    const text = q('[data-testid="recipes-grid"]').text()
    expect(text).toContain('First Recipe')
    expect(text).toContain('SDXL 1.0')
    expect(text).toContain('2/3 LoRAs')
    expect(text).toContain('1/2 LoRAs')
    expect(text).toContain('Workflow')
    expect(text).not.toContain('X'.repeat(60))

    const cards = qAll('[data-testid="recipe-card"]')
    expect(cards).toHaveLength(3)
    wrapper.unmount()
  })

  it('passes search, favorite, base_models, folder, availability, workflow, sort and pagination params to API', async () => {
    const wrapper = await mountView()

    await q<HTMLInputElement>('[data-testid="recipes-page-search"]').setValue('cyber')
    await new Promise((resolve) => setTimeout(resolve, 260))
    await flushPromises()
    expect(lastListQuery()).toMatchObject({ search: 'cyber', page: 1, page_size: 40 })

    await q('[data-testid="filter-favorite"]').trigger('click')
    await flushPromises()
    expect(lastListQuery()).toMatchObject({ favorite: true, search: 'cyber' })

    await q<HTMLSelectElement>('[data-testid="filter-base-model"]').setValue('Pony')
    await flushPromises()
    expect(lastListQuery()).toMatchObject({ base_models: 'Pony' })

    await q('[data-testid="folder-item"][data-folder="anime/sub"]').trigger('click')
    await flushPromises()
    expect(lastListQuery()).toMatchObject({ folder: 'anime/sub' })

    await q<HTMLSelectElement>('[data-testid="filter-availability"]').setValue('ready')
    await flushPromises()
    expect(lastListQuery()).toMatchObject({ lora_availability: 'ready' })

    await q('[data-testid="filter-workflow"]').trigger('click')
    await flushPromises()
    expect(lastListQuery()).toMatchObject({ has_workflow: true })

    await q<HTMLSelectElement>('[data-testid="sort-select"]').setValue('name:asc')
    await flushPromises()
    expect(lastListQuery()).toMatchObject({ sort_by: 'name:asc' })

    // Force total_pages high enough so Next is enabled.
    mockFetchRecipes.mockResolvedValueOnce({
      items: [makeItem('r9')], total: 80, page: 1, page_size: 40, total_pages: 2,
    })
    await q('[data-testid="refresh-btn"]').trigger('click')
    await flushPromises()
    await q('[data-testid="page-next"]').trigger('click')
    await flushPromises()
    expect(lastListQuery()).toMatchObject({ page: 2 })

    // Include / exclude tag filters
    await q<HTMLInputElement>('[data-testid="tag-filter-input"]').setValue('style')
    await q('[data-testid="tag-filter-input"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(lastListQuery()?.tag_include).toEqual(['style'])

    await q<HTMLSelectElement>('[data-testid="tag-mode-select"]').setValue('exclude')
    await q<HTMLInputElement>('[data-testid="tag-filter-input"]').setValue('nsfw')
    await q('[data-testid="tag-filter-input"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(lastListQuery()?.tag_exclude).toEqual(['nsfw'])

    wrapper.unmount()
  })

  it('toggles favorite via update API and updates card locally without opening detail', async () => {
    const wrapper = await mountView()

    await qAll('[data-testid="favorite-btn"]')[0].trigger('click')
    await flushPromises()

    expect(mockUpdateRecipe).toHaveBeenCalledWith('r1', { favorite: true })
    expect(qAll('[data-testid="favorite-btn"]')[0].attributes('data-favorite')).toBe('true')
    expect(hasDetailDialog()).toBe(false)

    wrapper.unmount()
  })

  it('opens detail from card, navigates prev/next and closes cleanly on Esc', async () => {
    mockFetchRecipe.mockImplementation(async (id: string) =>
      makeItem(id, { title: id === 'r2' ? 'Second Recipe' : 'First Recipe' }),
    )
    const wrapper = await mountView()

    await qAll('[data-testid="recipe-card"]')[1].trigger('click')
    await flushPromises()

    expect(mockFetchRecipe).toHaveBeenCalledWith('r2')
    expect(q('[data-testid="detail-title-input"]').element).toHaveProperty('value', 'Second Recipe')

    // r2 is index 1 -> prev goes to r1, next back to r2
    await q('[data-testid="detail-prev"]').trigger('click')
    await flushPromises()
    expect(q('[data-testid="detail-title-input"]').element).toHaveProperty('value', 'First Recipe')

    await q('[data-testid="detail-next"]').trigger('click')
    await flushPromises()
    expect(q('[data-testid="detail-title-input"]').element).toHaveProperty('value', 'Second Recipe')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(hasDetailDialog()).toBe(false)

    wrapper.unmount()
  })

  it('sends LoRA syntax to ComfyUI from card and scans via GET scan endpoint', async () => {
    vi.mocked(recipesApi.fetchRecipeSyntax).mockResolvedValue('<lora:Alpha:0.8>')
    const wrapper = await mountView()

    await qAll('[data-testid="send-card-btn"]')[0].trigger('click')
    await flushPromises()
    expect(updateLoraCode).toHaveBeenCalledWith({ lora_code: '<lora:Alpha:0.8>', mode: 'append' })

    await q('[data-testid="scan-btn"]').trigger('click')
    await flushPromises()
    expect(mockScanRecipes).toHaveBeenCalledWith(false)
    expect(mockFetchRecipes.mock.calls.length).toBeGreaterThanOrEqual(2)

    wrapper.unmount()
  })

  it('supports multi-select bulk delete with confirmation modal', async () => {
    const wrapper = await mountView()

    await q('[data-testid="bulk-mode-btn"]').trigger('click')
    await qAll('[data-testid="select-card-checkbox"]')[0].trigger('click')
    await qAll('[data-testid="select-card-checkbox"]')[1].trigger('click')

    await q('[data-testid="bulk-delete-btn"]').trigger('click')
    await flushPromises()
    await q('[data-testid="bulk-cancel-btn"]').trigger('click')
    expect(mockBulkDelete).not.toHaveBeenCalled()

    await q('[data-testid="bulk-delete-btn"]').trigger('click')
    await q('[data-testid="bulk-confirm-btn"]').trigger('click')
    await flushPromises()
    expect(mockBulkDelete).toHaveBeenCalledWith(['r1', 'r2'])

    wrapper.unmount()
  })
})

function hasDetailDialog(): boolean {
  return document.querySelector('[data-testid="recipe-detail-dialog"]') !== null
}
