<script setup lang="ts">
import { computed } from 'vue'
import { ExternalLink } from '@lucide/vue'
import { batchSummaryState, type BatchDownloadResultItem } from '@/features/download/downloadUiState'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { useToastStore } from '@/stores/toasts'
import { copyText as writeClipboard } from '@/lib/clipboard'
import { buildCivitaiModelUrl, civitaiHostFromSettings } from '@/lib/civitaiUrl'
import { useUiStore } from '@/stores/ui'
import { t } from '@/i18n'
import BatchSummaryDialog from '@/components/BatchSummaryDialog.vue'
import { batchRetryLabel, batchSummaryStatusLabel, buildBatchReportText } from '@/components/batchSummaryShared'

const toast = useToastStore()
const ui = useUiStore()

const summary = computed(() => batchSummaryState.summary)
const open = computed(() => batchSummaryState.open && Boolean(summary.value))

const failedItems = computed(() =>
  (summary.value?.results || []).filter((r) => !r.ok && !r.cancelled && !r.skipped && !r.rateLimited),
)

const rateLimitedItems = computed(() =>
  (summary.value?.results || []).filter((r) => Boolean(r.rateLimited)),
)

const cancelledItems = computed(() => {
  const s = summary.value
  if (!s || !s.cancelled) return []
  return (s.results || []).filter((r) => r.cancelled && !r.skipped)
})

const listItems = computed(() => [...failedItems.value, ...rateLimitedItems.value, ...cancelledItems.value])

const retryTargets = computed(() =>
  (summary.value?.results || []).filter((r) => ((!r.ok && !r.cancelled) || r.cancelled) && !r.skipped),
)

const retryLabel = computed(() =>
  (summary.value?.rateLimited || 0) > 0
    ? t('webui.download.summary.retryUnfinished', { count: retryTargets.value.length })
    : batchRetryLabel(retryTargets.value.length, summary.value?.cancelled || 0),
)

function statusLabel(r: BatchDownloadResultItem): string {
  return batchSummaryStatusLabel(r)
}

function close(): void {
  batchSummaryState.close()
}

function retryFailed(): void {
  if (batchSummaryState.running) return
  const retry = retryTargets.value.map((r) => r.retryJob)
  if (!retry.length) return
  close()
  void runBatchDownloadJobs(retry)
}

function isApiDownloadUrl(url: string): boolean {
  return /^https?:\/\/[^/]+\/api\/download\//i.test(url) || url.startsWith('/api/download/')
}

function eaLinkHref(r: BatchDownloadResultItem): string {
  const host = civitaiHostFromSettings(ui.settings)
  const earlyAccessUrl = r.retryJob.earlyAccessUrl?.trim()
  if (earlyAccessUrl && !isApiDownloadUrl(earlyAccessUrl)) return earlyAccessUrl

  for (const candidate of [r.sourceUrl, r.retryJob.sourceUrl]) {
    const trimmed = candidate?.trim()
    if (trimmed && !isApiDownloadUrl(trimmed)) return trimmed
  }

  const mid = r.retryJob.body?.model_id
  const vid = r.retryJob.body?.model_version_id
  return buildCivitaiModelUrl(mid, vid, host) || `https://${host}`
}

async function copyReport(): Promise<void> {
  const s = summary.value
  if (!s) return
  const nonOk = (s.results || []).filter((r) => !r.ok)
  const text = buildBatchReportText({
    title: 'Download Batch Report',
    total: s.total,
    succeeded: s.succeeded,
    failed: s.failed,
    skipped: s.skipped,
    cancelled: s.cancelled,
    includeDate: true,
    items: nonOk.map((r) => ({
      label: r.label,
      error: r.error,
      cancelled: r.cancelled,
      sourceUrl: r.sourceUrl || r.retryJob.sourceUrl,
    })),
  })
  try {
    await writeClipboard(text)
    toast.success(t('uiHelpers.clipboard.copied', {}))
  } catch {
    toast.error(t('uiHelpers.clipboard.copyFailed', {}))
  }
}
</script>

