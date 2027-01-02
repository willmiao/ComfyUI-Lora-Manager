import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { nextTick } from 'vue'
import RecipeDetailSheet from '@/features/recipes/components/RecipeDetailSheet.vue'
import { useRecipeActions } from '@/features/recipes/useRecipeActions'
import { recipeMissingBatchState, resetRecipeMissingBatchState } from '@/features/recipes/recipeBatchDownloadState'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import type { RecipeDetail } from '@/features/recipes/recipeTypes'
import { resetI18n } from '../components/fixtures'

const apiMocks = vi.hoisted(() => ({
  fetchRecipeDetail: vi.fn(),
  updateRecipe: vi.fn().mockResolvedValue(undefined),
  recordRecipeOpen: vi.fn().mockResolvedValue(undefined),
  markLoraHashInvalid: vi.fn().mockResolvedValue(undefined),
  fetchCivitaiModelByHash: vi.fn(),
}))

const dlMocks = vi.hoisted(() => ({
  runBatchDownloadJobs: vi.fn(),
}))

vi.mock('@/features/recipes/recipeApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/recipes/recipeApi')>()),
  fetchRecipeDetail: (...args: unknown[]) => apiMocks.fetchRecipeDetail(...args),
  updateRecipe: (...args: unknown[]) => apiMocks.updateRecipe(...args),
  recordRecipeOpen: (...args: unknown[]) => apiMocks.recordRecipeOpen(...args),
  markLoraHashInvalid: (...args: unknown[]) => apiMocks.markLoraHashInvalid(...args),
  fetchCivitaiModelByHash: (...args: unknown[]) => apiMocks.fetchCivitaiModelByHash(...args),
}))

vi.mock('@/features/download/useDownloadController', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/download/useDownloadController')>()),
  runBatchDownloadJobs: (...args: unknown[]) => dlMocks.runBatchDownloadJobs(...args),
}))

