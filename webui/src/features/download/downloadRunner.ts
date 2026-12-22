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
}

function isEarlyAccessError(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status
  const message = (error as { message?: string } | null)?.message || String(error || '')
  return status === 401 || /early access/i.test(message)
}

function isCancelMessage(message: string): boolean {
  return /cancelled|canceled|cancelled by user/i.test(message)
}

/** In-tab sequential download runner: per-item WS progress, D7 Cancel-only, Cancel aborts current item. */
export async function runSequentialDownloadBatch(
  jobs: DownloadJobSpec[],
  deps: DownloadRunnerDeps,
): Promise<BatchDownloadSummary> {
  const results: BatchDownloadResultItem[] = []
  const now = Date.now()
  let succeeded = 0
  let failed = 0
  let cancelled = 0

  for (let index = 0; index < jobs.length; index++) {
    const job = jobs[index]!
    const downloadId =
      deps.downloadIdFor?.(job, index) || `dl-${now}-${index}-${Math.random().toString(36).slice(2, 8)}`
    const taskId = `task-${downloadId}`
    const body = { ...job.body, download_id: downloadId }
    const cancelledFlags = { cancelled: false }

    deps.taskStore.upsert({
      id: taskId,
      kind: 'download',
      title: job.label,
      status: 'running',
      progress: 0,
      detail: 'Starting download…',
      canCancel: true,
      createdAt: Date.now(),
    })

    deps.taskStore.registerCancelHandler(taskId, async () => {
      cancelledFlags.cancelled = true
      deps.taskStore.patch(taskId, { status: 'cancelled', canCancel: false, detail: 'Cancelling…' })
      try {
        await deps.cancelDownload(downloadId)
      } catch {
        // Cancellation API best-effort; local flag still marks outcome cancelled.
      }
    })

    const closeSocket = deps.openProgress(deps.wsUrlFor(downloadId), (msg) => {
      const info = classifyDownloadProgress(msg)
      if (!info) return
      if (info.status === 'cancelled') cancelledFlags.cancelled = true
      const nextStatus: TaskEntry['status'] =
        info.status === 'running' ? 'running' : (info.status as TaskEntry['status'])
      deps.taskStore.patch(taskId, {
        status: nextStatus,
        ...(info.progress !== null ? { progress: info.progress } : {}),
        ...(info.bytesLabel ? { bytesLabel: info.bytesLabel } : {}),
        ...(info.detail ? { detail: info.detail } : {}),
        ...(info.status === 'error' && info.detail ? { errorText: info.detail } : {}),
        canCancel: nextStatus === 'running' || nextStatus === 'paused',
      })
    })

    let outcome: BatchDownloadResultItem
    try {
      if (job.endpoint === 'source') await deps.executeExternal(body)
      else await deps.executeCivitai(body)

      if (cancelledFlags.cancelled) {
        cancelled++
        deps.taskStore.patch(taskId, { status: 'cancelled', canCancel: false, detail: 'Cancelled' })
        outcome = { key: job.key, downloadId, label: job.label, ok: false, cancelled: true, retryJob: job }
      } else {
        succeeded++
        deps.taskStore.patch(taskId, { status: 'completed', progress: 100, canCancel: false, detail: 'Downloaded' })
        outcome = { key: job.key, downloadId, label: job.label, ok: true, cancelled: false, retryJob: job }
      }
    } catch (error) {
      const message = (error as { message?: string } | null)?.message || String(error || 'Download failed')
      if (cancelledFlags.cancelled || isCancelMessage(message)) {
        cancelled++
        deps.taskStore.patch(taskId, { status: 'cancelled', canCancel: false, detail: 'Cancelled' })
        outcome = { key: job.key, downloadId, label: job.label, ok: false, cancelled: true, retryJob: job }
      } else {
        failed++
        const earlyAccess = isEarlyAccessError(error)
        const friendly = earlyAccess
          ? 'Early Access: purchase or unlock on CivitAI before downloading.'
          : message
        deps.taskStore.patch(taskId, {
          status: 'error',
          canCancel: false,
          canRetry: true,
          errorText: friendly,
          detail: friendly,
        })
        outcome = {
          key: job.key,
          downloadId,
          label: job.label,
          ok: false,
          cancelled: false,
          error: friendly,
          earlyAccess,
          retryJob: job,
        }
      }
    } finally {
      closeSocket()
      deps.taskStore.unregisterCancelHandler(taskId)
    }
    results.push(outcome)
  }

  return { total: jobs.length, succeeded, failed, cancelled, results }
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
