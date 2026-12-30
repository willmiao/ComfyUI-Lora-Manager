export interface MetadataFetchSummaryData {
  succeeded: number
  failedCount: number
  skippedCount: number
  offlineSkipped: number
  notProcessed: number
  total: number
  processed: number
  elapsedSeconds: number
  cancelled: boolean
  rateLimited: boolean
  failures: Array<{ name: string; error: string }>
}

const MAX_FAILURES = 2000

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function normalizeFetchSummary(raw: Record<string, unknown>): MetadataFetchSummaryData {
  const rawFailures = Array.isArray(raw.failures) ? raw.failures : []
  const failures = rawFailures
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .slice(0, MAX_FAILURES)
    .map((item) => ({
      name: String(item.name || 'Unknown'),
      error: String(item.error || 'Unknown'),
    }))

  const failureCountRaw = Number(raw.failure_count ?? 0)
  const failureCount = Number.isFinite(failureCountRaw) ? failureCountRaw : 0
  const message = String(raw.message || '')

  return {
    succeeded: finiteNumber(raw.updated, finiteNumber(raw.success, 0)),
    failedCount: Math.max(failures.length, failureCount),
    skippedCount: finiteNumber(raw.skipped_count, 0),
    offlineSkipped: finiteNumber(raw.offline_skipped, 0),
    notProcessed: finiteNumber(raw.not_processed, 0),
    total: finiteNumber(raw.total, 0),
    processed: finiteNumber(raw.processed, 0),
    elapsedSeconds: finiteNumber(raw.elapsed_seconds, 0),
    cancelled: raw.status === 'cancelled' || (raw.success === false && /cancel/i.test(message)),
    rateLimited: raw.status === 'rate_limited' || /rate limit/i.test(message),
    failures,
  }
}

/** Failures, cancellation, or rate limiting are the only outcomes that need a report entry point. */
export function fetchNeedsReport(summary: MetadataFetchSummaryData): boolean {
  return summary.failedCount > 0 || summary.cancelled || summary.rateLimited
}

/** Outcomes that should keep a persistent "View report" action on the Task Dock card. */
export function fetchKeepsReportAction(summary: MetadataFetchSummaryData): boolean {
  return fetchNeedsReport(summary) || summary.offlineSkipped > 0 || summary.notProcessed > 0
}

/** A clean run that updated nothing (for example, every item was skipped) is a no-op. */
export function isFetchNoop(summary: MetadataFetchSummaryData): boolean {
  return !fetchNeedsReport(summary) && summary.succeeded === 0
}

export function buildMetadataFailureCsvText(summary: MetadataFetchSummaryData): string {
  let csv = '\uFEFFModel Name,Error\n'
  for (const failure of summary.failures) {
    const name = (failure.name || 'Unknown').replace(/"/g, '""')
    const error = (failure.error || 'Unknown').replace(/"/g, '""')
    csv += `"${name}","${error}"\n`
  }
  csv += `\n# Summary: ${summary.succeeded} success, ${summary.failedCount} failed, ${summary.skippedCount} skipped, ${summary.elapsedSeconds}s\n`
  csv += `# Total scanned: ${summary.total || summary.processed}\n`
  if (summary.failedCount > summary.failures.length) {
    csv += `# Note: failure detail rows above are capped at ${summary.failures.length} of ${summary.failedCount} failed items.\n`
  }
  return csv
}

export function buildMetadataFetchReportText(summary: MetadataFetchSummaryData): string {
  const lines = [
    '=== Metadata Refresh Report ===',
    `Date: ${new Date().toLocaleString()}`,
    `Duration: ${summary.elapsedSeconds}s`,
    `Total scanned: ${summary.total || summary.processed}`,
    `Successfully updated: ${summary.succeeded}`,
    `Failed: ${summary.failedCount}`,
    `Skipped: ${summary.skippedCount}`,
    '',
  ]
  if (summary.failedCount > 0) {
    lines.push('--- Failed Items ---')
    summary.failures.forEach((failure, index) => {
      lines.push(`${index + 1}. ${failure.name || 'Unknown'} — ${failure.error || 'Unknown error'}`)
    })
    lines.push('')
  }
  lines.push('====================')
  return lines.join('\n')
}

export function downloadTextFile(filename: string, text: string, mimeType: string): void {
  const blob = new Blob([text], { type: mimeType })
  const canCreateUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
  const url = canCreateUrl ? URL.createObjectURL(blob) : ''
  const anchor = document.createElement('a')
  if (url) anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  if (url && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url)
  }
}
