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
  /** Automatic retries per job on HTTP 429 / rate_limited (default 3). */
  maxRateLimitRetries?: number
  /** Injectable sleep for cooldown tests. */
  sleep?: (ms: number) => Promise<void>
  /** Fired when a job starts executing (after its task card & cancel handler are registered). */
  onJobStart?: (info: { taskId: string; downloadId: string; job: DownloadJobSpec; index: number; total: number }) => void
  /** Fired once per settled result, including queued items skipped because the batch was cancelled. */
  onItemSettled?: (result: BatchDownloadResultItem, index: number, total: number) => void | Promise<void>
}

const DEFAULT_MAX_RATE_LIMIT_RETRIES = 3

function isEarlyAccessError(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status
  const message = (error as { message?: string } | null)?.message || String(error || '')
  return status === 401 || /early access/i.test(message)
}

function isCancelMessage(message: string): boolean {
  return /cancelled|canceled|cancelled by user/i.test(message)
}

/** Return clamped retry-after seconds when an error is a Civitai rate limit, else null. */
export function rateLimitRetryAfterSec(error: unknown): number | null {
  const rec = error as { status?: number; body?: unknown } | null | undefined
  const body = rec?.body && typeof rec.body === 'object' ? (rec.body as Record<string, unknown>) : null
  if (rec?.status !== 429 && body?.reason !== 'rate_limited') return null
  const raw = Number(body?.retry_after)
  const sec = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 5
  return Math.min(300, Math.max(1, sec))
}

