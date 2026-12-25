import { reactive } from 'vue'
import type { QueryClient } from '@tanstack/vue-query'
import { autoOrganizeLoras, cancelAutoOrganizeTask, type AutoOrganizeResultDto } from '@/api/lora'
import { t } from '@/i18n'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { runtime } from '@/runtime/adapter'
import { useTaskStore, type TaskEntry, type TaskStatus } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'

export interface AutoOrganizeApplyPayload {
  dryRun: false
  filePaths?: string[]
  exclusionPatterns?: string[]
}

export interface AutoOrganizeSummaryModalState {
  open: boolean
  key: number
  result: AutoOrganizeResultDto | null
  filePaths: string[]
}

/** Module-scoped so closing the preview modal never destroys the run or its result DTO. */
export const autoOrganizeSummaryModal = reactive<AutoOrganizeSummaryModalState>({
  open: false,
  key: 0,
  result: null,
  filePaths: [],
})

const resultsByTaskId = new Map<string, AutoOrganizeResultDto>()
const pathsByTaskId = new Map<string, string[]>()
let activeRun: Promise<AutoOrganizeResultDto | null> | null = null
let runSeq = 0
const MAX_STORED_RESULTS = 6

export function closeAutoOrganizeSummaryModal(): void {
  autoOrganizeSummaryModal.open = false
  autoOrganizeSummaryModal.result = null
}

export function openAutoOrganizeSummaryModal(result: AutoOrganizeResultDto, filePaths: string[] = []): void {
  autoOrganizeSummaryModal.result = result
  autoOrganizeSummaryModal.filePaths = [...filePaths]
  autoOrganizeSummaryModal.key += 1
  autoOrganizeSummaryModal.open = true
}

/**
 * Open the Summary dialog for a finished Dock task. When the detailed DTO was
 * evicted from the bounded in-memory cache (or lost on reload), surface a toast
 * instead of silently no-oping so the permanent Summary button always responds.
 */
export function openResultForTask(taskId: string): boolean {
  const dto = resultsByTaskId.get(taskId)
  if (!dto) {
    useToastStore().info(
      t(
        'webui.autoOrganize.resultsExpired',
        {},
        'Detailed results for this run are no longer in memory — run Auto-organize preview again for a fresh summary',
      ),
    )
    return false
  }
  openAutoOrganizeSummaryModal(dto, pathsByTaskId.get(taskId) || [])
  return true
}

function pruneStoredResults(): void {
  while (resultsByTaskId.size > MAX_STORED_RESULTS) {
    const oldest = resultsByTaskId.keys().next().value
    if (!oldest) break
    resultsByTaskId.delete(oldest)
    pathsByTaskId.delete(oldest)
  }
}

function readCounts(res: AutoOrganizeResultDto): { moved: number; skipped: number; failures: number } {
  const failures = res.summary?.failures ?? res.failure_count ?? (res.success === false ? 1 : 0)
  const skipped = res.summary?.skipped ?? res.skipped_count ?? 0
  const moved = res.summary?.success ?? res.success_count ?? 0
  return { moved, skipped, failures }
}

/**
 * Execute Auto-organize Apply outside the preview dialog lifecycle and surface live
 * progress in the global Task Dock. Completion is reported ONLY in the Task Dock
 * (no duplicate completion Toast, no auto-popup modal). A Summary / Review button on
 * the finished task card opens the result view on explicit user request.
 */
