import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import DownloadBatchSummaryDialog from '@/features/download/components/DownloadBatchSummaryDialog.vue'
import TaskCenterPanel from '@/components/TaskCenterPanel.vue'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import {
  batchSummaryState,
  type BatchDownloadResultItem,
  type BatchDownloadSummary,
  type DownloadJobSpec,
} from '@/features/download/downloadUiState'
import { startCivitaiDownload } from '@/api/lora'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { setI18nMessagesForTests } from '@/i18n'

vi.mock('@/api/lora', () => ({
  startCivitaiDownload: vi.fn(),
  startExternalSourceDownload: vi.fn(),
  cancelDownloadById: vi.fn(),
  fetchDownloadProgressSnapshot: vi.fn().mockResolvedValue({ success: true }),
}))

let wrappers: VueWrapper[] = []

function job(key: string, extra: Partial<DownloadJobSpec> = {}): DownloadJobSpec {
  return {
    key,
    label: `Job ${key}`,
    endpoint: 'civitai',
    body: { model_version_id: Number(key) || 1 },
    sourceUrl: `https://civitai.com/models/10?modelVersionId=${key}`,
    ...extra,
  }
}

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  setActivePinia(createPinia())
  batchSummaryState.open = false
  batchSummaryState.summary = null
  batchSummaryState.running = false
  vi.stubGlobal('WebSocket', undefined)
  vi.mocked(startCivitaiDownload).mockReset()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  batchSummaryState.open = false
  batchSummaryState.summary = null
  batchSummaryState.running = false
  vi.unstubAllGlobals()
})

describe('runBatchDownloadJobs S8 summary & toast rules', () => {
  it('full success closes modal and shows ONLY success toast', async () => {
    vi.mocked(startCivitaiDownload).mockResolvedValue({ success: true } as never)
    const summary = await runBatchDownloadJobs([job('1')])
    expect(summary).toMatchObject({ total: 1, succeeded: 1, failed: 0, cancelled: 0, skipped: 0 })
    expect(batchSummaryState.open).toBe(false)
    expect(batchSummaryState.running).toBe(false)
    const toasts = useToastStore().items
    expect(toasts.map((t) => t.kind)).toEqual(['success'])
    expect(toasts[0]?.message).toBe('All 1 models downloaded successfully')
  })

  it('pure skip or pure cancel closes modal and shows info toast without summary dialog', async () => {
    vi.mocked(startCivitaiDownload).mockResolvedValueOnce({ skipped: true, message: 'Rule skip' } as never)
    await runBatchDownloadJobs([job('1'), job('2')])
    expect(batchSummaryState.open).toBe(false)
    expect(useToastStore().items.at(-1)).toMatchObject({ kind: 'info', message: 'Downloads finished: 1 downloaded, 1 skipped' })

    useToastStore().clearAll()
    vi.mocked(startCivitaiDownload).mockImplementationOnce(async (_body) => {
      const store = useTaskStore()
      const running = store.items.find((t) => t.status === 'running')!
      await store.cancelTask(running.id)
      throw new Error('Cancelled by user')
    })
    await runBatchDownloadJobs([job('3')])
    expect(batchSummaryState.open).toBe(false)
    expect(useToastStore().items.at(-1)).toMatchObject({ kind: 'info', message: 'Download stopped: 0 completed, 1 cancelled' })
  })

  it('failed > 0 opens summary modal with NO duplicate warning toast; silent uses one localized warning toast', async () => {
    useToastStore().clearAll()
    vi.mocked(startCivitaiDownload)
      .mockRejectedValueOnce(new Error('HTTP 500'))
      .mockResolvedValueOnce({ skipped: true } as never)
    await runBatchDownloadJobs([job('1'), job('2')])
    expect(batchSummaryState.open).toBe(true)
    expect(useToastStore().items).toEqual([])

    batchSummaryState.close()
    useToastStore().clearAll()
    vi.mocked(startCivitaiDownload).mockRejectedValueOnce(new Error('HTTP 502'))
    await runBatchDownloadJobs([job('3')], { silent: true })
    expect(batchSummaryState.open).toBe(false)
    expect(useToastStore().items.at(-1)).toMatchObject({ kind: 'warning', message: 'Completed with errors' })
  })

  it('closes an open import summary before opening download summary (never stacks summaries)', async () => {
    const { importSummaryState } = await import('@/features/recipes/recipeImportState')
    importSummaryState.openSummary({ total: 1, succeeded: 0, failed: 1, skipped: 0, cancelled: 0, results: [] })
    vi.mocked(startCivitaiDownload).mockRejectedValueOnce(new Error('HTTP 500'))
    await runBatchDownloadJobs([job('1')])
    expect(batchSummaryState.open).toBe(true)
    expect(importSummaryState.open).toBe(false)
    importSummaryState.close()
  })

  it('registers retry handlers on failed tasks; single-job retry success never opens summary modal', async () => {
    vi.mocked(startCivitaiDownload)
      .mockRejectedValueOnce(new Error('HTTP 500'))
      .mockResolvedValueOnce({ success: true } as never)
    await runBatchDownloadJobs([job('1')])
    expect(batchSummaryState.open).toBe(true)
    useToastStore().clearAll()
    batchSummaryState.close()

    const store = useTaskStore()
    const failedCard = store.items.find((t) => t.kind === 'download')!
    expect(store.hasRetryHandler(failedCard.id)).toBe(true)
    await store.retryTask(failedCard.id)
    expect(batchSummaryState.open).toBe(false)
    expect(useToastStore().items.at(-1)).toMatchObject({ kind: 'success', message: 'All 1 models downloaded successfully' })
  })
})

