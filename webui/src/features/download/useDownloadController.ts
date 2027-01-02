import { startCivitaiDownload, startExternalSourceDownload, cancelDownloadById, fetchDownloadProgressSnapshot } from '@/api/lora'
import { modelDetailPrefixKey, modelFolderTreeKey, modelListPrefixKey } from '@/api/queryKeys'
import { appQueryClient } from '@/app/queryClient'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { runtime } from '@/runtime/adapter'
import { t } from '@/i18n'
import { defaultOpenDownloadProgress, runSequentialDownloadBatch } from './downloadRunner'
import { batchSummaryState, type BatchDownloadSummary, type DownloadJobSpec } from './downloadUiState'
import { importSummaryState } from '@/features/recipes/recipeImportState'

type BatchJobStartInfo = { taskId: string; downloadId: string; job: DownloadJobSpec; index: number; total: number }

/** Shared singleton batch runner for DownloadWizard, BatchSummary retry and TaskCenter retry. */
export async function runBatchDownloadJobs(
  jobs: DownloadJobSpec[],
  opts?: {
    silent?: boolean
    onJobStart?: (info: BatchJobStartInfo) => void
    onItemSettled?: (result: BatchDownloadSummary['results'][number], index: number, total: number) => void | Promise<void>
  },
): Promise<BatchDownloadSummary | null> {
  const taskStore = useTaskStore()
  const toast = useToastStore()
  if (!jobs.length) return null
  if (batchSummaryState.running) {
    toast.info(t('webui.download.batchAlreadyRunning', {}))
    return null
  }

  // Only close a previously open download summary; never close an in-use DownloadWizard or other surface.
  batchSummaryState.open = false
  batchSummaryState.running = true

  // Refresh all model library caches: TanStack refetches only active queries and marks the rest stale.
  // This covers both same-page and cross-library auto-routed downloads, independent of pass/fail.
  const invalidateDownloadedLibraries = () => {
    for (const prefix of ['loras', 'checkpoints', 'embeddings', 'other']) {
      void appQueryClient.invalidateQueries({ queryKey: modelListPrefixKey(prefix) })
      void appQueryClient.invalidateQueries({ queryKey: modelFolderTreeKey(prefix) })
      void appQueryClient.invalidateQueries({ queryKey: modelDetailPrefixKey(prefix) })
    }
  }

  try {
    const summary = await runSequentialDownloadBatch(jobs, {
      taskStore,
      executeCivitai: (body) => startCivitaiDownload(body),
      executeExternal: (body) => startExternalSourceDownload(body),
      cancelDownload: (downloadId) => cancelDownloadById(downloadId),
      openProgress: defaultOpenDownloadProgress,
      wsUrlFor: (downloadId) => runtime.wsUrl(`/ws/download-progress?id=${encodeURIComponent(downloadId)}`),
      pollProgress: async (downloadId) => {
        const snap = await fetchDownloadProgressSnapshot(downloadId)
        return snap && snap.success !== false ? { ...snap, status: (snap.status as string) || 'progress' } : null
      },
      onJobStart: opts?.onJobStart,
      onItemSettled: async (result, index, total) => {
        if (result.ok) {
          invalidateDownloadedLibraries()
          batchSummaryState.completedTick++
        }
        await opts?.onItemSettled?.(result, index, total)
      },
      onRetryable: (taskId, job) => {
        taskStore.registerRetryHandler(taskId, async () => {
          if (batchSummaryState.running) {
            toast.info(t('webui.download.batchAlreadyRunning', {}))
            return
          }
          await runBatchDownloadJobs([job])
        })
      },
    })

    batchSummaryState.completedTick++
    const skippedCount = summary.skipped || 0
    const rateLimitedCount = summary.rateLimited || 0
    if (summary.failed > 0 || rateLimitedCount > 0) {
      // Single notification per event (Iron Law 7): open summary modal OR toast, never both.
      if (opts?.silent) {
        toast.warning(t('modals.downloadBatchSummary.completedWithErrors', {}))
      } else {
        importSummaryState.close()
        batchSummaryState.openSummary(summary)
      }
    } else {
      batchSummaryState.close()
      if (summary.cancelled > 0) {
        const unfinishedJobs = summary.results
          .filter((r) => r.cancelled && !r.skipped)
          .map((r) => r.retryJob)
        toast.info(
          t('webui.download.batchStoppedSummary', { succeeded: summary.succeeded, cancelled: summary.cancelled }),
          unfinishedJobs.length
            ? {
                actionLabel: t('webui.download.summary.retryUnfinished', { count: unfinishedJobs.length }),
                onAction: () => { void runBatchDownloadJobs(unfinishedJobs) },
              }
            : undefined,
        )
      } else if (skippedCount > 0) {
        toast.info(t('webui.download.batchFinishedSkippedSummary', { succeeded: summary.succeeded, skipped: skippedCount }))
      } else {
        toast.success(t('modals.downloadBatchSummary.successMessage', { count: summary.succeeded }))
      }
    }
    return summary
  } finally {
    batchSummaryState.running = false
  }
}
