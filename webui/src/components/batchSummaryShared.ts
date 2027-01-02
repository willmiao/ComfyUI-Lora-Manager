import { t } from '@/i18n'

export function batchSummaryStatusLabel(item: { ok?: boolean; cancelled?: boolean; skipped?: boolean; rateLimited?: boolean }): string {
  if (item.skipped) return t('recipes.batchImport.skipped', {})
  if (item.cancelled) return t('webui.tasks.statusCancelled', {})
  if (item.ok) return t('webui.download.summary.statusDone', {})
  if (item.rateLimited) return t('webui.tasks.rateLimited', {})
  return t('modals.downloadBatchSummary.statFailed', {})
}

export function batchRetryLabel(retryCount: number, cancelledCount: number): string {
  if (cancelledCount > 0) return t('webui.download.summary.retryUnfinished', { count: retryCount })
  return t('modals.downloadBatchSummary.retryFailed', { count: retryCount })
}

export interface BatchReportLineItem {
  label: string
  error?: string
  cancelled?: boolean
  sourceUrl?: string
}

export function buildBatchReportText(opts: {
  title: string
  total: number
  succeeded: number
  failed: number
  skipped?: number
  cancelled: number
  items: BatchReportLineItem[]
  includeDate?: boolean
}): string {
  const lines = [opts.title]
  if (opts.includeDate) lines.push(`Date: ${new Date().toLocaleString()}`)
  lines.push(
    `Total: ${opts.total}`,
    `Succeeded: ${opts.succeeded}`,
    `Failed: ${opts.failed}`,
    `Skipped: ${opts.skipped || 0}`,
    `Cancelled: ${opts.cancelled}`,
  )
  opts.items.forEach((item, idx) => {
    const reason = item.error || (item.cancelled ? t('webui.tasks.statusCancelled', {}) : t('modals.downloadBatchSummary.statFailed', {}))
    lines.push(`${idx + 1}. ${item.label} — ${reason}`)
    if (item.sourceUrl) lines.push(`URL: ${item.sourceUrl}`)
  })
  return lines.join('\n')
}
