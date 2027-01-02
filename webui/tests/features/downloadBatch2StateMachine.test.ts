import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { runSequentialDownloadBatch, type DownloadRunnerDeps } from '@/features/download/downloadRunner'
import type { DownloadJobSpec } from '@/features/download/downloadUiState'
import { buildCivitaiDownloadBody } from '@/features/download/downloadWizard'
import { classifyDownloadProgress } from '@/lib/wsProgress'
import { useTaskStore } from '@/stores/tasks'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

function job(key: string): DownloadJobSpec {
  return { key, label: `Job ${key}`, endpoint: 'civitai', body: { model_version_id: Number(key) || 1 } }
}

function rlError(retryAfter = 5): Error {
  return Object.assign(new Error('Too many requests'), {
    status: 429,
    body: { reason: 'rate_limited', retry_after: retryAfter },
  })
}

function makeDeps(overrides: Partial<DownloadRunnerDeps> = {}) {
  setActivePinia(createPinia())
  const taskStore = useTaskStore()
  const deps: DownloadRunnerDeps = {
    taskStore,
    executeCivitai: vi.fn().mockResolvedValue({ success: true }),
    executeExternal: vi.fn().mockResolvedValue({ success: true }),
    cancelDownload: vi.fn().mockResolvedValue({ success: true }),
    openProgress: vi.fn().mockReturnValue(vi.fn()),
    wsUrlFor: (id) => `ws://test/ws/${id}`,
    sleep: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
  return { deps, taskStore }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Batch 2 download runner state machine', () => {
  it('classifies WS rate_limited progress and keeps WS rate_limited non-terminal', () => {
    expect(classifyDownloadProgress({ status: 'rate_limited', message: 'cooling down' })).toMatchObject({
      status: 'rate_limited',
      detail: 'cooling down',
    })
  })

  it('D4: 429 rate limit sleeps retry_after cooldown and retries the same job without counting a failure', async () => {
    const executeCivitai = vi.fn()
      .mockRejectedValueOnce(rlError(30))
      .mockResolvedValueOnce({ success: true })
    const sleep = vi.fn().mockResolvedValue(undefined)
    const { deps } = makeDeps({ executeCivitai, sleep })

    const summary = await runSequentialDownloadBatch([job('1'), job('2')], deps)
    expect(summary.succeeded).toBe(2)
    expect(summary.failed).toBe(0)
    expect(summary.rateLimited).toBeUndefined()
    expect(executeCivitai).toHaveBeenCalledTimes(3)
    // 30s cooldown slept in 250ms cancellable steps totaling 30,000ms.
    const totalSleptMs = sleep.mock.calls.reduce((acc, [ms]) => acc + Number(ms), 0)
    expect(totalSleptMs).toBe(30_000)
  })

  it('D4: exhausted rate-limit retries settle as amber rate_limited (not red failed) and remain retryable', async () => {
    const executeCivitai = vi.fn().mockRejectedValue(rlError(1))
    const { deps, taskStore } = makeDeps({ executeCivitai, maxRateLimitRetries: 1 })

    const summary = await runSequentialDownloadBatch([job('1')], deps)
    expect(summary.failed).toBe(0)
    expect(summary.succeeded).toBe(0)
    expect(summary.rateLimited).toBe(1)
    expect(summary.results[0]).toMatchObject({ ok: false, rateLimited: true })
    expect(executeCivitai).toHaveBeenCalledTimes(2) // initial + 1 retry
    expect(taskStore.history.some((t) => t.status === 'rate_limited')).toBe(true)
    expect(taskStore.items.some((t) => t.status === 'error')).toBe(false)
  })

  it('D4: cancelling during rate-limit cooldown stops batch without a backend cancel call or retries', async () => {
    let taskStoreRef: ReturnType<typeof useTaskStore> | null = null
    let cancelledOnce = false
    const executeCivitai = vi.fn().mockRejectedValue(rlError(60))
    const sleep = vi.fn().mockImplementation(async () => {
      if (!cancelledOnce && taskStoreRef) {
        cancelledOnce = true
        const running = taskStoreRef.items.find((i) => i.kind === 'download')
        if (running) void taskStoreRef.cancelTask(running.id)
      }
    })
    const { deps, taskStore } = makeDeps({ executeCivitai, sleep })
    taskStoreRef = taskStore

    const summary = await runSequentialDownloadBatch([job('1'), job('2'), job('3')], deps)
    expect(summary.cancelled).toBe(3)
    expect(summary.failed).toBe(0)
    expect(summary.succeeded).toBe(0)
    expect(executeCivitai).toHaveBeenCalledTimes(1) // never retried after cancel
    expect(deps.cancelDownload).not.toHaveBeenCalled() // no active HTTP during cooldown
  })

  it('D5: rejected backend cancel rolls back batchStopRequested so remaining batch items still download', async () => {
    let resolveFirst!: (v: unknown) => void
    const executeCivitai = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
      .mockResolvedValue({ success: true })
    const cancelDownload = vi.fn().mockResolvedValue({ success: false, error: 'Download task not found' })
    const { deps, taskStore } = makeDeps({ executeCivitai, cancelDownload })

    const run = runSequentialDownloadBatch([job('1'), job('2'), job('3')], deps)
    await vi.waitFor(() => expect(executeCivitai).toHaveBeenCalledTimes(1))
    const firstCard = taskStore.items.find((i) => i.kind === 'download')!
    await taskStore.cancelTask(firstCard.id)
    expect(firstCard.canCancel).toBe(true)
    resolveFirst({ success: true })

    const summary = await run
    expect(summary.succeeded).toBe(3)
    expect(summary.cancelled).toBe(0)
    expect(executeCivitai).toHaveBeenCalledTimes(3)
  })

  it('D17: late WS progress after HTTP settle cannot resurrect completed task card', async () => {
    let wsCb: ((m: unknown) => void) | null = null
    const { deps, taskStore } = makeDeps({
      openProgress: (_url, cb) => { wsCb = cb; return vi.fn() },
      executeCivitai: vi.fn().mockResolvedValue({ success: true }),
    })
    const summary = await runSequentialDownloadBatch([job('1')], deps)
    expect(summary.succeeded).toBe(1)
    expect(taskStore.history[0]?.status).toBe('completed')
    // Late frame after finally/unregister — must be ignored by settled guard.
    ;(wsCb as ((m: unknown) => void) | null)?.({ status: 'downloading', progress: 12 })
    expect(taskStore.history[0]?.status).toBe('completed')
    expect(taskStore.items.some((t) => t.status === 'running')).toBe(false)
  })
})

