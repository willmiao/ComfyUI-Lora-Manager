import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import { makeDetailMetadata, makeListModel, makeSettings } from './sheetFixtures'
import { resetI18n } from '../components/fixtures'
import type { LoraDetailMetadata } from '@/api/types'
import { useUiStore } from '@/stores/ui'

const api = vi.hoisted(() => ({
  fetchLoraDetails: vi.fn(),
  fetchCivitaiVersions: vi.fn(),
  fetchLoraUpdateVersionsRecord: vi.fn().mockResolvedValue({ modelId: 667004, shouldIgnore: false, hasUpdate: false, versions: [] }),
  fetchExampleImageFiles: vi.fn(),
  fetchMediaBlob: vi.fn(),
  setPreviewFromUrl: vi.fn(),
  replacePreview: vi.fn(),
  setExampleNsfwLevel: vi.fn(),
  deleteExampleImage: vi.fn(),
  importExampleImages: vi.fn(),
  openModelFileLocation: vi.fn().mockResolvedValue({ success: true }),
  calculateModelHash: vi.fn().mockResolvedValue({ success: true, sha256: 'c660c4c5530123456789abcdef8024f9', hash_status: 'completed' }),
  fetchBaseModels: vi.fn(),
  saveModelMetadata: vi.fn(),
  fetchCreators: vi.fn(),
  fetchTrainedWords: vi.fn(),
  fetchModelSources: vi.fn(),
  renameModelFile: vi.fn(),
  relinkModelCivitai: vi.fn(),
  setModelSourceUrl: vi.fn(),
  deleteModelByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
  fetchPriorityTags: vi.fn(),
}))

const wf = vi.hoisted(() => ({
  fetchWorkflowRegistry: vi.fn(),
  sendImageToWorkflow: vi.fn(),
  addNodeClassExclusion: vi.fn(),
  resolveImageSendTargetKeys: vi.fn(),
  updateLoraCode: vi.fn(),
}))

vi.mock('@/api/lora', () => api)
vi.mock('@/api/workflow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workflow')>()
  return { ...actual, ...wf }
})
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const FILE = '/m/test_model.safetensors'
let wrappers: VueWrapper[] = []
let clients: QueryClient[] = []

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await new Promise((r) => setTimeout(r, 10))
  await flushPromises()
}

