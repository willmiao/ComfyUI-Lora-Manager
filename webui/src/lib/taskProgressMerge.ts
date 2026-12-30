import type { TaskEntry, TaskKind } from '@/stores/tasks'
import type { ClassifiedProgress } from '@/lib/wsProgress'

/**
 * Merge an auto-created WebSocket progress task for one of the fixed task ids
 * (ws-scan / ws-metadata / ws-examples). A new active run must not inherit
 * stale error/retry/action state from a previous terminal run with the same id.
 */
export function mergeProgressTask(options: {
  existing?: TaskEntry
  classified: ClassifiedProgress
  defaultKind: TaskKind
  defaultTitle: string
  now?: number
}): TaskEntry {
  const { existing, classified, defaultKind, defaultTitle, now = Date.now() } = options
  const incomingStatus = classified.patch.status ?? 'running'
  const incomingIsActive = incomingStatus === 'running' || incomingStatus === 'paused'
  const continuingExisting = Boolean(
    existing && (!incomingIsActive || existing.status === 'running' || existing.status === 'paused'),
  )

  const merged: TaskEntry = continuingExisting && existing
    ? {
        id: classified.taskId,
        kind: existing.kind,
        title: existing.title,
        status: 'running',
        createdAt: existing.createdAt,
        ...existing,
        ...(incomingStatus === 'running'
          ? {
              errorText: undefined,
              canRetry: undefined,
              retryKind: undefined,
              retryData: undefined,
              actionLabel: undefined,
              actionHistoryKey: undefined,
            }
          : {}),
        ...classified.patch,
      }
    : {
        id: classified.taskId,
        kind: defaultKind,
        title: defaultTitle,
        status: 'running',
        createdAt: now,
        ...classified.patch,
      }

  const effectiveStatus = classified.patch.status ?? existing?.status ?? 'running'
  if (classified.taskId === 'ws-examples') {
    merged.canPause = effectiveStatus === 'running' || effectiveStatus === 'paused'
  }
  return merged
}
