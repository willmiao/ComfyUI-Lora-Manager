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
  it('edits Overview inline Notes directly and saves via saveModelMetadata without full modal', async () => {
    await mountSheet()
    await click(q('detail-notes-edit'))
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
    const notes = q<HTMLTextAreaElement>('detail-notes-input')
    notes.value = 'S4 inline note'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q<HTMLButtonElement>('detail-notes-save'))
    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    expect(api.saveModelMetadata.mock.calls[0]).toEqual([FILE, { notes: 'S4 inline note' }])
    expect(document.body.querySelector('[data-testid="detail-notes-input"]')).toBeNull()
  })

  it('keeps inline Notes editor open with persistent error when save fails', async () => {
    api.saveModelMetadata.mockRejectedValueOnce(new Error('Disk full'))
    await mountSheet()
    await click(q('detail-notes-edit'))
    const notes = q<HTMLTextAreaElement>('detail-notes-input')
    notes.value = 'will fail'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q<HTMLButtonElement>('detail-notes-save'))
    expect(document.body.querySelector('[data-testid="detail-notes-error"]')?.textContent).toContain('Disk full')
    expect(document.body.querySelector('[data-testid="detail-notes-input"]')).not.toBeNull()
  })

  it('renames file stem via Overview inline rename and emits path-changed with new_file_path', async () => {
    const w = await mountSheet()
    await click(q('detail-edit-file-name'))
    const input = q<HTMLInputElement>('detail-file-name-input')
    input.value = 'renamed_stem'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('detail-file-name-save'))
    expect(api.renameModelFile).toHaveBeenCalledWith(FILE, 'renamed_stem')
    expect(w.emitted('path-changed')).toEqual([['/m/renamed_stem.safetensors']])
    expect(document.body.querySelector('[data-testid="edit-metadata-modal"]')).toBeNull()
  })

  it('opens Trigger inline chips editor without stacking a second modal and Escape closes only editor', async () => {
    await mountSheet()
    await click(q('detail-edit-triggers'))
    expect(document.body.querySelector('[data-testid="detail-trigger-chip-input"]')).not.toBeNull()
    expect(document.querySelectorAll('[role="dialog"]').length).toBe(1)
    document.body.querySelector('[data-testid="detail-trigger-chip-input"]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(document.body.querySelector('[data-testid="detail-trigger-chip-input"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-sheet"]')).not.toBeNull()
  })

  it('no longer uploads dropped files onto Stage (Stage cover-drop removed)', async () => {
    await mountSheet()
    const hero = q('detail-hero')
    for (const file of [new File(['img'], 'cover.png', { type: 'image/png' }), new File(['txt'], 'notes.txt', { type: 'text/plain' })]) {
      const dt = { types: ['Files'], dropEffect: 'copy', files: [file] }
      for (const type of ['dragover', 'drop']) {
        const ev = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(ev, 'dataTransfer', { value: dt })
        hero.dispatchEvent(ev)
        await settle()
        expect(document.body.querySelector('[data-testid="detail-stage-drop-overlay"]')).toBeNull()
      }
    }
    expect(api.replacePreview).not.toHaveBeenCalled()
  })

  it('shows a partial warning toast instead of success when some workflow image nodes fail', async () => {
    wf.sendImageToWorkflow.mockResolvedValueOnce({ success: true, partialFailure: true, succeededCount: 1, failedCount: 1 })
    const { useToastStore } = await import('@/stores/toasts')
    await mountSheet()
    await click(q('detail-stage-send-image'))
    const toasts = useToastStore()
    expect(toasts.items.some((item) => item.message.includes('Partially sent (1 ok, 1 failed)'))).toBe(true)
  })

  it('renders LoRA Send to ComfyUI as a split button with Append and Replace modes', async () => {
    const loraNode = { id: 12, type: 'LoraLoader', comfy_class: 'LoraLoader', title: 'LoRA Loader', mode: 0, capabilities: { supports_lora: true } }
    wf.fetchWorkflowRegistry.mockResolvedValue({ '12': loraNode })
    await mountSheet()

    const primary = q<HTMLButtonElement>('detail-send-workflow')
    expect(primary.textContent).toContain('Send to ComfyUI')
    expect(q('detail-send-caret')).toBeTruthy()

    await click(primary)
    expect(wf.updateLoraCode).toHaveBeenCalledTimes(1)
    expect(wf.updateLoraCode.mock.calls[0]![0].mode).toBe('append')

    wf.updateLoraCode.mockClear()
    await click(q('detail-send-caret'))
    const appendItem = q('detail-send-mode-append')
    const replaceItem = q('detail-send-mode-replace')
    expect(appendItem.textContent?.trim()).toBe('Append')
    expect(replaceItem.textContent?.trim()).toBe('Replace')

    // Escape closes the dropdown menu without closing the detail sheet.
    document.querySelector('[role="menu"]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(document.body.querySelector('[data-testid="detail-send-mode-replace"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-sheet"]')).not.toBeNull()
    expect(wf.updateLoraCode).not.toHaveBeenCalled()

    await click(q('detail-send-caret'))
    await click(q('detail-send-mode-replace'))
    expect(wf.updateLoraCode).toHaveBeenCalledTimes(1)
    expect(wf.updateLoraCode.mock.calls[0]![0].mode).toBe('replace')

    await click(q('detail-send-caret'))
    await click(q('detail-send-mode-append'))
    expect(wf.updateLoraCode).toHaveBeenCalledTimes(2)
    expect(wf.updateLoraCode.mock.calls[1]![0].mode).toBe('append')
  })
})

describe('ModelDetailSheet standalone send state', () => {
  it('disables ComfyUI send buttons and explains standalone mode in the tooltip', async () => {
    await mountSheet({ standalone_mode: true })
    const send = q<HTMLButtonElement>('detail-send-workflow')
    expect(send.disabled).toBe(true)
    expect(send.title).toBe('Unavailable in standalone mode')
    const caret = q<HTMLButtonElement>('detail-send-caret')
    expect(caret.disabled).toBe(true)
    expect(caret.title).toBe('Unavailable in standalone mode')

    for (const id of ['detail-stage-send-image', 'detail-send-gen-params', 'detail-send-prompt-workflow', 'detail-send-negative-workflow']) {
      const button = document.body.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
      if (!button) continue
      expect(button.disabled).toBe(true)
      expect(button.title).toBe('Unavailable in standalone mode')
    }
  })
})
