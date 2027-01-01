import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import FolderRail from '@/app/FolderRail.vue'
import LibraryView from '@/features/library/LibraryView.vue'
import { migrateLegacySidebarPrefs, useSidebarStore } from '@/stores/sidebar'
import { setI18nMessagesForTests } from '@/i18n'
import { readStorage, writeStorage } from '@/runtime/theme'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  fetchAllFolderPaths: vi.fn(),
  fetchLoraRoots: vi.fn(),
  fetchPriorityTags: vi.fn(),
  fetchBaseModels: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  fetchExcludedLoras: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))

let wrapper: VueWrapper | null = null

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

function q(testId: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLoras.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 60, total_pages: 1 })
  api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 2, folders: { A: { count: 2, folders: {} } } } })
  api.fetchCollectionOverview.mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockResolvedValue([])
  api.fetchAllFolderPaths.mockResolvedValue([])
  api.fetchLoraRoots.mockResolvedValue({ roots: ['/m'] })
  api.fetchPriorityTags.mockResolvedValue([])
  api.fetchBaseModels.mockResolvedValue([])
  api.pushLoraActiveFilters.mockResolvedValue(undefined)
  api.fetchExcludedLoras.mockResolvedValue({ items: [], total: 0, page: 1, total_pages: 1 })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Sidebar per-page visibility, migration, and narrow trigger', () => {
  it('migrates global show_folder_sidebar=false and old sidebarPinned once behind migration flag', () => {
    writeStorage('loras_sidebarPinned', 'false')
    migrateLegacySidebarPrefs(false)

    expect(readStorage('_sidebar_migration_done')).toBe('true')
    expect(readStorage('loras_sidebarDisabled')).toBe('true')
    expect(readStorage('loras_sidebarPinned')).toBeNull()

    // After migration, un-hiding stays respected on subsequent runs.
    writeStorage('loras_sidebarDisabled', 'false')
    migrateLegacySidebarPrefs(false)
    expect(readStorage('loras_sidebarDisabled')).toBe('false')
  })

  it('migrates unpinned-only preference without global hide flag', () => {
    writeStorage('checkpoints_sidebarPinned', 'false')
    migrateLegacySidebarPrefs(true)
    expect(readStorage('checkpoints_sidebarDisabled')).toBe('true')
    expect(readStorage('loras_sidebarDisabled')).toBeNull()
  })

  it('FolderRail hide button persists per-page disabled flag on desktop, and closes drawer on narrow', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: { template: '<div/>' } }] })
    await router.push('/loras')
    await router.isReady()
    wrapper = mount(FolderRail, { attachTo: document.body, global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
    await settle(30)

    const sidebar = useSidebarStore()
    q('sidebar-hide-toggle').click()
    expect(sidebar.hidden).toBe(true)
    expect(readStorage('loras_sidebarDisabled')).toBe('true')

    // Narrow mode close button dismisses drawer only (does not persist desktop hide).
    sidebar.setHidden(false)
    sidebar.isNarrow = true
    sidebar.openDrawer()
    await settle(5)
    q('sidebar-hide-toggle').click()
    expect(sidebar.mobileDrawerOpen).toBe(false)
    expect(sidebar.hidden).toBe(false)
    expect(readStorage('loras_sidebarDisabled')).toBe('false')
  })

  it('LibraryView shows restore button when hidden on desktop and drawer trigger on narrow', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: LibraryView }] })
    await router.push('/loras')
    await router.isReady()
    wrapper = mount(LibraryView, {
      attachTo: document.body,
      global: {
        plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
        stubs: { FilterInspector: true, DuplicatesWorkspace: true, ModelDetailSheet: true },
      },
    })
    await settle(25)
    const sidebar = useSidebarStore()
    expect(document.querySelector('[data-testid="sidebar-restore-button"]')).toBeNull()
    expect(document.querySelector('[data-testid="sidebar-drawer-trigger"]')).toBeNull()

    sidebar.setHidden(true)
    await settle(10)
    const restoreBtn = q('sidebar-restore-button')
    expect(restoreBtn.classList.contains('size-7')).toBe(true)
    expect(restoreBtn.classList.contains('border-line-strong')).toBe(false)
    restoreBtn.click()
    expect(sidebar.hidden).toBe(false)

    sidebar.isNarrow = true
    await settle(10)
    q('sidebar-drawer-trigger').click()
    expect(sidebar.mobileDrawerOpen).toBe(true)
  })
})
