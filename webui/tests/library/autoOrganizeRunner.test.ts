import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { QueryClient } from '@tanstack/vue-query'
import type { AutoOrganizeResultDto } from '@/api/lora'
import { autoOrganizeLoras, cancelAutoOrganizeTask } from '@/api/lora'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import {
  autoOrganizeSummaryModal,
  closeAutoOrganizeSummaryModal,
  openResultForTask,
  runAutoOrganizeApply,
} from '@/features/library/autoOrganizeRunner'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    autoOrganizeLoras: vi.fn(),
    cancelAutoOrganizeTask: vi.fn(),
  }
})

vi.mock('@/lib/wsProgress', () => ({
  openDownloadProgressSocket: vi.fn(),
}))

vi.mock('@/runtime/adapter', () => ({
  runtime: { wsUrl: (path: string) => `ws://127.0.0.1:8188${path}` },
}))

const mockApply = vi.mocked(autoOrganizeLoras)
const mockCancel = vi.mocked(cancelAutoOrganizeTask)
const mockSocket = vi.mocked(openDownloadProgressSocket)

let lastSocketHandler: ((msg: Record<string, unknown>) => void) | null = null
let socketCloseSpy: ReturnType<typeof vi.fn>
let pendingResolve: ((v: AutoOrganizeResultDto) => void) | null = null

beforeEach(() => {
  setActivePinia(createPinia())
  closeAutoOrganizeSummaryModal()
  mockApply.mockReset()
  mockCancel.mockReset().mockResolvedValue(undefined)
  socketCloseSpy = vi.fn()
  lastSocketHandler = null
  mockSocket.mockReset().mockImplementation((_url, onMessage) => {
    lastSocketHandler = onMessage as (msg: Record<string, unknown>) => void
    return { close: socketCloseSpy, send: vi.fn() } as never
  })
})

afterEach(async () => {
  if (pendingResolve) {
    pendingResolve({ success: true, summary: { total: 1, success: 1, skipped: 0, failures: 0 } })
    pendingResolve = null
  }
  await flushPromises()
  closeAutoOrganizeSummaryModal()
})

