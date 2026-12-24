import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import FolderRail from '@/app/FolderRail.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { readLibraryFilters } from '@/features/library/libraryQuery'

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
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))

let wrapper: VueWrapper | null = null
let router: ReturnType<typeof createRouter>
let queryClient: QueryClient

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

function bq(testId: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchFolderIndex.mockReset().mockResolvedValue({
    success: true,
    root: { count: 3, folders: { 'Flux.1 D': { count: 3, folders: { style: { count: 1, folders: {} } } } } },
  })
  api.fetchCollectionOverview.mockReset().mockResolvedValue({ data: {} })
  api.fetchLoraRoots.mockReset().mockResolvedValue({ roots: ['/models/loras'] })
  api.resolveFolderOnDisk.mockReset().mockResolvedValue({ success: true, candidates: [{ folder_path: '/models/loras/Flux.1 D', root: '/models/loras' }] })
  api.createModelFolder.mockReset().mockResolvedValue({ success: true })
  api.renameModelFolder.mockReset().mockImplementation(async () => {
    api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 3, folders: { 'Flux.1 Dv2': { count: 3, folders: { style: { count: 1, folders: {} } } } } } })
    return { success: true, renamed: true, folder: 'Flux.1 Dv2', previous_folder: 'Flux.1 D', folder_path: '/models/loras/Flux.1 Dv2' }
  })
  api.scanLoras.mockReset().mockResolvedValue({ success: true })
  api.refreshLoraUpdates.mockReset().mockResolvedValue({ success: true, records: [], events: [] })
  api.fetchUnifiedFolderNodes.mockReset().mockResolvedValue([])
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('FolderRail S6 folder context operations', () => {
  it('right-click folder opens context menu and rename rekeys URL folder + localStorage', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: { template: '<div/>' } }] })
    await router.push('/loras?folder=Flux.1%20D')
    await router.isReady()
    wrapper = mount(FolderRail, { attachTo: document.body, global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
    await settle(30)

    const row = document.body.querySelector<HTMLElement>('[data-folder-rel="Flux.1 D"]')!
    expect(row).not.toBeNull()
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(10)
    expect(document.body.querySelector('[data-testid="folder-context-menu"]')).not.toBeNull()
    bq('folder-menu-folder-rename').click()
    await settle(10)
    expect(document.body.querySelector('[data-testid="folder-inline-dialog"]')).not.toBeNull()

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    input.value = 'Flux.1 Dv2'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(5)
    bq('folder-inline-confirm').click()
    await settle(30)

    expect(api.renameModelFolder).toHaveBeenCalledWith('/models/loras/Flux.1 D', 'Flux.1 Dv2')
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('Flux.1 Dv2')
    expect(document.body.querySelector('[data-testid="folder-inline-dialog"]')).toBeNull()
  })

  it('root New folder button creates folder via inline dialog and navigates to it', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: { template: '<div/>' } }] })
    await router.push('/loras')
    await router.isReady()
    wrapper = mount(FolderRail, { attachTo: document.body, global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
    await settle(30)

    bq('folder-new-root').click()
    await settle(5)
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    input.value = 'Concepts New'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(5)
    bq('folder-inline-confirm').click()
    await settle(30)
    expect(api.createModelFolder).toHaveBeenCalledWith('/models/loras/Concepts New')
  })

  async function mountRail(initialUrl = '/loras'): Promise<void> {
    const pinia = createPinia()
    setActivePinia(pinia)
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: { template: '<div/>' } }] })
    await router.push(initialUrl)
    await router.isReady()
    wrapper = mount(FolderRail, { attachTo: document.body, global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
    await settle(30)
  }

  async function openMenuFor(rel: string): Promise<void> {
    const row = document.body.querySelector<HTMLElement>(`[data-folder-rel="${rel}"]`)!
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(10)
  }

  it('Shift+mousedown on folder rows prevents native text selection and plain mousedown clears leftover selection', async () => {
    await mountRail('/loras')
    const row = document.body.querySelector<HTMLElement>('[data-folder-rel="Flux.1 D"]')!

    const shiftDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, shiftKey: true })
    row.dispatchEvent(shiftDown)
    expect(shiftDown.defaultPrevented).toBe(true)

    const outside = document.createElement('p')
    outside.textContent = 'Existing page selection'
    document.body.appendChild(outside)
    const range = document.createRange()
    range.selectNodeContents(outside)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    expect(window.getSelection()?.isCollapsed).toBe(false)

    const plainDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
    row.dispatchEvent(plainDown)
    expect(plainDown.defaultPrevented).toBe(false)
    expect(window.getSelection()?.isCollapsed).toBe(true)
  })

  it('3. folder context menu follows F07 order, coral/red danger item, and emits absolute paths for template & delete', async () => {
    await mountRail('/loras')
    await openMenuFor('Flux.1 D')

    const ids = Array.from(document.querySelectorAll('[data-testid="folder-context-menu"] [role="menuitem"]')).map((el) => el.getAttribute('data-testid'))
    expect(ids).toEqual([
      'folder-menu-folder-scan',
      'folder-menu-folder-check-updates',
      'folder-menu-apply-template',
      'folder-menu-folder-new-sub',
      'folder-menu-folder-rename',
      'folder-menu-delete-folder',
    ])
    expect(document.querySelectorAll('[data-testid="folder-context-menu"] [role="separator"]')).toHaveLength(2)
    expect(bq('folder-menu-delete-folder').className).toContain('text-danger')

    bq('folder-menu-apply-template').click()
    await settle(15)
    expect(wrapper!.emitted('apply-template')).toEqual([[['/models/loras/Flux.1 D']]])

    await openMenuFor('Flux.1 D')
    bq('folder-menu-delete-folder').click()
    await settle(15)
    expect(wrapper!.emitted('delete-folder')).toEqual([['/models/loras/Flux.1 D']])
  })

  it('4. multi-root rename and create show Root selector and target chosen candidate root', async () => {
    api.resolveFolderOnDisk.mockResolvedValue({
      success: true,
      candidates: [
        { folder_path: '/models/loras/Flux.1 D', root: '/models/loras' },
        { folder_path: '/models/other/Flux.1 D', root: '/models/other' },
      ],
    })
    await mountRail('/loras')

    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-new-sub').click()
    await settle(15)
    const createSelect = bq('folder-inline-root-select') as HTMLSelectElement
    expect(createSelect).not.toBeNull()
    createSelect.value = '/models/other/Flux.1 D'
    createSelect.dispatchEvent(new Event('change', { bubbles: true }))
    const createInput = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    createInput.value = 'ChildDir'
    createInput.dispatchEvent(new Event('input', { bubbles: true }))
    bq('folder-inline-confirm').click()
    await settle(30)
    expect(api.createModelFolder).toHaveBeenCalledWith('/models/other/Flux.1 D/ChildDir')

    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-rename').click()
    await settle(15)
    const renameSelect = bq('folder-inline-root-select') as HTMLSelectElement
    expect(renameSelect).not.toBeNull()
    expect(renameSelect.querySelectorAll('option')).toHaveLength(2)
    renameSelect.value = '/models/other/Flux.1 D'
    renameSelect.dispatchEvent(new Event('change', { bubbles: true }))
    const renameInput = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    renameInput.value = 'FluxRenamed'
    renameInput.dispatchEvent(new Event('input', { bubbles: true }))
    bq('folder-inline-confirm').click()
    await settle(30)
    expect(api.renameModelFolder).toHaveBeenCalledWith('/models/other/Flux.1 D', 'FluxRenamed')
  })

  it('5. Show empty folders defaults true (merging unified-tree empty folders) and toggles off with persisted false', async () => {
    api.fetchUnifiedFolderNodes.mockResolvedValue([
      { name: 'EmptyOnly', path: 'EmptyOnly', count: 0, children: [{ name: 'NestedEmpty', path: 'EmptyOnly/NestedEmpty', count: 0, children: [] }] },
    ])
    await mountRail('/loras')
    expect(localStorage.getItem('loras_showEmptyFolders')).toBeNull()
    expect(localStorage.getItem('lora_manager_loras_showEmptyFolders')).toBeNull()
    expect(document.body.querySelector('[data-folder-rel="EmptyOnly"]')).not.toBeNull()

    bq('sidebar-view-options').click()
    await settle(5)
    const toggle = bq('toggle-show-empty-folders')
    expect(toggle.getAttribute('role')).toBe('menuitemcheckbox')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(toggle.className).toContain('lm-t-menu')

    toggle.click()
    await settle(30)
    expect(localStorage.getItem('lora_manager_loras_showEmptyFolders')).toBe('false')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(document.body.querySelector('[data-folder-rel="EmptyOnly"]')).toBeNull()
  })

  it('6. status card popover links navigate to native duplicates and dispatch excluded event', async () => {
    await mountRail('/loras')
    const onExcluded = vi.fn()
    window.addEventListener('lm:open-excluded', onExcluded)
    try {
      bq('folder-status-details-trigger').click()
      await settle(40)

      bq('folder-status-find-duplicates').click()
      await settle(20)
      expect(router.currentRoute.value.query.view).toBe('duplicates')

      bq('folder-status-details-trigger').click()
      await settle(40)
      bq('folder-status-manage-excluded').click()
      await settle(20)
      expect(onExcluded).toHaveBeenCalledTimes(1)
      expect(router.currentRoute.value.query.view).toBeUndefined()
    } finally {
      window.removeEventListener('lm:open-excluded', onExcluded)
    }
  })
})
