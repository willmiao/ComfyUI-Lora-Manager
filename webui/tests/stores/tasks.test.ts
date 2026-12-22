import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'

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

    expect(store.items.map((task) => task.id)).toEqual(['a', 'e'])
    store.remove('a')
    expect(store.items.map((task) => task.id)).toEqual(['e'])

    expect(store.collapsed).toBe(false)
    store.setCollapsed(true)
    expect(store.collapsed).toBe(true)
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
    expect(store.items[0]?.status).toBe('cancelled')
    expect(store.items[0]?.canCancel).toBe(false)

    for (const done of release.splice(0)) done()
    const summary = await promise

    expect(summary.cancelled).toBe(true)
    expect(started).toEqual([1, 2])
    expect(store.items[0]?.status).toBe('cancelled')
  })

  it('auto-removes completed tasks after 3.5s and clearCompleted cancels pending timers', async () => {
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

    // clearCompleted cancels pending timers so nothing leaks.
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
    expect(store.items).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(store.items).toHaveLength(0)
  })
})
