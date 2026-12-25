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
  })
})