describe('runAutoOrganizeApply — background Task Dock orchestration', () => {
  it('streams WS processed/counters into Task Dock, completes with Summary action and ZERO duplicate Toasts', async () => {
    let resolveApply!: (value: AutoOrganizeResultDto) => void
    mockApply.mockImplementationOnce(() => new Promise<AutoOrganizeResultDto>((r) => { resolveApply = r; pendingResolve = r }))
    const qc = new QueryClient()
    const invSpy = vi.spyOn(qc, 'invalidateQueries')

    const runPromise = runAutoOrganizeApply({ dryRun: false, filePaths: ['/m/a.safetensors', '/m/b.safetensors'] }, qc)
    await flushPromises()

    const store = useTaskStore()
    const findRunning = () => store.items.find((t) => t.id.startsWith('auto-organize-'))!
    expect(findRunning().status).toBe('running')
    expect(findRunning().canCancel).toBe(true)

    expect(mockSocket).toHaveBeenCalledTimes(1)
    expect(lastSocketHandler).toBeTypeOf('function')
    // Real backend payload shape: processed/total/success/failures/skipped (no current_model, no progress key).
    lastSocketHandler!({ type: 'auto_organize_progress', status: 'processing', total: 4, processed: 2, success: 1, failures: 1, skipped: 0 })
    expect(findRunning().progress).toBe(50)
    expect(findRunning().detail).toContain('2')
    expect(findRunning().detail).toContain('4')
    expect(findRunning().counters).toEqual({ ok: 1, fail: 1, skip: 0 })

    const res: AutoOrganizeResultDto = {
      success: true, dry_run: false,
      summary: { total: 4, success: 3, skipped: 1, failures: 0 },
      message: 'Auto-organize complete',
    }
    pendingResolve = null
    resolveApply(res)
    await runPromise
    await flushPromises()
    const running = findRunning()
    expect(running.status).toBe('completed')
    expect(running.progress).toBe(100)
    expect(running.canCancel).toBe(false)
    expect(running.actionLabel).toBe('Summary')
    expect(store.hasActionHandler(running.id)).toBe(true)
    // No duplicate completion Toast: zero toasts pushed at all.
    expect(useToastStore().items).toHaveLength(0)
    expect(invSpy).toHaveBeenCalledWith({ queryKey: ['loras'] })
    expect(socketCloseSpy).toHaveBeenCalled()

    // Clicking the Summary action opens the result modal state on demand (no auto-popup before click).
    expect(autoOrganizeSummaryModal.open).toBe(false)
    store.runActionHandler(running.id)
    expect(autoOrganizeSummaryModal.open).toBe(true)
    expect(autoOrganizeSummaryModal.result).toEqual(res)
    expect(autoOrganizeSummaryModal.filePaths).toEqual(['/m/a.safetensors', '/m/b.safetensors'])
  })

  it('marks partial failure task as error with Review failures action and no completion error Toast', async () => {
    const res: AutoOrganizeResultDto = {
      success: true, dry_run: false,
      summary: { total: 3, success: 1, skipped: 0, failures: 2 },
      results: [{ model: 'B', success: false, message: 'Permission denied' }],
      message: 'Partially failed',
    }
    mockApply.mockResolvedValueOnce(res)
    const qc = new QueryClient()
    await runAutoOrganizeApply({ dryRun: false, filePaths: ['/m/a'] }, qc)
    await flushPromises()

    const store = useTaskStore()
    const task = store.items.find((t) => t.id.startsWith('auto-organize-'))!
    expect(task.status).toBe('error')
    expect(task.actionLabel).toBe('Review failures')
    expect(useToastStore().items).toHaveLength(0)

    store.runActionHandler(task.id)
    expect(autoOrganizeSummaryModal.open).toBe(true)
    expect(autoOrganizeSummaryModal.result).toEqual(res)
  })

  it('Cancel button calls backend cancel endpoint and disables cancel on task', async () => {
    let resolveApply!: (value: AutoOrganizeResultDto) => void
    mockApply.mockImplementationOnce(() => new Promise<AutoOrganizeResultDto>((r) => { resolveApply = r; pendingResolve = r }))
    const qc = new QueryClient()
    const runPromise = runAutoOrganizeApply({ dryRun: false }, qc)
    await flushPromises()

    const store = useTaskStore()
    const task = store.items.find((t) => t.id.startsWith('auto-organize-'))!
    await store.cancelTask(task.id)
    expect(mockCancel).toHaveBeenCalledTimes(1)
    expect(store.items.find((t) => t.id === task.id)!.canCancel).toBe(false)

    resolveApply({ success: false, dry_run: false, status: 'cancelled', summary: { total: 3, success: 1, skipped: 0, failures: 0 } })
    pendingResolve = null
    resolveApply({ success: false, dry_run: false, status: 'cancelled', summary: { total: 3, success: 1, skipped: 0, failures: 0 } })
    await runPromise
    await flushPromises()
    expect(store.items.find((t) => t.id === task.id)!.status).toBe('cancelled')
  })

  it('keeps an explicit user collapse but lets a transient overlay collapse restore', async () => {
    const store = useTaskStore()
    store.setCollapsed(true)
    mockApply.mockResolvedValueOnce({
      success: true, summary: { total: 1, success: 1, skipped: 0, failures: 0 },
    })
    await runAutoOrganizeApply({ dryRun: false }, new QueryClient())
    await flushPromises()
    // Explicit user collapse is respected while the Dock has tasks.
    expect(store.collapsed).toBe(true)

    store.setCollapsed(false)
    store.setTemporaryCollapsed('detail-overlay', true)
    expect(store.collapsed).toBe(true)
    store.setTemporaryCollapsed('detail-overlay', false)
    expect(store.collapsed).toBe(false)
  })

  it('blocks concurrent duplicate runs with at most one backend POST', async () => {
    let resolveApply!: (value: AutoOrganizeResultDto) => void
    mockApply.mockImplementationOnce(() => new Promise<AutoOrganizeResultDto>((r) => { resolveApply = r; pendingResolve = r }))
    const qc = new QueryClient()
    const first = runAutoOrganizeApply({ dryRun: false }, qc)
    await flushPromises()

    const second = await runAutoOrganizeApply({ dryRun: false }, qc)
    expect(second).toBeNull()
    expect(mockApply).toHaveBeenCalledTimes(1)
    expect(useToastStore().items.some((t) => t.kind === 'warning')).toBe(true)

    pendingResolve = null
    resolveApply({ success: true, summary: { total: 1, success: 1, skipped: 0, failures: 0 } })
    await first
    await flushPromises()
  })

  it('shows info toast instead of silent no-op when Summary is clicked for an evicted task result', async () => {
    const qc = new QueryClient()
    const store = useTaskStore()
    const taskIds: string[] = []
    // MAX_STORED_RESULTS is 6: run 7 sequential tasks so the oldest entry is evicted.
    for (let i = 0; i < 7; i += 1) {
      const res: AutoOrganizeResultDto = {
        success: true, dry_run: false,
        summary: { total: 1, success: 1, skipped: 0, failures: 0 },
        message: `Run ${i}`,
      }
      mockApply.mockResolvedValueOnce(res)
      const before = new Set(store.items.map((t) => t.id))
      await runAutoOrganizeApply({ dryRun: false, filePaths: [`/m/run-${i}.safetensors`] }, qc)
      const created = store.items.find((t) => !before.has(t.id))
      expect(created).toBeTruthy()
      taskIds.push(created!.id)
    }

    useToastStore().clearAll()
    closeAutoOrganizeSummaryModal()

    // Oldest task was evicted from resultsByTaskId: Dock Summary action must inform the user.
    store.runActionHandler(taskIds[0])
    expect(autoOrganizeSummaryModal.open).toBe(false)
    expect(useToastStore().items.some((t) => t.kind === 'info' && t.message.includes('no longer in memory'))).toBe(true)

    // Direct helper with an unknown task id behaves the same way.
    expect(openResultForTask('missing-task-id')).toBe(false)
    expect(autoOrganizeSummaryModal.open).toBe(false)

    // Newest task result is still cached and opens normally with context filePaths.
    expect(openResultForTask(taskIds[taskIds.length - 1])).toBe(true)
    expect(autoOrganizeSummaryModal.open).toBe(true)
    expect(autoOrganizeSummaryModal.filePaths).toEqual(['/m/run-6.safetensors'])
  })
})
