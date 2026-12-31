import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { nextTick } from 'vue'
import RecipeDetailSheet from '@/features/recipes/components/RecipeDetailSheet.vue'
import { ApiError } from '@/api/http'
import { downloadWizardState } from '@/features/download/downloadUiState'
import { inlineVersionDownloads } from '@/features/download/inlineVersionDownloads'
import { resetRecipeMissingBatchState } from '@/features/recipes/recipeBatchDownloadState'
import { useToastStore } from '@/stores/toasts'
import type { RecipeDetail } from '@/features/recipes/recipeTypes'
import { resetI18n } from '../components/fixtures'

const apiMocks = vi.hoisted(() => ({
  fetchRecipeDetail: vi.fn(),
  updateRecipe: vi.fn().mockResolvedValue(undefined),
  recordRecipeOpen: vi.fn().mockResolvedValue(undefined),
  fetchRecipeSyntax: vi.fn().mockResolvedValue('<lora:x:1>'),
  reconnectLoraEntry: vi.fn(),
  reconnectCheckpointEntry: vi.fn(),
  restoreLoraEntry: vi.fn().mockResolvedValue(undefined),
  restoreCheckpointEntry: vi.fn().mockResolvedValue(undefined),
  fetchLoraReconnectSuggestions: vi.fn().mockResolvedValue([]),
  fetchCheckpointReconnectSuggestions: vi.fn().mockResolvedValue([]),
  markLoraHashInvalid: vi.fn().mockResolvedValue(undefined),
  markCheckpointHashInvalid: vi.fn().mockResolvedValue(undefined),
  fetchCivitaiModelByHash: vi.fn(),
}))

const downloadMocks = vi.hoisted(() => ({
  startInlineVersionDownload: vi.fn(),
  runBatchDownloadJobs: vi.fn(),
  prepareModelSend: vi.fn(),
  executePreparedModelSend: vi.fn(),
}))

vi.mock('@/features/recipes/recipeApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/recipes/recipeApi')>()),
  fetchRecipeDetail: (...args: unknown[]) => apiMocks.fetchRecipeDetail(...args),
  updateRecipe: (...args: unknown[]) => apiMocks.updateRecipe(...args),
  recordRecipeOpen: (...args: unknown[]) => apiMocks.recordRecipeOpen(...args),
  fetchRecipeSyntax: (...args: unknown[]) => apiMocks.fetchRecipeSyntax(...args),
  reconnectLoraEntry: (...args: unknown[]) => apiMocks.reconnectLoraEntry(...args),
  reconnectCheckpointEntry: (...args: unknown[]) => apiMocks.reconnectCheckpointEntry(...args),
  restoreLoraEntry: (...args: unknown[]) => apiMocks.restoreLoraEntry(...args),
  restoreCheckpointEntry: (...args: unknown[]) => apiMocks.restoreCheckpointEntry(...args),
  fetchLoraReconnectSuggestions: (...args: unknown[]) => apiMocks.fetchLoraReconnectSuggestions(...args),
  fetchCheckpointReconnectSuggestions: (...args: unknown[]) => apiMocks.fetchCheckpointReconnectSuggestions(...args),
  markLoraHashInvalid: (...args: unknown[]) => apiMocks.markLoraHashInvalid(...args),
  markCheckpointHashInvalid: (...args: unknown[]) => apiMocks.markCheckpointHashInvalid(...args),
  fetchCivitaiModelByHash: (...args: unknown[]) => apiMocks.fetchCivitaiModelByHash(...args),
}))

vi.mock('@/features/download/inlineVersionDownloads', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/features/download/inlineVersionDownloads')>()
  return {
    ...orig,
    startInlineVersionDownload: (...args: unknown[]) => downloadMocks.startInlineVersionDownload(...args),
  }
})

vi.mock('@/features/download/useDownloadController', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/download/useDownloadController')>()),
  runBatchDownloadJobs: (...args: unknown[]) => downloadMocks.runBatchDownloadJobs(...args),
}))

