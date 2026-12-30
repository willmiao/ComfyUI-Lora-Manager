import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { runSequentialDownloadBatch } from '@/features/download/downloadRunner'
import { downloadWizardState, type DownloadJobSpec } from '@/features/download/downloadUiState'
import { classifyDownloadProgress } from '@/lib/wsProgress'
import { useTaskStore } from '@/stores/tasks'
import { t } from '@/i18n'

function job(key: string, extra: Partial<DownloadJobSpec> = {}): DownloadJobSpec {
  return {
    key,
    label: `Job ${key}`,
    endpoint: 'civitai',
    body: { model_version_id: Number(key) || 1 },
    sourceUrl: `https://civitai.com/models/1?modelVersionId=${key}`,
    ...extra,
  }
}

function makeDeps(
  overrides: Partial<Parameters<typeof runSequentialDownloadBatch>[1]> = {},
): Parameters<typeof runSequentialDownloadBatch>[1] & { taskStore: ReturnType<typeof useTaskStore> } {
  localStorage.clear()
  setActivePinia(createPinia())
  const taskStore = useTaskStore()
  return {
    taskStore,
    executeCivitai: vi.fn().mockResolvedValue({ success: true }),
    executeExternal: vi.fn().mockResolvedValue({ success: true }),
    cancelDownload: vi.fn().mockResolvedValue({ success: true }),
    openProgress: vi.fn().mockReturnValue(vi.fn()),
    wsUrlFor: (id: string) => `ws://test/ws/download-progress?id=${id}`,
    ...overrides,
  } as Parameters<typeof runSequentialDownloadBatch>[1] & { taskStore: ReturnType<typeof useTaskStore> }
}

describe('downloadWizardState S8 public contract', () => {
  afterEach(() => {
    downloadWizardState.close()
    downloadWizardState.initialUrls = ''
    downloadWizardState.initialFolder = ''
  })

  it('openWithUrls resets skip/model name and honors optional target', () => {
    downloadWizardState.initialModelName = 'stale'
    downloadWizardState.skipFileStep = true
    downloadWizardState.openWithUrls('https://civitai.com/models/1', 'loras', 'files')
    expect(downloadWizardState).toMatchObject({
      open: true,
      initialUrls: 'https://civitai.com/models/1',
      initialFolder: 'loras',
      autoAdvance: 'files',
      skipFileStep: false,
      initialModelName: '',
    })

    downloadWizardState.openWithUrls('u2')
    expect(downloadWizardState.autoAdvance).toBe('')
  })

  it('openForVersion supports destination target and modelName', () => {
    downloadWizardState.skipFileStep = true
    downloadWizardState.openForVersion('https://civitai.com/models/5?modelVersionId=6', 'ckpts', 'destination', 'My Model')
    expect(downloadWizardState).toMatchObject({
      open: true,
      initialUrls: 'https://civitai.com/models/5?modelVersionId=6',
      initialFolder: 'ckpts',
      autoAdvance: 'destination',
      skipFileStep: false,
      initialModelName: 'My Model',
    })
  })

  it('openMultiVersions joins array urls, sets destination + skipFileStep, and close resets flags', () => {
    downloadWizardState.openMultiVersions(['https://a', 'https://b'], 'loras/sub', 'Batch Model')
    expect(downloadWizardState).toMatchObject({
      open: true,
      initialUrls: 'https://a\nhttps://b',
      initialFolder: 'loras/sub',
      autoAdvance: 'destination',
      skipFileStep: true,
      initialModelName: 'Batch Model',
    })

    downloadWizardState.close()
    expect(downloadWizardState.open).toBe(false)
    expect(downloadWizardState.autoAdvance).toBe('')
    expect(downloadWizardState.skipFileStep).toBe(false)
    expect(downloadWizardState.initialModelName).toBe('')

    downloadWizardState.openMultiVersions('https://single')
    expect(downloadWizardState.initialUrls).toBe('https://single')
  })
})

