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
  fetchBaseModels: vi.fn(),
  saveModelMetadata: vi.fn(),
  renameModelFile: vi.fn(),
  relinkModelCivitai: vi.fn(),
  setModelSourceUrl: vi.fn(),
}))

const wf = vi.hoisted(() => ({
  fetchWorkflowRegistry: vi.fn(),
  sendImageToWorkflow: vi.fn(),
  addNodeClassExclusion: vi.fn(),
  resolveImageSendTargetKeys: vi.fn(),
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
  api.renameModelFile.mockResolvedValue({ success: true, new_file_path: '/m/renamed_stem.safetensors' })
  api.relinkModelCivitai.mockResolvedValue({ success: true })
  api.setModelSourceUrl.mockResolvedValue({ success: true })

  for (const fn of Object.values(wf)) fn.mockReset()
  wf.fetchWorkflowRegistry.mockResolvedValue({
    '5': { id: 5, type: 'LoadImage', title: 'Load Image', comfy_class: 'LoadImage', capabilities: { has_image_widget: true } },
  })
  wf.resolveImageSendTargetKeys.mockImplementation((nodes) => {
    const keys = Object.keys(nodes || {}).filter((k) => nodes[k]?.capabilities?.has_image_widget)
    return { keys }
  })
  wf.sendImageToWorkflow.mockResolvedValue({ success: true })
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
  it('opens native drawer, saves dirty patch via /save-metadata and closes on success', async () => {
    await mountSheet()
    await click(q('detail-edit'))
    expect(document.body.querySelector('[data-testid="edit-metadata-drawer"]')).not.toBeNull()

    const notes = q<HTMLTextAreaElement>('meta-notes-input')
    notes.value = 'S4 test note'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    const tagInput = q<HTMLInputElement>('meta-tag-input')
    tagInput.value = 's4brandnew'
    tagInput.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('meta-tag-add'))

    await click(q<HTMLButtonElement>('meta-drawer-save'))
    expect(api.saveModelMetadata).toHaveBeenCalledTimes(1)
    const [fp, patch] = api.saveModelMetadata.mock.calls[0]!
    expect(fp).toBe(FILE)
    expect(patch.notes).toBe('S4 test note')
    expect(Array.isArray(patch.tags)).toBe(true)
    expect((patch.tags as string[]).includes('s4brandnew')).toBe(true)
    expect(document.body.querySelector('[data-testid="edit-metadata-drawer"]')).toBeNull()
  })

  it('keeps drawer open and shows inline error when Save fails', async () => {
    api.saveModelMetadata.mockRejectedValueOnce(new Error('Disk full'))
    await mountSheet()
    await click(q('detail-edit'))
    const notes = q<HTMLTextAreaElement>('meta-notes-input')
    notes.value = 'will fail'
    notes.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('meta-drawer-save'))
    expect(document.body.querySelector('[data-testid="meta-drawer-server-error"]')?.textContent).toContain('Disk full')
    expect(document.body.querySelector('[data-testid="edit-metadata-drawer"]')).not.toBeNull()
  })

  it('renames file without extension and emits path-changed with new_file_path', async () => {
    const w = await mountSheet()
    await click(q('detail-edit'))
    await click(q('meta-open-rename'))
    const input = q<HTMLInputElement>('meta-rename-input')
    input.value = 'renamed_stem.safetensors'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('meta-rename-confirm'))

    expect(api.renameModelFile).toHaveBeenCalledWith(FILE, 'renamed_stem')
    expect(w.emitted('path-changed')).toEqual([['/m/renamed_stem.safetensors']])
    expect(document.body.querySelector('[data-testid="edit-metadata-drawer"]')).toBeNull()
  })

  it('opens Link dialog from drawer and submits relink to backend wrapper', async () => {
    await mountSheet()
    await click(q('detail-edit'))
    await click(q('meta-open-relink'))
    expect(document.body.querySelector('[data-testid="link-source-dialog"]')).not.toBeNull()

    const input = q<HTMLInputElement>('link-source-url-input')
    input.value = 'https://civitai.com/models/12345?modelVersionId=678'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await click(q('link-source-submit'))

    expect(api.relinkModelCivitai).toHaveBeenCalledWith(FILE, { modelId: 12345, modelVersionId: 678, source: undefined })
    expect(document.body.querySelector('[data-testid="link-source-dialog"]')).toBeNull()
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
    expect(document.body.querySelector('[data-testid="edit-metadata-drawer"]')).not.toBeNull()
    useUiStore().pendingEditPath = ''
  })
})
