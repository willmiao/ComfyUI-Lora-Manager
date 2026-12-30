import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { setI18nMessagesForTests } from '@/i18n'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { useFetchReportStore } from '@/stores/fetchReport'
import { settleFetchFeedback } from '@/features/library/fetchFeedback'
import { normalizeFetchSummary } from '@/features/library/metadataFetchReport'
import enCatalog from '../../../locales/en.json'

function run(raw: Record<string, unknown>) {
  const tasks = useTaskStore()
  const toast = useToastStore()
  const reportStore = useFetchReportStore()
  settleFetchFeedback({ tasks, reportStore, toast }, normalizeFetchSummary(raw))
  return {
    tasks,
    toast,
    reportStore,
    task: tasks.items.find((item) => item.id === 'ws-metadata'),
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  useTaskStore().upsert({
    id: 'ws-metadata',
    kind: 'metadata',
    title: 'Metadata fetch',
    status: 'completed',
    progress: 100,
    createdAt: Date.now(),
  })
})

describe('settleFetchFeedback', () => {
  it.each([
    ['failure', { success: true, updated: 1, failure_count: 1, failures: [{ name: 'A', error: 'boom' }], total: 2, processed: 2 }],
    ['cancelled', { success: false, message: 'Operation cancelled', updated: 1, total: 2, processed: 1 }],
    ['rate limited', { success: false, status: 'rate_limited', message: 'Rate limit detected; 2 models skipped', updated: 0, total: 2, processed: 0 }],
  ])('opens the report modal with no toast for %s', (_label, raw) => {
    const result = run(raw)
    expect(result.reportStore.modalOpen).toBe(true)
    expect(result.reportStore.reports.size).toBe(1)
    expect(result.task?.actionLabel).toBe('View report')
    expect(result.tasks.hasActionHandler('ws-metadata')).toBe(true)
    expect(result.toast.items).toHaveLength(0)
  })

  it('keeps the report action and one info toast when items were offline-skipped', () => {
    const result = run({ success: true, updated: 0, offline_skipped: 2, not_processed: 2, total: 2, processed: 0 })
    expect(result.reportStore.modalOpen).toBe(false)
    expect(result.reportStore.reports.size).toBe(1)
    expect(result.task?.actionLabel).toBe('View report')
    expect(result.toast.items.map((item) => item.message)).toEqual(['2 offline skipped, 2 not processed'])
  })

  it('keeps the report action for unprocessed items without auto-opening the modal', () => {
    const result = run({ success: true, updated: 1, not_processed: 2, total: 3, processed: 1 })
    expect(result.reportStore.modalOpen).toBe(false)
    expect(result.reportStore.reports.size).toBe(1)
    expect(result.task?.actionLabel).toBe('View report')
    expect(result.toast.items.map((item) => item.message)).toEqual(['Metadata updated'])
  })

  it('gives an all-skipped no-op one accurate info toast and no persistent report action', () => {
    const result = run({ success: true, updated: 0, skipped_count: 956, total: 956, processed: 956 })
    expect(result.reportStore.reports.size).toBe(0)
    expect(result.task?.actionLabel).toBeUndefined()
    expect(result.tasks.hasActionHandler('ws-metadata')).toBe(false)
    const items = result.toast.items
    expect(items.map((item) => item.message)).toEqual(['All metadata is already up to date'])
    expect(items[0]?.kind).toBe('info')
  })

  it('gives a clean update one success toast and no persistent report action', () => {
    const result = run({ success: true, updated: 2, total: 2, processed: 2 })
    expect(result.reportStore.reports.size).toBe(0)
    expect(result.task?.actionLabel).toBeUndefined()
    expect(result.toast.items.map((item) => item.message)).toEqual(['Metadata updated'])
    expect(result.toast.items[0]?.kind).toBe('success')
  })
})
