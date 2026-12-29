<script setup lang="ts">
import { computed } from 'vue'
import { ExternalLink } from '@lucide/vue'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useQueryClient } from '@tanstack/vue-query'
import { copyText as writeClipboard } from '@/lib/clipboard'
import BatchSummaryDialog from '@/components/BatchSummaryDialog.vue'
import { batchRetryLabel, batchSummaryStatusLabel, buildBatchReportText } from '@/components/batchSummaryShared'
import { importSummaryState } from '../recipeImportState'
import { retryRecipeImportJobs } from '../recipeImportController'
import type { RecipeImportResultItem } from '../recipeTypes'

const toast = useToastStore()
const queryClient = useQueryClient()

const summary = computed(() => importSummaryState.summary)
const open = computed(() => importSummaryState.open && Boolean(summary.value))

const failedItems = computed(() =>
  (summary.value?.results || []).filter((r) => !r.ok && !r.cancelled && !r.skipped),
)

const cancelledItems = computed(() => {
  const s = summary.value
  if (!s || !s.cancelled) return []
  return (s.results || []).filter((r) => r.cancelled && !r.skipped)
})

const listItems = computed(() => [...failedItems.value, ...cancelledItems.value])

const retryTargets = computed(() =>
  (summary.value?.results || []).filter(
    (r) => (!!r.retryJob && ((!r.ok && !r.cancelled) || r.cancelled)) && !r.skipped,
  ),
)

const retryLabel = computed(() => batchRetryLabel(retryTargets.value.length, summary.value?.cancelled || 0))

function statusLabel(r: RecipeImportResultItem): string {
  return batchSummaryStatusLabel(r)
}

function onRetry(): void {
  const jobs = retryTargets.value
    .map((r) => r.retryJob)
    .filter((job): job is NonNullable<typeof job> => Boolean(job))
  if (!jobs.length) return
  void retryRecipeImportJobs(jobs, () => {
    void queryClient.invalidateQueries({ queryKey: ['recipes'] })
  })
}

async function copyReport(): Promise<void> {
  const s = summary.value
  if (!s) return
  const nonOk = (s.results || []).filter((r) => !r.ok)
  const text = buildBatchReportText({
    title: t('webui.recipes.importSummary.title', {}),
    total: s.total,
    succeeded: s.succeeded,
    failed: s.failed,
    skipped: s.skipped,
    cancelled: s.cancelled,
    items: nonOk.map((r) => ({
      label: r.label,
      error: r.error,
      cancelled: r.cancelled,
      sourceUrl: r.sourceUrl,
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
    :title="t('webui.recipes.importSummary.title', {})"
    test-id-prefix="import-summary"
    dialog-testid="import-summary-dialog"
    overlay-testid="import-summary-overlay"
    close-button-testid="import-summary-close"
    :show-footer-close="false"
    @close="importSummaryState.close()"
  >
    <template v-if="summary">
      <div class="flex flex-wrap items-center gap-3 text-xs font-medium">
        <span data-testid="import-summary-succeeded" class="font-semibold text-success">
          {{ t('webui.download.summary.succeededCount', { count: summary.succeeded }) }}
        </span>
        <span data-testid="import-summary-failed" class="font-semibold text-danger">
          {{ t('webui.download.summary.failedCount', { count: summary.failed }) }}
        </span>
        <span data-testid="import-summary-skipped" class="text-amber">
          {{ t('webui.download.summary.skippedCount', { count: summary.skipped ?? 0 }) }}
        </span>
        <span v-if="(summary.cancelled || 0) > 0" data-testid="import-summary-cancelled" class="text-ink-soft">
          {{ t('webui.download.summary.cancelledCount', { count: summary.cancelled }) }}
        </span>
        <span data-testid="import-summary-total" class="ml-auto text-muted">
          {{ t('webui.download.summary.totalCount', { count: summary.total }) }}
        </span>
      </div>

      <ul v-if="listItems.length" class="mt-4 space-y-2">
        <li
          v-for="r in listItems"
          :key="r.key + r.label"
          data-testid="import-summary-item"
          :data-status="r.cancelled ? 'cancelled' : r.ok ? 'completed' : 'error'"
          class="rounded-lg border border-danger/25 bg-danger/10 p-2.5"
          :class="r.cancelled ? 'opacity-75' : ''"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span class="min-w-0 flex-1 break-words text-xs font-semibold" :class="r.cancelled ? 'text-ink-soft' : 'text-ink'">{{ r.label }}</span>
            <div class="ml-auto flex flex-wrap items-center gap-2">
              <span class="shrink-0 rounded bg-surface px-1.5 py-0.5 lm-t-micro text-ink-soft">{{ statusLabel(r) }}</span>
              <a
                v-if="r.sourceUrl"
                :href="r.sourceUrl"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="import-summary-source-link"
                class="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
              >
                <span>{{ t('webui.download.summary.openSource', {}) }}</span>
                <ExternalLink :size="12" :stroke-width="2" aria-hidden="true" />
              </a>
            </div>
          </div>
          <p v-if="r.error" data-testid="import-summary-error" class="mb-0 mt-1.5 text-xs text-danger">{{ r.error }}</p>
        </li>
      </ul>
    </template>

    <template #actions>
      <button
        type="button"
        data-testid="import-summary-copy"
        class="mr-auto h-9 rounded-lg border border-line px-3.5 lm-t-label font-medium text-ink-soft hover:bg-hover hover:text-ink"
        @click="copyReport"
      >
        {{ t('modals.downloadBatchSummary.copyReport', {}) }}
      </button>
      <button
        v-if="retryTargets.length"
        type="button"
        data-testid="import-summary-retry"
        :disabled="!retryTargets.length"
        class="h-9 rounded-lg bg-accent px-3.5 lm-t-label font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
        @click="onRetry"
      >
        {{ retryLabel }}
      </button>
    </template>
  </BatchSummaryDialog>
</template>
