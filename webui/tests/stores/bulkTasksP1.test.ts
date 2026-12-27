import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTaskStore } from '@/stores/tasks'
import { reimportRecipes } from '@/features/recipes/recipeReimport'

describe('P1 bulk task convergence (taskStore + recipeReimport)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('runBulkTask records failedErrors with Error and non-Error messages and omits empty list', async () => {
    const store = useTaskStore()
    const okSummary = await store.runBulkTask({
      title: 'All ok',
      items: [1, 2],
      worker: async () => {},
    })
    expect(okSummary.failedErrors).toBeUndefined()

    const failSummary = await store.runBulkTask({
      title: 'Partial fail',
      items: ['a', 'b', 'c'],
      concurrency: 1,
      worker: async (item) => {
        if (item === 'a') throw new Error('network timeout')
        if (item === 'b') throw 'string reason'
      },
    })
    expect(failSummary.failed).toBe(2)
    expect(failSummary.succeeded).toBe(1)
    expect(failSummary.failedItems).toEqual(['a', 'b'])
    expect(failSummary.failedErrors).toEqual([
      { item: 'a', message: 'network timeout' },
      { item: 'b', message: 'string reason' },
    ])
  })

  it('runBulkTask honors taskIdPrefix and externalShouldCancel without dequeuing further items', async () => {
    const store = useTaskStore()
    const started: number[] = []
    let stop = false
    const summary = await store.runBulkTask({
      title: 'External cancel',
      items: [1, 2, 3, 4, 5],
      concurrency: 1,
      taskIdPrefix: 'custom-bulk',
      externalShouldCancel: () => stop,
      worker: async (item) => {
        started.push(item)
        if (item === 2) stop = true
      },
    })

    expect(summary.cancelled).toBe(true)
    expect(summary.succeeded).toBe(2)
    expect(started).toEqual([1, 2])
    const card = store.items.find((t) => t.id.startsWith('custom-bulk-'))
    expect(card).toBeTruthy()
    expect(card?.status).toBe('cancelled')
    expect(card?.canCancel).toBe(false)
  })

  it('reimportRecipes runs native re-import through runBulkTask and surfaces failed counts via summary', async () => {
    const store = useTaskStore()
    const postReimport = vi.fn(async (id: string) => {
      if (id === 'r2') throw new Error('HTTP 502')
      return { success: true }
    })
    const res = await reimportRecipes(
      [
        { id: 'r1', title: 'First', source_path: '' },
        { id: 'r2', title: 'Second', source_path: '' },
      ],
      {},
      { postReimport },
    )

    expect(res).toEqual({ completed: 1, failed: 1, cancelled: false })
    const cards = store.items.filter((t) => t.id.startsWith('recipe-reimport-'))
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({
      kind: 'bulk',
      status: 'error',
      counters: { ok: 1, fail: 1 },
      canCancel: false,
    })
  })

  it('reimportRecipes links external isCancelled into runBulkTask dequeuing and extension handler cleanup', async () => {
    const store = useTaskStore()
    const postReimport = vi.fn().mockResolvedValue({ success: true })
    let cancelChecks = 0
    const res = await reimportRecipes(
      [
        { id: 'a', source_path: '' },
        { id: 'b', source_path: '' },
      ],
      {
        isCancelled: () => {
          cancelChecks += 1
          return cancelChecks > 1
        },
      },
      { postReimport },
    )
    expect(postReimport).toHaveBeenCalledTimes(1)
    expect(res).toEqual({ completed: 1, failed: 0, cancelled: true })
  })
})
