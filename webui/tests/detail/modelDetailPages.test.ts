import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'

const httpMocks = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/api/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/http')>()
  return { ...actual, http: { ...actual.http, get: httpMocks.get } }
})

const api = vi.hoisted(() => ({
  fetchLoraDetails: vi.fn(),
  fetchCivitaiVersions: vi.fn().mockResolvedValue([]),
  fetchLoraUpdateVersionsRecord: vi.fn().mockResolvedValue({ versions: [] }),
  fetchExampleImageFiles: vi.fn().mockResolvedValue([]),
  fetchMediaBlob: vi.fn().mockResolvedValue(new Blob(['x'])),
  setPreviewFromUrl: vi.fn().mockResolvedValue({ success: true }),
  replacePreview: vi.fn().mockResolvedValue({ success: true }),
  setExampleNsfwLevel: vi.fn().mockResolvedValue({ success: true }),
  deleteExampleImage: vi.fn(),
  importExampleImages: vi.fn(),
  openModelFileLocation: vi.fn().mockResolvedValue({ success: true }),
  openModelSidecarLocation: vi.fn().mockResolvedValue({ success: true }),
  calculateModelHash: vi.fn().mockResolvedValue({ success: true }),
  fetchBaseModels: vi.fn().mockResolvedValue([]),
  saveModelMetadata: vi.fn().mockResolvedValue({ success: true }),
  fetchCreators: vi.fn().mockResolvedValue({ creators: [], total: 0, libraryTotal: 0 }),
  fetchTrainedWords: vi.fn().mockResolvedValue({ trainedWords: [], classTokens: [] }),
  fetchModelSources: vi.fn().mockResolvedValue([]),
  renameModelFile: vi.fn(),
  relinkModelCivitai: vi.fn(),
  setModelSourceUrl: vi.fn(),
  deleteModelByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
  fetchPriorityTags: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/api/lora', () => api)
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

const wfMocks = vi.hoisted(() => ({
  fetchWorkflowRegistry: vi.fn(),
  sendWidgetValueToNodes: vi.fn().mockResolvedValue({ success: true, succeededCount: 1 }),
  injectPromptTextToNodes: vi.fn().mockResolvedValue({ success: true, updatedCount: 1 }),
  updateLoraCode: vi.fn(),
}))

vi.mock('@/api/workflow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workflow')>()
  return {
    ...actual,
    fetchWorkflowRegistry: wfMocks.fetchWorkflowRegistry,
    sendWidgetValueToNodes: wfMocks.sendWidgetValueToNodes,
    injectPromptTextToNodes: wfMocks.injectPromptTextToNodes,
    updateLoraCode: wfMocks.updateLoraCode,
  }
})

vi.mock('@/api/samplingPresets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/samplingPresets')>()
  return {
    ...actual,
    fetchSamplingPresets: vi.fn().mockResolvedValue({
      success: true,
      recommended: {
        values: { steps: 24, cfg: 4, sampler: 'euler', scheduler: 'normal' },
        inferred: { steps: 24, cfg: 4, sampler: 'euler', scheduler: 'normal' },
        overrides: {},
        status: 'available',
        example_count: 5,
      },
      custom: null,
    }),
    loadSamplingPresetOptions: vi.fn().mockResolvedValue({ samplers: ['euler'], schedulers: ['normal'] }),
  }
})


const resourceMocks = vi.hoisted(() => ({
  sendWorkflowToComfy: vi.fn(),
  activateWildcard: vi.fn(),
  deactivateWildcard: vi.fn(),
  fetchWorkflowDocument: vi.fn(),
  fetchWildcardEntryValues: vi.fn(),
}))
vi.mock('@/api/resourcePages', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/resourcePages')>()
  return { ...actual, ...resourceMocks }
})

import ModelDetailSheet from '@/features/detail/ModelDetailSheet.vue'
import { makeDetailMetadata, makeListModel, makeSettings } from './sheetFixtures'
import { resetI18n } from '../components/fixtures'
import type { LoraModel } from '@/api/types'

const wrappers: VueWrapper[] = []

