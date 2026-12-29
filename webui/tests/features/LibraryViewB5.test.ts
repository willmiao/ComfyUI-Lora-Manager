import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import LibraryView from '@/features/library/LibraryView.vue'
import ModelConfirmDialog from '@/features/library/components/ModelConfirmDialog.vue'
import { setI18nMessagesForTests } from '@/i18n'
import type { LoraModel } from '@/api/types'
import { useUiStore } from '@/stores/ui'
import { useSelectionStore } from '@/stores/selection'
import { useToastStore } from '@/stores/toasts'
import enCatalog from '../../../locales/en.json'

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
  pushLoraActiveFilters: vi.fn(),
  moveModelsToFolderBulk: vi.fn(),
  moveModelToFolder: vi.fn(),
  setModelExcluded: vi.fn(),
  openExampleImagesFolder: vi.fn(),
  fetchExcludedLoras: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  ...api,
}))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const A: LoraModel = {
  model_name: 'A', file_name: 'a', file_path: '/m/a.safetensors', folder: '',
  file_size: 1024, sha256: 'a'.repeat(64), preview_nsfw_level: 1, images: ['x'],
} as unknown as LoraModel
const B: LoraModel = {
  model_name: 'B', file_name: 'b', file_path: '/m/b.safetensors', folder: '',
  file_size: 1024, sha256: 'b'.repeat(64), preview_nsfw_level: 1, images: ['x'],
} as unknown as LoraModel

let wrapper: VueWrapper | null = null
let pinia: Pinia
let queryClient: QueryClient
let router: Router

async function mountLibrary() {
  pinia = createPinia()
  setActivePinia(pinia)
  Object.assign(useUiStore().settings, { blur_mature_content: false })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/loras', component: LibraryView }] })
  await router.push('/loras')
  await router.isReady()
  wrapper = mount(LibraryView, {
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
      stubs: {
        FilterInspector: true,
        DuplicatesWorkspace: true,
        ModelDetailSheet: true,
        FilenameTemplateDialog: {
          props: ['open', 'filePaths'],
          template: '<div data-testid="ft-stub" :data-paths="JSON.stringify(filePaths)"></div>',
        },
        MoveModelDialog: {
          props: ['open'],
          emits: ['move'],
          template: '<button v-if="open" data-testid="move-stub-submit" @click="$emit(\'move\', { targetPath: \'/m/dest\', useDefaultPaths: false })">Go</button>',
        },
      },
    },
  })
  await settle(25)
  return wrapper
}

