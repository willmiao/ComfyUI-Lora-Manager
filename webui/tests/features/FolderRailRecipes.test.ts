import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import FolderRail from '@/app/FolderRail.vue'
import { ApiError } from '@/api/http'
import { setI18nMessagesForTests } from '@/i18n'
import { useSidebarStore } from '@/stores/sidebar'
import { writeStorage } from '@/runtime/theme'

const httpMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}))

vi.mock('@/api/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/http')>()),
  http: httpMocks,
}))

let wrapper: VueWrapper | null = null
let router: Router
let queryClient: QueryClient

async function settle(ms = 30): Promise<void> {
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, ms))
  await flushPromises()
}

function bq(testId: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

async function mountRail(initialUrl = '/recipes'): Promise<void> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const sidebar = useSidebarStore()
  sidebar.setPageType('recipes')
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/recipes', component: { template: '<div/>' } }],
  })
  await router.push(initialUrl)
  await router.isReady()
  wrapper = mount(FolderRail, {
    props: { apiPrefix: 'recipes' },
    attachTo: document.body,
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await settle(40)
}

async function openMenuFor(rel: string): Promise<void> {
  const selector = rel ? `[data-folder-rel="${rel}"]` : '[data-testid="folder-root-row"]'
  const row = document.body.querySelector<HTMLElement>(selector)!
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 80 }))
  await settle(15)
}

function menuIds(): string[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[data-testid^="folder-menu-"]')).map(
    (el) => el.getAttribute('data-testid') || '',
  )
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
  httpMocks.get.mockReset().mockImplementation(async (url: string) => {
    if (url === '/api/lm/recipes/folder-tree') {
      return {
        success: true,
        tree: { FolderA: {}, EmptyB: {} },
        folder_counts: { '': 2, FolderA: 2, EmptyB: 0 },
      }
    }
    if (url === '/api/lm/recipes/roots') return { success: true, roots: ['/recipes'] }
    return { success: true }
  })
  httpMocks.post.mockReset().mockImplementation(async (url: string, options?: { body?: Record<string, unknown> }) => {
    if (url === '/api/lm/recipes/delete-folder') {
      const dryRun = Boolean(options?.body?.dry_run)
      return {
        success: true,
        dry_run: dryRun,
        recipe_count: 0,
        file_count: 0,
        dir_count: 0,
        symlink_count: 0,
        total_bytes: 0,
        restorable: true,
      }
    }
    if (url === '/api/lm/recipes/forget-folder') return { success: true, folder: 'FolderA' }
    return { success: true }
  })
  httpMocks.put.mockReset().mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('recipes folder rail capabilities', () => {
  it('shows only recipe-applicable folder actions and skips the duplicate unified tree query', async () => {
    await mountRail()
    const treeCalls = httpMocks.get.mock.calls.filter(([url]) => url === '/api/lm/recipes/folder-tree')
    expect(treeCalls).toHaveLength(1)
    expect(httpMocks.get.mock.calls.some(([url]) => url === '/api/lm/recipes/unified-folder-tree')).toBe(false)
    expect(bq('folder-root-row').textContent).toContain('Recipe root')

    await openMenuFor('FolderA')
    expect(menuIds().sort()).toEqual([
      'folder-menu-delete-folder',
      'folder-menu-folder-new-sub',
      'folder-menu-folder-rename',
    ])
    expect(document.querySelector('[data-testid="folder-menu-folder-scan"]')).toBeNull()
    expect(document.querySelector('[data-testid="folder-menu-folder-check-updates"]')).toBeNull()
    expect(document.querySelector('[data-testid="folder-menu-apply-template"]')).toBeNull()

    await openMenuFor('')
    expect(menuIds()).toEqual(['folder-menu-folder-new-sub'])
  })

  it('deletes an empty recipe folder through the recipe delete-folder endpoint', async () => {
    await mountRail()
    await openMenuFor('FolderA')
    bq('folder-menu-delete-folder').click()
    await settle(120)

    expect(document.querySelector('[data-testid="delete-folder-dialog"]')).not.toBeNull()
    expect(httpMocks.post).toHaveBeenCalledWith(
      '/api/lm/recipes/delete-folder',
      { body: { folder_path: '/recipes/FolderA', dry_run: true } },
    )

    bq('delete-folder-confirm').click()
    await settle(80)
    expect(httpMocks.post).toHaveBeenCalledWith(
      '/api/lm/recipes/delete-folder',
      { body: { folder_path: '/recipes/FolderA', dry_run: false } },
    )
    expect(document.querySelector('[data-testid="delete-folder-dialog"]')).toBeNull()
  })

  it('uses recipe-specific copy when a folder still contains recipes', async () => {
    httpMocks.post.mockImplementation(async (url: string, options?: { body?: Record<string, unknown> }) => {
      if (url === '/api/lm/recipes/delete-folder' && options?.body?.dry_run) {
        throw new ApiError('Folder still contains recipes: 2', 409, {
          success: false,
          code: 'not_empty',
          error: 'Folder still contains recipes: 2; move or delete them first',
          recipe_count: 2,
          manifest: {
            recipe_count: 2,
            file_count: 1,
            dir_count: 0,
            symlink_count: 0,
            total_bytes: 0,
            restorable: false,
          },
        })
      }
      return { success: true }
    })
    await mountRail()
    await openMenuFor('FolderA')
    bq('folder-menu-delete-folder').click()
    await settle(120)

    const warning = bq('delete-folder-not-empty-warning')
    expect(warning.textContent).toContain('Recipes inside: 2')
    expect(warning.textContent).toContain('Only folders without recipes can be deleted')
    expect(warning.textContent).not.toContain('Model files')
  })

  it('restores the recipes recursive preference when switching list back to tree', async () => {
    writeStorage('loras_recursiveSearch', 'false')
    writeStorage('recipes_recursiveSearch', 'true')
    await mountRail('/recipes')

    bq('sidebar-view-options').click()
    await settle(10)
    bq('view-mode-list').click()
    await settle(30)
    expect(router.currentRoute.value.query.rec).toBe('0')

    bq('sidebar-view-options').click()
    await settle(10)
    bq('view-mode-tree').click()
    await settle(30)
    expect(router.currentRoute.value.query.rec).toBeUndefined()
  })
})