async function settle() {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function mountDetail(resourceKind: string, overrides: Record<string, unknown> = {}) {
  const filePath = String(overrides.file_path || '/m/nonlora.safetensors')
  const listModel: LoraModel = makeListModel({ file_path: filePath, ...overrides } as Partial<LoraModel>)
  api.fetchLoraDetails.mockResolvedValue({
    success: true,
    metadata: makeDetailMetadata({ file_path: filePath, ...overrides }),
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const w = mount(ModelDetailSheet, {
    props: {
      open: true,
      filePath,
      initialModel: listModel,
      settings: makeSettings(),
      resourceKind: resourceKind as 'checkpoints',
    },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
    attachTo: document.body,
  })
  wrappers.push(w)
  await settle()
  return w
}

beforeEach(() => {
  resetI18n()
  api.fetchLoraDetails.mockReset()
  api.saveModelMetadata.mockClear()
  wfMocks.fetchWorkflowRegistry.mockReset()
  wfMocks.sendWidgetValueToNodes.mockClear()
  wfMocks.injectPromptTextToNodes.mockClear()
  wfMocks.updateLoraCode.mockClear()
  httpMocks.get.mockReset()
  httpMocks.get.mockResolvedValue({ relative_paths: [] })
})

afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  document.body.innerHTML = ''
})

describe('ModelDetailSheet on Checkpoints and Embeddings pages', () => {
  it('Embedding detail hides usage tips and all trigger words, and Send appends embedding:... to prompt targets', async () => {
    wfMocks.fetchWorkflowRegistry.mockResolvedValue({
      p1: { id: 'p1', mode: 0, marker_role: 'send_prompt_target', capabilities: { has_text_widget: true, text_widget_connected: false } },
      p2: { id: 'p2', mode: 0, capabilities: { has_text_widget: true, text_widget_connected: true } },
    })
    await mountDetail('embeddings', {
      file_path: '/m/embeddings/styles/detailer.safetensors',
      file_name: 'detailer.safetensors',
      folder: 'styles',
      sub_type: 'embedding',
      trainedWords: ['should_not_appear'],
    })
    expect(document.body.querySelector('[data-testid="detail-usage-tips-card"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-trigger-words-card"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-trigger-compact-strip"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="sampling-preset-section"]')).toBeNull()

    const btn = document.body.querySelector<HTMLButtonElement>('[data-testid="detail-send-workflow"]')!
    btn.click()
    await settle()
    expect(wfMocks.injectPromptTextToNodes).toHaveBeenCalledWith(
      'embedding:styles/detailer',
      [{ node_id: 'p1', graph_id: null }],
      'append',
    )
    expect(wfMocks.updateLoraCode).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid="detail-send-caret"]')).toBeNull()
  })

  it('diffusion_model detail shows Sampling Presets (no triggers/tips) and Send updates unet_name via relative path', async () => {
    httpMocks.get.mockImplementation(async (url: string) => {
      if (url.includes('/relative-paths')) return { relative_paths: ['diffusion_models/flux_dev.safetensors'] }
      return {}
    })
    wfMocks.fetchWorkflowRegistry.mockResolvedValue({
      u1: { id: 'u1', mode: 0, widget_names: ['unet_name'], title: 'UNET Loader' },
    })
    await mountDetail('checkpoints', {
      file_path: '/m/unet/flux_dev.safetensors',
      file_name: 'flux_dev.safetensors',
      folder: '',
      sub_type: 'diffusion_model',
      trainedWords: ['ckpt_trig'],
    })
    expect(document.body.querySelector('[data-testid="sampling-preset-section"]')).toBeTruthy()
    expect(document.body.querySelector('[data-testid="detail-usage-tips-card"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-trigger-words-card"]')).toBeNull()

    document.body.querySelector<HTMLButtonElement>('[data-testid="detail-send-workflow"]')!.click()
    await settle()
    expect(wfMocks.sendWidgetValueToNodes).toHaveBeenCalledWith(
      'unet_name',
      'diffusion_models/flux_dev.safetensors',
      [{ node_id: 'u1', graph_id: null }],
    )
    expect(wfMocks.updateLoraCode).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid="detail-send-caret"]')).toBeNull()
  })
})


