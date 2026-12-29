import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { readStorage } from '@/runtime/theme'
import enCatalog from '../../../locales/en.json'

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
  return router
}

function menuLabels(): string[] {
  const menu = document.body.querySelector('[data-testid="global-context-menu"]')!
  return Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')).map(
    (el) => el.textContent?.trim() || '',
  )
}

beforeEach(() => {
  setI18nMessagesForTests('en', enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  queryClient = null
  document.body.innerHTML = ''
})

describe('Global menu shared between More trigger and blank-area right-click', () => {
  it('renders the exact same scope-free items on model pages from both entry points', async () => {
    await mountView('/loras', 'loras')

    document.body.querySelector<HTMLElement>('[data-testid="toolbar-more-menu"]')!.click()
    await settle(15)
    const fromTrigger = menuLabels()
    expect(fromTrigger).toContain('Check updates')
    expect(fromTrigger).not.toContain('Check updates for all')
    expect(fromTrigger).toContain('Apply filename template…')
    expect(fromTrigger).not.toContain('Diagnostics (Doctor)')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle(15)
    expect(document.body.querySelector('[data-testid="global-context-menu"]')).toBeNull()

    document.body.querySelector<HTMLElement>('[data-testid="library-scroll-area"]')!
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 400 }))
    await settle(15)
    expect(menuLabels()).toEqual(fromTrigger)
  })

  it('offers Rematch and layout choices on recipes and switches layout from the menu', async () => {
    await mountView('/recipes', 'recipes')

    document.body.querySelector<HTMLElement>('[data-testid="toolbar-more-menu"]')!.click()
    await settle(15)
    const menu = document.body.querySelector<HTMLElement>('[data-testid="global-context-menu"]')!
    expect(menu.textContent).toContain('Rematch recipes to local models')

    const masonry = document.body.querySelector<HTMLElement>('[data-testid="global-menu-global-recipe-layout-masonry"]')!
    expect(masonry.getAttribute('role')).toBe('menuitemcheckbox')
    expect(masonry.getAttribute('aria-checked')).toBe('false')
    masonry.click()
    await settle(20)

    expect(readStorage('lm-recipes-layout')).toBe('masonry')
    expect(document.body.querySelector('[data-testid="global-context-menu"]')).toBeNull()
  })
})