async function mountSheet(settingsOverrides: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useUiStore().settings.standalone_mode = Boolean(settingsOverrides.standalone_mode)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  clients.push(queryClient)
  const wrapper = mount(ModelDetailSheet, {
    props: { open: true, filePath: FILE, initialModel: makeListModel(), settings: makeSettings(settingsOverrides), hasPrev: true, hasNext: true },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await settle()
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

async function click(el: HTMLElement): Promise<void> {
  el.click()
  await settle()
}

beforeEach(() => {
  resetI18n()
  localStorage.clear()
  document.body.innerHTML = ''
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLoraDetails.mockResolvedValue({ success: true, metadata: makeDetailMetadata() })
  api.fetchCivitaiVersions.mockResolvedValue({ success: true, data: [] })
  api.fetchExampleImageFiles.mockResolvedValue([])
  api.fetchMediaBlob.mockResolvedValue(new Blob())
  api.fetchBaseModels.mockResolvedValue([{ name: 'FLUX.1 D' }, { name: 'Pony' }])
  api.saveModelMetadata.mockResolvedValue({ success: true })
  api.fetchCreators.mockResolvedValue({ creators: [], total: 0, libraryTotal: 0 })
  api.fetchTrainedWords.mockResolvedValue({ trainedWords: [], classTokens: [] })
  api.fetchModelSources.mockResolvedValue([])
  api.renameModelFile.mockResolvedValue({ success: true, new_file_path: '/m/renamed_stem.safetensors' })
  api.relinkModelCivitai.mockResolvedValue({ success: true })
  api.setModelSourceUrl.mockResolvedValue({ success: true })
  api.deleteModelByPath.mockResolvedValue({ success: true, batch_id: 'b1' })
  api.undoDeleteBatch.mockResolvedValue({ success: true })
  api.fetchPriorityTags.mockResolvedValue([])
  api.fetchModelSources.mockResolvedValue([])
  api.fetchCreators.mockResolvedValue({ creators: [], total: 0, libraryTotal: 0 })
  api.fetchTrainedWords.mockResolvedValue({ trainedWords: [], classTokens: [] })

  for (const fn of Object.values(wf)) fn.mockReset()
  wf.fetchWorkflowRegistry.mockResolvedValue({
    '5': { id: 5, type: 'LoadImage', title: 'Load Image', comfy_class: 'LoadImage', capabilities: { has_image_widget: true } },
  })
  wf.resolveImageSendTargetKeys.mockImplementation((nodes) => {
    const keys = Object.keys(nodes || {}).filter((k) => nodes[k]?.capabilities?.has_image_widget)
    return { keys }
  })
  wf.sendImageToWorkflow.mockResolvedValue({ success: true })
  wf.updateLoraCode.mockResolvedValue({ success: true })
  wf.addNodeClassExclusion.mockResolvedValue([])
})

afterEach(() => {
  for (const w of wrappers) w.unmount()
  for (const c of clients) c.clear()
  wrappers = []
  clients = []
  document.body.innerHTML = ''
})

describe('ModelDetailSheet S4 native metadata, rename, link and image send', () => {
  it('bridges pendingEditPath + section into Overview inline Notes editor and saves via saveModelMetadata', async () => {
    await mountSheet()
    useUiStore().pendingEditSection = 'notes'
    useUiStore().pendingEditPath = FILE
    await settle()
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
    expect(useUiStore().pendingEditPath).toBe('')
    expect(useUiStore().pendingEditSection).toBe('')

    const notes = q<HTMLTextAreaElement>('detail-notes-input')
    notes.value = 'S4 inline note'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    await click(q<HTMLButtonElement>('detail-notes-save'))
    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    expect(api.saveModelMetadata.mock.calls[0]).toEqual([FILE, { notes: 'S4 inline note' }])
    expect(document.body.querySelector('[data-testid="detail-notes-input"]')).toBeNull()
  })

  it('keeps inline editor open and shows persistent error when inline Save fails', async () => {
    api.saveModelMetadata.mockRejectedValueOnce(new Error('Disk full'))
    await mountSheet()
    useUiStore().pendingEditSection = 'notes'
    useUiStore().pendingEditPath = FILE
    await settle()
    const notes = q<HTMLTextAreaElement>('detail-notes-input')
    notes.value = 'will fail'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q<HTMLButtonElement>('detail-notes-save'))
    expect(document.body.querySelector('[data-testid="detail-notes-error"]')?.textContent).toContain('Disk full')
    expect(document.body.querySelector('[data-testid="detail-notes-input"]')).not.toBeNull()
  })

  it('bridges file section to inline rename and emits path-changed with new_file_path', async () => {
    const w = await mountSheet()
    useUiStore().pendingEditSection = 'file'
    useUiStore().pendingEditPath = FILE
    await settle()
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
    const input = q<HTMLInputElement>('detail-file-name-input')
    input.value = 'renamed_stem'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-file-name-save'))

    expect(api.renameModelFile).toHaveBeenCalledWith(FILE, 'renamed_stem')
    expect(w.emitted('path-changed')).toEqual([['/m/renamed_stem.safetensors']])
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
  })

  it('bridges triggers section to inline chips editor without stacking a second modal and Escape closes only editor', async () => {
    await mountSheet()
    useUiStore().pendingEditSection = 'triggers'
    useUiStore().pendingEditPath = FILE
    await settle()
    expect(document.body.querySelector('[data-testid="detail-trigger-chip-input"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
    expect(document.querySelectorAll('[role="dialog"]').length).toBe(1)

    document.body.querySelector('[data-testid="detail-trigger-chip-input"]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(document.body.querySelector('[data-testid="detail-trigger-chip-input"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-sheet"]')).not.toBeNull()
  })

  it('drops an image file onto Stage to upload an independent local cover preview', async () => {
    api.replacePreview.mockResolvedValueOnce({
      success: true,
      preview_url: '/loras_static/images/dropped-cover.png',
      preview_nsfw_level: 1,
      preview_source: { type: 'upload' },
    })
    await mountSheet()
    const hero = q('detail-hero')
    const dt = { types: ['Files'], dropEffect: 'copy', files: [new File(['img'], 'cover.png', { type: 'image/png' })] }
    const fireDrag = (type: string) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'dataTransfer', { value: dt })
      hero.dispatchEvent(ev)
    }
    fireDrag('dragover')
    await settle()
    expect(document.body.querySelector('[data-testid="detail-stage-drop-overlay"]')).not.toBeNull()

    fireDrag('drop')
    await settle()
    expect(api.replacePreview).toHaveBeenCalledTimes(1)
    expect(api.replacePreview.mock.calls[0]?.[0]).toBe(FILE)
    expect((api.replacePreview.mock.calls[0]?.[1] as File).name).toBe('cover.png')
    expect(document.body.querySelector('[data-testid="detail-stage-drop-overlay"]')).toBeNull()
    expect(q('detail-preview-source').textContent).toContain('Local preview')
    expect(q('detail-hero').getAttribute('data-active-key')).toBe('preview')
  })

  it('rejects non-image drop on Stage with a warning and does not upload', async () => {
    await mountSheet()
    const hero = q('detail-hero')
    const dt = { types: ['Files'], dropEffect: 'copy', files: [new File(['txt'], 'notes.txt', { type: 'text/plain' })] }
    const fireDrag = (type: string) => {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'dataTransfer', { value: dt })
      hero.dispatchEvent(ev)
    }
    fireDrag('drop')
    await settle()
    expect(api.replacePreview).not.toHaveBeenCalled()
  })

  it('shows a partial warning toast instead of success when some workflow image nodes fail', async () => {
    wf.sendImageToWorkflow.mockResolvedValueOnce({ success: true, partialFailure: true, succeededCount: 1, failedCount: 1 })
    const { useToastStore } = await import('@/stores/toasts')
    const { pinia } = await mountSheetWithPinia()
    await click(q('detail-stage-send-image'))
    const toasts = useToastStore(pinia)
    expect(toasts.items.some((item) => item.message.includes('Partially sent (1 ok, 1 failed)'))).toBe(true)
  })
})

async function mountSheetWithPinia() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  clients.push(queryClient)
  const wrapper = mount(ModelDetailSheet, {
    props: { open: true, filePath: FILE, initialModel: makeListModel(), settings: makeSettings(), hasPrev: true, hasNext: true },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await settle()
  return { wrapper, pinia }
}

describe('pendingEditPath auto-open bridge', () => {
  it('opens default Overview inline editor automatically when ui.pendingEditPath matches and clears bridge state', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useUiStore(pinia).pendingEditPath = FILE
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
    clients.push(queryClient)
    const w = mount(ModelDetailSheet, {
      props: { open: true, filePath: FILE, initialModel: makeListModel(), settings: makeSettings() },
      global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
      attachTo: document.body,
    })
    wrappers.push(w)
    await settle()
    expect(useUiStore(pinia).pendingEditPath).toBe('')
    expect(document.body.querySelector('[data-testid="detail-tags-editor"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
    useUiStore(pinia).pendingEditPath = ''
  })
})
