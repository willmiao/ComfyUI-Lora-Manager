import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { TASK_HISTORY_STORAGE_KEY, useTaskStore } from '@/stores/tasks'

const dlApi = vi.hoisted(() => ({ runBatchDownloadJobs: vi.fn() }))
vi.mock('@/features/download/useDownloadController', () => ({ runBatchDownloadJobs: dlApi.runBatchDownloadJobs }))

beforeEach(() => {
  localStorage.clear()
  dlApi.runBatchDownloadJobs.mockReset().mockResolvedValue({ total: 1, succeeded: 1, failed: 0, cancelled: 0, results: [] })
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.useRealTimers()
})

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
}

describe('Batch 5 task store lifecycle', () => {
  it('auto-dismisses terminal non-bulk tasks from Dock (3.5s completed, 8s error) while keeping History', () => {
    vi.useFakeTimers()
    const store = useTaskStore()
    store.upsert({ id: 'ws-metadata', kind: 'metadata', title: 'Metadata', status: 'running', createdAt: 1000 })
    store.patch('ws-metadata', { status: 'completed', progress: 100 })
    expect(store.items).toHaveLength(1)
    vi.advanceTimersByTime(3600)
    expect(store.items).toHaveLength(0)
    expect(store.history.some((h) => h.id === 'ws-metadata')).toBe(true)

    store.upsert({ id: 'ws-scan', kind: 'scan', title: 'Scan', status: 'running', createdAt: 2000 })
    store.patch('ws-scan', { status: 'error', errorText: 'boom' })
    vi.advanceTimersByTime(3600)
    expect(store.items.some((t) => t.id === 'ws-scan')).toBe(true)
    vi.advanceTimersByTime(4600)
    expect(store.items).toHaveLength(0)
    expect(store.history.some((h) => h.id === 'ws-scan')).toBe(true)
  })

  it('runBulkTask cancel stops dequeuing new items but keeps status running until in-flight workers settle', async () => {
    const store = useTaskStore()
    const started: number[] = []
    const resolvers: Array<() => void> = []
    const runP = store.runBulkTask({
      title: 'Bulk tag update',
      items: [0, 1, 2, 3, 4, 5],
      concurrency: 2,
      worker: (n) =>
        new Promise<void>((resolve) => {
          started.push(n)
          resolvers.push(() => resolve())
        }),
    })
    await flushMicrotasks()
    expect(started).toEqual([0, 1])
    const taskId = store.items[0]!.id

    await store.cancelTask(taskId)
    const midTask = store.items.find((t) => t.id === taskId)!
    expect(midTask.status).toBe('running')
    expect(midTask.canCancel).toBe(false)
    expect(store.history.some((h) => h.id === taskId)).toBe(false)

    resolvers.forEach((r) => r())
    const summary = await runP
    expect(summary.cancelled).toBe(true)
    expect(summary.succeeded).toBe(2)
    expect(started).toEqual([0, 1])
    const finalTask = store.items.find((t) => t.id === taskId)!
    expect(finalTask.status).toBe('cancelled')
    expect(store.history.some((h) => h.id === taskId)).toBe(true)
  })

  it('rebuilds Retry for persisted failed download history entries after simulated reload', async () => {
    const job = { key: 'k1', label: 'Model A', endpoint: 'civitai', body: { model_version_id: 123 } }
    localStorage.setItem(
      TASK_HISTORY_STORAGE_KEY,
      JSON.stringify([
        {
          id: 'dl-err-1',
          kind: 'download',
          title: 'Download Model A',
          status: 'error',
          errorText: 'network timeout',
          canRetry: true,
          retryKind: 'download-batch',
          retryData: job,
          createdAt: Date.now(),
        },
      ]),
    )
    // New pinia instance simulates a page reload rehydrating History from localStorage.
    setActivePinia(createPinia())
    const store = useTaskStore()
    expect(store.history.some((h) => h.id === 'dl-err-1')).toBe(true)
    expect(store.hasRetryHandler('dl-err-1')).toBe(true)

    await store.retryTask('dl-err-1')
    expect(dlApi.runBatchDownloadJobs).toHaveBeenCalledTimes(1)
    expect(dlApi.runBatchDownloadJobs.mock.calls[0]![0]).toEqual([job])
  })
})
