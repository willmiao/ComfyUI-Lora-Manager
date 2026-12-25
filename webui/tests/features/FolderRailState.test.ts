import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import FolderRail from '@/app/FolderRail.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { formatFileSize } from '@/lib/format'
import { readLibraryFilters } from '@/features/library/libraryQuery'
import { writeStorage } from '@/runtime/theme'
import enCatalog from '../../../locales/en.json'

const api = vi.hoisted(() => ({
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchLoraRoots: vi.fn(),
  resolveFolderOnDisk: vi.fn(),
  createModelFolder: vi.fn(),
  renameModelFolder: vi.fn(),
  scanLoras: vi.fn(),
  refreshLoraUpdates: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  deleteFolderByPath: vi.fn(),
  forgetModelFolder: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))

let wrapper: VueWrapper | null = null
let router: ReturnType<typeof createRouter>
let queryClient: QueryClient

async function settle(ms = 25): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

function bq(testId: string): HTMLElement {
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
  api.fetchFolderIndex.mockReset().mockResolvedValue({
    success: true,
    root: { count: 5, folders: { Style: { count: 4, folders: { Anime: { count: 2, folders: {} } } } } },
  })
  api.fetchCollectionOverview.mockReset().mockResolvedValue({ data: {} })
  api.fetchLoraRoots.mockReset().mockResolvedValue({ roots: ['/models/loras', '/models/loras2'] })
  api.resolveFolderOnDisk.mockReset().mockImplementation(async (rel: string) => ({
    success: true,
    candidates: [{ folder_path: `/models/loras/${rel}`, root: '/models/loras', is_symlink: false }],
  }))
  api.createModelFolder.mockReset().mockResolvedValue({ success: true })
  api.renameModelFolder.mockReset().mockResolvedValue({ success: true })
  api.scanLoras.mockReset().mockResolvedValue({ success: true })
  api.refreshLoraUpdates.mockReset().mockResolvedValue({ success: true, records: [], events: [] })
  api.fetchUnifiedFolderNodes.mockReset().mockResolvedValue([
    { name: 'EmptyDeep', path: 'EmptyDeep', count: 0, children: [] },
  ])
  api.deleteFolderByPath.mockReset().mockImplementation(async (_p: string, dryRun: boolean) => ({
    success: true,
    dry_run: dryRun,
    model_count: 0,
    file_count: 0,
    dir_count: 0,
    restorable: true,
  }))
  api.forgetModelFolder.mockReset().mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('FolderRail Batch 4 state, counts and multi-root actions', () => {
  it('defaults showEmptyFolders to true when unset and fetches unified tree', async () => {
    await mountRail('/loras')
    expect(api.fetchUnifiedFolderNodes).toHaveBeenCalled()
    expect(document.querySelector('[data-folder-rel="EmptyDeep"]')).not.toBeNull()

    bq('sidebar-view-options').click()
    await settle(5)
    expect(bq('toggle-show-empty-folders').getAttribute('aria-checked')).toBe('true')
  })

  it('respects explicit false showEmptyFolders preference and turns it back on after inline create', async () => {
    writeStorage('loras_showEmptyFolders', 'false')
    await mountRail('/loras')
    expect(api.fetchUnifiedFolderNodes).toHaveBeenCalled()
    expect(document.querySelector('[data-folder-rel="EmptyDeep"]')).toBeNull()

    bq('folder-new-root').click()
    await settle(20)
    const input = bq('folder-inline-input') as HTMLInputElement
    input.value = 'FreshEmpty'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(5)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(40)

    expect(api.createModelFolder).toHaveBeenCalledWith('/models/loras/FreshEmpty')
    expect(localStorage.getItem('lora_manager_loras_showEmptyFolders')).toBe('true')
    expect(document.querySelector('[data-testid="folder-inline-row"]')).toBeNull()
    expect(document.querySelector('[data-testid="folder-inline-dialog"]')).toBeNull()
    expect(document.querySelector('[data-folder-rel="FreshEmpty"]')).not.toBeNull()
  })

  it('also respects legacy 0 showEmptyFolders preference', async () => {
    writeStorage('loras_showEmptyFolders', '0')
    await mountRail('/loras')
    expect(api.fetchUnifiedFolderNodes).toHaveBeenCalled()
    expect(document.querySelector('[data-folder-rel="EmptyDeep"]')).toBeNull()
  })

  it('dims and marks empty folders via data-empty without changing FolderOpen expanded icon semantics', async () => {
    await mountRail('/loras')
    const emptyRow = document.querySelector<HTMLElement>('[data-folder-rel="EmptyDeep"]')!
    const nonEmptyRow = document.querySelector<HTMLElement>('[data-folder-rel="Style"]')!
    expect(emptyRow.getAttribute('data-empty')).toBe('true')
    expect(nonEmptyRow.getAttribute('data-empty')).toBe('false')
  })

  it('merges empty folders in sorted sibling order with existing folders', async () => {
    api.fetchFolderIndex.mockResolvedValue({
      success: true,
      root: { count: 4, folders: { Zeta: { count: 2, folders: {} }, Alpha: { count: 2, folders: {} } } },
    })
    api.fetchUnifiedFolderNodes.mockResolvedValue([
      { name: 'Middle', path: 'Middle', count: 0, children: [] },
    ])
    await mountRail('/loras')
    const rels = Array.from(document.querySelectorAll('[data-folder-rel]')).map((el) => el.getAttribute('data-folder-rel'))
    expect(rels).toEqual(['Alpha', 'Middle', 'Zeta'])
  })

  it('selecting a folder exits View Local Versions (clears vlm params)', async () => {
    await mountRail('/loras?folder=Style&vlm=123&vlm_name=SomeModel')
    expect(readLibraryFilters(router.currentRoute.value.query).vlmModelId).toBe('123')
    const rootBtn = document.querySelector<HTMLButtonElement>('[data-testid="folder-root-row"]')!
    rootBtn.click()
    await settle(30)
    const f = readLibraryFilters(router.currentRoute.value.query)
    expect(f.folder).toBe('')
    expect(f.vlmModelId).toBe('')
  })

  it('does not force route folder back to root when folder is missing from folder-index', async () => {
    await mountRail('/loras?folder=MissingOrEmpty')
    await settle(50)
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('MissingOrEmpty')
    expect(router.currentRoute.value.query.folder).toBe('MissingOrEmpty')
  })

  it('keeps route selection of a unified-tree empty folder that is not in folder-index', async () => {
    await mountRail('/loras?folder=EmptyDeep')
    await settle(50)
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('EmptyDeep')
    const row = document.querySelector<HTMLElement>('[data-folder-rel="EmptyDeep"] button[data-folder-select]')
    expect(row?.getAttribute('aria-current')).toBe('page')
  })

  it('tree -> list -> tree preserves persisted loras_recursiveSearch and restores route recursive', async () => {
    writeStorage('loras_recursiveSearch', 'true')
    await mountRail('/loras')
    expect(readLibraryFilters(router.currentRoute.value.query).recursive).toBe(true)

    bq('sidebar-view-options').click()
    await settle(5)
    bq('view-mode-list').click()
    await settle(30)
    expect(readLibraryFilters(router.currentRoute.value.query).recursive).toBe(false)
    expect(localStorage.getItem('lora_manager_loras_recursiveSearch')).toBe('true')
    // List mode hides subtree-total count badges on folder rows.
    const listCountSpans = document.querySelector<HTMLElement>('[data-folder-rel="Style"] button span.font-mono')
    expect(listCountSpans).toBeNull()

    bq('sidebar-view-options').click()
    await settle(5)
    bq('view-mode-tree').click()
    await settle(30)
    expect(readLibraryFilters(router.currentRoute.value.query).recursive).toBe(true)
    expect(localStorage.getItem('lora_manager_loras_recursiveSearch')).toBe('true')
    expect(document.querySelector<HTMLElement>('[data-folder-rel="Style"] button span.font-mono')).not.toBeNull()
  })

  it('tree -> list -> tree restores persisted false recursive preference on tree', async () => {
    writeStorage('loras_recursiveSearch', 'false')
    await mountRail('/loras?rec=0')
    bq('sidebar-view-options').click()
    await settle(5)
    bq('view-mode-list').click()
    await settle(20)
    expect(localStorage.getItem('lora_manager_loras_recursiveSearch')).toBe('false')
    bq('sidebar-view-options').click()
    await settle(5)
    bq('view-mode-tree').click()
    await settle(30)
    expect(readLibraryFilters(router.currentRoute.value.query).recursive).toBe(false)
    expect(localStorage.getItem('lora_manager_loras_recursiveSearch')).toBe('false')
  })

  it('delete context action opens DeleteFolderDialog directly and prunes expanded subtree on delete', async () => {
    api.resolveFolderOnDisk.mockResolvedValue({
      success: true,
      candidates: [{ folder_path: '/realroot/Style', root: '/realroot', is_symlink: false }],
    })
    writeStorage('loras_expandedNodes', JSON.stringify(['Style', 'Style/Anime']))
    await mountRail('/loras')
    await openMenuFor('Style')
    bq('folder-menu-delete-folder').click()
    await settle(30)
    expect(document.querySelector('[data-testid="delete-folder-dialog"]')).not.toBeNull()
    expect(api.deleteFolderByPath).toHaveBeenCalledWith('/realroot/Style', true)

    bq('delete-folder-confirm').click()
    await settle(30)
    expect(api.deleteFolderByPath).toHaveBeenCalledWith('/realroot/Style', false)
    expect(document.querySelector('[data-testid="delete-folder-dialog"]')).toBeNull()
    const expandedRaw = localStorage.getItem('lora_manager_loras_expandedNodes') || '[]'
    expect(JSON.parse(expandedRaw)).not.toContain('Style')
  })

  it('apply-template emits all non-symlink candidate root paths (deduped) and single-root as array', async () => {
    api.resolveFolderOnDisk.mockResolvedValue({
      success: true,
      candidates: [
        { folder_path: '/models/loras/Style', root: '/models/loras', is_symlink: false },
        { folder_path: '/models/loras2/Style', root: '/models/loras2', is_symlink: false },
        { folder_path: '/symlink/Style', root: '/symlink', is_symlink: true },
        { folder_path: '/models/loras/Style', root: '/models/loras', is_symlink: false },
      ],
    })
    await mountRail('/loras')
    await openMenuFor('Style')
    bq('folder-menu-apply-template').click()
    await settle(20)
    expect(wrapper!.emitted('apply-template')).toEqual([[['/models/loras/Style', '/models/loras2/Style']]])

    // Delete menu item opens the delete dialog scoped to relative folder resolution.
    await openMenuFor('Style')
    bq('folder-menu-delete-folder').click()
    await settle(20)
    expect(document.querySelector('[data-testid="delete-folder-dialog"]')).not.toBeNull()
    bq('delete-folder-cancel').click()
    await settle(10)

    // Single root also emits an array with one element.
    api.resolveFolderOnDisk.mockResolvedValue({
      success: true,
      candidates: [{ folder_path: '/models/loras/Style', root: '/models/loras', is_symlink: false }],
    })
    await openMenuFor('Style')
    bq('folder-menu-apply-template').click()
    await settle(20)
    expect(wrapper!.emitted('apply-template')?.[1]).toEqual([['/models/loras/Style']])
  })

  it('sidebar bottom stats use LoRA count and LoRA size instead of all-model totals', async () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    api.fetchCollectionOverview.mockResolvedValue({
      success: true,
      data: {
        total_models: 1009,
        lora_count: 948,
        checkpoint_count: 55,
        embedding_count: 6,
        total_size: 999 * 1024 * 1024 * 1024,
        lora_size: 512 * 1024 * 1024,
      },
    })
    await mountRail('/loras')
    const triggerText = bq('folder-status-details-trigger').textContent || ''
    expect(triggerText).toContain('948 models')
    expect(triggerText).toContain(formatFileSize(512 * 1024 * 1024))
    expect(triggerText).not.toContain('1,009')
    expect(triggerText).not.toContain(formatFileSize(999 * 1024 * 1024 * 1024))
    const triggerValue = bq('folder-status-details-trigger').querySelector('span')!
    expect(triggerValue.className).toContain('tabular-nums')
    expect(triggerValue.className).not.toContain('font-mono')

    // Popover contract: clean Inter header + close X, borderless stat band, tooltip note, menu rows.
    bq('folder-status-details-trigger').click()
    await settle(40)
    const popover = bq('folder-status-popover')
    expect(popover.textContent).toContain('Library')
    expect(popover.textContent).not.toContain('Library ready')
    const titleEl = popover.querySelector('span.lm-t-sm') as HTMLElement
    expect(titleEl.className).not.toContain('font-mono')
    expect(titleEl.className).not.toContain('uppercase')
    expect(popover.querySelectorAll('p')).toHaveLength(0)
    const onDiskRow = Array.from(popover.querySelectorAll<HTMLElement>('div')).find((el) =>
      el.getAttribute('title')?.includes('Model weights on disk'),
    )
    expect(onDiskRow?.getAttribute('title')).toBe('Model weights on disk (excludes previews)')
    expect(popover.textContent).not.toContain('Model weights on disk (excludes previews)')

    for (const id of ['folder-status-rescan', 'folder-status-find-duplicates', 'folder-status-manage-excluded']) {
      const btn = bq(id)
      expect(btn.className).toContain('h-[32px]')
      expect(btn.className).not.toContain('justify-center')
      expect(btn.className).not.toMatch(/(^|\s)border(\s|$)/)
    }

    bq('folder-status-details-close').click()
    await settle(40)
    expect(document.body.querySelector('[data-testid="folder-status-popover"]')).toBeNull()
  })

  it('facet filter changes keep unfiltered folder index and never collapse tree to skeletons', async () => {
    await mountRail('/loras')
    expect(api.fetchFolderIndex).toHaveBeenCalledWith()
    expect(api.fetchFolderIndex).not.toHaveBeenCalledWith(undefined, { useActiveFilters: true })

    api.fetchFolderIndex.mockClear()
    await router.push('/loras?base_model=FLUX.1%20D')
    await settle(200)
    expect(document.querySelector('[data-folder-rel="Style"]')).not.toBeNull()
    expect(api.fetchFolderIndex).not.toHaveBeenCalled()
    await settle(320)
    expect(api.fetchFolderIndex).not.toHaveBeenCalledWith(undefined, { useActiveFilters: true })
    expect(document.querySelector('[data-folder-rel="Style"]')).not.toBeNull()
  })

  it('deep link with facet filters loads unfiltered folder index immediately', async () => {
    await mountRail('/loras?fav=1')
    expect(api.fetchFolderIndex).toHaveBeenCalledWith()
    expect(api.fetchFolderIndex).not.toHaveBeenCalledWith(undefined, { useActiveFilters: true })
  })
})
