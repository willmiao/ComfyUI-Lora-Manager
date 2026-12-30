import { t } from '@/i18n'
import type { useTaskStore } from '@/stores/tasks'
import type { useToastStore } from '@/stores/toasts'
import type { useFetchReportStore } from '@/stores/fetchReport'
import { bindFetchReportTaskAction } from './fetchReportTasks'
import {
  fetchKeepsReportAction,
  fetchNeedsReport,
  isFetchNoop,
  type MetadataFetchSummaryData,
} from './metadataFetchReport'

type TaskStore = ReturnType<typeof useTaskStore>
type ToastStore = ReturnType<typeof useToastStore>
type FetchReportStore = ReturnType<typeof useFetchReportStore>

/**
 * Single feedback policy for a finished metadata fetch:
 * - failures / cancellation / rate limiting: report modal + persistent Dock report action, no toast
 * - offline / unprocessed items: persistent Dock report action plus one informational toast
 * - all-skipped no-op: one accurate toast and no persistent report card
 * - clean update: one completion toast and no persistent report card
 */
export function settleFetchFeedback(
  deps: { tasks: TaskStore; reportStore: FetchReportStore; toast: ToastStore },
  summary: MetadataFetchSummaryData,
): void {
  if (fetchNeedsReport(summary)) {
    const reportKey = deps.reportStore.saveReport(summary)
    bindFetchReportTaskAction(deps.tasks, deps.reportStore, reportKey)
    deps.reportStore.openReport(reportKey)
    return
  }
  if (fetchKeepsReportAction(summary)) {
    const reportKey = deps.reportStore.saveReport(summary)
    bindFetchReportTaskAction(deps.tasks, deps.reportStore, reportKey)
  }
  if (summary.succeeded === 0 && (summary.offlineSkipped > 0 || summary.notProcessed > 0)) {
    deps.toast.info(
      t('webui.fetchAll.offlineHint', {
        offline: summary.offlineSkipped,
        remaining: summary.notProcessed,
      }),
    )
    return
  }
  if (isFetchNoop(summary)) {
    deps.toast.info(t('webui.fetchAll.allUpToDate', {}))
    return
  }
  deps.toast.success(t('webui.fetchAll.allUpdatedShort', {}))
}
