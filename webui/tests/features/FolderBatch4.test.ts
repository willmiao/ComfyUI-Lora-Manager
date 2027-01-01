import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import FolderRail from '@/app/FolderRail.vue'
import LibraryView from '@/features/library/LibraryView.vue'
import { buildFolderMenuItems, siblingLevelFolders } from '@/features/library/folderActions'
import { buildFolderTree } from '@/api/lora'
import { readLibraryFilters } from '@/features/library/libraryQuery'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { setI18nMessagesForTests } from '@/i18n'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  fetchAllFolderPaths: vi.fn(),
  fetchLoraRoots: vi.fn(),
  resolveFolderOnDisk: vi.fn(),
  createModelFolder: vi.fn(),
  scanLoras: vi.fn(),
  refreshLoraUpdates: vi.fn(),
  cancelCurrentLoraTask: vi.fn(),
  fetchPriorityTags: vi.fn(),
  fetchBaseModels: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))

let wrapper: VueWrapper | null = null
let queryClient: QueryClient
let router: Router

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

async function mountRail(initialUrl = '/loras'): Promise<void> {
  const pinia = createPinia()
  setActivePinia(pinia)
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: { template: '<div/>' } }] })
  await router.push(initialUrl)
  await router.isReady()
  wrapper = mount(FolderRail, {
    attachTo: document.body,
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await settle(30)
}

async function openMenuFor(rel: string): Promise<void> {
  const row = document.body.querySelector<HTMLElement>(`[data-folder-rel="${rel}"]`)!
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await settle(10)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchFolderIndex.mockResolvedValue({
    success: true,
    root: {
      count: 5,
      folders: {
        Alpha: { count: 3, folders: { One: { count: 1, folders: {} }, Two: { count: 2, folders: {} } } },
        Beta: { count: 2, folders: {} },
      },
    },
  })
  api.fetchCollectionOverview.mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockResolvedValue([])
  api.fetchAllFolderPaths.mockResolvedValue([])
  api.fetchLoraRoots.mockResolvedValue({ roots: ['/models/loras'] })
  api.resolveFolderOnDisk.mockImplementation(async (rel: string) => ({
    success: true,
    candidates: [{ folder_path: `/models/loras/${rel}`, root: '/models/loras', is_symlink: false }],
  }))
  api.createModelFolder.mockResolvedValue({ success: true, created: true })
  api.scanLoras.mockResolvedValue({ success: true })
  api.refreshLoraUpdates.mockResolvedValue({ success: true, records: [], events: [] })
  api.cancelCurrentLoraTask.mockResolvedValue({ success: true })
  api.fetchLoras.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 60, total_pages: 1 })
  api.fetchPriorityTags.mockResolvedValue([])
  api.fetchBaseModels.mockResolvedValue([])
  api.pushLoraActiveFilters.mockResolvedValue(undefined)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Folder sidebar Batch 4 polish', () => {
  it('buildFolderMenuItems disables running actions and siblingLevelFolders returns same-level children', () => {
    const scanBusy = buildFolderMenuItems({ folderRel: 'Alpha', busyKey: 'scan:Alpha' })
    expect(scanBusy.find((i) => i.id === 'folder-scan')?.disabled).toBe(true)
    expect(scanBusy.find((i) => i.id === 'folder-check-updates')?.disabled).toBe(false)

    const updBusy = buildFolderMenuItems({ folderRel: 'Alpha', busyKey: 'updates:Alpha' })
    expect(updBusy.find((i) => i.id === 'folder-check-updates')?.disabled).toBe(true)
    expect(updBusy.find((i) => i.id === 'folder-scan')?.disabled).toBe(false)

    const tree = buildFolderTree({ count: 3, folders: { B: { count: 1, folders: {} }, A: { count: 2, folders: {} } } } as never)
    expect(siblingLevelFolders(tree, 'A').map((n) => n.name)).toEqual(['B', 'A'])
    expect(siblingLevelFolders(tree, '').map((n) => n.name)).toEqual(['B', 'A'])
  })

  it('folder scan prechecks candidates, opens Task Dock card, and disables menu item while running', async () => {
    let resolveScan!: (v: unknown) => void
    api.scanLoras.mockImplementationOnce(() => new Promise((r) => { resolveScan = r }))
    await mountRail('/loras')

    await openMenuFor('Alpha')
    q('folder-menu-folder-scan').click()
    await settle(15)

    const tasks = useTaskStore()
    expect(tasks.items.some((t) => t.id === 'ws-scan' && t.status === 'running')).toBe(true)
    expect(tasks.collapsed).toBe(false)

    // Re-opening context menu while scan is in flight shows disabled scan item.
    await openMenuFor('Alpha')
    expect(q('folder-menu-folder-scan').getAttribute('aria-disabled')).toBe('true')

    resolveScan({ success: true })
    await settle(25)
    expect(tasks.items.find((t) => t.id === 'ws-scan')?.status).toBe('completed')
    expect(api.scanLoras).toHaveBeenCalledTimes(1)
  })

  it('folder scan warns without scanning when relative folder has no on-disk candidates', async () => {
    api.resolveFolderOnDisk.mockResolvedValueOnce({ success: true, candidates: [] })
    await mountRail('/loras')
    await openMenuFor('Alpha')
    q('folder-menu-folder-scan').click()
    await settle(20)
    expect(api.scanLoras).not.toHaveBeenCalled()
    expect(useToastStore().items.some((t) => t.kind === 'warning')).toBe(true)
  })

  it('folder check updates registers Task Dock card with working cancel handler', async () => {
    let resolveUpd!: (v: unknown) => void
    api.refreshLoraUpdates.mockImplementationOnce(() => new Promise((r) => { resolveUpd = r }))
    await mountRail('/loras')

    await openMenuFor('Alpha')
    q('folder-menu-folder-check-updates').click()
    await settle(15)

    const tasks = useTaskStore()
    const entry = tasks.items.find((t) => t.id === 'folder-updates:Alpha')
    expect(entry?.status).toBe('running')
    expect(entry?.canCancel).toBe(true)
    expect(api.refreshLoraUpdates).toHaveBeenCalledWith(
      expect.objectContaining({ folder_path: 'Alpha', task_id: 'folder-updates:Alpha' }),
    )
    await tasks.cancelTask('folder-updates:Alpha')
    expect(api.cancelCurrentLoraTask).toHaveBeenCalled()

    resolveUpd({ success: true, records: [], events: [] })
    await settle(25)
    expect(tasks.items.find((t) => t.id === 'folder-updates:Alpha')?.status).toBe('cancelled')
  })

  it('folder rows expose single Tab stop with keyboard expand/collapse and Up/Down focus', async () => {
    await mountRail('/loras')
    const chevrons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-folder-rel] > button[tabindex="-1"]'))
    expect(chevrons.length).toBeGreaterThan(0)
    const selects = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-folder-select]'))
    expect(selects.length).toBe(2) // Alpha (Beta leaf) initially collapsed

    const first = selects[0]!
    expect(first.getAttribute('aria-expanded')).toBe('false')
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await settle(5)
    expect(document.querySelectorAll('[data-folder-select]').length).toBe(4)
    expect(document.querySelector('[data-folder-rel="Alpha"] button[data-folder-select]')?.getAttribute('aria-expanded')).toBe('true')

    const alphaSelect = document.querySelector<HTMLButtonElement>('[data-folder-rel="Alpha"] button[data-folder-select]')!
    alphaSelect.focus()
    alphaSelect.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(document.activeElement?.closest('[data-folder-rel]')?.getAttribute('data-folder-rel')).toBe('Alpha/One')
  })

  it('list query invalidation under [loras] never refetches folder tree; folder tree key invalidation does', async () => {
    await mountRail('/loras')
    api.fetchFolderIndex.mockClear()
    api.fetchUnifiedFolderNodes.mockClear()
    api.fetchAllFolderPaths.mockClear()

    // Pure metadata/favorite list invalidations must not touch folder counts query.
    await queryClient.invalidateQueries({ queryKey: ['loras'] })
    await settle(30)
    expect(api.fetchFolderIndex).not.toHaveBeenCalled()
    expect(api.fetchAllFolderPaths).not.toHaveBeenCalled()

    // Explicit structural invalidation on FOLDER_TREE_QUERY_KEY refetches both tree sources.
    const { FOLDER_TREE_QUERY_KEY } = await import('@/api/queryKeys')
    await queryClient.invalidateQueries({ queryKey: FOLDER_TREE_QUERY_KEY })
    await settle(30)
    expect(api.fetchFolderIndex).toHaveBeenCalledTimes(1)
    expect(api.fetchAllFolderPaths).toHaveBeenCalledTimes(1)
  })

  it('empty library shows inline New folder action in empty state', async () => {
    api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 0, folders: {} } })
    await mountRail('/loras')
    q('folder-empty-new-button').click()
    await settle(15)
    expect(q('folder-inline-input')).toBeTruthy()
  })

  it('breadcrumb root and sibling chevron dropdowns navigate to chosen folders', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: LibraryView }] })
    await router.push('/loras?folder=Alpha%2FOne')
    await router.isReady()
    wrapper = mount(LibraryView, {
      attachTo: document.body,
      global: {
        plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
        stubs: { FilterInspector: true, DuplicatesWorkspace: true, ModelDetailSheet: true },
      },
    })
    await settle(30)

    q('crumb-menu-root').click()
    await settle(15)
    expect(document.querySelector('[data-testid="crumb-item-Alpha"]')).not.toBeNull()
    q('crumb-item-Beta').click()
    await settle(25)
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('Beta')

    // Navigate back into nested path and switch sibling One -> Two.
    await router.push('/loras?folder=Alpha%2FOne')
    await settle(25)
    q('crumb-menu-Alpha/One').click()
    await settle(15)
    q('crumb-item-Alpha/Two').click()
    await settle(25)
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('Alpha/Two')
  })
})