describe('ModelDetailSheet on Workflows, Wildcards and Other pages', () => {
  it('Workflows detail matches legacy Overview (no custom graph panel or triggers) with Open in ComfyUI action', async () => {
    resourceMocks.sendWorkflowToComfy.mockResolvedValue({ success: true })
    await mountDetail('workflows', {
      file_path: '/m/workflows/portrait.json',
      file_name: 'portrait.json',
      sub_type: 'workflow',
      node_count: 18,
      workflow_format: 'ui',
      model_refs: ['realvisxl.safetensors'],
    })
    expect(document.body.querySelector('[data-testid="workflow-summary-panel"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="sampling-preset-section"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-trigger-words-card"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-trigger-compact-strip"]')).toBeNull()

    const btn = document.body.querySelector<HTMLButtonElement>('[data-testid="detail-send-workflow"]')!
    expect(btn.textContent).toContain('Open in ComfyUI')
    expect(document.body.querySelector('[data-testid="detail-send-caret"]')).toBeNull()
    btn.click()
    await settle()
    expect(resourceMocks.sendWorkflowToComfy).toHaveBeenCalledWith('/m/workflows/portrait.json')
  })

  it('Wildcards detail renders key browser and primary Activate toggle instead of Send', async () => {
    resourceMocks.activateWildcard.mockResolvedValue({ success: true, resource: { active: true } })
    await mountDetail('wildcards', {
      file_path: '/m/wildcards/hair.txt',
      file_name: 'hair.txt',
      sub_type: 'wildcard',
      active: false,
      entries: [{ key: 'hair', effective_key: 'hair', values_count: 3 }],
      entry_count: 1,
      activation_namespace: '',
      activation_aliases: {},
    })
    expect(document.body.querySelector('[data-testid="wildcard-detail-panel"]')).toBeTruthy()
    expect(document.body.querySelector('[data-testid="detail-send-workflow"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="sampling-preset-section"]')).toBeNull()

    const toggle = document.body.querySelector<HTMLButtonElement>('[data-testid="detail-wildcard-toggle"]')!
    expect(toggle.textContent).toContain('Activate')
    toggle.click()
    await settle()
    expect(resourceMocks.activateWildcard).toHaveBeenCalledWith('/m/wildcards/hair.txt', '', {})
  })

  it('Other detail hides Send and trigger/usage/sampling modules', async () => {
    await mountDetail('other', {
      file_path: '/m/vae/vae_ft.safetensors',
      file_name: 'vae_ft.safetensors',
      sub_type: 'vae',
    })
    expect(document.body.querySelector('[data-testid="detail-send-workflow"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="sampling-preset-section"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="detail-trigger-words-card"]')).toBeNull()
  })
})


describe('ModelDetailSheet creator editing on Workflows', () => {
  it('shows creator chip when present and allows manual creator selection persisted with workflows prefix', async () => {
    const firstW = await mountDetail('workflows', {
      file_path: '/m/workflows/with_author.json',
      civitai: { creator: { username: 'ExistingAuthor' } },
    })
    expect(document.body.querySelector('[data-testid="detail-creator-name"]')?.textContent).toContain('ExistingAuthor')
    expect(document.body.querySelector('[data-testid="detail-edit-creator"]')).toBeTruthy()
    firstW.unmount()
    wrappers.length = 0

    api.saveModelMetadata.mockResolvedValue({ success: true })
    api.fetchCreators.mockResolvedValue({ creators: [], total: 0, libraryTotal: 0 })
    const empty = await mountDetail('workflows', { file_path: '/m/workflows/no_author.json', civitai: { creator: null } })
    void empty
    const addBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="detail-add-creator"]')!
    expect(addBtn).toBeTruthy()
    addBtn.click()
    await settle()
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="creator-picker-input"]')!
    input.value = 'NewWorkflowAuthor'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    await new Promise((r) => setTimeout(r, 320))
    await settle()
    const createBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="creator-picker-create"]')!
    expect(createBtn).toBeTruthy()
    createBtn.click()
    await settle()
    expect(api.saveModelMetadata).toHaveBeenCalledWith(
      '/m/workflows/no_author.json',
      { civitai: { creator: { username: 'NewWorkflowAuthor', image: null, source: 'manual' } } },
      'workflows',
    )
  })
})
