import { t } from '@/i18n'
import { classifyDownloadProgress, type WebSocketLike } from '@/lib/wsProgress'
import type { TaskEntry } from '@/stores/tasks'
import type {
  BatchDownloadResultItem,
  BatchDownloadSummary,
  DownloadJobSpec,
} from './downloadUiState'

interface DownloadTaskBridge {
  upsert(entry: TaskEntry): void
  patch(id: string, patchValue: Partial<TaskEntry>): void
  registerCancelHandler(id: string, handler: () => void | Promise<void>): void
  unregisterCancelHandler(id: string): void
}

export interface DownloadRunnerDeps {
  taskStore: DownloadTaskBridge
  executeCivitai: (body: Record<string, unknown>) => Promise<unknown>
  executeExternal: (body: Record<string, unknown>) => Promise<unknown>
  cancelDownload: (downloadId: string) => Promise<unknown>
  openProgress: (wsUrl: string, onMessage: (msg: unknown) => void) => () => void
  wsUrlFor: (downloadId: string) => string
  downloadIdFor?: (job: DownloadJobSpec, index: number) => string
  /** Register single-job Retry immediately on failure (instead of after whole batch settles). */
  onItemFailed?: (taskId: string, job: DownloadJobSpec, outcome: BatchDownloadResultItem) => void
  /** Register single-job Retry on failure and cancellation so cancelled cards can be retried. */
  onRetryable?: (taskId: string, job: DownloadJobSpec) => void
  /** Optional fallback progress polling when WS handshake fails or socket goes quiet. */
  pollProgress?: (downloadId: string) => Promise<unknown>
  pollIntervalMs?: number
  /** Fired when a job starts executing (after its task card & cancel handler are registered). */
  onJobStart?: (info: { taskId: string; downloadId: string; job: DownloadJobSpec; index: number; total: number }) => void
  /** Fired once per settled result, including queued items skipped because the batch was cancelled. */
  onItemSettled?: (result: BatchDownloadResultItem, index: number, total: number) => void | Promise<void>
}

function isEarlyAccessError(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status
  const message = (error as { message?: string } | null)?.message || String(error || '')
  return status === 401 || /early access/i.test(message)
}

function isCancelMessage(message: string): boolean {
  return /cancelled|canceled|cancelled by user/i.test(message)
}

