import { t } from '@/i18n'
import type { useTaskStore } from '@/stores/tasks'
import type { useFetchReportStore } from '@/stores/fetchReport'

type TaskStore = ReturnType<typeof useTaskStore>
type FetchReportStore = ReturnType<typeof useFetchReportStore>

/**
 * Bind the `ws-metadata` Task Dock card's action button to a captured report.
 * Register the handler BEFORE patching actionLabel so `patch`'s scheduleAutoRemove
 * sees the action handler and keeps the result card in the Dock.
 */
export function bindFetchReportTaskAction(
  tasks: TaskStore,
  reportStore: FetchReportStore,
  reportKey: string,
): void {
  if (!reportStore.reports.has(reportKey)) return
  tasks.registerActionHandler(
    'ws-metadata',
    () => {
      reportStore.openReport(reportKey)
    },
    reportKey,
  )
  if (tasks.items.some((task) => task.id === 'ws-metadata')) {
    tasks.patch('ws-metadata', {
      actionLabel: t('webui.fetchAll.viewReport', {}, 'View report'),
      actionHistoryKey: reportKey,
      canCancel: false,
    })
  }
}
