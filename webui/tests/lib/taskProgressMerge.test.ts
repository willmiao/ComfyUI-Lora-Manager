import { describe, expect, it } from 'vitest'
import { mergeProgressTask } from '@/lib/taskProgressMerge'
import type { TaskEntry } from '@/stores/tasks'

function existingEntry(overrides: Partial<TaskEntry> = {}): TaskEntry {
  return {
    id: 'ws-metadata',
    kind: 'metadata',
    title: 'Metadata fetch',
    status: 'error',
    progress: 50,
    errorText: 'old error',
    canRetry: true,
    retryKind: 'download-batch',
    retryData: { stale: true },
    actionLabel: 'View report',
    actionHistoryKey: 'old-report',
    createdAt: 1000,
    ...overrides,
  }
}

describe('mergeProgressTask', () => {
  it('starts a clean run when a fixed-id task becomes active again after a terminal run', () => {
    const merged = mergeProgressTask({
      existing: existingEntry(),
      classified: {
        kind: 'metadata',
        taskId: 'ws-metadata',
        patch: { status: 'running', progress: 5, canCancel: true, title: 'Metadata fetch' },
      },
      defaultKind: 'metadata',
      defaultTitle: 'Metadata fetch',
      now: 5000,
    })

    expect(merged.createdAt).toBe(5000)
    expect(merged.status).toBe('running')
    expect(merged.errorText).toBeUndefined()
    expect(merged.canRetry).toBeUndefined()
    expect(merged.retryKind).toBeUndefined()
    expect(merged.retryData).toBeUndefined()
    expect(merged.actionLabel).toBeUndefined()
    expect(merged.actionHistoryKey).toBeUndefined()
    expect(merged.canCancel).toBe(true)
  })

  it('continues an active run and finishes the same history entry', () => {
    const running = existingEntry({
      status: 'running',
      errorText: undefined,
      canRetry: undefined,
      retryKind: undefined,
      retryData: undefined,
      actionLabel: undefined,
      actionHistoryKey: undefined,
      createdAt: 2000,
    })
    const merged = mergeProgressTask({
      existing: running,
      classified: {
        kind: 'metadata',
        taskId: 'ws-metadata',
        patch: { status: 'completed', progress: 100, canCancel: false },
      },
      defaultKind: 'metadata',
      defaultTitle: 'Metadata fetch',
      now: 9000,
    })

    expect(merged.createdAt).toBe(2000)
    expect(merged.status).toBe('completed')
    expect(merged.progress).toBe(100)
  })

  it('clears stale error state while continuing a running task and toggles example pause capability', () => {
    const merged = mergeProgressTask({
      existing: existingEntry({
        id: 'ws-examples',
        kind: 'examples',
        title: 'Example images sync',
        status: 'running',
        errorText: 'transient error',
        canPause: false,
        createdAt: 3000,
      }),
      classified: {
        kind: 'examples',
        taskId: 'ws-examples',
        patch: { status: 'paused', progress: 40, canCancel: true },
      },
      defaultKind: 'examples',
      defaultTitle: 'Example images sync',
      now: 8000,
    })

    expect(merged.createdAt).toBe(3000)
    expect(merged.errorText).toBe('transient error')
    expect(merged.canPause).toBe(true)

    const runningAgain = mergeProgressTask({
      existing: merged,
      classified: {
        kind: 'examples',
        taskId: 'ws-examples',
        patch: { status: 'running', progress: 45, canCancel: true },
      },
      defaultKind: 'examples',
      defaultTitle: 'Example images sync',
      now: 8500,
    })
    expect(runningAgain.errorText).toBeUndefined()
    expect(runningAgain.canPause).toBe(true)
  })
})