describe('DownloadBatchSummaryDialog S8 rows, source links & copy report', () => {
  function mixedSummary(): BatchDownloadSummary {
    const results: BatchDownloadResultItem[] = [
      { key: 'ok', label: 'Good', ok: true, cancelled: false, retryJob: job('1') },
      {
        key: 'skip',
        label: 'Skipped model',
        ok: true,
        skipped: true,
        cancelled: false,
        retryJob: job('2'),
      },
      {
        key: 'fail',
        label: 'Broken model',
        ok: false,
        cancelled: false,
        error: 'HTTP 500',
        sourceUrl: 'https://civitai.com/models/77?modelVersionId=88',
        retryJob: job('3'),
      },
      { key: 'cancel', label: 'Cancelled model', ok: false, cancelled: true, retryJob: job('4') },
    ]
    return { total: 4, succeeded: 1, failed: 1, cancelled: 1, skipped: 1, results }
  }

  async function mountDialog(summary: BatchDownloadSummary): Promise<VueWrapper> {
    const wrapper = mount(DownloadBatchSummaryDialog, {
      attachTo: document.body,
      global: { plugins: [createPinia()] },
    })
    wrappers.push(wrapper)
    batchSummaryState.openSummary(summary)
    await settle()
    return wrapper
  }

  it('excludes skipped from failure rows, renders skipped chip, cancelled badge and source link', async () => {
    await mountDialog(mixedSummary())
    expect(q('dl-summary-skipped').textContent).toContain('1 skipped')
    expect(qAll('dl-summary-item')).toHaveLength(2)
    expect(document.body.textContent).not.toContain('Skipped model')
    const link = q<HTMLAnchorElement>('batch-summary-source-link')
    expect(link.getAttribute('href')).toBe('https://civitai.com/models/77?modelVersionId=88')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(link.textContent).toContain('Open source')
  })

  it('retries failed plus cancelled and closes dialog before calling runner', async () => {
    await mountDialog(mixedSummary())
    const btn = q<HTMLButtonElement>('dl-summary-retry-failed')
    expect(btn.textContent).toContain('Retry unfinished (2)')
    btn.click()
    expect(batchSummaryState.open).toBe(false)
    await settle()
    // Real controller invoked with retried jobs (fail job 3, cancelled job 4): mocked transport defaults
    expect(batchSummaryState.running).toBe(false)
  })

  it('Copy report writes plain-text report and shows toast confirmation', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await mountDialog(mixedSummary())

    q('batch-summary-copy').click()
    await settle()

    expect(writeText).toHaveBeenCalledTimes(1)
    const text = writeText.mock.calls[0]![0] as string
    expect(text).toContain('Download Batch Report')
    expect(text).toContain('Total: 4')
    expect(text).toContain('Skipped: 1')
    expect(text).toContain('1. Broken model — HTTP 500')
    expect(text).toContain('URL: https://civitai.com/models/77?modelVersionId=88')
    expect(text).not.toContain('Skipped model —')
    expect(useToastStore().items.some((t) => t.kind === 'success' && t.message === 'Copied to clipboard')).toBe(true)
  })
})