async function sleepCancellable(
  ms: number,
  shouldStop: () => boolean,
  sleepFn?: (ms: number) => Promise<void>,
): Promise<void> {
  const sleep = sleepFn || ((delayMs: number) => new Promise<void>((r) => setTimeout(r, delayMs)))
  let remaining = ms
  while (remaining > 0 && !shouldStop()) {
    const step = Math.min(250, remaining)
    await sleep(step)
    remaining -= step
  }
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
  let rateLimitedCount = 0
  let batchStopRequested = false
  let coolingDown = false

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
    let settled = false
    let lastWsAt = 0

    const applyProgressInfo = (info: NonNullable<ReturnType<typeof classifyDownloadProgress>>) => {
      if (settled) return
      if (info.status === 'rate_limited') {
        // Rate-limit backoff is an amber pause, never a terminal red failure.
        deps.taskStore.patch(taskId, {
          status: 'running',
          canCancel: true,
          detail: info.detail || t('webui.tasks.rateLimited', {}),
        })
        return
      }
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
      if (info.status === 'error') {
        // WS error frames can be transient: keep card non-terminal until HTTP settles.
        deps.taskStore.patch(taskId, {
          status: 'running',
          ...(info.detail ? { detail: info.detail } : {}),
          ...retryPatch(job),
          canCancel: !state.cancelRequested && !state.backendCancelled,
        })
        return
      }
      const isCancellingWait = state.cancelRequested && !state.backendCancelled && info.status === 'running'
      const nextStatus: TaskEntry['status'] = info.status === 'cancelled' ? 'cancelled' : 'running'
      deps.taskStore.patch(taskId, {
        status: isCancellingWait ? 'running' : nextStatus,
        ...(info.progress !== null && !isCancellingWait ? { progress: info.progress } : {}),
        ...(info.bytesLabel ? { bytesLabel: info.bytesLabel } : {}),
        ...(isCancellingWait ? { detail: t('common.status.cancelling', {}) } : info.detail ? { detail: info.detail } : {}),
        ...(nextStatus === 'cancelled'
          ? retryPatch(job)
          : clearRetryPatch),
        canCancel: !isCancellingWait && !state.backendCancelled && nextStatus === 'running',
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
      if (state.cancelRequested) return
      if (coolingDown) {
        // No active HTTP transfer during cooldown: stop locally without a failing backend cancel call.
        batchStopRequested = true
        state.cancelRequested = true
        deps.taskStore.patch(taskId, { detail: t('common.status.cancelling', {}), canCancel: false })
        return
      }
      // Do NOT fake status:'cancelled' before backend confirms; show cancelling text and stop remaining queue.
      const previousStop = batchStopRequested
      batchStopRequested = true
      state.cancelRequested = true
      deps.taskStore.patch(taskId, { status: 'running', detail: t('common.status.cancelling', {}), canCancel: false })
      try {
        const res = (await deps.cancelDownload(downloadId)) as { success?: boolean; error?: string } | null | undefined
        if (res && typeof res === 'object' && res.success === false) {
          batchStopRequested = previousStop
          state.cancelRequested = false
          deps.taskStore.patch(taskId, {
            status: 'running',
            detail: t('toast.downloads.downloadError', { message: res.error || t('common.status.unknown', {}) }),
            canCancel: true,
          })
        }
      } catch (error) {
        batchStopRequested = previousStop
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
      if (settled) return
      lastWsAt = Date.now()
      const info = classifyDownloadProgress(msg)
      if (info) applyProgressInfo(info)
    })

    let pollTimer: ReturnType<typeof setInterval> | null = null
    if (deps.pollProgress) {
      const intervalMs = Math.max(500, deps.pollIntervalMs || 2500)
      pollTimer = setInterval(() => {
        if (settled || Date.now() - lastWsAt < Math.max(3000, intervalMs + 500)) return
        Promise.resolve(deps.pollProgress!(downloadId))
          .then((msg) => {
            if (settled || !msg || typeof msg !== 'object') return
            const rec = msg as Record<string, unknown>
            if (rec.success === false) return
            const normalized = typeof rec.status === 'string' ? rec : { ...rec, status: 'progress' }
            const info = classifyDownloadProgress(normalized)
            if (info) applyProgressInfo(info)
          })
          .catch(() => {})
      }, intervalMs)
    }

    const makeCancelledOutcome = (): BatchDownloadResultItem => {
      deps.taskStore.patch(taskId, {
        status: 'cancelled',
        canCancel: false,
        detail: t('webui.tasks.statusCancelled', {}),
        ...retryPatch(job),
      })
      const item: BatchDownloadResultItem = {
        key: job.key, downloadId, label: job.label, ok: false, cancelled: true, sourceUrl: job.sourceUrl, retryJob: job,
      }
      deps.onRetryable?.(taskId, job)
      return item
    }

    type AttemptResult =
      | { kind: 'settled'; outcome: BatchDownloadResultItem }
      | { kind: 'rate_limited'; retryAfterSec: number; message: string }

    const runOnce = async (): Promise<AttemptResult> => {
      state.httpSkipped = false
      state.skipMessage = ''
      try {
        let res: unknown
        try {
          res = job.endpoint === 'source' ? await deps.executeExternal(body) : await deps.executeCivitai(body)
          if (res && typeof res === 'object' && (res as { success?: unknown }).success === false) {
            const rec = res as { error?: string; reason?: string }
            if (rec.reason === 'rate_limited') {
              const err = new Error(rec.error || 'rate_limited') as Error & { status?: number; body?: unknown }
              err.status = 429
              err.body = res
              throw err
            }
            throw new Error(rec.error || 'Download failed')
          }
        } catch (innerErr) {
          throw { err: innerErr }
        }
        const resRec = res && typeof res === 'object' ? (res as Record<string, unknown>) : null
        const httpSkipped =
          Boolean(resRec && resRec.skipped === true) ||
          Boolean(resRec && resRec.status === 'skipped') ||
          Boolean(resRec && typeof resRec.message === 'string' && /already exists:/i.test(String(resRec.message)))
        if (httpSkipped || state.httpSkipped) {
          const msg = String(resRec?.message || state.skipMessage || t('recipes.batchImport.skipped', {}))
          deps.taskStore.patch(taskId, {
            status: 'completed',
            progress: 100,
            canCancel: false,
            detail: msg,
            ...clearRetryPatch,
          })
          return {
            kind: 'settled',
            outcome: { key: job.key, downloadId, label: job.label, ok: true, skipped: true, cancelled: false, sourceUrl: job.sourceUrl, retryJob: job },
          }
        }
        if (state.backendCancelled || state.cancelRequested) {
          return { kind: 'settled', outcome: makeCancelledOutcome() }
        }
        // File finished (even if a late cancel missed) — report honest completion.
        deps.taskStore.patch(taskId, {
          status: 'completed',
          progress: 100,
          canCancel: false,
          detail: t('modals.download.downloaded', {}),
          ...clearRetryPatch,
        })
        return {
          kind: 'settled',
          outcome: { key: job.key, downloadId, label: job.label, ok: true, cancelled: false, sourceUrl: job.sourceUrl, retryJob: job },
        }
      } catch (wrapped) {
        const error = (wrapped as { err?: unknown } | null)?.err !== undefined ? (wrapped as { err: unknown }).err : wrapped
        const message = (error as { message?: string } | null)?.message || String(error || 'Download failed')
        if (state.backendCancelled || state.cancelRequested || isCancelMessage(message)) {
          return { kind: 'settled', outcome: makeCancelledOutcome() }
        }
        const rlAfter = rateLimitRetryAfterSec(error)
        if (rlAfter !== null && !batchStopRequested) {
          return { kind: 'rate_limited', retryAfterSec: rlAfter, message }
        }
        if (rlAfter !== null && batchStopRequested) {
          return { kind: 'settled', outcome: makeCancelledOutcome() }
        }
        if (/already exists in/i.test(message)) {
          deps.taskStore.patch(taskId, {
            status: 'completed',
            progress: 100,
            canCancel: false,
            detail: message,
            ...clearRetryPatch,
          })
          return {
            kind: 'settled',
            outcome: { key: job.key, downloadId, label: job.label, ok: true, skipped: true, cancelled: false, sourceUrl: job.sourceUrl, retryJob: job },
          }
        }
        const earlyAccess = isEarlyAccessError(error)
        const friendly = earlyAccess ? t('webui.download.earlyAccessRequired', {}) : message
        deps.taskStore.patch(taskId, {
          status: 'error',
          canCancel: false,
          errorText: friendly,
          detail: friendly,
          ...retryPatch(job),
        })
        const outcome: BatchDownloadResultItem = {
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
        return { kind: 'settled', outcome }
      }
    }

    let outcome: BatchDownloadResultItem | null = null
    let rateLimitRetries = 0
    const maxRateLimitRetries = deps.maxRateLimitRetries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES
    try {
      while (!outcome) {
        if (state.cancelRequested || batchStopRequested) {
          outcome = makeCancelledOutcome()
          break
        }
        const attempt = await runOnce()
        if (attempt.kind === 'settled') {
          outcome = attempt.outcome
          break
        }
        if (state.cancelRequested || batchStopRequested) {
          outcome = makeCancelledOutcome()
          break
        }
        if (rateLimitRetries >= maxRateLimitRetries) {
          // Exhausted auto-retries: amber rate_limited terminal status (never red failure).
          deps.taskStore.patch(taskId, {
            status: 'rate_limited',
            canCancel: false,
            errorText: attempt.message,
            detail: t('webui.tasks.rateLimited', {}),
            ...retryPatch(job),
          })
          outcome = {
            key: job.key,
            downloadId,
            label: job.label,
            ok: false,
            cancelled: false,
            rateLimited: true,
            error: attempt.message,
            sourceUrl: job.sourceUrl,
            retryJob: job,
          }
          deps.onRetryable?.(taskId, job)
          break
        }
        rateLimitRetries++
        const secs = attempt.retryAfterSec
        coolingDown = true
        deps.taskStore.patch(taskId, {
          status: 'running',
          canCancel: true,
          detail: t('webui.download.rateLimitRetryIn', { seconds: secs }),
        })
        try {
          await sleepCancellable(secs * 1000, () => state.cancelRequested || batchStopRequested, deps.sleep)
        } finally {
          coolingDown = false
        }
      }

      if (outcome.skipped) skipped++
      else if (outcome.cancelled) cancelled++
      else if (outcome.rateLimited) rateLimitedCount++
      else if (outcome.ok) succeeded++
      else failed++
    } finally {
      settled = true
      if (pollTimer) clearInterval(pollTimer)
      closeSocket()
      deps.taskStore.unregisterCancelHandler(taskId)
    }
    results.push(outcome)
    await deps.onItemSettled?.(outcome, index, jobs.length)
  }

  return {
    total: jobs.length,
    succeeded,
    failed,
    cancelled,
    skipped,
    ...(rateLimitedCount ? { rateLimited: rateLimitedCount } : {}),
    results,
  }
}

/** Default browser WebSocket watcher bound to `/ws/download-progress?id=...`. */
export function defaultOpenDownloadProgress(
  wsUrl: string,
  onMessage: (msg: unknown) => void,
): () => void {
  if (typeof globalThis.WebSocket !== 'function') return () => {}
  let socket: WebSocketLike | null = null
  let closed = false
  try {
    socket = new WebSocket(wsUrl) as unknown as WebSocketLike
    socket.onmessage = (ev) => {
      if (closed) return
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
    closed = true
    try {
      if (socket) {
        socket.onmessage = null
        socket.onerror = null
        socket.onclose = null
        socket.close()
      }
    } catch {
      // ignore close errors
    }
    socket = null
  }
}
