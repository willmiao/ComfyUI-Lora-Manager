<script setup lang="ts">
import { computed } from 'vue'
import { AlertTriangle, Copy, Download } from '@lucide/vue'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import BatchSummaryDialog from '@/components/BatchSummaryDialog.vue'
import {
  buildMetadataFailureCsvText,
  buildMetadataFetchReportText,
  downloadTextFile,
  type MetadataFetchSummaryData,
} from '../metadataFetchReport'

const props = defineProps<{
  open: boolean
  summary: MetadataFetchSummaryData | null
}>()

const emit = defineEmits<{ close: [] }>()

const toast = useToastStore()

const titleText = computed(() => {
  if (props.summary?.rateLimited) return t('webui.fetchAll.rateLimitedTitle', {})
  if (props.summary?.cancelled) return t('webui.fetchAll.cancelledTitle', {})
  return t('webui.fetchAll.reportTitle', {})
})

const subtitleText = computed(() => {
  const s = props.summary
  if (!s) return ''
  // Status/scope phrase only; never repeat the counts shown in the stat cards below.
  if (s.rateLimited) return t('webui.fetchAll.rateLimitedHint')
  if (s.cancelled) return t('webui.fetchAll.cancelledHint')
  if (s.offlineSkipped > 0 || s.notProcessed > 0) {
    return t('webui.fetchAll.offlineHint', { offline: s.offlineSkipped, remaining: s.notProcessed })
  }
  return t('webui.fetchAll.reportScope', {})
})

const hasFailures = computed(() => Boolean(props.summary && (props.summary.failedCount > 0 || props.summary.failures.length > 0)))

const stats = computed(() => {
  const s = props.summary
  if (!s) return []
  return [
    { key: 'updated', label: t('webui.fetchAll.statUpdated', {}), value: s.succeeded, testid: 'fetch-stat-updated' },
    {
      key: 'failed',
      label: t('modals.metadataFetchSummary.statFailed', {}),
      value: s.failedCount,
      danger: s.failedCount > 0,
      testid: 'fetch-stat-failed',
    },
    { key: 'skipped', label: t('modals.metadataFetchSummary.statSkipped', {}), value: s.skippedCount, testid: 'fetch-stat-skipped' },
    { key: 'total', label: t('modals.metadataFetchSummary.statTotal', {}), value: s.total || s.processed, testid: 'fetch-stat-total' },
    {
      key: 'duration',
      label: t('modals.metadataFetchSummary.statDuration', {}),
      value: `${Math.round(s.elapsedSeconds)}s`,
      testid: 'fetch-stat-duration',
    },
  ]
})

async function onCopyReport(): Promise<void> {
  if (!props.summary) return
  const text = buildMetadataFetchReportText(props.summary)
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = text
    document.body.appendChild(textarea)
    textarea.select()
    try {
      if (typeof document.execCommand === 'function') document.execCommand('copy')
    } finally {
      textarea.remove()
    }
  }
  toast.success(t('webui.fetchAll.reportCopied', {}))
}

function onDownloadCsv(): void {
  if (!props.summary) return
  downloadTextFile(
    `metadata-refresh-failures-${Date.now()}.csv`,
    buildMetadataFailureCsvText(props.summary),
    'text/csv;charset=utf-8;',
  )
  toast.success(t('webui.fetchAll.csvDownloadStarted', {}))
}
</script>

<template>
  <BatchSummaryDialog
    :open="Boolean(open && summary)"
    :title="titleText"
    :subtitle="subtitleText"
    :icon="summary && summary.failedCount > 0 ? AlertTriangle : Download"
    :tone="summary && (summary.failedCount > 0 || summary.rateLimited) ? 'danger' : 'neutral'"
    :stats="stats"
    :close-label="t('common.actions.close', {})"
    test-id-prefix="fetch-summary"
    dialog-testid="fetch-summary-modal"
    @close="emit('close')"
  >
    <template v-if="summary">
      <ul v-if="summary.failures.length" class="m-0 flex list-none flex-col gap-1.5 p-0" data-testid="fetch-failure-list">
        <li
          v-for="(failure, index) in summary.failures"
          :key="index"
          class="flex flex-col gap-0.5 rounded-lg border border-line bg-surface-2 px-3 py-2"
          data-testid="fetch-failure-row"
        >
          <div class="flex items-baseline gap-2 text-xs font-medium text-ink">
            <span class="shrink-0 font-mono text-[11px] text-subtle">#{{ index + 1 }}</span>
            <span class="truncate font-medium" :title="failure.name">{{ failure.name }}</span>
          </div>
          <div class="break-words text-xs text-danger/90" :title="failure.error">{{ failure.error }}</div>
        </li>
      </ul>
      <div
        v-else
        class="rounded-xl border border-line bg-surface-2 px-4 py-6 text-center text-sm"
        :class="summary.succeeded > 0 ? 'text-success' : 'text-muted'"
        data-testid="fetch-summary-empty"
      >
        {{ summary.succeeded > 0
          ? t('webui.fetchAll.allSucceeded', { count: summary.succeeded }, `All ${summary.succeeded} items updated successfully`)
          : t('webui.fetchAll.noFailures', {}) }}
      </div>
    </template>

    <template #actions>
      <button
        v-if="hasFailures"
        type="button"
        class="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
        data-testid="fetch-summary-copy"
        @click="onCopyReport"
      >
        <Copy :size="13" :stroke-width="1.8" aria-hidden="true" />
        {{ t('modals.metadataFetchSummary.copyReport', {}) }}
      </button>
      <button
        v-if="hasFailures"
        type="button"
        class="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
        data-testid="fetch-summary-csv"
        @click="onDownloadCsv"
      >
        <Download :size="13" :stroke-width="1.8" aria-hidden="true" />
        {{ t('modals.metadataFetchSummary.downloadCsv', {}) }}
      </button>
    </template>
  </BatchSummaryDialog>
</template>