describe('D3 default-path root locking', () => {
  it('sends model_root and use_save_dir_as_root whenever default-path mode has a root', () => {
    const auto = buildCivitaiDownloadBody({
      modelId: 1, modelVersionId: 2,
      destination: { useDefaultPath: true, rootPath: '/preselected/default/root', subfolder: '' },
      downloadId: '',
    })
    expect(auto.use_default_paths).toBe(true)
    expect(auto).toMatchObject({
      model_root: '/preselected/default/root',
      use_save_dir_as_root: true,
    })
    expect('relative_path' in auto).toBe(false)

    const locked = buildCivitaiDownloadBody({
      modelId: 1, modelVersionId: 2,
      destination: { useDefaultPath: true, rootPath: '/user/chosen/root', subfolder: '' },
      downloadId: '',
    })
    expect(locked).toMatchObject({ use_default_paths: true, model_root: '/user/chosen/root', use_save_dir_as_root: true })

    const noRoot = buildCivitaiDownloadBody({
      modelId: 1, modelVersionId: 2,
      destination: { useDefaultPath: true, rootPath: '', subfolder: '' },
      downloadId: '',
    })
    expect(noRoot.use_default_paths).toBe(true)
    expect('model_root' in noRoot).toBe(false)
    expect('use_save_dir_as_root' in noRoot).toBe(false)
  })
})
