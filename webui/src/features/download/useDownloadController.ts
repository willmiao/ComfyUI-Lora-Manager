import { startCivitaiDownload, startExternalSourceDownload, cancelDownloadById, fetchDownloadProgressSnapshot } from '@/api/lora'
import { modelDetailPrefixKey, modelFolderTreeKey, modelListPrefixKey } from '@/api/queryKeys'
import { appQueryClient } from '@/app/queryClient'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { runtime } from '@/runtime/adapter'
import { t } from '@/i18n'
import { defaultOpenDownloadProgress, runSequentialDownloadBatch } from './downloadRunner'
import { batchSummaryState, downloadWizardState, type BatchDownloadSummary, type DownloadJobSpec } from './downloadUiState'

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

  downloadWizardState.open = false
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
    if (summary.failed > 0) {
      const msg = `Download batch finished: ${summary.succeeded} succeeded, ${summary.failed} failed${skippedCount ? `, ${skippedCount} skipped` : ''}${summary.cancelled ? `, ${summary.cancelled} cancelled` : ''}`
      if (opts?.silent) {
        toast.error(msg)
      } else {
        batchSummaryState.openSummary(summary)
        toast.warning(msg)
      }
    } else {
      batchSummaryState.close()
      if (summary.cancelled > 0) {
        toast.info(t('webui.download.batchStoppedSummary', { succeeded: summary.succeeded, cancelled: summary.cancelled }))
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
