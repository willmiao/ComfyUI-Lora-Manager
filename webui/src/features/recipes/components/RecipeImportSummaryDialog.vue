<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { ExternalLink, X } from '@lucide/vue'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useQueryClient } from '@tanstack/vue-query'
import { importSummaryState } from '../recipeImportState'
import { retryRecipeImportJobs } from '../recipeImportController'
import type { RecipeImportResultItem } from '../recipeTypes'

const toast = useToastStore()
const queryClient = useQueryClient()

const failedItems = computed(() =>
  (importSummaryState.summary?.results || []).filter((r) => !r.ok && !r.cancelled && !r.skipped),
)

const cancelledItems = computed(() => {
  const s = importSummaryState.summary
  if (!s || !s.cancelled) return []
  return (s.results || []).filter((r) => r.cancelled && !r.skipped)
})

const listItems = computed(() => [...failedItems.value, ...cancelledItems.value])

const retryTargets = computed(() =>
  (importSummaryState.summary?.results || []).filter(
    (r) => (!!r.retryJob && ((!r.ok && !r.cancelled) || r.cancelled)) && !r.skipped,
  ),
)

const retryLabel = computed(() => {
  const count = retryTargets.value.length
  if ((importSummaryState.summary?.cancelled || 0) > 0) {
    return t('webui.download.summary.retryUnfinished', { count })
  }
  return t('modals.downloadBatchSummary.retryFailed', { count })
})

function statusLabel(r: RecipeImportResultItem): string {
  if (r.skipped) return t('recipes.batchImport.skipped', {})
  if (r.cancelled) return t('webui.tasks.statusCancelled', {})
  if (r.ok) return t('webui.download.summary.statusDone', {})
  return t('modals.downloadBatchSummary.statFailed', {})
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

function buildReport(): string {
  const s = importSummaryState.summary
  if (!s) return ''
  const lines = [
    t('webui.recipes.importSummary.title', {}),
    `Total: ${s.total}`,
    `Succeeded: ${s.succeeded}`,
    `Failed: ${s.failed}`,
    `Skipped: ${s.skipped || 0}`,
    `Cancelled: ${s.cancelled}`,
  ]
  const nonOk = (s.results || []).filter((r) => !r.ok)
  nonOk.forEach((r, idx) => {
    const reason = r.error || (r.cancelled ? 'Cancelled' : 'Failed')
    lines.push(`${idx + 1}. ${r.label} — ${reason}`)
    if (r.sourceUrl) lines.push(`URL: ${r.sourceUrl}`)
  })
  return lines.join('\n')
}

async function copyReport(): Promise<void> {
  const text = buildReport()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    toast.success(t('uiHelpers.clipboard.copied', {}))
  } catch {
    toast.error(t('uiHelpers.clipboard.copyFailed', {}))
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && importSummaryState.open) {
    event.preventDefault()
    event.stopPropagation()
    importSummaryState.close()
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="importSummaryState.open && importSummaryState.summary"
      class="fixed inset-0 z-[136] grid place-items-center p-4 backdrop-blur-[2px]"
      style="background: var(--lm-overlay)"
      data-testid="import-summary-overlay"
      @pointerdown.self="importSummaryState.close()"
    >
      <div
        role="dialog"
        aria-modal="true"
        :aria-label="t('webui.recipes.importSummary.title', {})"
        data-testid="import-summary-dialog"
        class="flex max-h-[85vh] w-[min(560px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <div class="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 class="m-0 lm-t-h2 font-semibold text-ink-strong">{{ t('webui.recipes.importSummary.title', {}) }}</h2>
          <button
            type="button"
            class="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="import-summary-close"
            @click="importSummaryState.close()"
          >
            <X :size="18" aria-hidden="true" />
          </button>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div class="flex flex-wrap items-center gap-3 text-xs font-medium">
            <span data-testid="import-summary-succeeded" class="font-semibold text-success">
              {{ t('webui.download.summary.succeededCount', { count: importSummaryState.summary.succeeded }) }}
            </span>
            <span data-testid="import-summary-failed" class="font-semibold text-danger">
              {{ t('webui.download.summary.failedCount', { count: importSummaryState.summary.failed }) }}
            </span>
            <span data-testid="import-summary-skipped" class="text-amber">
              {{ t('webui.download.summary.skippedCount', { count: importSummaryState.summary.skipped ?? 0 }) }}
            </span>
            <span v-if="(importSummaryState.summary.cancelled || 0) > 0" data-testid="import-summary-cancelled" class="text-ink-soft">
              {{ t('webui.download.summary.cancelledCount', { count: importSummaryState.summary.cancelled }) }}
            </span>
            <span data-testid="import-summary-total" class="ml-auto text-muted">
              {{ t('webui.download.summary.totalCount', { count: importSummaryState.summary.total }) }}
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
                  <span class="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-soft">{{ statusLabel(r) }}</span>
                  <a
                    v-if="r.sourceUrl"
                    :href="r.sourceUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="import-summary-source-link"
                    class="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                  >
                    <span>{{ t('webui.download.summary.openSource', {}) }}</span>
                    <ExternalLink :size="11" aria-hidden="true" />
                  </a>
                </div>
              </div>
              <p v-if="r.error" data-testid="import-summary-error" class="mb-0 mt-1.5 text-xs text-danger">{{ r.error }}</p>
            </li>
          </ul>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
          <button
            type="button"
            data-testid="import-summary-copy"
            class="mr-auto h-9 rounded-lg border border-line px-3.5 lm-t-sm font-medium text-ink-soft hover:bg-hover hover:text-ink"
            @click="copyReport"
          >
            {{ t('modals.downloadBatchSummary.copyReport', {}) }}
          </button>
          <button
            v-if="retryTargets.length"
            type="button"
            data-testid="import-summary-retry"
            :disabled="!retryTargets.length"
            class="h-9 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
            @click="onRetry"
          >
            {{ retryLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
