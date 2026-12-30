import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { TASK_HISTORY_STORAGE_KEY, useTaskStore, type TaskEntry } from '@/stores/tasks'

function entry(id: string, overrides: Partial<TaskEntry> = {}): TaskEntry {
  return {
    id,
    kind: 'scan',
    title: `Task ${id}`,
    status: 'running',
    progress: 10,
    canCancel: true,
    createdAt: Date.now(),
    ...overrides,
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

let activeStore: ReturnType<typeof useTaskStore> | null = null

function getStore(): ReturnType<typeof useTaskStore> {
  const store = useTaskStore()
  activeStore = store
  return store
}

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  activeStore?.$dispose()
  activeStore = null
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useTaskStore — basic state', () => {
  it('upserts in place, patches, removes and clears finished items', () => {
    const store = getStore()
    store.upsert(entry('a', { title: 'First' }))
    store.upsert(entry('b', { title: 'Second' }))
    store.upsert(entry('a', { title: 'First updated', status: 'paused' }))

    expect(store.items.map((task) => task.id)).toEqual(['a', 'b'])
    expect(store.items[0]?.title).toBe('First updated')
    expect(store.activeCount).toBe(2)
    expect(store.hasActive).toBe(true)

    store.patch('b', { status: 'completed', progress: 100, canCancel: false })
    store.patch('missing', { status: 'error' })
    expect(store.items[1]?.status).toBe('completed')
    expect(store.activeCount).toBe(1)
    expect(store.hasActive).toBe(true)

    store.upsert(entry('c', { status: 'error' }))
    store.upsert(entry('d', { status: 'cancelled' }))
    store.upsert(entry('e', { status: 'running' }))
    store.clearCompleted()

    expect(store.items.map((task) => task.id)).toEqual(['a', 'c', 'd', 'e'])
    expect(store.history.map((task) => task.id)).toEqual(['d', 'c'])
    expect(store.remove('a')).toBe(false)
    expect(store.items.map((task) => task.id)).toEqual(['a', 'c', 'd', 'e'])
    store.patch('a', { status: 'cancelled' })
    expect(store.remove('a')).toBe(true)
    expect(store.items.map((task) => task.id)).toEqual(['c', 'd', 'e'])

    expect(store.collapsed).toBe(false)
    store.setCollapsed(true)
    expect(store.collapsed).toBe(true)
  })

  it('reports handler removal so fixed-id tasks can bind fresh cancel and pause handlers on a later run', async () => {
    const store = getStore()
    const firstCancel = vi.fn()
    const firstPause = vi.fn()
    store.upsert(entry('ws-scan', { status: 'running' }))
    store.registerCancelHandler('ws-scan', firstCancel)
    expect(store.hasCancelHandler('ws-scan')).toBe(true)
    store.patch('ws-scan', { status: 'completed' })
    expect(store.remove('ws-scan')).toBe(true)
    expect(store.hasCancelHandler('ws-scan')).toBe(false)

    const secondCancel = vi.fn()
    store.upsert(entry('ws-scan', { status: 'running', createdAt: 2000 }))
    expect(store.hasCancelHandler('ws-scan')).toBe(false)
    store.registerCancelHandler('ws-scan', secondCancel)
    await store.cancelTask('ws-scan')
    expect(firstCancel).not.toHaveBeenCalled()
    expect(secondCancel).toHaveBeenCalledTimes(1)

    store.upsert(entry('ws-examples', { status: 'running', canPause: true }))
    store.registerPauseHandler('ws-examples', firstPause)
    expect(store.hasPauseHandler('ws-examples')).toBe(true)
    store.patch('ws-examples', { status: 'completed' })
    expect(store.remove('ws-examples')).toBe(true)
    expect(store.hasPauseHandler('ws-examples')).toBe(false)
  })

  it('cancelTask invokes the registered handler once and guards concurrent double-cancel', async () => {
    const store = getStore()
    store.upsert(entry('t1'))
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const handler = vi.fn(async () => {
      await gate
      store.patch('t1', { status: 'cancelled', canCancel: false })
    })
    store.registerCancelHandler('t1', handler)

    const first = store.cancelTask('t1')
    const second = store.cancelTask('t1')
    release()
    await Promise.all([first, second])
    expect(handler).toHaveBeenCalledTimes(1)
    expect(store.items[0]?.status).toBe('cancelled')
  })
})

