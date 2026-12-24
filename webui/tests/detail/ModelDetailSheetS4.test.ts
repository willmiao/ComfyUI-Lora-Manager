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
  it('opens Edit Metadata modal through context bridge, saves notes & tag via saveModelMetadata and closes', async () => {
    await mountSheet()
    useUiStore().pendingEditPath = FILE
    await settle()
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).not.toBeNull()

    const notes = q<HTMLTextAreaElement>('meta-notes-input')
    notes.value = 'S4 test note'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    const tagInput = q<HTMLInputElement>('meta-tag-input')
    tagInput.value = 's4brandnew'
    tagInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    await click(q<HTMLButtonElement>('meta-modal-save'))
    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    const [fp, patch] = api.saveModelMetadata.mock.calls[0]!
    expect(fp).toBe(FILE)
    expect(patch.notes).toBe('S4 test note')
    expect(Array.isArray(patch.tags)).toBe(true)
    expect((patch.tags as string[]).includes('s4brandnew')).toBe(true)
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
  })

  it('keeps Edit Metadata modal open and shows persistent footer error when Save fails', async () => {
    api.saveModelMetadata.mockRejectedValueOnce(new Error('Disk full'))
    await mountSheet()
    useUiStore().pendingEditPath = FILE
    await settle()
    const notes = q<HTMLTextAreaElement>('meta-notes-input')
    notes.value = 'will fail'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q<HTMLButtonElement>('meta-modal-save'))
    expect(document.body.querySelector('[data-testid="meta-modal-server-error"]')?.textContent).toContain('Disk full')
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).not.toBeNull()
  })

  it('renames file stem on Save (extension locked to real extension) and emits path-changed with new_file_path', async () => {
    const w = await mountSheet()
    useUiStore().pendingEditPath = FILE
    await settle()
    expect(document.body.querySelector('[data-testid="meta-file-ext"]')?.textContent).toContain('.safetensors')
    const input = q<HTMLInputElement>('meta-input-file-stem')
    input.value = 'renamed_stem'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('meta-modal-save'))

    expect(api.renameModelFile).toHaveBeenCalledWith(FILE, 'renamed_stem')
    expect(w.emitted('path-changed')).toEqual([['/m/renamed_stem.safetensors']])
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
  })

  it('opens inline relink panel inside the single modal dialog without stacking a second modal', async () => {
    await mountSheet()
    useUiStore().pendingEditPath = FILE
    await settle()
    await click(q('meta-open-relink'))
    const panel = document.body.querySelector('[data-testid="meta-link-inline-panel"]')
    expect(panel).not.toBeNull()
    // Exactly one Edit Metadata modal (the parent detail sheet also has role="dialog"
    // underneath it) and the inline relink panel renders inside that modal.
    const editModals = document.querySelectorAll('[data-testid="edit-metadata-modal"]')
    expect(editModals).toHaveLength(1)
    expect(editModals[0]!.contains(panel)).toBe(true)
    expect(document.body.querySelector('[data-testid="link-source-dialog"]')).toBeNull()

    const input = q<HTMLInputElement>('meta-link-url-input')
    input.value = 'https://civitai.com/models/12345?modelVersionId=678'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('meta-link-apply'))

    expect(api.relinkModelCivitai).toHaveBeenCalledWith(FILE, expect.objectContaining({ modelId: 12345, modelVersionId: 678 }))
  })

  it('Lightbox Send image sends directly to single image-capable node with source object and node_ids', async () => {
    await mountSheet()
    await click(q('detail-stage-expand'))
    expect(document.body.querySelector('[data-testid="detail-lightbox"]')).not.toBeNull()
    await click(q('lightbox-send-image'))
    expect(wf.sendImageToWorkflow).toHaveBeenCalledTimes(1)
    const [source, refs] = wf.sendImageToWorkflow.mock.calls[0]!
    expect(source).toBeTruthy()
    expect(source.path || source.url).toBeTruthy()
    expect(refs).toEqual([{ node_id: 5, graph_id: null }])
  })

  it('Lightbox Send image opens elevated target picker for multiple image nodes above lightbox', async () => {
    wf.fetchWorkflowRegistry.mockResolvedValueOnce({
      '5': { id: 5, type: 'LoadImage', title: 'Load Image', comfy_class: 'LoadImage', capabilities: { has_image_widget: true } },
      '9': { id: 9, type: 'LoadImage', title: 'Second Image', comfy_class: 'LoadImage', capabilities: { has_image_widget: true } },
    })
    await mountSheet()
    await click(q('detail-stage-expand'))
    await click(q('lightbox-send-image'))
    expect(document.body.querySelector('[data-testid="node-selector"]')).not.toBeNull()
    // Elevated z-index class puts selector above lightbox z-130.
    expect(q('node-selector').className).toContain('z-[140]')
    const firstNodeBtn = document.body.querySelector<HTMLElement>('#node-selector-item-0, [data-testid="node-selector"] button[data-node-action="true"]')
    expect(firstNodeBtn).not.toBeNull()
    await click(firstNodeBtn!)
    expect(wf.sendImageToWorkflow).toHaveBeenCalledTimes(1)
  })

  it('hides Lightbox Send image in standalone mode', async () => {
    await mountSheet({ standalone_mode: true })
    await click(q('detail-stage-expand'))
    expect(document.body.querySelector('[data-testid="lightbox-send-image"]')).toBeNull()
  })
})

