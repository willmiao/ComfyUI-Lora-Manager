import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'
import { useSelectionStore } from '@/stores/selection'
import { useToastStore } from '@/stores/toasts'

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
  addModelTags: vi.fn(),
  moveModelsToFolderBulk: vi.fn(),
  moveModelToFolder: vi.fn(),
  createModelFolder: vi.fn(),
  bulkDeleteModelsByPath: vi.fn(),
  deleteModelByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
  setModelExcluded: vi.fn(),
  pushLoraActiveFilters: vi.fn(),
  replacePreview: vi.fn(),
  scanLoras: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const MODELS: LoraModel[] = [
  {
    model_name: 'Alpha', file_name: 'alpha', file_path: '/m/alpha.safetensors', folder: '', model_name_display: '',
    file_size: 1024 * 1024, sha256: 'a'.repeat(64), preview_nsfw_level: 1, favorite: false,
    civitai: { modelId: 10, name: 'V1' },
  } as LoraModel,
  {
    model_name: 'Beta', file_name: 'beta', file_path: '/m/beta.safetensors', folder: '',
    file_size: 2 * 1024 * 1024, sha256: 'b'.repeat(64), preview_nsfw_level: 1, favorite: true,
    civitai: { modelId: 20, name: 'V1' },
  } as LoraModel,
]

let wrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router

async function mountLibrary() {
  pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  Object.assign(ui.settings, { blur_mature_content: false })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: LibraryView }] })
  await router.push('/loras')
  await router.isReady()
  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  await new Promise((r) => setTimeout(r, 20))
  await flushPromises()
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function qExists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function waitForTestId<T extends HTMLElement = HTMLElement>(testId: string, timeout = 3000): Promise<T> {
  let element: T | null = null
  await vi.waitFor(() => {
    element = document.body.querySelector<T>(`[data-testid="${testId}"]`)
    expect(element).not.toBeNull()
  }, { timeout })
  return element!
}

function enterBulkViaKey(): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }))
}

async function selectCard(index: number): Promise<void> {
  const cards = document.body.querySelectorAll('[data-testid="model-card"]')
  ;(cards[index] as HTMLElement).click()
  await settle(5)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog)
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchLoras.mockReset()
  api.fetchLoras.mockResolvedValue({ items: MODELS, total: 2, page: 1, page_size: 60, total_pages: 1 })
  api.fetchLoraDetails.mockReset().mockResolvedValue({ success: true, metadata: {} })
  api.fetchExampleImageFiles.mockReset().mockResolvedValue([])
  api.fetchFolderIndex.mockReset().mockResolvedValue({ success: true, root: { count: 2, folders: {} } })
  api.fetchCollectionOverview.mockReset().mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockReset().mockResolvedValue([
    { name: 'Flux.1 D', path: 'Flux.1 D', count: 0, children: [{ name: 'style', path: 'Flux.1 D/style', count: 0, children: [] }] },
  ])
  api.fetchLoraRoots.mockReset().mockResolvedValue({ roots: ['/models/loras'] })
  api.fetchPriorityTags.mockReset().mockResolvedValue(['anime', 'style', 'character'])
  api.fetchBaseModels.mockReset().mockResolvedValue([{ name: 'FLUX.1 D', count: 5 }])
  api.saveModelMetadata.mockReset().mockResolvedValue({ success: true })
  api.addModelTags.mockReset().mockResolvedValue({ success: true })
  api.moveModelsToFolderBulk.mockReset().mockResolvedValue({ results: [], success_count: 2, failure_count: 0 })
  api.moveModelToFolder.mockReset().mockResolvedValue({ success: true, new_file_path: '/models/loras/Flux.1 D/alpha.safetensors' })
  api.createModelFolder.mockReset().mockResolvedValue({ success: true })
  api.bulkDeleteModelsByPath.mockReset().mockResolvedValue({ success: true, deleted_count: 2, batch_id: 'b1' })
  api.deleteModelByPath.mockReset().mockResolvedValue({ success: true, batch_id: 'b-solo' })
  api.undoDeleteBatch.mockReset().mockResolvedValue({ success: true })
  api.setModelExcluded.mockReset().mockResolvedValue({ success: true })
  api.pushLoraActiveFilters.mockReset().mockResolvedValue(undefined)
  api.replacePreview.mockReset().mockResolvedValue({ success: true })
  api.scanLoras.mockReset().mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
})

