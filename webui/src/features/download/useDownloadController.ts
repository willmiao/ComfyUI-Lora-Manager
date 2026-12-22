import { startCivitaiDownload, startExternalSourceDownload, cancelDownloadById } from '@/api/lora'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { runtime } from '@/runtime/adapter'
import { defaultOpenDownloadProgress, runSequentialDownloadBatch } from './downloadRunner'
import { batchSummaryState, downloadWizardState, type BatchDownloadSummary, type DownloadJobSpec } from './downloadUiState'

/** Shared singleton batch runner for DownloadWizard, BatchSummary retry and TaskCenter retry. */
export async function runBatchDownloadJobs(jobs: DownloadJobSpec[]): Promise<BatchDownloadSummary | null> {
  if (!jobs.length || batchSummaryState.running) return null
  const taskStore = useTaskStore()
  const toast = useToastStore()

  downloadWizardState.open = false
  batchSummaryState.open = false
  batchSummaryState.running = true

  try {
    const summary = await runSequentialDownloadBatch(jobs, {
      taskStore,
      executeCivitai: (body) => startCivitaiDownload(body),
      executeExternal: (body) => startExternalSourceDownload(body),
      cancelDownload: (downloadId) => cancelDownloadById(downloadId),
      openProgress: defaultOpenDownloadProgress,
      wsUrlFor: (downloadId) => runtime.wsUrl(`/ws/download-progress?id=${encodeURIComponent(downloadId)}`),
    })

    // Attach single-item Retry handlers so Task Center History Retry can re-run failed downloads.
    for (const item of summary.results) {
      if (item.ok || !item.downloadId) continue
      const taskId = `task-${item.downloadId}`
      taskStore.registerRetryHandler(taskId, async () => {
        await runBatchDownloadJobs([item.retryJob])
      })
    }

    batchSummaryState.openSummary(summary)
    toast[summary.failed > 0 ? 'warning' : 'success'](
      `Download batch finished: ${summary.succeeded} succeeded${summary.failed ? `, ${summary.failed} failed` : ''}${summary.cancelled ? `, ${summary.cancelled} cancelled` : ''}`,
    )
    return summary
  } finally {
    batchSummaryState.running = false
  }
}
