import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'

const recipeApiMocks = vi.hoisted(() => ({
  startRematchAllRecipes: vi.fn(),
  fetchRematchProgress: vi.fn(),
}))

vi.mock('@/features/recipes/recipeApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/recipes/recipeApi')>()),
  ...recipeApiMocks,
}))

vi.mock('@/api/http', () => ({
  http: {
    get: vi.fn(async (url: string) => {
      if (url === '/api/lm/recipes' || url.startsWith('/api/lm/loras')) {
        return { items: [], total: 0, page: 1, page_size: 60, total_pages: 1 }
      }
      if (url.includes('folder')) return { success: true, folders: [], tree: {}, counts: {} }
      if (url.includes('roots')) return { roots: [] }
      return { success: true, data: {} }
    }),
    post: vi.fn(async () => ({ success: true })),
  },
}))

vi.mock('@/runtime/bridge', () => ({
  openLegacy: vi.fn(),
  legacyUrlFor: vi.fn(() => '/loras?ui=legacy'),
}))

let wrapper: VueWrapper | null = null
let queryClient: QueryClient | null = null

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function mountView(path: '/loras' | '/recipes', apiPrefix: string) {
  const pinia = createPinia()
  setActivePinia(pinia)
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path, component: LibraryView, meta: { apiPrefix, pageType: apiPrefix } }],
  })
  await router.push(path)
  await router.isReady()
  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
      stubs: { FilterInspector: true, DuplicatesWorkspace: true, ModelDetailSheet: true },
    },
  })
  await settle(30)
  return wrapper
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  recipeApiMocks.startRematchAllRecipes.mockReset().mockResolvedValue(undefined)
  recipeApiMocks.fetchRematchProgress.mockReset().mockResolvedValue({ is_running: false })
})

afterEach(() => {
  vi.useRealTimers()
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  queryClient = null
  document.body.innerHTML = ''
})

describe('LibraryView More actions menu cleanup', () => {
  it('omits Copy view link from the model library More actions menu', async () => {
    await mountView('/loras', 'loras')
    document.body.querySelector<HTMLElement>('[aria-label="More actions"]')!.click()
    await settle(10)

    expect(document.body.querySelector('[data-testid="more-group-by-model"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="more-rematch"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="more-bulk-toggle"]')).toBeNull()
    expect(document.body.textContent).not.toContain('Copy view link')
  })

  it('removes recipe toolbar base model filter and toolbar Rematch, and runs Rematch from More actions', async () => {
    await mountView('/recipes', 'recipes')

    expect(document.body.querySelector('[data-testid="toolbar-recipe-base-model"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="toolbar-rematch"]')).toBeNull()

    document.body.querySelector<HTMLElement>('[aria-label="More actions"]')!.click()
    await settle(10)

    const menu = document.body.querySelector('[role="menu"]')!
    expect(menu.textContent).not.toContain('Copy view link')
    expect(document.body.querySelector('[data-testid="more-bulk-toggle"]')).toBeNull()
    const rematchItem = document.body.querySelector<HTMLElement>('[data-testid="more-rematch"]')!
    expect(rematchItem).not.toBeNull()

    vi.useFakeTimers()
    rematchItem.click()
    await vi.advanceTimersByTimeAsync(3500)
    vi.useRealTimers()
    await settle(10)

    expect(recipeApiMocks.startRematchAllRecipes).toHaveBeenCalledTimes(1)
  })
})