/** In-tab sequential download runner: Cancel stops current AND remaining queued batch items. */
export async function runSequentialDownloadBatch(
  jobs: DownloadJobSpec[],
  deps: DownloadRunnerDeps,
): Promise<BatchDownloadSummary> {
  const results: BatchDownloadResultItem[] = []
  const now = Date.now()
  const retryPatch = (job: DownloadJobSpec): Partial<TaskEntry> => ({
    canRetry: true,
    retryKind: 'download-batch',
    retryData: job,
  })
  const clearRetryPatch: Partial<TaskEntry> = {
    canRetry: false,
    retryKind: undefined,
    retryData: undefined,
  }
  let succeeded = 0
  let failed = 0
  let cancelled = 0
  let skipped = 0
  let batchStopRequested = false

  for (let index = 0; index < jobs.length; index++) {
    // Cancelling an item stops the remaining sequential queue (user-approved Cancel semantics).
    if (batchStopRequested) {
      for (let rest = index; rest < jobs.length; rest++) {
        const pendingJob = jobs[rest]!
        cancelled++
        const pendingDownloadId =
          deps.downloadIdFor?.(pendingJob, rest) ||
          `dl-${now}-${rest}-${Math.random().toString(36).slice(2, 8)}`
        deps.taskStore.upsert({
          id: `task-${pendingDownloadId}`,
          kind: 'download',
          title: pendingJob.label,
          status: 'cancelled',
          progress: null,
          detail: t('webui.tasks.statusCancelled', {}),
          canCancel: false,
          ...retryPatch(pendingJob),
          createdAt: Date.now(),
        })
        const skippedResult: BatchDownloadResultItem = {
          key: pendingJob.key,
          label: pendingJob.label,
          ok: false,
          cancelled: true,
          sourceUrl: pendingJob.sourceUrl,
          retryJob: pendingJob,
        }
        results.push(skippedResult)
        await deps.onItemSettled?.(skippedResult, rest, jobs.length)
      }
      break
    }

    const job = jobs[index]!
    const downloadId =
      deps.downloadIdFor?.(job, index) || `dl-${now}-${index}-${Math.random().toString(36).slice(2, 8)}`
    const taskId = `task-${downloadId}`
    const body = { ...job.body, download_id: downloadId }
    const state = { cancelRequested: false, backendCancelled: false, httpSkipped: false, skipMessage: '' }
    let lastWsAt = 0

    const applyProgressInfo = (info: NonNullable<ReturnType<typeof classifyDownloadProgress>>) => {
      if (info.status === 'skipped') {
        // A rule-skip never aborts remaining batch items; keep card non-terminal until HTTP settles.
        state.httpSkipped = true
        state.skipMessage = info.detail || t('recipes.batchImport.skipped', {})
        deps.taskStore.patch(taskId, {
          status: 'running',
          ...(info.progress !== null ? { progress: info.progress } : {}),
          detail: state.skipMessage,
          canCancel: true,
        })
        return
      }
      if (info.status === 'completed') {
        // WS completed can precede HTTP failure; defer final status until HTTP settles.
        deps.taskStore.patch(taskId, {
          status: 'running',
          progress: 100,
          detail: info.detail || t('modals.download.status.finalizing', {}),
          canCancel: false,
          ...clearRetryPatch,
        })
        return
      }
      if (info.status === 'cancelled') {
        state.backendCancelled = true
        state.cancelRequested = true
        batchStopRequested = true
      }
      const isCancellingWait = state.cancelRequested && !state.backendCancelled && info.status === 'running'
      const nextStatus: TaskEntry['status'] =
        info.status === 'running'
          ? 'running'
          : info.status === 'cancelled'
            ? 'cancelled'
            : (info.status as TaskEntry['status'])
      deps.taskStore.patch(taskId, {
        status: isCancellingWait ? 'running' : nextStatus,
        ...(info.progress !== null && !isCancellingWait ? { progress: info.progress } : {}),
        ...(info.bytesLabel ? { bytesLabel: info.bytesLabel } : {}),
        ...(isCancellingWait ? { detail: t('common.status.cancelling', {}) } : info.detail ? { detail: info.detail } : {}),
        ...(info.status === 'error' && info.detail ? { errorText: info.detail } : {}),
        ...(info.status === 'error' || nextStatus === 'cancelled'
          ? retryPatch(job)
          : nextStatus === 'running' || nextStatus === 'paused'
            ? clearRetryPatch
            : {}),
        canCancel: !isCancellingWait && !state.backendCancelled && (nextStatus === 'running' || nextStatus === 'paused'),
      })
    }

    deps.taskStore.upsert({
      id: taskId,
      kind: 'download',
      title: job.label,
      status: 'running',
      progress: null,
      detail: t('modals.download.status.preparing', {}),
      canCancel: true,
      createdAt: Date.now(),
    })

    deps.taskStore.registerCancelHandler(taskId, async () => {
      // Do NOT fake status:'cancelled' before backend confirms; show cancelling text and stop remaining queue.
      batchStopRequested = true
      if (state.cancelRequested) return
      state.cancelRequested = true
      deps.taskStore.patch(taskId, { status: 'running', detail: t('common.status.cancelling', {}), canCancel: false })
      try {
        const res = (await deps.cancelDownload(downloadId)) as { success?: boolean; error?: string } | null | undefined
        if (res && typeof res === 'object' && res.success === false) {
          state.cancelRequested = false
          deps.taskStore.patch(taskId, {
            status: 'running',
            detail: t('toast.downloads.downloadError', { message: res.error || t('common.status.unknown', {}) }),
            canCancel: true,
          })
        }
      } catch (error) {
        state.cancelRequested = false
        const reason = (error as { message?: string } | null)?.message || String(error || '') || t('common.status.unknown', {})
        deps.taskStore.patch(taskId, {
          status: 'running',
          detail: t('toast.downloads.downloadError', { message: reason }),
          canCancel: true,
        })
      }
    })

    deps.onJobStart?.({ taskId, downloadId, job, index, total: jobs.length })

    const closeSocket = deps.openProgress(deps.wsUrlFor(downloadId), (msg) => {
      lastWsAt = Date.now()
      const info = classifyDownloadProgress(msg)
      if (info) applyProgressInfo(info)
    })

    let pollTimer: ReturnType<typeof setInterval> | null = null
    if (deps.pollProgress) {
      const intervalMs = Math.max(500, deps.pollIntervalMs || 2500)
      pollTimer = setInterval(() => {
        if (Date.now() - lastWsAt < Math.max(3000, intervalMs + 500)) return
        Promise.resolve(deps.pollProgress!(downloadId))
          .then((msg) => {
            if (!msg || typeof msg !== 'object') return
            const rec = msg as Record<string, unknown>
            if (rec.success === false) return
            const normalized = typeof rec.status === 'string' ? rec : { ...rec, status: 'progress' }
            const info = classifyDownloadProgress(normalized)
            if (info) applyProgressInfo(info)
          })
          .catch(() => {})
      }, intervalMs)
    }

    let outcome: BatchDownloadResultItem
    try {
      let finishedOk = false
      let res: unknown
      try {
        res = job.endpoint === 'source' ? await deps.executeExternal(body) : await deps.executeCivitai(body)
        if (res && typeof res === 'object' && (res as { success?: unknown }).success === false) {
          throw new Error(((res as { error?: string }).error) || 'Download failed')
        }
        finishedOk = true
      } catch (innerErr) {
        throw { err: innerErr, finishedOk }
      }
      const resRec = res && typeof res === 'object' ? (res as Record<string, unknown>) : null
      const httpSkipped =
        Boolean(resRec && resRec.skipped === true) ||
        Boolean(resRec && resRec.status === 'skipped') ||
        Boolean(resRec && typeof resRec.message === 'string' && /already exists:/i.test(String(resRec.message)))
      if (httpSkipped || state.httpSkipped) {
        skipped++
        const msg = String(resRec?.message || state.skipMessage || t('recipes.batchImport.skipped', {}))
        deps.taskStore.patch(taskId, {
          status: 'completed',
          progress: 100,
          canCancel: false,
          detail: msg,
          ...clearRetryPatch,
        })
        outcome = { key: job.key, downloadId, label: job.label, ok: true, skipped: true, cancelled: false, sourceUrl: job.sourceUrl, retryJob: job }
      } else if (state.backendCancelled) {
        cancelled++
        deps.taskStore.patch(taskId, {
          status: 'cancelled',
          canCancel: false,
          detail: t('webui.tasks.statusCancelled', {}),
          ...retryPatch(job),
        })
        outcome = { key: job.key, downloadId, label: job.label, ok: false, cancelled: true, sourceUrl: job.sourceUrl, retryJob: job }
        deps.onRetryable?.(taskId, job)
      } else {
        // File finished (even if a late cancel missed) — report honest completion.
        succeeded++
        deps.taskStore.patch(taskId, {
          status: 'completed',
          progress: 100,
          canCancel: false,
          detail: t('modals.download.downloaded', {}),
          ...clearRetryPatch,
        })
        outcome = { key: job.key, downloadId, label: job.label, ok: true, cancelled: false, sourceUrl: job.sourceUrl, retryJob: job }
      }
    } catch (wrapped) {
      const error = (wrapped as { err?: unknown } | null)?.err !== undefined ? (wrapped as { err: unknown }).err : wrapped
      const message = (error as { message?: string } | null)?.message || String(error || 'Download failed')
      if (state.backendCancelled || state.cancelRequested || isCancelMessage(message)) {
        cancelled++
        deps.taskStore.patch(taskId, {
          status: 'cancelled',
          canCancel: false,
          detail: t('webui.tasks.statusCancelled', {}),
          ...retryPatch(job),
        })
        outcome = { key: job.key, downloadId, label: job.label, ok: false, cancelled: true, sourceUrl: job.sourceUrl, retryJob: job }
        deps.onRetryable?.(taskId, job)
      } else if (/already exists in/i.test(message)) {
        skipped++
        deps.taskStore.patch(taskId, {
          status: 'completed',
          progress: 100,
          canCancel: false,
          detail: message,
          ...clearRetryPatch,
        })
        outcome = { key: job.key, downloadId, label: job.label, ok: true, skipped: true, cancelled: false, sourceUrl: job.sourceUrl, retryJob: job }
      } else {
        failed++
        const earlyAccess = isEarlyAccessError(error)
        const friendly = earlyAccess
          ? 'Early Access: purchase or unlock on Civitai before downloading.'
          : message
        deps.taskStore.patch(taskId, {
          status: 'error',
          canCancel: false,
          errorText: friendly,
          detail: friendly,
          ...retryPatch(job),
        })
        outcome = {
          key: job.key,
          downloadId,
          label: job.label,
          ok: false,
          cancelled: false,
          error: friendly,
          earlyAccess,
          sourceUrl: job.sourceUrl,
          retryJob: job,
        }
        deps.onItemFailed?.(taskId, job, outcome)
        deps.onRetryable?.(taskId, job)
      }
    } finally {
      if (pollTimer) clearInterval(pollTimer)
      closeSocket()
      deps.taskStore.unregisterCancelHandler(taskId)
    }
    results.push(outcome)
    await deps.onItemSettled?.(outcome, index, jobs.length)
  }

  return { total: jobs.length, succeeded, failed, cancelled, skipped, results }
}

/** Default browser WebSocket watcher bound to `/ws/download-progress?id=...`. */
export function defaultOpenDownloadProgress(
  wsUrl: string,
  onMessage: (msg: unknown) => void,
): () => void {
  if (typeof globalThis.WebSocket !== 'function') return () => {}
  let socket: WebSocketLike | null = null
  try {
    socket = new WebSocket(wsUrl) as unknown as WebSocketLike
    socket.onmessage = (ev) => {
      try {
        const raw = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data
        onMessage(raw)
      } catch {
        // Ignore malformed frames.
      }
    }
  } catch {
    return () => {}
  }
  return () => {
    try {
      socket?.close()
    } catch {
      // ignore close errors
    }
    socket = null
  }
}
