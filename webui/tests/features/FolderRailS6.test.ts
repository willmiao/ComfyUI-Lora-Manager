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
})
