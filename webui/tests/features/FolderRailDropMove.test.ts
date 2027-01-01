import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import FolderRail from '@/app/FolderRail.vue'
import { setI18nMessagesForTests } from '@/i18n'
import { beginCardDragSession, cardDragSession, endCardDragSession } from '@/features/library/cardDragMove'
import { useSelectionStore } from '@/stores/selection'
import { useToastStore } from '@/stores/toasts'

const api = vi.hoisted(() => ({
  fetchFolderIndex: vi.fn(),
  fetchCollectionOverview: vi.fn(),
  fetchLoraRoots: vi.fn(),
  resolveFolderOnDisk: vi.fn(),
  createModelFolder: vi.fn(),
  renameModelFolder: vi.fn(),
  moveModelToFolder: vi.fn(),
  moveModelsToFolderBulk: vi.fn(),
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
let router: Router
let queryClient: QueryClient

async function settle(ms = 25): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

function dragEventOn(el: HTMLElement, type: string, clientY = 200): { event: Event; dataTransfer: { dropEffect: string } } {
  const dataTransfer = { dropEffect: '', effectAllowed: 'move', types: ['application/x-lora-manager-model-card'] }
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  Object.defineProperty(event, 'clientY', { value: clientY })
  el.dispatchEvent(event)
  return { event, dataTransfer }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  endCardDragSession()
  document.body.innerHTML = ''

  api.fetchFolderIndex.mockReset().mockResolvedValue({
    success: true,
    root: { count: 4, folders: { Style: { count: 3, folders: { Anime: { count: 1, folders: {} } } }, Sub: { count: 1, folders: {} } } },
  })
  api.fetchCollectionOverview.mockReset().mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockReset().mockResolvedValue([])
  api.fetchAllFolderPaths.mockReset().mockResolvedValue([])
  api.fetchLoraRoots.mockReset().mockResolvedValue({ roots: ['/models/loras'] })
  api.resolveFolderOnDisk.mockReset().mockImplementation(async (rel: string) => ({
    success: true,
    candidates: [{ folder_path: `/models/loras/${rel}`, root: '/models/loras' }],
  }))
  api.moveModelToFolder.mockReset().mockImplementation(async (src: string, dest: string) => ({
    success: true,
    original_file_path: src,
    new_file_path: `${dest}/${src.split('/').pop()}`,
  }))
  api.moveModelsToFolderBulk.mockReset().mockImplementation(async (srcs: string[], dest: string) => {
    const results = srcs.map((src) => ({
      success: true,
      original_file_path: src,
      new_file_path: `${dest}/${src.split('/').pop()}`,
    }))
    return { results, success_count: results.length, failure_count: 0 }
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  endCardDragSession()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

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
  await settle(25)
}

describe('FolderRail drop-to-move', () => {
  it('bulk drag onto a folder moves selected files in one bulk call, exits bulk and exits cleanly', async () => {
    await mountRail()
    const selection = useSelectionStore()
    const toasts = useToastStore()
    selection.enterBulk()
    selection.selectIds(['/models/loras/a.safetensors', '/models/loras/b.safetensors'], false)

    beginCardDragSession(['/models/loras/a.safetensors', '/models/loras/b.safetensors'], true)
    await flushPromises()
    expect(document.querySelector('[data-testid="folder-drag-hint"]')).not.toBeNull()

    const row = document.querySelector<HTMLElement>('[data-folder-rel="Style"]')!
    const over = dragEventOn(row, 'dragover')
    await flushPromises()
    expect(over.event.defaultPrevented).toBe(true)
    expect(over.dataTransfer.dropEffect).toBe('move')
    expect(row.getAttribute('data-drop-target')).toBe('true')

    const drop = dragEventOn(row, 'drop')
    expect(drop.event.defaultPrevented).toBe(true)
    expect(cardDragSession.active).toBe(false)
    await flushPromises()
    expect(row.getAttribute('data-drop-target')).toBeNull()

    await settle(40)
    expect(api.moveModelsToFolderBulk).toHaveBeenCalledTimes(1)
    expect(api.moveModelsToFolderBulk).toHaveBeenCalledWith(
      ['/models/loras/a.safetensors', '/models/loras/b.safetensors'],
      '/models/loras/Style',
      false,
    )
    expect(api.resolveFolderOnDisk).not.toHaveBeenCalled()
    expect(api.moveModelToFolder).not.toHaveBeenCalled()
    expect(selection.bulkMode).toBe(false)
    expect(selection.selected).toEqual([])
    expect(toasts.items.some((t) => t.kind === 'success')).toBe(true)
    expect(document.querySelector('[data-testid="folder-drag-hint"]')).toBeNull()
  })

  it('moves mixed-root files under their own source roots without resolving folder candidates', async () => {
    api.fetchLoraRoots.mockResolvedValue({ roots: ['/models/loras', '/models/extra'] })
    await mountRail()
    const paths = [
      '/models/loras/a.safetensors',
      '/models/loras/b.safetensors',
      '/models/extra/c.safetensors',
      '/models/extra/d.safetensors',
    ]
    beginCardDragSession(paths, true)
    const row = document.querySelector<HTMLElement>('[data-folder-rel="Style"]')!
    dragEventOn(row, 'drop')
    await settle(50)

    expect(api.resolveFolderOnDisk).not.toHaveBeenCalled()
    expect(api.moveModelToFolder).not.toHaveBeenCalled()
    expect(api.moveModelsToFolderBulk).toHaveBeenCalledTimes(2)
    expect(api.moveModelsToFolderBulk).toHaveBeenCalledWith(
      ['/models/loras/a.safetensors', '/models/loras/b.safetensors'],
      '/models/loras/Style',
      false,
    )
    expect(api.moveModelsToFolderBulk).toHaveBeenCalledWith(
      ['/models/extra/c.safetensors', '/models/extra/d.safetensors'],
      '/models/extra/Style',
      false,
    )
  })

  it('single unselected-card drag onto Root row moves via single move endpoint and keeps detail route updated', async () => {
    const oldPath = '/models/loras/Style/keep.safetensors'
    await mountRail(`/loras?model=${encodeURIComponent(oldPath)}`)
    api.moveModelToFolder.mockResolvedValueOnce({
      success: true,
      original_file_path: oldPath,
      new_file_path: '/models/loras/keep.safetensors',
    })

    beginCardDragSession([oldPath], false)
    const rootRow = document.querySelector<HTMLElement>('[data-testid="folder-root-row"]')!
    dragEventOn(rootRow, 'drop')
    await settle(40)

    expect(api.moveModelToFolder).toHaveBeenCalledWith(oldPath, '/models/loras', false)
    expect(api.moveModelsToFolderBulk).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query.model).toBe('/models/loras/keep.safetensors')
  })

  it('does not call move API when every dragged file is already directly in the target folder', async () => {
    await mountRail()
    const toasts = useToastStore()
    beginCardDragSession(['/models/loras/Style/already.safetensors'], false)
    const row = document.querySelector<HTMLElement>('[data-folder-rel="Style"]')!
    dragEventOn(row, 'drop')
    await settle(30)

    expect(api.moveModelToFolder).not.toHaveBeenCalled()
    expect(api.moveModelsToFolderBulk).not.toHaveBeenCalled()
    expect(toasts.items.some((t) => t.kind === 'info' && t.message.includes('already in the target folder'))).toBe(true)
  })

  it('expands a collapsed folder after hover delay during drag without navigating', async () => {
    await mountRail('/loras')
    const styleRow = () => document.querySelector<HTMLElement>('[data-folder-rel="Style"]')!
    const styleExpanded = () => styleRow().querySelector('button[data-folder-select]')?.getAttribute('aria-expanded')
    expect(styleExpanded()).toBe('false')
    expect(document.querySelector('[data-folder-rel="Style/Anime"]')).toBeNull()

    beginCardDragSession(['/models/loras/c.safetensors'], false)
    vi.useFakeTimers()
    dragEventOn(styleRow(), 'dragover')
    vi.advanceTimersByTime(650)
    vi.useRealTimers()
    await settle(20)

    expect(document.querySelector('[data-folder-rel="Style/Anime"]')).not.toBeNull()
    expect(styleExpanded()).toBe('true')
  })

  it('clears highlights when drag ends without drop', async () => {
    await mountRail()
    beginCardDragSession(['/models/loras/c.safetensors'], false)
    const row = document.querySelector<HTMLElement>('[data-folder-rel="Sub"]')!
    dragEventOn(row, 'dragover')
    await flushPromises()
    expect(row.getAttribute('data-drop-target')).toBe('true')

    window.dispatchEvent(new Event('dragend'))
    await flushPromises()
    expect(cardDragSession.active).toBe(false)
    expect(document.querySelector('[data-drop-target="true"]')).toBeNull()
  })
})