function q(testId: string): HTMLElement {
  const el = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

async function settle(ms = 20): Promise<void> {
  await flushPromises()
  await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLoras.mockResolvedValue({ items: [A, B], total: 2, page: 1, page_size: 60, total_pages: 1 })
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: {} })
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchFolderIndex.mockResolvedValue({ success: true, root: { count: 2, folders: {} } })
  api.fetchCollectionOverview.mockResolvedValue({ data: {} })
  api.fetchUnifiedFolderNodes.mockResolvedValue([])
  api.fetchLoraRoots.mockResolvedValue({ roots: ['/m'] })
  api.fetchPriorityTags.mockResolvedValue([])
  api.fetchBaseModels.mockResolvedValue([])
  api.pushLoraActiveFilters.mockResolvedValue(undefined)
  api.setModelExcluded.mockResolvedValue({ success: true })
  api.openExampleImagesFolder.mockResolvedValue({ success: true })
  api.fetchExcludedLoras.mockResolvedValue({ items: [A], total: 1, total_pages: 1, page: 1 })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ has_images: false }) }))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Batch 5 LibraryView move feedback and example access dialog', () => {
  it('on partial bulk move failure keeps failed items selected, keeps dialog open, and shows reason + filenames', async () => {
    await mountLibrary()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }))
    await settle(5)
    const cards = document.querySelectorAll<HTMLElement>('[data-testid="model-card"]')
    cards[0]!.click()
    cards[1]!.click()
    await settle(5)
    expect(useSelectionStore().count).toBe(2)

    // Right-click first selected card -> bulk menu -> Move to folder…
    cards[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 200 }))
    await settle(10)
    q('bulk-menu-bulk-move').click()
    await settle(10)

    api.moveModelsToFolderBulk.mockResolvedValue({
      success_count: 1,
      failure_count: 1,
      results: [
        { success: true, original_file_path: '/m/a.safetensors' },
        { success: false, original_file_path: '/m/b.safetensors', message: 'Permission denied' },
      ],
    })
    q('move-stub-submit').click()
    await settle(30)

    // Dialog remains open and only failed item B is selected.
    expect(q('move-stub-submit')).not.toBeNull()
    expect(useSelectionStore().selected).toEqual(['/m/b.safetensors'])
    const toasts = useToastStore().items
    const warn = toasts.find((t) => t.kind === 'warning' || t.message.includes('Permission denied'))
    expect(warn?.message).toContain('b.safetensors')
    expect(warn?.message).toContain('Permission denied')
  })

  it('renders Example access choices as two stacked wide rows with icon and description subtitles', async () => {
    await mountLibrary()
    const card = document.querySelector<HTMLElement>('[data-testid="model-card"]')!
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }))
    await settle(10)
    q('card-menu-open-example-images').click()
    await settle(20)

    const dialog = q('example-access-dialog')
    const dl = q('example-access-download')
    const im = q('example-access-import')
    expect(dl.className).toContain('w-full')
    expect(im.className).toContain('w-full')
    expect(dl.parentElement!.className).toContain('flex-col')
    expect(dl.textContent).toContain('Save remote examples locally')
    expect(im.textContent).toContain('Add your own custom examples')
    expect(dialog.textContent).not.toContain('Remote examples are still viewable')
    expect(dialog.textContent).toContain('Local example images')
  })

  it('bulk Apply filename template menu item opens template dialog scoped to selected paths', async () => {
    await mountLibrary()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }))
    await settle(5)
    const cards = document.querySelectorAll<HTMLElement>('[data-testid="model-card"]')
    cards[0]!.click()
    cards[1]!.click()
    await settle(5)
    await pClick('bulk-actions-trigger')
    q('bulk-menu-bulk-apply-template').click()
    await settle(20)
    expect(JSON.parse(q('ft-stub').getAttribute('data-paths') || '[]')).toEqual([
      '/m/a.safetensors',
      '/m/b.safetensors',
    ])
  })

  it('Excluded right-click uses full card menu with Restore in place of Exclude', async () => {
    await mountLibrary()
    ;(document.querySelector('button[aria-label="More actions"]') as HTMLElement).click()
    await settle(10)
    q('global-menu-global-excluded').click()
    await settle(25)
    const exCard = document.querySelector<HTMLElement>('[data-testid="excluded-grid"] [data-file-path]') || document.querySelector<HTMLElement>('[data-testid="excluded-card"]')!
    exCard.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 200 }))
    await settle(15)
    expect(document.querySelector('[data-testid="excluded-card-context-menu"]')).not.toBeNull()
    expect(q('card-menu-restore').textContent).toContain('Restore')
    expect(document.querySelector('[data-testid="card-menu-exclude"]')).toBeNull()
    expect(document.querySelector('[data-testid="card-menu-copy-syntax"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="card-menu-open-example-images"]')).not.toBeNull()
    q('card-menu-restore').click()
    await settle(25)
    expect(api.setModelExcluded).toHaveBeenCalledWith('/m/a.safetensors', false)
  })
})

async function pClick(testId: string): Promise<void> {
  q(testId).click()
  await settle(10)
}

describe('ModelConfirmDialog Batch 5 tokens & copy', () => {
  it('uses token overlay, danger solid accept, portrait thumb and exclude non-destructive hint', async () => {
    wrapper = mount(ModelConfirmDialog, {
      attachTo: document.body,
      props: { open: true, kind: 'exclude', modelName: 'M', previewUrl: '/p.png' },
    })
    await flushPromises()
    const overlay = q('model-confirm-overlay') || (document.body.firstElementChild as HTMLElement)
    expect(document.body.querySelector('.bg-\\[var\\(--lm-overlay\\)\\]')).not.toBeNull()
    const accept = q('model-confirm-accept')
    expect(accept.className).toContain('h-[34px]')
    expect(document.body.textContent).toContain('Files stay on disk')
    const img = document.querySelector('img')!
    expect(img.className).toContain('w-[52px]')
    expect(img.className).toContain('object-top')
  })

  it('uses bg-danger-solid token for delete accept instead of hardcoded hex', async () => {
    wrapper = mount(ModelConfirmDialog, {
      attachTo: document.body,
      props: { open: true, kind: 'delete', modelName: 'M' },
    })
    await flushPromises()
    const accept = q('model-confirm-accept')
    expect(accept.className).toContain('bg-danger-solid')
    expect(accept.className).not.toContain('#b6535c')
  })
})