vi.mock('@/features/library/modelCopySend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/library/modelCopySend')>()),
  prepareModelSend: (...args: unknown[]) => downloadMocks.prepareModelSend(...args),
  executePreparedModelSend: (...args: unknown[]) => downloadMocks.executePreparedModelSend(...args),
}))

vi.mock('@/features/detail/ModelDetailSheet.vue', async () => {
  const { h } = await import('vue')
  return {
    default: {
      props: ['open', 'filePath', 'resourceKind'],
      emits: ['close', 'toggle-favorite', 'path-changed'],
      setup(props: Record<string, unknown>, { emit }: { emit: (event: string) => void }) {
        return () =>
          h(
            'div',
            {
              role: 'dialog',
              'aria-modal': 'true',
              'data-testid': 'nested-model-detail',
              'data-file-path': props.filePath as string,
              'data-kind': props.resourceKind as string,
            },
            [
              h(
                'button',
                { 'data-testid': 'nested-model-detail-close', onClick: () => emit('close') },
                'close',
              ),
            ],
          )
      },
    },
  }
})

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  openModelFileLocation: vi.fn().mockResolvedValue({ success: true, mode: 'explorer' }),
  saveAppSettings: vi.fn().mockResolvedValue({ success: true }),
  fetchBaseModels: vi.fn().mockResolvedValue([]),
}))

let currentRecipe: RecipeDetail
const RECIPE_ID = 'recipe-res-test-1'

function makeRecipe(overrides: Partial<RecipeDetail> = {}): RecipeDetail {
  return {
    id: RECIPE_ID,
    title: 'Resources Test Recipe',
    file_path: '/models/recipes/r1.webp',
    recipe_json_path: '/models/recipes/meta/r1.json',
    file_url: '/api/lm/previews?path=r1',
    base_model: 'Illustrious',
    tags: [],
    favorite: false,
    preview_nsfw_level: 1,
    has_workflow: false,
    loras: [],
    gen_params: { prompt: 'p', negative_prompt: '' },
    ...overrides,
  } as RecipeDetail
}

async function flushAll(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function mountSheet(overrides: Partial<RecipeDetail> = {}): Promise<VueWrapper> {
  currentRecipe = makeRecipe(overrides)
  apiMocks.fetchRecipeDetail.mockImplementation(async () => currentRecipe)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = mount(RecipeDetailSheet, {
    props: { recipeId: RECIPE_ID },
    global: { plugins: [[VueQueryPlugin, { queryClient }]] },
  })
  await flushAll()
  return wrapper
}

function docQuery<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector)
  if (!el) throw new Error(`Missing element: ${selector}`)
  return el
}

function docQueryAll(selector: string): NodeListOf<HTMLElement> {
  return document.querySelectorAll<HTMLElement>(selector)
}

