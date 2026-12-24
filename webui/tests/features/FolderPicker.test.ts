import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import FolderPicker from '@/app/FolderPicker.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { readLibraryFilters } from '@/features/library/libraryQuery'

const api = vi.hoisted(() => ({
  fetchFolderIndex: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  fetchLoraRoots: vi.fn(),
  createModelFolder: vi.fn(),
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

async function mountPicker(initialUrl = '/loras'): Promise<void> {
  const pinia = createPinia()
  setActivePinia(pinia)
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: { template: '<div/>' } }] })
  await router.push(initialUrl)
  await router.isReady()
  wrapper = mount(FolderPicker, {
    attachTo: document.body,
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await settle(20)
}

async function openPicker(): Promise<void> {
  bq('folder-picker-trigger').click()
  await settle(30)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchFolderIndex.mockReset().mockResolvedValue({
    success: true,
    root: { count: 3, folders: { NonEmpty: { count: 3, folders: {} } } },
  })
  api.fetchUnifiedFolderNodes.mockReset().mockResolvedValue([
    { name: 'EmptyFolder', path: 'EmptyFolder', count: 0, children: [] },
  ])
  api.fetchLoraRoots.mockReset().mockResolvedValue({ roots: ['/models/loras', '/models/loras2'] })
  api.createModelFolder.mockReset().mockResolvedValue({ success: true, folder_path: '/models/loras2/CreatedDir' })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('FolderPicker narrow-screen controls', () => {
  it('shows empty folder toggle, lists unified-tree empty folders when on, and selects them into route folder', async () => {
    await mountPicker('/loras')
    await openPicker()

    const toggle = bq('folder-picker-empty-toggle')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(api.fetchUnifiedFolderNodes).toHaveBeenCalled()

    const emptyItem = Array.from(document.body.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
      (el) => el.textContent?.includes('EmptyFolder'),
    )
    expect(emptyItem).toBeTruthy()
    emptyItem!.click()
    await settle(30)
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('EmptyFolder')
  })

  it('empty folder toggle can be turned off and persists preference', async () => {
    await mountPicker('/loras')
    await openPicker()
    bq('folder-picker-empty-toggle').click()
    await settle(20)
    expect(bq('folder-picker-empty-toggle').getAttribute('aria-checked')).toBe('false')
    expect(localStorage.getItem('lora_manager_loras_showEmptyFolders')).toBe('false')
    expect(
      Array.from(document.body.querySelectorAll<HTMLElement>('[role="treeitem"]')).some((el) => el.textContent?.includes('EmptyFolder')),
    ).toBe(false)
  })

  it('New folder flow shows root selector for multiple roots, calls createModelFolder with abs path, and selects new folder', async () => {
    await mountPicker('/loras')
    await openPicker()
    bq('folder-picker-new-toggle').click()
    await settle(30)

    const select = bq('folder-picker-new-root-select') as HTMLSelectElement
    expect(select.querySelectorAll('option')).toHaveLength(2)
    select.value = '/models/loras2'
    select.dispatchEvent(new Event('change', { bubbles: true }))

    const input = bq('folder-picker-new-input') as HTMLInputElement
    input.value = 'CreatedDir'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    bq('folder-picker-new-submit').click()
    await settle(40)

    expect(api.createModelFolder).toHaveBeenCalledWith('/models/loras2/CreatedDir')
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('CreatedDir')
    // Picker closed after selecting the new folder.
    expect(document.body.querySelector('[data-testid="folder-picker-new-input"]')).toBeNull()
  })

  it('New folder flow falls back to first root when only one root is configured', async () => {
    api.fetchLoraRoots.mockResolvedValue({ roots: ['/single/root/'] })
    await mountPicker('/loras')
    await openPicker()
    bq('folder-picker-new-toggle').click()
    await settle(30)
    expect(document.body.querySelector('[data-testid="folder-picker-new-root-select"]')).toBeNull()

    const input = bq('folder-picker-new-input') as HTMLInputElement
    input.value = 'OnlyRootNew'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    bq('folder-picker-new-submit').click()
    await settle(40)

    expect(api.createModelFolder).toHaveBeenCalledWith('/single/root/OnlyRootNew')
    expect(readLibraryFilters(router.currentRoute.value.query).folder).toBe('OnlyRootNew')
  })

  it('Include subfolders toggle updates route recursive query via setRecursive', async () => {
    await mountPicker('/loras')
    await openPicker()
    const recToggle = bq('folder-picker-recursive-toggle')
    expect(recToggle.getAttribute('aria-checked')).toBe('true')

    recToggle.click()
    await settle(30)
    expect(router.currentRoute.value.query.rec).toBe('0')
    expect(localStorage.getItem('lora_manager_loras_recursiveSearch')).toBe('false')

    // Popover stays open on toggle; click again to restore recursive true.
    bq('folder-picker-recursive-toggle').click()
    await settle(30)
    expect(readLibraryFilters(router.currentRoute.value.query).recursive).toBe(true)
  })
})