export function runAutoOrganizeApply(
  payload: AutoOrganizeApplyPayload,
  queryClient: QueryClient,
  apiPrefix = 'loras',
): Promise<AutoOrganizeResultDto | null> {
  if (activeRun) {
    useToastStore().warning(
      t('webui.library.autoOrganize.alreadyRunning', {}, 'An organize run is already in progress'),
    )
    return Promise.resolve(null)
  }

  const taskId = `auto-organize-${Date.now()}-${++runSeq}`
  const taskStore = useTaskStore()
  const scopePaths = [...(payload.filePaths ?? [])]

  // User just explicitly clicked Organize: ensure Task Dock is expanded (Detail modal open or manual
  // collapse may have left it in collapsed pill mode for the session, where progress would be missed).
  taskStore.setCollapsed(false)
  taskStore.upsert({
    id: taskId,
    kind: 'bulk',
    title: t('webui.library.autoOrganize.taskTitle', {}, 'Auto-organize library'),
    status: 'running',
    progress: 0,
    detail: t('webui.library.autoOrganize.taskMoving', {}, 'Moving files on disk…'),
    counters: { ok: 0, fail: 0, skip: 0 },
    canCancel: true,
    createdAt: Date.now(),
  })

  taskStore.registerCancelHandler(taskId, async () => {
    try {
      await cancelAutoOrganizeTask(undefined, apiPrefix)
    } catch {
      // Best-effort cancel signal; server loop reports cancelled state on next tick.
    }
    taskStore.patch(taskId, { canCancel: false })
  })

  let socket: { close: () => void } = { close: () => {} }
  try {
    socket = openDownloadProgressSocket(runtime.wsUrl('/ws/fetch-progress'), (msg: Record<string, unknown>) => {
      if (!msg || msg.type !== 'auto_organize_progress') return
      const patchValue: Partial<TaskEntry> = {}
      const processed = Number(msg.processed)
      const total = Number(msg.total)
      if (Number.isFinite(processed) && Number.isFinite(total) && total > 0) {
        const done = Math.max(0, Math.min(total, Math.round(processed)))
        patchValue.progress = Math.min(100, Math.max(0, Math.round((done / total) * 100)))
        patchValue.detail = t(
          'webui.library.autoOrganize.progressDetail',
          { processed: done, total },
          `Processed ${done} of ${total}`,
        )
      } else if (Number.isFinite(Number(msg.progress))) {
        patchValue.progress = Math.min(100, Math.max(0, Number(msg.progress)))
      }
      const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0)
      patchValue.counters = { ok: num(msg.success), fail: num(msg.failures), skip: num(msg.skipped) }
      taskStore.patch(taskId, patchValue)
    })
  } catch {
    socket = { close: () => {} }
  }

  activeRun = (async () => {
    try {
      const res = await autoOrganizeLoras(payload, undefined, apiPrefix)
      resultsByTaskId.set(taskId, res)
      pathsByTaskId.set(taskId, scopePaths)
      pruneStoredResults()

      const { moved, skipped, failures } = readCounts(res)
      const status: TaskStatus =
        res.status === 'cancelled'
          ? 'cancelled'
          : failures > 0 || res.success === false
            ? 'error'
            : 'completed'
      const actionLabel =
        status === 'error'
          ? t('webui.library.autoOrganize.reviewFailuresAction', {}, 'Review failures')
          : t('webui.library.autoOrganize.summaryAction', {}, 'Summary')
      taskStore.registerActionHandler(taskId, () => {
        openResultForTask(taskId)
      })
      taskStore.patch(taskId, {
        status,
        progress: 100,
        canCancel: false,
        // Counters row below already renders OK/Fail/Skip — avoid repeating counts in detail.
        detail: '',
        counters: { ok: moved, fail: failures, skip: skipped },
        actionLabel,
      })
      // Prefix 'loras' also invalidates 'loras/unified-folder-tree' and list queries.
      await queryClient.invalidateQueries({ queryKey: [apiPrefix] })
      return res
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      taskStore.patch(taskId, {
        status: 'error',
        progress: 100,
        canCancel: false,
        detail: msg,
        errorText: msg,
      })
      return null
    } finally {
      socket.close()
      taskStore.unregisterCancelHandler(taskId)
    }
  })()

  void activeRun.finally(() => {
    activeRun = null
  })
  return activeRun
}
