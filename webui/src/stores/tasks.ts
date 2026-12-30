import { computed, onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { t } from '@/i18n'
import type { DownloadJobSpec } from '@/features/download/downloadUiState'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'

export type TaskKind = 'scan' | 'metadata' | 'examples' | 'download' | 'bulk' | 'updates' | 'agent'
export type TaskStatus = 'running' | 'paused' | 'completed' | 'error' | 'cancelled' | 'rate_limited'

export interface TaskEntry {
  id: string
  kind: TaskKind
  title: string
  status: TaskStatus
  progress?: number | null
  currentLabel?: string
  detail?: string
  counters?: { ok?: number; fail?: number; skip?: number }
  bytesLabel?: string
  errorText?: string
  canCancel?: boolean
  canPause?: boolean
  canRetry?: boolean
  /** Serializable retry descriptor so retry still works from persisted History after reload. */
  retryKind?: string
  retryData?: unknown
  /** When true, keep the task in the dock pill count and History without showing an expanded card. */
  suppressInExpanded?: boolean
  /** Optional action button label rendered on the Task Dock card (handler kept in memory). */
  actionLabel?: string
  /** Optional disambiguator so repeated runs sharing one task id bind History rows to their own result. */
  actionHistoryKey?: string
  createdAt: number
}

export interface BulkRunSummary<T = unknown> {
  total: number
  succeeded: number
  failed: number
  cancelled: boolean
  failedItems: T[]
  /** Failure messages captured from rejected workers (omitted when all succeeded). */
  failedErrors?: Array<{ item: T; message: string }>
}

const FINISHED_STATUSES: ReadonlySet<TaskStatus> = new Set(['completed', 'error', 'cancelled', 'rate_limited'])
const ALL_STATUSES: ReadonlySet<TaskStatus> = new Set(['running', 'paused', 'completed', 'error', 'cancelled', 'rate_limited'])

export const TASK_HISTORY_STORAGE_KEY = 'lm_task_center_history_v1'
const MAX_HISTORY_ENTRIES = 50

function isStoredHistoryEntry(value: unknown): value is TaskEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<TaskEntry>
  return (
    typeof entry.id === 'string' &&
    typeof entry.kind === 'string' &&
    typeof entry.title === 'string' &&
    typeof entry.status === 'string' &&
    ALL_STATUSES.has(entry.status as TaskStatus) &&
    FINISHED_STATUSES.has(entry.status as TaskStatus) &&
    typeof entry.createdAt === 'number' &&
    Number.isFinite(entry.createdAt)
  )
}

function loadPersistedHistory(): TaskEntry[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(TASK_HISTORY_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(isStoredHistoryEntry)
      .slice(0, MAX_HISTORY_ENTRIES)
      .map((entry) => ({ ...entry, counters: entry.counters ? { ...entry.counters } : undefined }))
  } catch {
    return []
  }
}

function persistHistory(entries: TaskEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(TASK_HISTORY_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_HISTORY_ENTRIES)))
  } catch {
    // localStorage unavailable (privacy mode / SSR) or quota exceeded.
  }
}

