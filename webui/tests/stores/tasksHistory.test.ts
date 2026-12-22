import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTaskStore } from '@/stores/tasks'

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('task store history & pause/retry handlers', () => {
  it('archives finished tasks into history deduplicated by id+createdAt and keeps them after removal', () => {
    const store = useTaskStore()
    store.upsert({ id: 't1', kind: 'bulk', title: 'Bulk run', status: 'running', createdAt: 1000 })
    store.patch('t1', { status: 'completed', progress: 100 })
    store.patch('t1', { detail: 'done' })
    expect(store.history.filter((h) => h.id === 't1')).toHaveLength(1)
    expect(store.activeCount).toBe(0)

    store.remove('t1')
    expect(store.items).toHaveLength(0)
    expect(store.history.some((h) => h.id === 't1')).toBe(true)
  })

  it('calls registered pause handler on togglePauseTask and retry handler with history entry', async () => {
    const store = useTaskStore()
    const pauseSpy = vi.fn().mockResolvedValue(undefined)
    store.upsert({ id: 'ws-examples', kind: 'examples', title: 'Examples', status: 'running', canPause: true, createdAt: 2000 })
    store.registerPauseHandler('ws-examples', pauseSpy)
    await store.togglePauseTask('ws-examples')
    expect(pauseSpy).toHaveBeenCalledTimes(1)

    const retrySpy = vi.fn().mockResolvedValue(undefined)
    store.upsert({ id: 'dl1', kind: 'download', title: 'Download A', status: 'running', createdAt: 3000 })
    store.patch('dl1', { status: 'error', errorText: 'boom' })
    store.registerRetryHandler('dl1', retrySpy)
    expect(store.hasRetryHandler('dl1')).toBe(true)
    expect(store.hasRetryHandler('unknown')).toBe(false)
    store.remove('dl1')
    await store.retryTask('dl1')
    expect(retrySpy).toHaveBeenCalledTimes(1)
    expect(retrySpy.mock.calls[0]![0].id).toBe('dl1')
  })
})