<template>
  <BatchSummaryDialog
    :open="open"
    :title="t('webui.download.summary.title', {})"
    test-id-prefix="batch-summary"
    dialog-testid="download-batch-summary"
    overlay-testid="dl-summary-overlay"
    close-button-testid="dl-summary-close"
    :show-footer-close="false"
    @close="close"
  >
    <template v-if="summary">
      <div class="flex flex-wrap items-center gap-3 text-xs font-medium">
        <span data-testid="dl-summary-succeeded" class="font-semibold text-success">
          {{ t('webui.download.summary.succeededCount', { count: summary.succeeded }) }}
        </span>
        <span v-if="summary.failed > 0" data-testid="dl-summary-failed" class="font-semibold text-danger">
          {{ t('webui.download.summary.failedCount', { count: summary.failed }) }}
        </span>
        <span data-testid="dl-summary-skipped" class="text-amber">
          {{ t('webui.download.summary.skippedCount', { count: summary.skipped ?? 0 }) }}
        </span>
        <span v-if="(summary.cancelled || 0) > 0" data-testid="dl-summary-cancelled" class="text-ink-soft">
          {{ t('webui.download.summary.cancelledCount', { count: summary.cancelled }) }}
        </span>
        <span data-testid="dl-summary-total" class="ml-auto text-muted">
          {{ t('webui.download.summary.totalCount', { count: summary.total }) }}
        </span>
      </div>

      <ul class="mt-4 space-y-2">
        <li
          v-for="r in listItems"
          :key="r.key + r.label"
          data-testid="dl-summary-item"
          :data-status="r.rateLimited ? 'rate_limited' : r.cancelled ? 'cancelled' : r.skipped ? 'skipped' : r.ok ? 'completed' : 'error'"
          :class="[
            'rounded-lg border p-2.5',
            r.cancelled || r.rateLimited ? 'border-line bg-surface' : 'border-danger/25 bg-danger/10',
            r.cancelled ? 'opacity-70' : '',
          ]"
        >
          <div data-testid="batch-summary-failure-row">
            <div class="flex flex-wrap items-center gap-2">
              <span class="min-w-0 flex-1 break-words text-xs font-semibold" :class="r.cancelled ? 'text-ink-soft' : 'text-ink'">{{ r.label }}</span>
              <div class="ml-auto flex flex-wrap items-center gap-2">
                <span class="shrink-0 rounded bg-surface px-1.5 py-0.5 lm-t-micro text-ink-soft">{{ statusLabel(r) }}</span>
                <a
                  v-if="r.earlyAccess"
                  :href="eaLinkHref(r)"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="dl-summary-ea-link"
                  class="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  <span>{{ t('webui.download.summary.buyOrUnlock', {}) }}</span>
                  <ExternalLink :size="12" :stroke-width="2" class="shrink-0" aria-hidden="true" />
                </a>
                <a
                  v-else-if="r.sourceUrl || r.retryJob.sourceUrl || r.retryJob.earlyAccessUrl"
                  :href="eaLinkHref(r)"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="batch-summary-source-link"
                  class="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  <span>{{ r.earlyAccess ? t('webui.download.summary.buyOrUnlock', {}) : t('webui.download.summary.openSource', {}) }}</span>
                  <ExternalLink :size="12" :stroke-width="2" class="shrink-0" aria-hidden="true" />
                </a>
              </div>
            </div>
            <p v-if="r.error" data-testid="dl-summary-error" class="mt-1.5 text-xs" :class="r.rateLimited ? 'text-amber' : 'text-danger'">{{ r.error }}</p>
          </div>
        </li>
      </ul>
    </template>

    <template #actions>
      <button
        type="button"
        data-testid="batch-summary-copy"
        class="mr-auto rounded-lg border border-line h-9 px-3.5 lm-t-label font-medium text-ink-soft hover:bg-hover hover:text-ink"
        @click="void copyReport()"
      >
        {{ t('modals.downloadBatchSummary.copyReport', {}) }}
      </button>
      <button
        type="button"
        data-testid="dl-summary-retry-failed"
        :disabled="!retryTargets.length || batchSummaryState.running"
        class="rounded-lg bg-accent h-9 px-3.5 lm-t-label font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
        @click="retryFailed"
      >
        {{ retryLabel }}
      </button>
    </template>
  </BatchSummaryDialog>
</template>