export const useTaskStore = defineStore('tasks', () => {
  const items = ref<TaskEntry[]>([])
  const history = ref<TaskEntry[]>(loadPersistedHistory())
  // Collapse state is split so transient overlays (detail sheet, Bell Task Center) never
  // overwrite the user's own preference and can restore the previous layout when closed.
  const collapsedByUser = ref<boolean>(false)
  const temporaryCollapseReasons = ref<Set<string>>(new Set())
  const temporarilyCollapsed = computed(() => temporaryCollapseReasons.value.size > 0)
  const collapsed = computed(() => collapsedByUser.value || temporarilyCollapsed.value)

  watch(history, (entries) => persistHistory(entries), { deep: true, flush: 'sync' })

  // A finished run that empties the Dock ends the task session: the next run starts expanded
  // unless the user explicitly collapses it again while tasks are visible. Overlay suppression
  // is owned by the overlays themselves and is intentionally left alone here.
  watch(
    () => items.value.length,
    (length) => {
      if (length > 0) return
      collapsedByUser.value = false
    },
    { flush: 'sync' },
  )

  const activeCount = computed(
    () => items.value.filter((task) => task.status === 'running' || task.status === 'paused').length,
  )
  const hasActive = computed(() => activeCount.value > 0)

  const cancelHandlers = new Map<string, () => void | Promise<void>>()
  const cancellingIds = new Set<string>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let counter = 0

  function archiveHistory(entry: TaskEntry): void {
    const snapshot = { ...entry, counters: entry.counters ? { ...entry.counters } : undefined }
    const idx = history.value.findIndex((h) => h.id === snapshot.id && h.createdAt === snapshot.createdAt)
    if (idx >= 0) history.value.splice(idx, 1)
    history.value = [snapshot, ...history.value].slice(0, MAX_HISTORY_ENTRIES)
    pruneActionHandlers()
  }

  function upsert(entry: TaskEntry): void {
    const index = items.value.findIndex((task) => task.id === entry.id)
    if (index >= 0) items.value[index] = { ...entry }
    else items.value.push({ ...entry })
    if (FINISHED_STATUSES.has(entry.status)) {
      archiveHistory(entry)
      scheduleAutoRemove(entry.id, entry.status)
    }
  }

  function patch(id: string, patchValue: Partial<TaskEntry>): void {
    const index = items.value.findIndex((task) => task.id === id)
    if (index < 0) return
    const next = { ...items.value[index], ...patchValue, id }
    items.value[index] = next
    if (FINISHED_STATUSES.has(next.status)) {
      archiveHistory(next)
      scheduleAutoRemove(id, next.status)
    }
  }

  function scheduleAutoRemove(id: string, status: TaskStatus): void {
    const prev = timers.get(id)
    if (prev !== undefined) clearTimeout(prev)
    // Action-bearing result cards (Summary / View report) stay in Dock until user dismisses them
    // or Clear completed; they are still archived to History immediately.
    if (actionHandlers.has(id)) {
      timers.delete(id)
      return
    }
    const delay = status === 'completed' ? 3500 : 8000
    const timer = setTimeout(() => {
      timers.delete(id)
      remove(id)
    }, delay)
    timers.set(id, timer)
  }

  function remove(id: string, options?: { force?: boolean }): boolean {
    const target = items.value.find((task) => task.id === id)
    // Refuse to drop tracking (and cancel handlers) for non-terminal tasks unless forced for cleanup.
    if (target && !options?.force && !FINISHED_STATUSES.has(target.status)) return false
    const timer = timers.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.delete(id)
    }
    cancelHandlers.delete(id)
    pauseHandlers.delete(id)
    // History entries remain retryable via retryTask's history lookup (see tasksHistory.test.ts).
    if (!history.value.some((entry) => entry.id === id)) retryHandlers.delete(id)
    items.value = items.value.filter((task) => task.id !== id)
    pruneActionHandlers()
    return true
  }

  function pruneActionHandlers(): void {
    for (const key of Array.from(actionHandlers.keys())) {
      const sep = key.lastIndexOf('::')
      if (sep < 0) {
        const id = key
        const live = items.value.some((t) => t.id === id) || history.value.some((h) => h.id === id)
        if (!live) actionHandlers.delete(key)
        continue
      }
      const id = key.slice(0, sep)
      const tag = key.slice(sep + 2)
      const live = history.value.some(
        (h) => h.id === id && String(h.actionHistoryKey ?? h.createdAt) === tag,
      )
      if (!live) actionHandlers.delete(key)
    }
  }

  function pruneRetryHandlers(): void {
    for (const id of Array.from(retryHandlers.keys())) {
      const live =
        items.value.some((task) => task.id === id) ||
        history.value.some((entry) => entry.id === id)
      if (!live) retryHandlers.delete(id)
    }
  }

  function clearCompleted(): void {
    for (const task of items.value) {
      if (task.status !== 'completed') continue
      const timer = timers.get(task.id)
      if (timer !== undefined) {
        clearTimeout(timer)
        timers.delete(task.id)
      }
      cancelHandlers.delete(task.id)
      pauseHandlers.delete(task.id)
    }
    items.value = items.value.filter((task) => task.status !== 'completed')
    // Keep failed, cancelled and rate-limited entries so users do not lose diagnostics or retry
    // actions when clearing successful runs from History.
    history.value = history.value.filter((entry) => entry.status !== 'completed')
    pruneActionHandlers()
    pruneRetryHandlers()
  }

  function dismissHistoryEntry(id: string, createdAt: number): boolean {
    const next = history.value.filter((entry) => entry.id !== id || entry.createdAt !== createdAt)
    if (next.length === history.value.length) return false
    history.value = next
    pruneActionHandlers()
    pruneRetryHandlers()
    return true
  }

  /** User intent: the Dock collapse button, or an explicit expand (pill / toast action). */
  function setCollapsed(value: boolean): void {
    collapsedByUser.value = value
    if (!value) temporaryCollapseReasons.value = new Set()
  }

  /**
   * Transient suppression owned by an overlay (e.g. detail sheet, Bell Task Center).
   * Multiple overlays can hold a reason at once; removing one restores the user's state.
   */
  function setTemporaryCollapsed(reason: string, value: boolean): void {
    const next = new Set(temporaryCollapseReasons.value)
    if (value) next.add(reason)
    else next.delete(reason)
    temporaryCollapseReasons.value = next
  }

  function registerCancelHandler(id: string, handler: () => void | Promise<void>): void {
    cancelHandlers.set(id, handler)
  }

  function unregisterCancelHandler(id: string): void {
    cancelHandlers.delete(id)
  }

  function hasCancelHandler(id: string): boolean {
    return cancelHandlers.has(id)
  }

  async function cancelTask(id: string): Promise<void> {
    if (cancellingIds.has(id)) return
    const handler = cancelHandlers.get(id)
    cancellingIds.add(id)
    try {
      if (handler) {
        await handler()
      } else {
        patch(id, { status: 'cancelled', canCancel: false })
      }
    } finally {
      cancellingIds.delete(id)
    }
  }

  async function runBulkTask<T>(options: {
    kind?: TaskKind
    title: string
    items: T[]
    concurrency?: number
    worker: (item: T) => Promise<void>
    /** Custom id prefix (defaults to `bulk`, producing `bulk-N`). */
    taskIdPrefix?: string
    /** External cancellation signal checked before dequeuing each item. */
    externalShouldCancel?: () => boolean
  }): Promise<BulkRunSummary<T>> {
    const batch = options.items
    const total = batch.length
    const taskId = `${options.taskIdPrefix || 'bulk'}-${++counter}`

    upsert({
      id: taskId,
      kind: options.kind || 'bulk',
      title: options.title,
      status: 'running',
      progress: total ? 0 : 100,
      counters: { ok: 0, fail: 0 },
      canCancel: true,
      createdAt: Date.now(),
    })

    let cancelled = false
    registerCancelHandler(taskId, () => {
      cancelled = true
      // Keep status running until in-flight workers settle; only stop dequeuing new items.
      patch(taskId, { canCancel: false, currentLabel: t('common.status.cancelling', {}) })
    })

    const concurrency = Math.min(12, Math.max(1, Math.floor(options.concurrency || 6) || 1))
    let nextIndex = 0
    let processed = 0
    let succeeded = 0
    let failed = 0
    const failedItems: T[] = []
    const failedErrors: Array<{ item: T; message: string }> = []

    async function runWorker(): Promise<void> {
      while (!cancelled) {
        if (options.externalShouldCancel?.()) {
          cancelled = true
          break
        }
        const index = nextIndex++
        if (index >= total) return
        const item = batch[index] as T
        try {
          await options.worker(item)
          succeeded++
        } catch (error) {
          failed++
          failedItems.push(item)
          failedErrors.push({ item, message: error instanceof Error ? error.message : String(error ?? '') })
        }
        processed++
        patch(taskId, {
          progress: total ? Math.round((processed / total) * 100) : 100,
          counters: { ok: succeeded, fail: failed },
          detail: `${processed} / ${total}`,
        })
      }
    }

    const workerCount = Math.min(concurrency, total)
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
    if (!cancelled && options.externalShouldCancel?.()) cancelled = true

    unregisterCancelHandler(taskId)

    const summary: BulkRunSummary<T> = {
      total,
      succeeded,
      failed,
      cancelled,
      failedItems,
      ...(failedErrors.length ? { failedErrors } : {}),
    }
    const status: TaskStatus = cancelled ? 'cancelled' : failed > 0 ? 'error' : 'completed'
    const finalPatch: Partial<TaskEntry> = {
      status,
      canCancel: false,
      progress: 100,
      counters: { ok: succeeded, fail: failed },
      detail: `${processed} / ${total}`,
      currentLabel: '',
    }
    if (failed > 0) finalPatch.errorText = `${failed} failed`
    patch(taskId, finalPatch)

    return summary
  }

  const pauseHandlers = new Map<string, () => void | Promise<void>>()
  const retryHandlers = new Map<string, (entry: TaskEntry) => void | Promise<void>>()

  function registerPauseHandler(id: string, handler: () => void | Promise<void>): void {
    pauseHandlers.set(id, handler)
  }

  async function togglePauseTask(id: string): Promise<void> {
    const handler = pauseHandlers.get(id)
    if (handler) await handler()
  }

  function hasPauseHandler(id: string): boolean {
    return pauseHandlers.has(id)
  }

  function registerRetryHandler(id: string, handler: (entry: TaskEntry) => void | Promise<void>): void {
    retryHandlers.set(id, handler)
  }

  function hasRetryHandler(id: string): boolean {
    if (retryHandlers.has(id)) return true
    const target = items.value.find((t) => t.id === id) || history.value.find((h) => h.id === id)
    return Boolean(target?.retryKind && target.retryData && retryFallbacks.has(target.retryKind))
  }

  async function retryTask(id: string, entry?: TaskEntry): Promise<void> {
    const handler = retryHandlers.get(id)
    const target = entry || items.value.find((t) => t.id === id) || history.value.find((t) => t.id === id)
    if (handler && target) await handler(target)
    else if (target?.retryKind && target.retryData) {
      const fallback = retryFallbacks.get(target.retryKind)
      if (fallback) await fallback(target)
    }
  }

  const retryFallbacks = new Map<string, (entry: TaskEntry) => void | Promise<void>>([
    [
      'download-batch',
      async (entry) => {
        const job = entry.retryData as DownloadJobSpec | undefined
        if (!job || typeof job !== 'object' || !job.body) return
        await runBatchDownloadJobs([job])
      },
    ],
  ])

  function registerRetryFallback(
    kind: string,
    handler: (entry: TaskEntry) => void | Promise<void>,
  ): void {
    retryFallbacks.set(kind, handler)
  }

  const actionHandlers = new Map<string, () => void>()

  function registerActionHandler(id: string, handler: () => void, historyKey?: string): void {
    actionHandlers.set(id, handler)
    if (historyKey !== undefined) actionHandlers.set(`${id}::${historyKey}`, handler)
    const pendingTimer = timers.get(id)
    if (pendingTimer !== undefined) {
      clearTimeout(pendingTimer)
      timers.delete(id)
    }
  }

  function unregisterActionHandler(id: string): void {
    actionHandlers.delete(id)
  }

  function hasActionHandler(id: string, historyKey?: string): boolean {
    if (historyKey !== undefined) return actionHandlers.has(`${id}::${historyKey}`)
    return actionHandlers.has(id)
  }

  function runActionHandler(id: string, historyKey?: string): void {
    const key = historyKey !== undefined ? `${id}::${historyKey}` : id
    actionHandlers.get(key)?.()
  }

  function recordFinished(entry: TaskEntry): void {
    if (FINISHED_STATUSES.has(entry.status)) archiveHistory(entry)
  }

  onScopeDispose(() => {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    cancelHandlers.clear()
    pauseHandlers.clear()
    retryHandlers.clear()
    actionHandlers.clear()
    cancellingIds.clear()
  })

  return {
    items,
    history,
    collapsed,
    collapsedByUser,
    temporarilyCollapsed,
    activeCount,
    hasActive,
    upsert,
    patch,
    remove,
    clearCompleted,
    dismissHistoryEntry,
    setCollapsed,
    setTemporaryCollapsed,
    registerCancelHandler,
    unregisterCancelHandler,
    hasCancelHandler,
    cancelTask,
    registerPauseHandler,
    hasPauseHandler,
    togglePauseTask,
    registerRetryHandler,
    registerRetryFallback,
    hasRetryHandler,
    retryTask,
    registerActionHandler,
    unregisterActionHandler,
    hasActionHandler,
    runActionHandler,
    recordFinished,
    runBulkTask,
  }
})
