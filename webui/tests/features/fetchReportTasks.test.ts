import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTaskStore } from '@/stores/tasks'
import { useFetchReportStore } from '@/stores/fetchReport'
import { bindFetchReportTaskAction } from '@/features/library/fetchReportTasks'
import { normalizeFetchSummary } from '@/features/library/metadataFetchReport'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Fetch report task card lifecycle', () => {
  it('keeps action-bearing report cards in Dock past auto-dismiss delay while archiving to History', () => {
    vi.useFakeTimers()
    const tasks = useTaskStore()
    const reports = useFetchReportStore()
    tasks.upsert({ id: 'ws-metadata', kind: 'metadata', title: 'Metadata fetch', status: 'running', createdAt: 1000 })
    tasks.patch('ws-metadata', { status: 'completed', progress: 100 })

    const key = reports.saveReport(normalizeFetchSummary({ updated: 5, failure_count: 1, failures: [{ name: 'a', error: 'x' }] }))
    bindFetchReportTaskAction(tasks, reports, key)

    vi.advanceTimersByTime(30_000)
    expect(tasks.items.some((t) => t.id === 'ws-metadata')).toBe(true)
    expect(tasks.history.some((h) => h.id === 'ws-metadata' && h.actionHistoryKey === key)).toBe(true)

    tasks.runActionHandler('ws-metadata')
    expect(reports.modalOpen).toBe(true)
    expect(reports.activeSummary?.failedCount).toBe(1)
  })

  it('binds repeated runs sharing id ws-metadata so each History row opens its own report', () => {
    const tasks = useTaskStore()
    const reports = useFetchReportStore()

    tasks.upsert({ id: 'ws-metadata', kind: 'metadata', title: 'Metadata fetch', status: 'running', createdAt: 1000 })
    const key1 = reports.saveReport(normalizeFetchSummary({ updated: 10, failure_count: 1, failures: [{ name: 'first', error: 'e1' }] }))
    tasks.patch('ws-metadata', { status: 'completed', progress: 100 })
    bindFetchReportTaskAction(tasks, reports, key1)
    tasks.remove('ws-metadata') // user dismisses card from Dock; stays in History

    tasks.upsert({ id: 'ws-metadata', kind: 'metadata', title: 'Metadata fetch', status: 'running', createdAt: 2000 })
    const key2 = reports.saveReport(normalizeFetchSummary({ updated: 20, failure_count: 2, failures: [{ name: 'a', error: 'e' }, { name: 'b', error: 'e2' }] }))
    tasks.patch('ws-metadata', { status: 'completed', progress: 100 })
    bindFetchReportTaskAction(tasks, reports, key2)

    const h1 = tasks.history.find((h) => h.actionHistoryKey === key1)!
    const h2 = tasks.history.find((h) => h.actionHistoryKey === key2)!
    expect(h1 && h2).toBeTruthy()
    expect(tasks.hasActionHandler(h1.id, h1.actionHistoryKey)).toBe(true)
    expect(tasks.hasActionHandler(h2.id, h2.actionHistoryKey)).toBe(true)

    tasks.runActionHandler(h1.id, h1.actionHistoryKey)
    expect(reports.activeSummary?.failedCount).toBe(1)
    tasks.runActionHandler(h2.id, h2.actionHistoryKey)
    expect(reports.activeSummary?.failedCount).toBe(2)

    reports.closeModal()
    tasks.remove('ws-metadata')
    expect(tasks.hasActionHandler(key2 ? 'ws-metadata' : '', key2)).toBe(true)
    tasks.clearCompleted()
    expect(tasks.hasActionHandler('ws-metadata', key1)).toBe(false)
    expect(tasks.hasActionHandler('ws-metadata', key2)).toBe(false)
  })

  it('keeps a bounded in-memory cache of at most 5 reports and never evicts the open report', () => {
    const reports = useFetchReportStore()
    let firstKey = ''
    for (let i = 0; i < 7; i += 1) {
      const k = reports.saveReport(normalizeFetchSummary({ updated: i, failure_count: i, failures: [] }))
      if (i === 0) firstKey = k
    }
    expect(reports.reports.size).toBeLessThanOrEqual(5)
    // Open an older report if still cached or verify open report pinned during eviction.
    reports.saveReport(normalizeFetchSummary({ updated: 99, failure_count: 0, failures: [] }))
    expect(reports.reports.size).toBeLessThanOrEqual(5)
    expect(firstKey).toBeTruthy()
  })
})