describe('task store cleanup and TaskCenterPanel cancelled retry', () => {
  it('remove and clearCompleted clean cancelHandlers while preserving failed retry history', async () => {
    const store = useTaskStore()
    const handler = vi.fn()
    store.upsert({ id: 't1', kind: 'download', title: 'T1', status: 'running', createdAt: Date.now() })
    store.registerRetryHandler('t1', handler)
    store.registerCancelHandler('t1', handler)
    store.remove('t1', { force: true })
    expect(store.hasRetryHandler('t1')).toBe(false)
    await store.cancelTask('t1')
    expect(handler).not.toHaveBeenCalled()

    // clearCompleted drops completed history, but failed entries and their retry handlers survive.
    store.upsert({ id: 't2', kind: 'download', title: 'T2', status: 'error', createdAt: Date.now() })
    store.registerRetryHandler('t2', handler)
    store.upsert({ id: 't3', kind: 'download', title: 'T3', status: 'completed', createdAt: Date.now() })
    store.clearCompleted()
    expect(store.history.map((h) => h.id)).toEqual(['t2'])
    expect(store.hasRetryHandler('t2')).toBe(true)
  })

  it('inline download marks skipped rows as skipped without lingering earlyAccess flag', async () => {
    const { startInlineVersionDownload, inlineVersionDownloads, dismissInlineVersionDownload } = await import('@/features/download/inlineVersionDownloads')
    const version = { versionId: 901, name: 'InlineSkip', baseModel: 'X', isInLibrary: false, shouldIgnore: false }
    await startInlineVersionDownload({
      version: version as never,
      modelId: 42,
      executeCivitai: async () => ({ skipped: true, message: 'Rule skipped inline' }),
      openProgress: () => () => {},
    })
    expect(inlineVersionDownloads['901']?.status).toBe('skipped')
    expect(inlineVersionDownloads['901']?.earlyAccess).toBe(false)
    expect(inlineVersionDownloads['901']?.detail).toBe('Rule skipped inline')
    dismissInlineVersionDownload(901)
  })

  it('shows working Retry on cancelled download history cards and disables during running batch', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useTaskStore(pinia)
    store.upsert({ id: 'c1', kind: 'download', title: 'Cancelled dl', status: 'running', createdAt: Date.now() })
    store.patch('c1', { status: 'cancelled', canCancel: false })
    const retrySpy = vi.fn()
    store.registerRetryHandler('c1', retrySpy)

    const wrapper = mount(TaskCenterPanel, {
      attachTo: document.body,
      props: { open: true },
      global: { plugins: [pinia] },
    })
    wrappers.push(wrapper)
    await nextTick()
    await wrapper.find('[data-testid="task-center-tab-history"]').trigger('click')

    const btn = wrapper.find('[data-testid="task-center-retry"]')
    expect(btn.exists()).toBe(true)
    expect((btn.element as HTMLButtonElement).disabled).toBe(false)
    await btn.trigger('click')
    expect(retrySpy).toHaveBeenCalledTimes(1)

    batchSummaryState.running = true
    await nextTick()
    expect((wrapper.find('[data-testid="task-center-retry"]').element as HTMLButtonElement).disabled).toBe(true)
  })
})
