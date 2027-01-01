import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import FolderRail from '@/app/FolderRail.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { buildFolderMenuItems } from '@/features/library/folderActions'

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
  fetchAllFolderPaths: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))

let wrapper: VueWrapper | null = null
let queryClient: QueryClient

async function settle(ms = 15): Promise<void> {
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
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/loras', component: { template: '<div/>' } }],
  })
  await router.push(initialUrl)
  await router.isReady()
  wrapper = mount(FolderRail, {
    attachTo: document.body,
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await settle(30)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchFolderIndex.mockReset().mockResolvedValue({
    success: true,
    root: { count: 3, folders: { 'Flux.1 D': { count: 3, folders: {} } } },
  })
  api.fetchCollectionOverview.mockReset().mockResolvedValue({ data: {} })
  api.fetchLoraRoots.mockReset().mockResolvedValue({ roots: ['/models/loras', '/models/loras2'] })
  api.resolveFolderOnDisk.mockReset().mockResolvedValue({
    success: true,
    candidates: [{ folder_path: '/models/loras/Flux.1 D', root: '/models/loras' }],
  })
  api.createModelFolder.mockReset().mockResolvedValue({ success: true })
  api.renameModelFolder.mockReset().mockResolvedValue({ success: true })
  api.scanLoras.mockReset().mockResolvedValue({ success: true })
  api.refreshLoraUpdates.mockReset().mockResolvedValue({ success: true, records: [], events: [] })
  api.fetchUnifiedFolderNodes.mockReset().mockResolvedValue([])
  api.fetchAllFolderPaths.mockReset().mockResolvedValue([])
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('FolderRail context menu and View options (Batch 3)', () => {
  it('buildFolderMenuItems omits folder-open, separates red delete from rename, and adds icons', () => {
    const items = buildFolderMenuItems({ folderRel: 'Flux.1 D', isRoot: false })
    const ids = items.map((i) => i.id)
    expect(ids).not.toContain('folder-open')
    expect(ids).toEqual([
      'folder-scan',
      'folder-check-updates',
      'apply-template',
      'folder-new-sub',
      'folder-rename',
      'delete-folder',
    ])
    expect(items.every((i) => Boolean(i.icon))).toBe(true)
    const groups = Object.fromEntries(items.map((i) => [i.id, i.group]))
    expect(groups['folder-scan']).toBe(0)
    expect(groups['folder-check-updates']).toBe(0)
    expect(groups['apply-template']).toBe(0)
    expect(groups['folder-new-sub']).toBe(1)
    expect(groups['folder-rename']).toBe(1)
    expect(groups['delete-folder']).toBeGreaterThan(groups['folder-rename']!)
    expect(items.find((i) => i.id === 'delete-folder')?.danger).toBe(true)

    const rootItems = buildFolderMenuItems({ folderRel: '', isRoot: true })
    expect(rootItems.map((i) => i.id)).toEqual(['folder-scan', 'folder-new-sub'])
    expect(rootItems.map((i) => i.group)).toEqual([0, 1])
    expect(rootItems.every((i) => Boolean(i.icon))).toBe(true)
  })

  it('right-click on Root row prevents native menu and opens root context menu without Open/Delete', async () => {
    await mountRail('/loras')
    const rootRow = document.querySelector<HTMLElement>('[data-testid="folder-root-row"]')!
    // Non-bubbling synthetic cancelable contextmenu must still be handled on the row itself.
    const evt = new MouseEvent('contextmenu', { bubbles: false, cancelable: true, clientX: 40, clientY: 60 })
    rootRow.dispatchEvent(evt)
    await settle(10)

    expect(evt.defaultPrevented).toBe(true)
    expect(document.querySelector('[data-testid="folder-context-menu"]')).not.toBeNull()
    expect(bq('folder-menu-folder-scan')).toBeTruthy()
    expect(bq('folder-menu-folder-new-sub')).toBeTruthy()
    expect(document.querySelector('[data-testid="folder-menu-folder-open"]')).toBeNull()
    expect(document.querySelector('[data-testid="folder-menu-delete-folder"]')).toBeNull()
    expect(bq('folder-menu-folder-scan').querySelector('svg')).not.toBeNull()
    expect(bq('folder-menu-folder-new-sub').querySelector('svg')).not.toBeNull()

    // Root scan scans all lora roots (no folder filter).
    bq('folder-menu-folder-scan').click()
    await settle(15)
    expect(api.scanLoras).toHaveBeenCalledWith(expect.objectContaining({ folder: null }))
  })

  it('Root context menu New subfolder inserts inline tree row without modal or root picker', async () => {
    await mountRail('/loras')
    const rootRow = document.querySelector<HTMLElement>('[data-testid="folder-root-row"]')!
    rootRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: false, cancelable: true }))
    await settle(10)
    bq('folder-menu-folder-new-sub').click()
    await settle(20)

    const inlineRow = document.querySelector<HTMLElement>('[data-testid="folder-inline-row"]')
    expect(inlineRow).not.toBeNull()
    expect(inlineRow?.closest('[data-testid="folder-tree-list"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="folder-inline-dialog"]')).toBeNull()
    expect(document.querySelector('[data-testid="folder-inline-root-select"]')).toBeNull()

    const input = bq('folder-inline-input')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle(10)
    expect(document.querySelector('[data-testid="folder-inline-row"]')).toBeNull()
  })

  it('normal folder context menu has no Open folder item and separates Delete from Rename', async () => {
    await mountRail('/loras')
    const row = document.querySelector<HTMLElement>('[data-folder-rel="Flux.1 D"]')!
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: false, cancelable: true }))
    await settle(10)

    const menu = bq('folder-context-menu')
    expect(menu.textContent).not.toContain('Open folder')
    expect(document.querySelector('[data-testid="folder-menu-folder-open"]')).toBeNull()

    const rename = bq('folder-menu-folder-rename')
    const del = bq('folder-menu-delete-folder')
    expect(rename.querySelector('svg')).not.toBeNull()
    expect(del.className).toContain('text-danger')
    expect(del.previousElementSibling?.getAttribute('role')).toBe('separator')
  })

  it('View options items use lm-t-menu, checkboxes keep menu open, and Escape restores focus', async () => {
    await mountRail('/loras')
    const trigger = bq('sidebar-view-options')
    trigger.click()
    await settle(5)
    const menu = bq('sidebar-view-options-menu')
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'))
    expect(items.length).toBe(4)
    for (const item of items) {
      expect(item.className).toContain('lm-t-menu')
      expect(item.className).not.toContain('lm-t-label')
    }
    // Reused classic locale key (translated in non-en locales).
    expect(bq('view-mode-list').textContent).toContain('List view')
    expect(bq('view-mode-list').textContent).not.toContain('flat paths')

    // Checkbox toggle keeps menu open so preferences can be combined.
    const emptyToggle = bq('toggle-show-empty-folders')
    expect(emptyToggle.getAttribute('aria-checked')).toBe('true')
    emptyToggle.click()
    await settle(5)
    expect(document.querySelector('[data-testid="sidebar-view-options-menu"]')).not.toBeNull()
    expect(bq('toggle-show-empty-folders').getAttribute('aria-checked')).toBe('false')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle(10)
    expect(document.querySelector('[data-testid="sidebar-view-options-menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})
