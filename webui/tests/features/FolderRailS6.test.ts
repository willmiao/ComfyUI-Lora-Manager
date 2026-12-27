import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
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

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function waitForTestId(testId: string, timeout = 3000): Promise<HTMLElement> {
  let element: HTMLElement | null = null
  await vi.waitFor(() => {
    element = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
    expect(element).not.toBeNull()
  }, { timeout })
  return element!
}

function bq(testId: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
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
  api.deleteFolderByPath.mockReset().mockResolvedValue({ success: true, dry_run: true, model_count: 0, file_count: 0, dir_count: 0, restorable: true })
  api.forgetModelFolder.mockReset().mockResolvedValue({ success: true })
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
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="folder-inline-dialog"]')).toBeNull()
    // Original folder row is replaced in place while editing.
    expect(document.body.querySelector('[data-folder-rel="Flux.1 D"]')).toBeNull()

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    input.value = 'Flux.1 Dv2'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(5)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(30)

    expect(api.renameModelFolder).toHaveBeenCalledWith('/models/loras/Flux.1 D', 'Flux.1 Dv2')
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('Flux.1 Dv2')
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).toBeNull()
  })

  it('header New folder button creates inline under selected folder and keeps current selection', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: { template: '<div/>' } }] })
    await router.push('/loras?folder=Flux.1%20D')
    await router.isReady()
    wrapper = mount(FolderRail, { attachTo: document.body, global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] } })
    await settle(30)

    bq('folder-new-root').click()
    await settle(20)
    const inlineRow = document.querySelector<HTMLElement>('[data-testid="folder-inline-row"]')!
    expect(inlineRow).not.toBeNull()
    const parentRow = document.querySelector<HTMLElement>('[data-folder-rel="Flux.1 D"]')!
    expect(inlineRow.previousElementSibling).toBe(parentRow)
    expect(document.querySelector('[data-testid="folder-inline-root-select"]')).toBeNull()

    const input = inlineRow.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    input.value = 'Concepts New'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(5)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(30)
    expect(api.createModelFolder).toHaveBeenCalledWith('/models/loras/Flux.1 D/Concepts New')
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('Flux.1 D')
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
    expect(await waitForTestId('delete-folder-dialog')).not.toBeNull()
  })

  it('4. create auto-picks root (never a root select); rename keeps multi-root select with symlink disabled', async () => {
    api.resolveFolderOnDisk.mockResolvedValue({
      success: true,
      candidates: [
        { folder_path: '/models/loras/Flux.1 D', root: '/models/loras', is_symlink: false },
        { folder_path: '/models/other/Flux.1 D', root: '/models/other', is_symlink: false },
        { folder_path: '/models/link/Flux.1 D', root: '/models/link', is_symlink: true },
      ],
    })
    await mountRail('/loras')

    // Create: no root select; ambiguous parent falls back to default root (roots[0] or default_lora_root).
    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-new-sub').click()
    await settle(15)
    expect(document.body.querySelector('[data-testid="folder-inline-root-select"]')).toBeNull()
    const createInput = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    createInput.value = 'ChildDir'
    createInput.dispatchEvent(new Event('input', { bubbles: true }))
    createInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(30)
    expect(api.createModelFolder).toHaveBeenCalledWith('/models/loras/Flux.1 D/ChildDir')

    // Rename: inline root select only when multiple candidates, symlink option disabled.
    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-rename').click()
    await settle(15)
    const renameSelect = bq('folder-inline-root-select') as HTMLSelectElement
    expect(renameSelect).not.toBeNull()
    expect(renameSelect.querySelectorAll('option')).toHaveLength(3)
    const options = Array.from(renameSelect.querySelectorAll('option'))
    expect(options[2]!.disabled).toBe(true)

    // Moving focus to the inline root select must NOT cancel via blur.
    renameSelect.focus()
    await new Promise((r) => setTimeout(r, 150))
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).not.toBeNull()

    renameSelect.value = '/models/other/Flux.1 D'
    renameSelect.dispatchEvent(new Event('change', { bubbles: true }))
    const renameInput = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    renameInput.value = 'FluxRenamed'
    renameInput.dispatchEvent(new Event('input', { bubbles: true }))
    renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(30)
    expect(api.renameModelFolder).toHaveBeenCalledWith('/models/other/Flux.1 D', 'FluxRenamed')
  })

  it('rename errors stay inline with typed value preserved; unchanged name skips API; blur outside cancels', async () => {
    api.renameModelFolder.mockResolvedValue({ success: false, code: 'target_exists', error: 'Target exists' })
    await mountRail('/loras')
    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-rename').click()
    await settle(15)

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    input.value = 'ExistingSibling'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(20)
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).not.toBeNull()
    expect(input.value).toBe('ExistingSibling')
    expect(bq('folder-inline-error').textContent).toContain('already exists')

    // Unchanged name closes without calling rename API.
    api.renameModelFolder.mockClear()
    input.value = 'Flux.1 D'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(5)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(15)
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).toBeNull()
    expect(api.renameModelFolder).not.toHaveBeenCalled()

    // Blur outside cancels inline create.
    const outside = document.createElement('button')
    outside.textContent = 'Outside'
    document.body.appendChild(outside)
    bq('folder-new-root').click()
    await settle(15)
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).not.toBeNull()
    outside.focus()
    await new Promise((r) => setTimeout(r, 150))
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).toBeNull()
  })

  it('create shows no root path hint and keeps subfolder in a root that already holds the parent', async () => {
    api.fetchLoraRoots.mockResolvedValue({ roots: ['/models/loras', '/models/loras2'] })
    api.resolveFolderOnDisk.mockResolvedValue({
      success: true,
      candidates: [
        { folder_path: '/models/loras2/Flux.1 D', root: '/models/loras2', is_symlink: false },
        { folder_path: '/models/loras/Flux.1 D', root: '/models/loras', is_symlink: false },
      ],
    })
    await mountRail('/loras')
    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-new-sub').click()
    await settle(30)
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="folder-inline-target-hint"]')).toBeNull()

    // default_lora_root is '/models/loras' (or roots[0] fallback): picks the candidate root that holds parent,
    // never jumping to a root where parent does not exist. Root scanner order puts loras2 first -> picks /models/loras2
    // when default_lora_root does not match any candidate root.
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    input.value = 'Child'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(30)
    expect(api.createModelFolder).toHaveBeenCalledWith('/models/loras2/Flux.1 D/Child')
  })

  it('Enter pressed while rename candidates are still loading waits for load and submits once', async () => {
    let resolveProbe!: (v: unknown) => void
    api.resolveFolderOnDisk.mockImplementationOnce(() => new Promise((r) => { resolveProbe = r }))
    await mountRail('/loras')
    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-rename').click()
    await settle(5)

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')!
    input.value = 'QuickRename'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle(10)
    // Still waiting for resolve-folder to finish; no premature API call.
    expect(api.renameModelFolder).not.toHaveBeenCalled()

    resolveProbe({ success: true, candidates: [{ folder_path: '/models/loras/Flux.1 D', root: '/models/loras' }] })
    await settle(30)
    expect(api.renameModelFolder).toHaveBeenCalledWith('/models/loras/Flux.1 D', 'QuickRename')
  })

  it('rename on missing-on-disk or symlink-only folder warns and does not leave inline row open', async () => {
    api.resolveFolderOnDisk.mockResolvedValueOnce({ success: true, candidates: [] })
    await mountRail('/loras')
    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-rename').click()
    await settle(30)
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).toBeNull()

    api.resolveFolderOnDisk.mockResolvedValueOnce({
      success: true,
      candidates: [{ folder_path: '/link/Flux.1 D', root: '/link', is_symlink: true }],
    })
    await openMenuFor('Flux.1 D')
    bq('folder-menu-folder-rename').click()
    await settle(30)
    expect(document.body.querySelector('[data-testid="folder-inline-row"]')).toBeNull()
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

  it('6. rail does not duplicate the header duplicates/excluded entry points in a bottom card', async () => {
    await mountRail('/loras')
    expect(document.querySelector('[data-testid="folder-status-card"]')).toBeNull()
    expect(document.querySelector('[data-testid="folder-status-find-duplicates"]')).toBeNull()
    expect(document.querySelector('[data-testid="folder-status-manage-excluded"]')).toBeNull()
    expect(document.querySelector('[data-testid="folder-status-rescan"]')).toBeNull()
  })
})