describe('useTaskStore — collapse ownership', () => {
  it('keeps the user collapse separate from temporary overlay suppression', () => {
    const store = getStore()
    store.upsert(entry('a'))

    store.setTemporaryCollapsed('detail-overlay', true)
    expect(store.collapsed).toBe(true)
    expect(store.collapsedByUser).toBe(false)

    // Two overlays can hold suppression at once; only releasing both restores the layout.
    store.setTemporaryCollapsed('task-center', true)
    store.setTemporaryCollapsed('detail-overlay', false)
    expect(store.collapsed).toBe(true)
    store.setTemporaryCollapsed('task-center', false)
    expect(store.collapsed).toBe(false)

    // A user collapse survives overlay open/close cycles.
    store.setCollapsed(true)
    store.setTemporaryCollapsed('detail-overlay', true)
    store.setTemporaryCollapsed('detail-overlay', false)
    expect(store.collapsed).toBe(true)
    expect(store.collapsedByUser).toBe(true)

    // An explicit expand (pill / toast action) clears both user and transient state.
    store.setTemporaryCollapsed('task-center', true)
    store.setCollapsed(false)
    expect(store.collapsed).toBe(false)
    expect(store.temporarilyCollapsed).toBe(false)
  })

  it('resets user and temporary collapse once the task session empties', async () => {
    const store = getStore()
    store.upsert(entry('a'))
    store.setCollapsed(true)
    store.setTemporaryCollapsed('detail-overlay', true)
    store.patch('a', { status: 'cancelled' })
    expect(store.remove('a')).toBe(true)
    await nextTick()

    expect(store.items).toHaveLength(0)
    expect(store.collapsedByUser).toBe(false)
    // Overlay suppression is owned by the overlay and survives an empty Dock.
    expect(store.collapsed).toBe(true)
    expect(store.temporarilyCollapsed).toBe(true)
    store.setTemporaryCollapsed('detail-overlay', false)
    expect(store.collapsed).toBe(false)
  })
})

describe('useTaskStore — remove lifecycle guard', () => {
  it('refuses remove on running/paused tasks and keeps their cancel handlers', async () => {
    const store = getStore()
    const runCancel = vi.fn()
    const pauseCancel = vi.fn()
    store.upsert(entry('run-1', { status: 'running' }))
    store.registerCancelHandler('run-1', runCancel)
    store.upsert(entry('pause-1', { status: 'paused' }))
    store.registerCancelHandler('pause-1', pauseCancel)

    expect(store.remove('run-1')).toBe(false)
    expect(store.remove('pause-1')).toBe(false)
    expect(store.items.map((t) => t.id)).toEqual(['run-1', 'pause-1'])

    await store.cancelTask('run-1')
    expect(runCancel).toHaveBeenCalledTimes(1)

    store.clearCompleted()
    expect(store.items.map((t) => t.id)).toEqual(['run-1', 'pause-1'])

    store.patch('run-1', { status: 'error' })
    store.patch('pause-1', { status: 'completed' })
    expect(store.remove('run-1')).toBe(true)
    expect(store.remove('pause-1')).toBe(true)
    expect(store.items).toEqual([])
  })
})

