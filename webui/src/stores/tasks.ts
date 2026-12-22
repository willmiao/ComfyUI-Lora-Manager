import { computed, onScopeDispose, ref } from 'vue'
import { defineStore } from 'pinia'

export type TaskKind = 'scan' | 'metadata' | 'examples' | 'download' | 'bulk' | 'updates'
export type TaskStatus = 'running' | 'paused' | 'completed' | 'error' | 'cancelled'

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
  createdAt: number
}

export interface BulkRunSummary<T = unknown> {
  total: number
  succeeded: number
  failed: number
  cancelled: boolean
  failedItems: T[]
}

const FINISHED_STATUSES: ReadonlySet<TaskStatus> = new Set(['completed', 'error', 'cancelled'])

export const useTaskStore = defineStore('tasks', () => {
  const items = ref<TaskEntry[]>([])
  const collapsed = ref<boolean>(false)

  const activeCount = computed(
    () => items.value.filter((task) => task.status === 'running' || task.status === 'paused').length,
  )
  const hasActive = computed(() => activeCount.value > 0)

  const cancelHandlers = new Map<string, () => void | Promise<void>>()
  const cancellingIds = new Set<string>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let counter = 0

  function upsert(entry: TaskEntry): void {
    const index = items.value.findIndex((task) => task.id === entry.id)
    if (index >= 0) items.value[index] = { ...entry }
    else items.value.push({ ...entry })
  }

  function patch(id: string, patchValue: Partial<TaskEntry>): void {
    const index = items.value.findIndex((task) => task.id === id)
    if (index < 0) return
    items.value[index] = { ...items.value[index], ...patchValue, id }
  }

  function remove(id: string): void {
    const timer = timers.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.delete(id)
    }
    items.value = items.value.filter((task) => task.id !== id)
  }

  function clearCompleted(): void {
    for (const task of items.value) {
      if (!FINISHED_STATUSES.has(task.status)) continue
      const timer = timers.get(task.id)
      if (timer !== undefined) {
        clearTimeout(timer)
        timers.delete(task.id)
      }
    }
    items.value = items.value.filter((task) => !FINISHED_STATUSES.has(task.status))
  }

  function setCollapsed(value: boolean): void {
    collapsed.value = value
  }

  function registerCancelHandler(id: string, handler: () => void | Promise<void>): void {
    cancelHandlers.set(id, handler)
  }

  function unregisterCancelHandler(id: string): void {
    cancelHandlers.delete(id)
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
  }): Promise<BulkRunSummary<T>> {
    const batch = options.items
    const total = batch.length
    const taskId = 'bulk-' + ++counter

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
      patch(taskId, { status: 'cancelled', canCancel: false })
    })

    const concurrency = Math.min(12, Math.max(1, Math.floor(options.concurrency || 6) || 1))
    let nextIndex = 0
    let processed = 0
    let succeeded = 0
    let failed = 0
    const failedItems: T[] = []

    async function runWorker(): Promise<void> {
      while (!cancelled) {
        const index = nextIndex++
        if (index >= total) return
        const item = batch[index] as T
        try {
          await options.worker(item)
          succeeded++
        } catch {
          failed++
          failedItems.push(item)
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

    unregisterCancelHandler(taskId)

    const summary: BulkRunSummary<T> = { total, succeeded, failed, cancelled, failedItems }
    const status: TaskStatus = cancelled ? 'cancelled' : failed > 0 ? 'error' : 'completed'
    const finalPatch: Partial<TaskEntry> = {
      status,
      canCancel: false,
      progress: 100,
      counters: { ok: succeeded, fail: failed },
      detail: `${processed} / ${total}`,
    }
    if (failed > 0) finalPatch.errorText = `${failed} failed`
    patch(taskId, finalPatch)

    const delay = status === 'completed' ? 3500 : 8000
    const timer = setTimeout(() => {
      timers.delete(taskId)
      remove(taskId)
    }, delay)
    timers.set(taskId, timer)

    return summary
  }

  onScopeDispose(() => {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    cancelHandlers.clear()
    cancellingIds.clear()
  })

  return {
    items,
    collapsed,
    activeCount,
    hasActive,
    upsert,
    patch,
    remove,
    clearCompleted,
    setCollapsed,
    registerCancelHandler,
    unregisterCancelHandler,
    cancelTask,
    runBulkTask,
  }
})