describe('RecipeDetailSheet resources behavior (P0/P1 + direct downloads)', () => {
  beforeEach(() => {
    resetI18n()
    setActivePinia(createPinia())
    localStorage.clear()
    document.body.innerHTML = ''
    downloadWizardState.close()
    resetRecipeMissingBatchState()
    for (const k of Object.keys(inlineVersionDownloads)) delete inlineVersionDownloads[k]
    for (const fn of Object.values(apiMocks)) fn.mockClear()
    apiMocks.fetchLoraReconnectSuggestions.mockResolvedValue([])
    apiMocks.fetchCheckpointReconnectSuggestions.mockResolvedValue([])
    apiMocks.restoreLoraEntry.mockResolvedValue(undefined)
    apiMocks.markLoraHashInvalid.mockResolvedValue(undefined)
    apiMocks.markCheckpointHashInvalid.mockResolvedValue(undefined)

    downloadMocks.startInlineVersionDownload.mockReset()
    downloadMocks.startInlineVersionDownload.mockImplementation(async (opts: { key?: string; version: { versionId: number | string }; modelId?: number | string | null }) => {
      const key = opts.key || String(opts.version.versionId)
      inlineVersionDownloads[key] = {
        versionId: Number(opts.version.versionId),
        modelId: Number(opts.modelId || 0),
        taskId: `task-${key}`,
        status: 'running',
        progress: 40,
        bytesLabel: '1.0 MB/s',
        detail: 'Downloading',
        canCancel: true,
        earlyAccessUrl: 'https://civitai.com/model-versions/3210873',
      }
    })
    downloadMocks.runBatchDownloadJobs.mockReset()
    downloadMocks.runBatchDownloadJobs.mockResolvedValue({ total: 2, succeeded: 2, failed: 0, cancelled: 0, results: [] })
    downloadMocks.prepareModelSend.mockReset()
    downloadMocks.executePreparedModelSend.mockReset()
    downloadMocks.executePreparedModelSend.mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    for (const k of Object.keys(inlineVersionDownloads)) delete inlineVersionDownloads[k]
  })

  it('starts version-only missing LoRA with default-path inline download and renders progress + error retry/dismiss', async () => {
    const wrapper = await mountSheet({
      loras: [{ name: 'LoraA', modelVersionId: 3210873, strength: 0.8, inLibrary: false }],
    })

    const btn = docQuery('[data-testid="recipe-lora-download"]')
    btn.click()
    await flushAll(3)

    expect(downloadMocks.startInlineVersionDownload).toHaveBeenCalledTimes(1)
    const opts = downloadMocks.startInlineVersionDownload.mock.calls[0]![0]
    expect(opts.version.versionId).toBe(3210873)
    expect(opts.destination).toEqual({ useDefaultPath: true, rootPath: '', subfolder: '' })
    expect(opts.modelId).toBeNull()
    expect(downloadWizardState.open).toBe(false)

    // Running inline progress replaces row Download button
    expect(document.querySelector('[data-testid="recipe-inline-download-progress"]')).toBeTruthy()
    expect(document.querySelector('[data-testid="recipe-lora-download"]')).toBeNull()

    // Transition to error state -> error strip with Retry and Dismiss
    const key = opts.key as string
    inlineVersionDownloads[key]!.status = 'error'
    inlineVersionDownloads[key]!.errorText = 'Network timeout while downloading'
    inlineVersionDownloads[key]!.canCancel = false
    await flushAll(3)

    const errBox = docQuery('[data-testid="recipe-inline-download-error"]')
    expect(errBox.textContent).toContain('Network timeout')
    docQuery('[data-testid="recipe-inline-download-dismiss"]').click()
    await nextTick()
    expect(inlineVersionDownloads[key]).toBeUndefined()
    expect(document.querySelector('[data-testid="recipe-inline-download-error"]')).toBeNull()
    wrapper.unmount()
  })

  it('resolves hash-only LoRA before starting inline download, and marks hash invalid on 404', async () => {
    apiMocks.fetchCivitaiModelByHash.mockResolvedValueOnce({ id: 555001, modelId: 77 })
    const wrapper = await mountSheet({
      loras: [{ name: 'HashLora', hash: 'deadbeefhash', strength: 1, inLibrary: false }],
    })

    docQuery('[data-testid="recipe-lora-download"]').click()
    await flushAll(4)

    expect(apiMocks.fetchCivitaiModelByHash).toHaveBeenCalledWith('deadbeefhash')
    const opts = downloadMocks.startInlineVersionDownload.mock.calls[0]![0]
    expect(opts.version.versionId).toBe(555001)
    expect(opts.modelId).toBe(77)
    wrapper.unmount()
    document.body.innerHTML = ''
    for (const k of Object.keys(inlineVersionDownloads)) delete inlineVersionDownloads[k]

    // Hash-only entry whose hash is not found on Civitai (404): marked invalid and flips to Reconnect
    apiMocks.fetchCivitaiModelByHash.mockRejectedValueOnce(new ApiError('Hash not found', 404))
    apiMocks.markLoraHashInvalid.mockImplementationOnce(async () => {
      currentRecipe = makeRecipe({
        loras: [{ name: 'GoneLora', hash: 'badhash404', hashInvalid: true, inLibrary: false }],
      })
    })
    const wrapper2 = await mountSheet({
      loras: [{ name: 'GoneLora', hash: 'badhash404', inLibrary: false }],
    })
    docQuery('[data-testid="recipe-lora-download"]').click()
    await flushAll(5)

    expect(apiMocks.markLoraHashInvalid).toHaveBeenCalledWith(RECIPE_ID, 0)
    expect(document.querySelector('[data-testid="recipe-lora-download"]')).toBeNull()
    expect(document.querySelector('[data-testid="recipe-lora-reconnect-0"]')).not.toBeNull()
    wrapper2.unmount()
  })

  it('hides Download for unresolvable-hash entries and offers Reconnect instead', async () => {
    const wrapper = await mountSheet({
      loras: [
        { name: 'BadHashLora', hash: 'abc', hashInvalid: true, inLibrary: false },
        { name: 'NameOnlyLora', inLibrary: false },
      ],
    })
    expect(document.querySelector('[data-testid="recipe-lora-download"]')).toBeNull()
    expect(document.querySelector('[data-testid="recipe-lora-reconnect-0"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="recipe-lora-reconnect-1"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('reconnect Enter submits user typed <lora:> text (never suggestions[0]) and Cancel closes panel', async () => {
    apiMocks.fetchLoraReconnectSuggestions.mockResolvedValue([
      { target_name: 'WrongSuggestion', base_model: 'Pony' },
    ])
    apiMocks.reconnectLoraEntry.mockResolvedValue({ success: true })
    const wrapper = await mountSheet({
      loras: [{ name: 'MissingOne', modelVersionId: 42, inLibrary: false }],
    })

    docQuery('[data-testid="recipe-lora-reconnect-0"]').click()
    await flushAll(3)
    const input = docQuery<HTMLInputElement>('[data-testid="recipe-reconnect-input"]')
    expect(document.activeElement).toBe(input)

    input.value = '<lora:MyExactLoRA.safetensors:0.8>'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    // Press Enter: must submit parsed MyExactLoRA, not WrongSuggestion
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushAll(4)

    expect(apiMocks.reconnectLoraEntry).toHaveBeenCalledWith(RECIPE_ID, 0, 'MyExactLoRA')
    expect(document.querySelector('[data-testid="recipe-lora-reconnect-panel"]')).toBeNull()

    // Reopen and verify Cancel button closes without another API call
    docQuery('[data-testid="recipe-lora-reconnect-0"]').click()
    await flushAll(3)
    docQuery('[data-testid="recipe-reconnect-cancel"]').click()
    await nextTick()
    expect(document.querySelector('[data-testid="recipe-lora-reconnect-panel"]')).toBeNull()
    expect(apiMocks.reconnectLoraEntry).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('shows inline reconnect error when API fails instead of silently closing panel', async () => {
    apiMocks.reconnectLoraEntry.mockRejectedValueOnce(new Error('No local model matches target'))
    const wrapper = await mountSheet({
      loras: [{ name: 'MissingOne', modelVersionId: 42, inLibrary: false }],
    })
    docQuery('[data-testid="recipe-lora-reconnect-0"]').click()
    await flushAll(3)
    const input = docQuery<HTMLInputElement>('[data-testid="recipe-reconnect-input"]')
    input.value = 'does-not-exist'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    docQuery('[data-testid="recipe-reconnect-confirm"]').click()
    await flushAll(4)

    expect(document.querySelector('[data-testid="recipe-lora-reconnect-panel"]')).not.toBeNull()
    expect(docQuery('[data-testid="recipe-reconnect-error"]').textContent).toContain('No local model matches target')
    wrapper.unmount()
  })

  it('derives Undo from persisted reconnectSnapshot, hides Reconnect on healthy local rows, and opens local ModelDetailSheet on row click', async () => {
    apiMocks.restoreLoraEntry.mockClear()
    const wrapper = await mountSheet({
      loras: [
        {
          name: 'LocalLora',
          inLibrary: true,
          localPath: '/models/loras/LocalLora.safetensors',
          strength: 1,
          modelVersionId: 10,
          reconnectSnapshot: { file_name: 'OriginalName' },
        } as never,
      ],
    })

    expect(document.querySelector('[data-testid="recipe-lora-download"]')).toBeNull()
    expect(document.querySelector('[data-testid="recipe-lora-reconnect-0"]')).toBeNull()

    const undoBtn = docQuery('[data-testid="recipe-lora-undo-inline"]')
    expect(undoBtn.getAttribute('title')).toContain('OriginalName')

    const row = docQuery('[data-testid="recipe-resource-lora"]')
    expect(row.getAttribute('role')).toBeNull()
    const open = docQuery('[data-testid="recipe-resource-lora-open"]')
    expect(open.tagName).toBe('BUTTON')
    expect(open.getAttribute('aria-label')).toContain('LocalLora')
    open.click()
    await flushAll(6)

    const nested = docQuery('[data-testid="nested-model-detail"]')
    expect(nested.getAttribute('data-file-path')).toBe('/models/loras/LocalLora.safetensors')
    expect(nested.getAttribute('data-kind')).toBe('loras')

    // Clicking Undo must not open another row navigation and calls restore API
    docQuery('[data-testid="nested-model-detail-close"]').click()
    await flushAll(4)
    expect(document.querySelector('[data-testid="nested-model-detail"]')).toBeNull()
    // Recipe sheet is still open
    expect(document.querySelector('[data-testid="recipe-detail-sheet"]')).toBeTruthy()

    undoBtn.click()
    await flushAll(4)
    expect(apiMocks.restoreLoraEntry).toHaveBeenCalledWith(RECIPE_ID, 0)
    wrapper.unmount()
  })

  it('shows checkpoint Send on in-library checkpoint, sends to workflow, and warns checkpoint_base_model mismatch', async () => {
    const t1 = { key: 'n1', id: 1, title: 'KSampler/Load', graphName: '', comfyClass: 'CheckpointLoaderSimple', bgcolor: '', ref: { node_id: 1, graph_id: null } }
    downloadMocks.prepareModelSend.mockResolvedValue({
      mode: 'replace',
      targets: [t1],
      actions: [{ kind: 'model-widget', mode: 'replace', widgetName: 'ckpt_name', widgetValue: 'myCkpt.safetensors', targets: [t1] }],
    })
    apiMocks.reconnectCheckpointEntry.mockResolvedValueOnce({
      success: true,
      base_model_mismatch: { recipe_base_model: 'Illustrious', checkpoint_base_model: 'Pony' },
    })
    const wrapper = await mountSheet({
      loras: [{ name: 'LocalLora', inLibrary: true, localPath: '/models/loras/l.safetensors', modelVersionId: 10, strength: 1 }],
      checkpoint: {
        name: 'MyCkpt',
        inLibrary: true,
        localPath: '/models/checkpoints/myCkpt.safetensors',
        modelVersionId: 555,
        modelId: 22,
      },
    })
    expect(document.querySelector('[data-testid="recipe-checkpoint-reconnect-btn"]')).toBeNull()
    expect(document.querySelector('[data-testid="recipe-checkpoint-download"]')).toBeNull()
    expect(document.querySelector('[data-testid="recipe-detail-resources"]')?.textContent).toContain('Ready to use')
    docQuery('[data-testid="recipe-checkpoint-send"]').click()
    await flushAll(4)
    expect(downloadMocks.prepareModelSend).toHaveBeenCalledTimes(1)
    expect(downloadMocks.executePreparedModelSend).toHaveBeenCalledTimes(1)

    // Now a missing checkpoint reconnect returns checkpoint_base_model mismatch
    currentRecipe = makeRecipe({
      checkpoint: { name: 'MissingCkpt', inLibrary: false, modelId: 22, modelVersionId: 556 },
    })
    await wrapper.vm.$forceUpdate()
    // Trigger detailQuery refetch via remount for clean updated checkpoint state
    wrapper.unmount()
    document.body.innerHTML = ''
    const wrapper2 = await mountSheet({
      loras: [{ name: 'LocalLora', inLibrary: true, localPath: '/models/loras/l.safetensors', modelVersionId: 10, strength: 1 }],
      checkpoint: { name: 'MissingCkpt', inLibrary: false, modelId: 22, modelVersionId: 556 },
    })
    expect(document.querySelector('[data-testid="recipe-detail-resources"]')?.textContent).not.toContain('Ready to use')
    docQuery('[data-testid="recipe-checkpoint-reconnect-btn"]').click()
    await flushAll(3)
    const input = docQuery<HTMLInputElement>('[data-testid="recipe-reconnect-input"]')
    input.value = 'LocalCkpt'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    docQuery('[data-testid="recipe-reconnect-confirm"]').click()
    await flushAll(4)

    const toastItems = useToastStore().items
    const warn = toastItems.find((t) => t.kind === 'warning')
    expect(warn?.message).toContain('Checkpoint base model')
    expect(warn?.message).toContain('Pony')
    wrapper2.unmount()
  })

  it('orders in-library LoRA row Send before Copy like other action surfaces', async () => {
    const wrapper = await mountSheet({
      loras: [{ name: 'LocalLora', inLibrary: true, localPath: '/models/loras/LocalLora.safetensors', modelVersionId: 10, strength: 1 }],
    })
    const row = docQuery('[data-testid="recipe-resource-lora"]')
    const order = Array.from(row.querySelectorAll<HTMLElement>('[data-testid="recipe-lora-row-send"], [data-testid="recipe-lora-row-copy"]'))
      .map((el) => el.dataset.testid)
    expect(order).toEqual(['recipe-lora-row-send', 'recipe-lora-row-copy'])
    wrapper.unmount()
  })

  it('renders video LoRA previews as muted video thumbnails and falls back on load errors', async () => {
    const wrapper = await mountSheet({
      loras: [
        {
          name: 'SnowWhite',
          inLibrary: true,
          localPath: '/models/loras/SnowWhite.safetensors',
          modelVersionId: 1418445,
          strength: 1,
          preview_url: '/loras_static/previews/SnowWhite_V2.mp4',
        },
      ],
    })

    const video = docQuery<HTMLVideoElement>('[data-testid="recipe-lora-video-thumbnail"]')
    expect(video.tagName).toBe('VIDEO')
    expect(video.getAttribute('src')).toBe('/loras_static/previews/SnowWhite_V2.mp4#t=0.001')
    expect(video.muted || video.hasAttribute('muted')).toBe(true)
    expect(video.hasAttribute('playsinline')).toBe(true)
    expect(video.getAttribute('preload')).toBe('metadata')
    expect(document.querySelector('[data-testid="recipe-lora-image-thumbnail"]')).toBeNull()

    video.dispatchEvent(new Event('error'))
    await flushAll(2)
    expect(document.querySelector('[data-testid="recipe-lora-video-thumbnail"]')).toBeNull()
    expect(docQuery('[data-testid="recipe-resource-lora"] svg')).toBeTruthy()
    wrapper.unmount()
  })

  it('header missing badge counts only strict downloadable non-excluded LoRAs and runs batch direct download', async () => {
    const wrapper = await mountSheet({
      loras: [
        { name: 'V1', modelVersionId: 101, inLibrary: false },
        { name: 'HashV2', hash: 'hash-2', inLibrary: false },
        { name: 'HashInvalid', hash: 'hash-3', hashInvalid: true, inLibrary: false },
        { name: 'ExcludedMissing', modelVersionId: 103, exclude: true, inLibrary: false },
        { name: 'DeletedOne', modelVersionId: 104, isDeleted: true, inLibrary: false },
      ],
    })
    apiMocks.fetchCivitaiModelByHash.mockResolvedValue({ id: 202, modelId: 303 })

    const batchBtn = docQuery('[data-testid="recipe-download-missing"]')
    expect(batchBtn.textContent).toContain('2 missing')

    batchBtn.click()
    await flushAll(5)

    expect(downloadMocks.runBatchDownloadJobs).toHaveBeenCalledTimes(1)
    const jobs = downloadMocks.runBatchDownloadJobs.mock.calls[0]![0]
    expect(jobs.length).toBe(2)
    expect(jobs.every((j: { body: Record<string, unknown> }) => j.body.use_default_paths === true)).toBe(true)
    expect(downloadWizardState.open).toBe(false)
    wrapper.unmount()
  })
})