describe('F01 Send model to ComfyUI', () => {
  it('sends directly to a single LoRA target node with syntax and refs', async () => {
    wf.fetchWorkflowRegistry.mockResolvedValueOnce({
      '12': { id: 12, type: 'LoraLoader', title: 'Load LoRA', comfy_class: 'LoraLoader', capabilities: { supports_lora: true } },
      '5': { id: 5, type: 'LoadImage', title: 'Load Image', comfy_class: 'LoadImage', capabilities: { has_image_widget: true } },
    })
    await mountSheet({ lora_syntax_format: 'legacy' })
    const sendBtn = q('detail-send-workflow')
    expect(sendBtn.className).toContain('bg-accent')
    expect(sendBtn.className).toContain('text-accent-ink')
    await click(sendBtn)

    expect(wf.updateLoraCode).toHaveBeenCalledTimes(1)
    expect(wf.updateLoraCode).toHaveBeenCalledWith({
      lora_code: '<lora:elden_style.safetensors:0.8:0.5>',
      mode: 'append',
      node_ids: [{ node_id: 12, graph_id: null }],
    })
    expect(document.querySelector('[data-testid="node-selector"]')).toBeNull()
  })

  it('opens a dedicated node picker for multiple LoRA targets without touching image send', async () => {
    wf.fetchWorkflowRegistry.mockResolvedValueOnce({
      '12': { id: 12, type: 'LoraLoader', title: 'LoRA A', comfy_class: 'LoraLoader', capabilities: { supports_lora: true } },
      '13': { id: 13, type: 'LoraLoader', title: 'LoRA B', comfy_class: 'LoraLoader', capabilities: { supports_lora: true } },
    })
    await mountSheet()
    await click(q('detail-send-workflow'))
    expect(wf.updateLoraCode).not.toHaveBeenCalled()
    expect(document.querySelectorAll('[data-testid="node-selector"]')).toHaveLength(1)

    const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="node-selector"] button[data-node-action="true"]'))
    await click(buttons[0]!)
    expect(wf.updateLoraCode).toHaveBeenCalledTimes(1)
    expect(wf.updateLoraCode.mock.calls[0]![0].node_ids).toEqual([{ node_id: 12, graph_id: null }])
  })

  it('warns in standalone mode and never queries the workflow registry', async () => {
    await mountSheet({ standalone_mode: true })
    wf.fetchWorkflowRegistry.mockClear()
    await click(q('detail-send-workflow'))
    expect(wf.fetchWorkflowRegistry).not.toHaveBeenCalled()
    expect(wf.updateLoraCode).not.toHaveBeenCalled()
  })
})

describe('pendingEditPath auto-open bridge', () => {
  it('opens native Edit drawer automatically when ui.pendingEditPath matches open detail', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useUiStore().pendingEditPath = FILE
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
    clients.push(queryClient)
    const w = mount(ModelDetailSheet, {
      props: { open: true, filePath: FILE, initialModel: makeListModel(), settings: makeSettings() },
      global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
      attachTo: document.body,
    })
    wrappers.push(w)
    await settle()
    expect(useUiStore().pendingEditPath).toBe('')
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).not.toBeNull()
    useUiStore().pendingEditPath = ''
  })
})