describe('useTaskStore — runBulkTask', () => {
  it('bounds concurrency, updates progress and resolves a completed summary', async () => {
    const store = getStore()
    let active = 0
    let maxActive = 0
    const started: number[] = []

    const summary = await store.runBulkTask({
      title: 'Bulk update',
      items: Array.from({ length: 12 }, (_, i) => i + 1),
      concurrency: 3,
      worker: async (item) => {
        started.push(item)
        active++
        maxActive = Math.max(maxActive, active)
        await sleep(5)
        active--
      },
    })

    expect(maxActive).toBe(3)
    expect(started).toHaveLength(12)
    expect(summary).toEqual({
      total: 12,
      succeeded: 12,
      failed: 0,
      cancelled: false,
      failedItems: [],
    })

    const task = store.items[0]
    expect(task).toMatchObject({
      kind: 'bulk',
      title: 'Bulk update',
      status: 'completed',
      progress: 100,
      counters: { ok: 12, fail: 0 },
      canCancel: false,
    })
  })

  it('collects failed items without throwing and marks the task error', async () => {
    const store = getStore()
    const summary = await store.runBulkTask({
      kind: 'metadata',
      title: 'Fetch metadata',
      items: [1, 2, 3, 4, 5],
      concurrency: 2,
      worker: async (item) => {
        if (item === 2 || item === 4) throw new Error('boom')
      },
    })

    expect(summary.total).toBe(5)
    expect(summary.succeeded).toBe(3)
    expect(summary.failed).toBe(2)
    expect(summary.failedItems.sort()).toEqual([2, 4])
    expect(summary.cancelled).toBe(false)

    const task = store.items[0]
    expect(task?.kind).toBe('metadata')
    expect(task?.status).toBe('error')
    expect(task?.errorText).toBe('2 failed')
    expect(task?.counters).toEqual({ ok: 3, fail: 2 })
    expect(task?.canCancel).toBe(false)
  })

  it('cancels without starting queued items and waits for in-flight workers', async () => {
    const store = getStore()
    const started: number[] = []
    const release: Array<() => void> = []

    const promise = store.runBulkTask({
      title: 'Cancelable bulk',
      items: Array.from({ length: 10 }, (_, i) => i + 1),
      concurrency: 2,
      worker: (item) => {
        started.push(item)
        return new Promise<void>((resolve) => {
          release.push(() => {
            store.patch('bulk-1', { detail: `item ${item}` })
            resolve()
          })
        })
      },
    })

    await sleep(0)
    expect(started).toEqual([1, 2])
    const taskId = store.items[0]?.id
    expect(taskId).toBeTruthy()
    await store.cancelTask(taskId!)
    // Cancel stops dequeuing new work immediately, but status only becomes cancelled after in-flight workers settle.
    expect(store.items[0]?.status).toBe('running')
    expect(store.items[0]?.canCancel).toBe(false)

    for (const done of release.splice(0)) done()
    const summary = await promise

    expect(summary.cancelled).toBe(true)
    expect(started).toEqual([1, 2])
    expect(store.items[0]?.status).toBe('cancelled')
  })

  it('auto-removes completed tasks after 3.5s, preserves failed entries on clear and lets them expire', async () => {
    vi.useFakeTimers()
    const store = getStore()
    const runPromise = store.runBulkTask({
      title: 'Instant',
      items: ['a'],
      worker: async () => {},
    })
    await runPromise

    const taskId = store.items[0]?.id
    expect(taskId).toBeDefined()
    expect(store.items[0]?.status).toBe('completed')

    await vi.advanceTimersByTimeAsync(3499)
    expect(store.items.some((task) => task.id === taskId)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(store.items.some((task) => task.id === taskId)).toBe(false)

    const second = store.runBulkTask({
      title: 'Error task',
      items: ['x'],
      worker: async () => {
        throw new Error('fail')
      },
    })
    await second
    expect(store.items).toHaveLength(1)
    store.clearCompleted()
    expect(store.items).toHaveLength(1)
    expect(store.items[0]?.status).toBe('error')
    expect(store.history.some((task) => task.status === 'error')).toBe(true)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(store.items).toHaveLength(0)
    expect(store.history.some((task) => task.status === 'error')).toBe(true)
  })
})

describe('useTaskStore — client-side history persistence & clearCompleted', () => {
  it('persists last 50 finished history entries to localStorage and restores them in a new store', () => {
    const first = getStore()
    for (let i = 0; i < 55; i++) {
      first.upsert(entry(`h${i}`, { createdAt: 1000 + i }))
      first.patch(`h${i}`, { status: i % 2 ? 'completed' : 'error' })
    }
    expect(first.history).toHaveLength(50)
    const raw = localStorage.getItem(TASK_HISTORY_STORAGE_KEY)
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)).toHaveLength(50)

    const pinia2 = createPinia()
    const second = useTaskStore(pinia2)
    try {
      expect(second.history).toHaveLength(50)
      expect(second.history.map((h) => h.id)).toEqual(first.history.map((h) => h.id))
      expect(second.items).toHaveLength(0)
    } finally {
      second.$dispose()
    }
  })

  it('ignores malformed or invalid persisted localStorage payloads without throwing', () => {
    localStorage.setItem(TASK_HISTORY_STORAGE_KEY, '{broken json')
    expect(() => getStore().history).not.toThrow()
    expect(getStore().history).toEqual([])
    activeStore?.$dispose()
    activeStore = null

    localStorage.setItem(TASK_HISTORY_STORAGE_KEY, '{"not":"array"}')
    expect(useTaskStore(createPinia()).history).toEqual([])

    localStorage.setItem(TASK_HISTORY_STORAGE_KEY, '[{"id":123},{"id":"ok","kind":"scan","title":"A","status":"completed","createdAt":10}]')
    expect(useTaskStore(createPinia()).history.map((h) => h.id)).toEqual(['ok'])
  })

  it('dismissHistoryEntry removes one exact run and prunes only handlers that are no longer live', () => {
    const store = getStore()
    const failedRetry = vi.fn()
    store.upsert(entry('same', { status: 'completed', createdAt: 100 }))
    store.upsert(entry('same', { status: 'error', errorText: 'boom', createdAt: 200 }))
    store.registerRetryHandler('same', failedRetry)

    expect(store.dismissHistoryEntry('same', 100)).toBe(true)
    expect(store.history.map((h) => `${h.id}:${h.createdAt}`)).toEqual(['same:200'])
    expect(store.hasRetryHandler('same')).toBe(true)
    expect(store.dismissHistoryEntry('missing', 1)).toBe(false)

    expect(store.remove('same')).toBe(true)
    expect(store.hasRetryHandler('same')).toBe(true)
    expect(store.dismissHistoryEntry('same', 200)).toBe(true)
    expect(store.history).toEqual([])
    expect(store.hasRetryHandler('same')).toBe(false)
  })

  it('clearCompleted removes only completed entries while keeping failures, retry handlers and active tasks', async () => {
    const store = getStore()
    const cancelSpy = vi.fn()
    const retrySpy = vi.fn()
    store.upsert(entry('run-active', { status: 'running', canCancel: true }))
    store.registerCancelHandler('run-active', cancelSpy)
    store.upsert(entry('err-old', { status: 'error', errorText: 'boom' }))
    store.registerRetryHandler('err-old', retrySpy)
    store.upsert(entry('cancel-old', { status: 'cancelled' }))
    store.upsert(entry('limited-old', { status: 'rate_limited' }))
    store.upsert(entry('done-old', { status: 'completed' }))
    expect(store.history).toHaveLength(4)

    store.clearCompleted()

    expect(store.items.map((t) => t.id)).toEqual(['run-active', 'err-old', 'cancel-old', 'limited-old'])
    expect(store.history.map((h) => h.id)).toEqual(['limited-old', 'cancel-old', 'err-old'])
    expect(JSON.parse(localStorage.getItem(TASK_HISTORY_STORAGE_KEY) || '[]').map((h: { id: string }) => h.id)).toEqual([
      'limited-old',
      'cancel-old',
      'err-old',
    ])
    expect(store.hasRetryHandler('err-old')).toBe(true)
    await store.retryTask('err-old')
    expect(retrySpy).toHaveBeenCalledTimes(1)
    await store.cancelTask('run-active')
    expect(cancelSpy).toHaveBeenCalledTimes(1)
  })
})