describe('LibraryView S2 bulk & lifecycle integration', () => {
  it('shows compact bulk toolbar strip without floating Bulk bar at 0 selected and preserves selection across filter changes (D4)', async () => {
    await mountLibrary()
    enterBulkViaKey()
    await settle(5)
    expect(byTestIdExists('bulk-action-bar')).toBe(false)
    expect(byTestIdExists('bulk-actions-trigger')).toBe(true)
    expect(byTestIdExists('bulk-selected-count')).toBe(true)

    const selection = useSelectionStore()
    await selectCard(0)
    expect(selection.count).toBe(1)
    expect(q('bulk-selected-count').textContent).toContain('1')
    await router.replace({ path: '/loras', query: { q: 'alpha' } })
    await settle(10)
    expect(selection.count).toBe(1)
  })

  it('runs bulk Add tags via BulkTagsDialog with priority suggestions and auto-exits bulk', async () => {
    await mountLibrary()
    enterBulkViaKey()
    await selectCard(0)
    await selectCard(1)
    q('bulk-actions-trigger').click()
    await settle(5)
    q('bulk-menu-bulk-tags').click()
    await waitForTestId('bulk-tags-dialog')

    const input = q<HTMLInputElement>('bulk-tags-input')
    input.value = 'neon'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle(5)
    q<HTMLButtonElement>('bulk-tags-submit').click()
    await settle(30)

    expect(api.addModelTags).toHaveBeenCalledTimes(2)
    expect(api.addModelTags).toHaveBeenCalledWith('/m/alpha.safetensors', ['neon'])
    expect(useSelectionStore().bulkMode).toBe(false)
  })

  it('supports Replace tags mode via save-metadata', async () => {
    await mountLibrary()
    enterBulkViaKey()
    await selectCard(0)
    q('bulk-actions-trigger').click()
    await settle(5)
    q('bulk-menu-bulk-tags').click()
    ;(await waitForTestId('bulk-tags-mode-replace')).click()
    await settle(5)
    const input = q<HTMLInputElement>('bulk-tags-input')
    input.value = 'replaced-tag'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(5)
    q<HTMLButtonElement>('bulk-tags-submit').click()
    await settle(30)
    expect(api.saveModelMetadata).toHaveBeenCalledWith('/m/alpha.safetensors', { tags: ['replaced-tag'] })
  })

  it('runs bulk Move via MoveModelDialog using targetPath and exits bulk', async () => {
    await mountLibrary()
    enterBulkViaKey()
    await selectCard(0)
    await selectCard(1)
    q('bulk-actions-trigger').click()
    await settle(5)
    q('bulk-menu-bulk-move').click()
    for (let i = 0; i < 60 && !qExists('move-model-dialog'); i++) {
      await settle(15)
    }
    expect(qExists('move-model-dialog')).toBe(true)

    // Select folder node in tree if expanded, else root path target preview already non-empty.
    const nodes = document.body.querySelectorAll('[data-testid="move-tree-node"]')
    if (nodes.length > 1) (nodes[1] as HTMLButtonElement).click()
    await settle(5)
    q<HTMLButtonElement>('move-submit').click()
    await settle(30)

    expect(api.moveModelsToFolderBulk).toHaveBeenCalledTimes(1)
    const [paths, target, useDef] = api.moveModelsToFolderBulk.mock.calls[0]!
    expect(paths).toEqual(['/m/alpha.safetensors', '/m/beta.safetensors'])
    expect(target).toBeTruthy()
    expect(typeof useDef).toBe('boolean')
    expect(useSelectionStore().bulkMode).toBe(false)
  })

  it('deletes selected models via bulk-delete and Undo action toast restores batches', async () => {
    await mountLibrary()
    enterBulkViaKey()
    await selectCard(0)
    await selectCard(1)
    q('bulk-actions-trigger').click()
    await settle(5)
    q('bulk-menu-bulk-delete').click()
    await settle(5)
    expect(qExists('model-confirm-dialog')).toBe(true)
    q('model-confirm-accept').click()
    await settle(30)

    expect(api.bulkDeleteModelsByPath).toHaveBeenCalledWith(['/m/alpha.safetensors', '/m/beta.safetensors'])
    const toast = useToastStore()
    const withAction = toast.items.find((item) => item.actionLabel && item.onAction)
    expect(withAction).toBeTruthy()
    await withAction!.onAction!()
    expect(api.undoDeleteBatch).toHaveBeenCalledWith('b1')
  })

  it('partial bulk delete reports real deleted count and keeps only failed items selected', async () => {
    api.bulkDeleteModelsByPath.mockResolvedValueOnce({
      success: true,
      total_deleted: 1,
      total_attempted: 2,
      batch_id: 'b1',
      undo_expires_in_ms: 18000,
      results: [
        { file_path: '/m/alpha.safetensors', success: true },
        { file_path: '/m/beta.safetensors', success: false, error: 'file locked' },
      ],
    })
    await mountLibrary()
    enterBulkViaKey()
    await selectCard(0)
    await selectCard(1)
    q('bulk-actions-trigger').click()
    await settle(5)
    q('bulk-menu-bulk-delete').click()
    await settle(5)
    q('model-confirm-accept').click()
    await settle(30)

    const selection = useSelectionStore()
    expect(selection.count).toBe(1)
    expect(selection.selected).toContain('/m/beta.safetensors')
    expect(selection.selected).not.toContain('/m/alpha.safetensors')
    expect(selection.bulkMode).toBe(true)

    const toast = useToastStore()
    const partial = toast.items.find((item) => item.message.includes('Deleted 1 of 2 items'))
    expect(partial).toBeTruthy()
    expect(partial!.kind).toBe('warning')
    expect(partial!.fixedDeadline).toBe(true)
    expect(partial!.duration).toBe(18000)
  })

  it('opens single Delete and Exclude confirms from card context menu', async () => {
    await mountLibrary()
    const card = document.body.querySelector('[data-testid="model-card"]')!
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(5)
    q('card-menu-delete').click()
    await settle(5)
    q('model-confirm-accept').click()
    await settle(20)
    expect(api.deleteModelByPath).toHaveBeenCalledWith('/m/alpha.safetensors')

    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(5)
    q('card-menu-exclude').click()
    await settle(5)
    q('model-confirm-accept').click()
    await settle(20)
    expect(api.setModelExcluded).toHaveBeenCalledWith('/m/alpha.safetensors', true)
  })

  it('opens bulk right-click menu only on already-selected cards in bulk mode', async () => {
    await mountLibrary()
    enterBulkViaKey()
    await selectCard(0)
    const cards = document.body.querySelectorAll('[data-testid="model-card"]')
    // Unselected card right-click: no menu.
    ;(cards[1] as HTMLElement).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(5)
    expect(qExists('bulk-context-menu')).toBe(false)
    // Selected card right-click: Bulk menu opens with bulk actions.
    ;(cards[0] as HTMLElement).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle(5)
    expect(qExists('bulk-context-menu')).toBe(true)
    expect(qExists('bulk-menu-bulk-tags')).toBe(true)
  })

  it('marquee selection picks intersecting cards after >=100ms hold', async () => {
    await mountLibrary()
    const scrollEl = q('library-scroll-area')
    expect(scrollEl).toBeTruthy()
    const cards = Array.from(document.body.querySelectorAll<HTMLElement>('[data-testid="model-card"]'))
    cards[0]!.getBoundingClientRect = () => ({ left: 10, top: 10, right: 80, bottom: 90, width: 70, height: 80 } as DOMRect)
    cards[1]!.getBoundingClientRect = () => ({ left: 120, top: 10, right: 190, bottom: 90, width: 70, height: 80 } as DOMRect)
    cards.forEach((c) => { c.dataset.filePath = c.getAttribute('data-file-path') || '' })

    let nowVal = 1000
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowVal)
    try {
      // Dispatch on blank background inside scrollEl (padding edge).
      scrollEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 5, clientY: 5 }))
      nowVal = 1005 // only 5ms hold -> not yet marquee
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 8 }))
      expect(qExists('marquee-box')).toBe(false)

      nowVal = 1150 // 150ms hold -> marquee begins
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 95, clientY: 95 }))
      await settle(0)
      expect(qExists('marquee-box')).toBe(true)
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))

      expect(useSelectionStore().isSelected('/m/alpha.safetensors')).toBe(true)
      expect(useSelectionStore().isSelected('/m/beta.safetensors')).toBe(false)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('keeps marquee anchored in scroll content when the grid scrolls', async () => {
    await mountLibrary()
    const scrollEl = q('library-scroll-area')
    const cards = Array.from(document.body.querySelectorAll<HTMLElement>('[data-testid="model-card"]'))
    const rect = (left: number, top: number, right: number, bottom: number) =>
      ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) }) as DOMRect
    scrollEl.getBoundingClientRect = () => rect(50, 100, 1000, 700)
    cards[0]!.getBoundingClientRect = () => rect(60, 110, 130, 190)
    cards[1]!.getBoundingClientRect = () => rect(170, 110, 240, 190)

    let nowVal = 1000
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowVal)
    try {
      scrollEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 55, clientY: 105 }))
      nowVal = 1150
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 145, clientY: 195 }))
      await settle(0)
      expect(useSelectionStore().isSelected('/m/alpha.safetensors')).toBe(true)
      expect(useSelectionStore().isSelected('/m/beta.safetensors')).toBe(false)

      // Scroll down: viewport positions move, but the marquee stays anchored to
      // the same content coordinates and the scrolled-out card remains selected.
      scrollEl.scrollTop = 100
      cards[0]!.getBoundingClientRect = () => rect(60, 10, 130, 90)
      cards[1]!.getBoundingClientRect = () => rect(170, 10, 240, 90)
      scrollEl.dispatchEvent(new Event('scroll'))
      await settle(0)
      expect(useSelectionStore().isSelected('/m/alpha.safetensors')).toBe(true)
      expect(useSelectionStore().isSelected('/m/beta.safetensors')).toBe(false)
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('shows library back-to-top after scrolling, scrolls to top on click, and avoids docked FilterInspector', async () => {
    const prevInnerWidth = window.innerWidth
    window.innerWidth = 1800
    try {
      await mountLibrary()
      const scrollEl = q('library-scroll-area')
      Object.defineProperty(scrollEl, 'clientHeight', { value: 800, configurable: true })
      const button = q('back-to-top')
      expect(button.classList.contains('invisible')).toBe(true)

      scrollEl.scrollTop = 500
      scrollEl.dispatchEvent(new Event('scroll'))
      await settle(5)
      expect(q('back-to-top').classList.contains('visible')).toBe(true)

      // Click falls back to scrollTop = 0 in jsdom (Element.scrollTo is undefined).
      q('back-to-top').click()
      await settle(5)
      expect(scrollEl.scrollTop).toBe(0)
      expect(q('back-to-top').classList.contains('invisible')).toBe(true)

      // Docked FilterInspector (352px wide): button shifts to 352 + 20px from the right.
      const ui = useUiStore()
      ui.filterPanelOpen = true
      await settle(5)
      expect(q('back-to-top').className).toContain('right-[372px]')
      ui.filterPanelOpen = false
      await settle(5)
      expect(q('back-to-top').className).toContain('right-5')
    } finally {
      window.innerWidth = prevInnerWidth
    }
  })
})

function byTestIdExists(testId: string): boolean {
  return qExists(testId)
}