describe('classifyDownloadProgress skipped status', () => {
  it('classifies WS skipped distinctly with message detail', () => {
    const res = classifyDownloadProgress({ status: 'skipped', message: 'Already exists: a.safetensors', progress: 0 })
    expect(res?.status).toBe('skipped')
    expect(res?.detail).toBe('Already exists: a.safetensors')
    expect(classifyDownloadProgress({ status: 'cancelled' })?.status).toBe('cancelled')
  })
})

describe('runSequentialDownloadBatch S8 skip, WS lifecycle and retry contract', () => {
  it('WS skipped marks skipMessage, keeps batch running remaining jobs and keeps invariant', async () => {
    const patches: Array<Record<string, unknown>> = []
    let emitWs: ((m: unknown) => void) | null = null
    let calls = 0
    const base = makeDeps()
    const summary = await runSequentialDownloadBatch([job('1'), job('2'), job('3')], {
      ...base,
      openProgress: (_url, cb) => { emitWs = cb; return vi.fn() },
      executeCivitai: async () => {
        calls++
        if (calls === 1) {
          emitWs?.({ status: 'skipped', message: 'Skipped by rule', progress: 0 })
        }
        return { success: true }
      },
      taskStore: {
        upsert: (e) => base.taskStore.upsert(e),
        patch: (id, p) => { patches.push(p); base.taskStore.patch(id, p) },
        registerCancelHandler: (id, h) => base.taskStore.registerCancelHandler(id, h),
        unregisterCancelHandler: (id) => base.taskStore.unregisterCancelHandler(id),
      },
    })

    expect(summary.total).toBe(3)
    expect(summary.skipped).toBe(1)
    expect(summary.succeeded).toBe(2)
    expect(summary.failed).toBe(0)
    expect(summary.cancelled).toBe(0)
    expect(summary.succeeded + summary.failed + summary.cancelled + (summary.skipped || 0)).toBe(summary.total)
    expect(summary.results[0]).toMatchObject({ ok: true, skipped: true, cancelled: false, sourceUrl: 'https://civitai.com/models/1?modelVersionId=1' })
    expect(patches.some((p) => p.detail === 'Skipped by rule' && p.status === 'running')).toBe(true)
    expect(calls).toBe(3)
  })

  it('detects HTTP skipped shapes and already-exists errors without counting them as failed', async () => {
    const { executeCivitai } = {
      executeCivitai: vi.fn()
        .mockResolvedValueOnce({ skipped: true, message: 'Rule skipped this' })
        .mockResolvedValueOnce({ message: 'File already exists: foo.safetensors' })
        .mockRejectedValueOnce(new Error('File already exists in /data/models/loras'))
        .mockResolvedValueOnce({ success: true }),
    }
    const base = makeDeps()
    const summary = await runSequentialDownloadBatch([job('1'), job('2'), job('3'), job('4')], {
      ...base,
      executeCivitai,
    })
    expect(summary).toMatchObject({ total: 4, succeeded: 1, failed: 0, cancelled: 0, skipped: 3 })
    expect(summary.results.filter((r) => r.skipped)).toHaveLength(3)
    expect(summary.results.every((r) => Boolean(r.sourceUrl))).toBe(true)
    const cards = base.taskStore.items.filter((t) => t.kind === 'download')
    expect(cards.every((c) => c.status === 'completed')).toBe(true)
  })

  it('defers WS completed card patch until HTTP settles and starts cards with progress null', async () => {
    let rejectHttp!: (e: unknown) => void
    const wsRef: { cb: ((m: unknown) => void) | null } = { cb: null }
    const base = makeDeps()
    const upsertSpy = vi.spyOn(base.taskStore, 'upsert')
    const run = runSequentialDownloadBatch([job('1')], {
      ...base,
      openProgress: (_url, cb) => { wsRef.cb = cb; return vi.fn() },
      executeCivitai: () => new Promise((_, rej) => { rejectHttp = rej }),
    })

    expect(upsertSpy.mock.calls[0]?.[0].progress).toBeNull()

    await new Promise((r) => setTimeout(r, 10))
    wsRef.cb?.({ status: 'completed' })
    const midCard = base.taskStore.items[0]!
    expect(midCard.status).toBe('running')
    expect(midCard.detail).toBe(t('modals.download.status.finalizing', {}))
    expect(midCard.progress).toBe(100)
    expect(base.taskStore.history).toHaveLength(0)

    rejectHttp(new Error('HTTP write failed'))
    const summary = await run
    expect(summary.failed).toBe(1)
    expect(summary.succeeded).toBe(0)
    expect(base.taskStore.items[0]?.status).toBe('error')
  })

  it('clears retry metadata when a transient WS error is followed by HTTP success', async () => {
    const wsRef: { cb: ((message: unknown) => void) | null } = { cb: null }
    let resolveHttp!: (value: unknown) => void
    const base = makeDeps()
    const run = runSequentialDownloadBatch([job('1')], {
      ...base,
      openProgress: (_url, cb) => {
        wsRef.cb = cb
        return vi.fn()
      },
      executeCivitai: () => new Promise((resolve) => {
        resolveHttp = resolve
      }),
    })

    await new Promise((resolve) => setTimeout(resolve, 10))
    wsRef.cb?.({ status: 'error', error: 'temporary socket error' })
    expect(base.taskStore.items[0]?.retryKind).toBe('download-batch')
    expect(base.taskStore.items[0]?.canRetry).toBe(true)

    resolveHttp({ success: true })
    await run
    const finished = base.taskStore.items[0]!
    expect(finished.status).toBe('completed')
    expect(finished.canRetry).toBe(false)
    expect(finished.retryKind).toBeUndefined()
    expect(finished.retryData).toBeUndefined()
    expect(base.taskStore.hasRetryHandler(finished.id)).toBe(false)
  })

  it('calls onRetryable for failed and cancelled jobs, not skipped, and copies sourceUrl on queued cancels', async () => {
    const onRetryable = vi.fn()
    const base = makeDeps()
    let rejectFirst!: (e: unknown) => void
    const summary = await (async () => {
      const first = runSequentialDownloadBatch([job('1'), job('2'), job('3')], {
        ...base,
        executeCivitai: vi.fn()
          .mockImplementationOnce(() => new Promise((_, rej) => { rejectFirst = rej }))
          .mockImplementationOnce(async () => {
            const running = base.taskStore.items.find((t) => t.status === 'running')!
            await base.taskStore.cancelTask(running.id)
            throw new Error('Cancelled by user')
          }),
        onRetryable,
      })
      await new Promise((r) => setTimeout(r, 10))
      rejectFirst(new Error('network boom'))
      return first
    })()

    expect(summary.failed).toBe(1)
    expect(summary.cancelled).toBe(2)
    expect(summary.results.every((r) => r.sourceUrl !== undefined)).toBe(true)
    expect(onRetryable).toHaveBeenCalledTimes(2)

    // The interrupted job and every queued job become retryable History rows that survive reload.
    const cancelledHistory = base.taskStore.history.filter((entry) => entry.status === 'cancelled')
    expect(cancelledHistory.map((entry) => entry.title).sort()).toEqual(['Job 2', 'Job 3'])
    for (const entry of cancelledHistory) {
      expect(entry.canRetry).toBe(true)
      expect(entry.retryKind).toBe('download-batch')
      expect((entry.retryData as DownloadJobSpec | undefined)?.label).toBe(entry.title)
    }
    setActivePinia(createPinia())
    const reloaded = useTaskStore()
    const reloadedCancelled = reloaded.history.filter((entry) => entry.status === 'cancelled')
    expect(reloadedCancelled).toHaveLength(2)
    expect(reloadedCancelled.every((entry) => reloaded.hasRetryHandler(entry.id))).toBe(true)
  })
})