vi.mock('@/features/detail/ModelDetailSheet.vue', async () => {
  const { h } = await import('vue')
  return {
    default: {
      props: ['open', 'filePath'],
      setup() {
        return () => h('div')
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

const RECIPE_ID = 'batch-feedback-recipe'
let currentRecipe: RecipeDetail
let pinia: Pinia
const wrappers: VueWrapper[] = []

function makeRecipe(loras: RecipeDetail['loras']): RecipeDetail {
  return {
    id: RECIPE_ID,
    title: 'Batch Feedback Recipe',
    file_path: '/models/recipes/bf.png',
    file_url: '',
    base_model: 'Illustrious',
    tags: [],
    loras,
    gen_params: {},
  } as unknown as RecipeDetail
}

async function flush(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function mountSheet(loras: RecipeDetail['loras']): Promise<VueWrapper> {
  currentRecipe = makeRecipe(loras)
  apiMocks.fetchRecipeDetail.mockImplementation(async () => currentRecipe)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const w = mount(RecipeDetailSheet, {
    props: { recipeId: RECIPE_ID },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
  })
  wrappers.push(w)
  await flush()
  return w
}

function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('Recipe missing batch download immediate feedback & incremental progress', () => {
  beforeEach(() => {
    resetI18n()
    pinia = createPinia()
    setActivePinia(pinia)
    resetRecipeMissingBatchState()
    localStorage.clear()
    document.body.innerHTML = ''
    for (const m of Object.values(apiMocks)) m.mockReset()
    apiMocks.updateRecipe.mockResolvedValue(undefined)
    apiMocks.recordRecipeOpen.mockResolvedValue(undefined)
    apiMocks.markLoraHashInvalid.mockResolvedValue(undefined)
    dlMocks.runBatchDownloadJobs.mockReset()
  })

  afterEach(() => {
    for (const w of wrappers.splice(0)) w.unmount()
    resetRecipeMissingBatchState()
    document.body.innerHTML = ''
  })

  it('detail-open batch: start toast + View tasks action, in-detail banner progress, incremental row update without forcing Task Dock open', async () => {
    const d0 = deferred()
    const d1 = deferred()
    const loras = [
      { name: 'MissA', modelVersionId: 101, inLibrary: false, strength: 1 },
      { name: 'MissB', modelVersionId: 102, inLibrary: false, strength: 1 },
    ]

    dlMocks.runBatchDownloadJobs.mockImplementationOnce(async (jobs: Array<{ key: string; label: string }>, opts: {
      onJobStart: (info: unknown) => void
      onItemSettled: (r: unknown, i: number, total: number) => Promise<void>
    }) => {
      const taskStore = useTaskStore()
      opts.onJobStart({ taskId: 'task-b0', downloadId: 'b0', job: jobs[0], index: 0, total: jobs.length })
      taskStore.upsert({
        id: 'task-b0', kind: 'download', title: jobs[0]!.label, status: 'running',
        progress: 30, bytesLabel: '2 MB/s', detail: 'Downloading', canCancel: true, createdAt: Date.now(),
      })
      await d0.promise
      currentRecipe = makeRecipe(loras.map((l, idx) => (idx === 0 ? { ...l, inLibrary: true } : l)))
      const r0 = { key: jobs[0]!.key, label: jobs[0]!.label, ok: true, cancelled: false, retryJob: {} as never }
      await opts.onItemSettled(r0, 0, 2)

      opts.onJobStart({ taskId: 'task-b1', downloadId: 'b1', job: jobs[1], index: 1, total: jobs.length })
      taskStore.upsert({
        id: 'task-b1', kind: 'download', title: jobs[1]!.label, status: 'running',
        progress: 10, detail: 'Downloading', canCancel: true, createdAt: Date.now(),
      })
      await d1.promise
      currentRecipe = makeRecipe(loras.map((l) => ({ ...l, inLibrary: true })))
      const r1 = { key: jobs[1]!.key, label: jobs[1]!.label, ok: true, cancelled: false, retryJob: {} as never }
      await opts.onItemSettled(r1, 1, 2)
      return { total: 2, succeeded: 2, failed: 0, cancelled: 0, skipped: 0, results: [r0, r1] }
    })

    const wrapper = await mountSheet(loras)
    const taskStore = useTaskStore()
    // User never touched Task Dock: detail open auto-collapses it; starting batch must not force it open over the sheet.
    taskStore.setCollapsed(true)

    ;(document.querySelector('[data-testid="recipe-download-missing"]') as HTMLButtonElement).click()
    await flush(3)

    // Immediate start toast with View tasks action (renders above modal at z-136)
    const toast = useToastStore().items.find((item) => item.message.includes('Started downloading 2 missing LoRAs'))
    expect(toast).toBeTruthy()
    expect(toast?.actionLabel).toBe('View tasks')

    // Detail is open -> Task Dock stays collapsed by default; banner carries feedback inside the sheet.
    expect(taskStore.collapsed).toBe(true)
    const banner = document.querySelector('[data-testid="recipe-batch-download-banner"]') as HTMLElement
    expect(banner).not.toBeNull()
    expect(banner.getAttribute('data-phase')).toBe('downloading')
    expect(document.querySelector('[data-testid="recipe-batch-download-current"]')?.textContent).toContain('MissA')
    expect(document.querySelector('[data-testid="recipe-batch-download-count"]')?.textContent).toContain('0/2')

    // Header button switches to running state
    expect((document.querySelector('[data-testid="recipe-download-missing"]') as HTMLButtonElement).disabled).toBe(true)
    expect(document.querySelector('[data-testid="recipe-download-missing"]')?.textContent).toContain('Downloading')

    // View tasks toast action expands Task Dock on user demand
    expect(toast?.onAction).toBeTruthy()
    await toast!.onAction!()
    expect(taskStore.collapsed).toBe(false)

    // Complete item 0 while item 1 still running: banner count 1/2 and row 0 flips to in-library immediately
    d0.resolve()
    await flush(8)
    expect(document.querySelector('[data-testid="recipe-batch-download-count"]')?.textContent).toContain('1/2')
    expect(document.querySelector('[data-testid="recipe-batch-download-current"]')?.textContent).toContain('MissB')
    const firstRow = document.querySelectorAll('[data-testid="recipe-resource-lora"]')[0]!
    expect(firstRow.querySelector('[data-testid="recipe-lora-download"]')).toBeNull()

    // Complete item 1: brief summary banner
    d1.resolve()
    await flush(8)
    const summaryEl = document.querySelector('[data-testid="recipe-batch-download-summary"]')
    expect(summaryEl).not.toBeNull()
    expect(summaryEl?.textContent).toContain('All 2 models downloaded successfully')

    // Dismiss summary manually
    ;(document.querySelector('[data-testid="recipe-batch-download-dismiss"]') as HTMLButtonElement).click()
    await nextTick()
    expect(document.querySelector('[data-testid="recipe-batch-download-banner"]')).toBeNull()
    void wrapper
  })

  it('context menu path respects an explicit user collapse of the Task Dock', async () => {
    dlMocks.runBatchDownloadJobs.mockImplementationOnce(async (
      jobs: Array<{ key: string }>,
      opts?: { onJobStart?: (info: { taskId: string; downloadId: string; job: unknown; index: number; total: number }) => void },
    ) => {
      opts?.onJobStart?.({ taskId: 'task-k', downloadId: 'dk', job: jobs[0], index: 0, total: jobs.length })
      return {
        total: 1, succeeded: 1, failed: 0, cancelled: 0, skipped: 0,
        results: [{ key: 'k', label: 'MissA', ok: true, cancelled: false, retryJob: {} }],
      }
    })
    const taskStore = useTaskStore()
    taskStore.setCollapsed(true)
    useUiStore().detailOverlayOpen = false

    let actions!: ReturnType<typeof useRecipeActions>
    const host = mount({
      setup() {
        actions = useRecipeActions()
        return () => null
      },
    }, {
      global: { plugins: [pinia, [VueQueryPlugin, { queryClient: new QueryClient() }]] },
    })
    wrappers.push(host)

    await actions.openDownloadMissingForRecipe({ id: RECIPE_ID, loras: [{ name: 'MissA', modelVersionId: 101, inLibrary: false }] })
    expect(taskStore.collapsed).toBe(true)
    expect(useToastStore().items.some((t) => t.message.includes('Started downloading 1 missing LoRAs'))).toBe(true)
  })

  it('Cancel during preparing aborts before runBatchDownloadJobs starts', async () => {
    const hashDeferred = deferred<Record<string, unknown>>()
    apiMocks.fetchCivitaiModelByHash.mockReturnValueOnce(hashDeferred.promise)

    await mountSheet([{ name: 'HashMissing', hash: 'abc123', inLibrary: false, strength: 1 }])
    ;(document.querySelector('[data-testid="recipe-download-missing"]') as HTMLButtonElement).click()
    await flush(2)

    const banner = document.querySelector('[data-testid="recipe-batch-download-banner"]') as HTMLElement
    expect(banner.getAttribute('data-phase')).toBe('preparing')
    ;(document.querySelector('[data-testid="recipe-batch-download-cancel"]') as HTMLButtonElement).click()
    await nextTick()
    expect(recipeMissingBatchState.cancelRequested).toBe(true)

    hashDeferred.resolve({ id: 555, modelId: 66 })
    await flush(5)

    expect(dlMocks.runBatchDownloadJobs).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="recipe-batch-download-banner"]')).toBeNull()
  })

  it('Cancel during downloading cancels the active runner task via taskStore', async () => {
    const d1 = deferred()
    const cancelSpy = vi.fn()
    dlMocks.runBatchDownloadJobs.mockImplementationOnce(async (_jobs: unknown, opts: {
      onJobStart: (info: unknown) => void
    }) => {
      const taskStore = useTaskStore()
      opts.onJobStart({ taskId: 'task-live-1', downloadId: 'live-1', job: {}, index: 0, total: 1 })
      taskStore.upsert({
        id: 'task-live-1', kind: 'download', title: 'Live', status: 'running',
        progress: 20, canCancel: true, detail: 'Running', createdAt: Date.now(),
      })
      taskStore.registerCancelHandler('task-live-1', cancelSpy)
      await d1.promise
      return { total: 1, succeeded: 0, failed: 0, cancelled: 1, results: [] }
    })

    await mountSheet([{ name: 'MissA', modelVersionId: 101, inLibrary: false, strength: 1 }])
    ;(document.querySelector('[data-testid="recipe-download-missing"]') as HTMLButtonElement).click()
    await flush(3)

    ;(document.querySelector('[data-testid="recipe-batch-download-cancel"]') as HTMLButtonElement).click()
    await flush(3)
    expect(cancelSpy).toHaveBeenCalledTimes(1)
    d1.resolve()
  })
})
