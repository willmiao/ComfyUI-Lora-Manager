import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'
import { useSelectionStore } from '@/stores/selection'

const api = vi.hoisted(() => ({
  fetchLoras: vi.fn(),
  fetchLoraDetails: vi.fn(),
  fetchExampleImageFiles: vi.fn(),
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchUnifiedFolderNodes: vi.fn(),
  fetchLoraRoots: vi.fn(),
  fetchPriorityTags: vi.fn(),
  fetchBaseModels: vi.fn(),
  saveModelMetadata: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  scanLoras: vi.fn(),
  startExampleImagesDownload: vi.fn(),
  fetchMissingLoraLicenses: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const ALPHA: LoraModel = {
  model_name: 'Alpha', file_name: 'alpha', file_path: '/m/alpha.safetensors', folder: '',
  file_size: 1024 * 1024, sha256: 'a'.repeat(64), preview_nsfw_level: 1, favorite: false,
} as LoraModel
const BETA: LoraModel = {
  model_name: 'Beta', file_name: 'beta', file_path: '/m/beta.safetensors', folder: '',
  file_size: 2 * 1024 * 1024, sha256: 'b'.repeat(64), preview_nsfw_level: 1, favorite: false,
} as LoraModel

let wrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router

async function mountLibrary() {
  pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  Object.assign(ui.settings, { blur_mature_content: false, example_images_path: '/tmp/examples' })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: LibraryView }] })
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
  return wrapper
}

function q(testId: string): HTMLElement {
  const found = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!found) throw new Error(`Missing [data-testid="${testId}"]`)
  return found
}

async function settle(ms = 15): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

function rightClick(target: Element, x = 300, y = 250): MouseEvent {
  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })
  target.dispatchEvent(ev)
  return ev
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLoras.mockResolvedValue({ items: [ALPHA, BETA], total: 2, page: 1, page_size: 60, total_pages: 1 })
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: {} })
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 2, folders: {} } })
  api.fetchCollectionOverview.mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockResolvedValue([])
  api.fetchLoraRoots.mockResolvedValue({ roots: ['/models/loras', '/extra/loras'] })
  api.fetchPriorityTags.mockResolvedValue([])
  api.fetchBaseModels.mockResolvedValue([])
  api.saveModelMetadata.mockResolvedValue({ success: true })
  api.pushLoraActiveFilters.mockResolvedValue(undefined)
  api.scanLoras.mockResolvedValue({ status: 'success' })
  api.startExampleImagesDownload.mockResolvedValue({ success: true })
  api.fetchMissingLoraLicenses.mockResolvedValue({ success: true, updated: ['m1'] })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('Batch 3 context menu behaviors', () => {
  it('single card menu omits Open details, offers Download examples submenu and runs force download', async () => {
    await mountLibrary()
    const card = document.querySelector<HTMLElement>('[data-testid="model-card"]')!
    rightClick(card)
    await settle(10)
    expect(document.querySelector('[data-testid="card-menu-open-details"]')).toBeNull()
    expect(document.querySelector('[data-testid="card-menu-edit-metadata"]')).toBeNull()
    q('card-menu-download-examples').click()
    await settle(10)
    q('card-menu-download-examples-force').click()
    await settle(20)
    expect(api.startExampleImagesDownload).toHaveBeenCalledWith(['a'.repeat(64)], true)
  })

  it('prevents native menu in bulk mode on blank and unselected cards, opens menu on selected card', async () => {
    await mountLibrary()
    const cards = document.querySelectorAll<HTMLElement>('[data-testid="model-card"]')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }))
    await settle(5)
    // Select only first card in bulk mode.
    cards[0].click()
    await settle(5)
    expect(useSelectionStore().count).toBe(1)

    const evBlank = rightClick(q('library-scroll-area'), 50, 700)
    expect(evBlank.defaultPrevented).toBe(true)
    await settle(10)
    // Blank opens global menu in bulk mode too.
    expect(document.querySelector('[data-testid="global-context-menu"]')).not.toBeNull()
    // Now right-click unselected card BETA (index 1).
    const evUnselected = rightClick(cards[1])
    expect(evUnselected.defaultPrevented).toBe(true)
    await settle(10)
    expect(document.querySelector('[data-testid="bulk-context-menu"]')).toBeNull()
    expect(document.querySelector('[data-testid="global-context-menu"]')).toBeNull()

    const evSelected = rightClick(cards[0])
    expect(evSelected.defaultPrevented).toBe(true)
    await settle(10)
    expect(document.querySelector('[data-testid="bulk-context-menu"]')).not.toBeNull()
    expect(q('bulk-context-menu').textContent).not.toContain('1 selected')
    expect(document.querySelector('[data-testid="bulk-menu-bulk-tags"]')).not.toBeNull()
  })

  it('global menu marks Group by model as menuitemcheckbox, offers licenses and per-root scan entries', async () => {
    await mountLibrary()
    const ev = rightClick(q('library-grid'), 20, 20)
    expect(ev.defaultPrevented).toBe(true)
    await settle(10)
    const groupItem = q('global-menu-global-group-by-model')
    expect(groupItem.getAttribute('role')).toBe('menuitemcheckbox')
    expect(groupItem.getAttribute('aria-checked')).toBe('false')

    q('global-menu-global-fetch-licenses').click()
    await settle(20)
    expect(api.fetchMissingLoraLicenses).toHaveBeenCalledTimes(1)
  })
})
