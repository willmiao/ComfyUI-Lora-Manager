<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { X } from '@lucide/vue'
import { batchSummaryState, type BatchDownloadResultItem, type DownloadJobSpec } from '@/features/download/downloadUiState'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { t } from '@/i18n'

const failedItems = computed(() =>
  (batchSummaryState.summary?.results || []).filter((r) => !r.ok && !r.cancelled),
)

function statusLabel(r: BatchDownloadResultItem): string {
  if (r.cancelled) return t('webui.download.summary.statusCancelled', {}, 'Cancelled')
  if (r.ok) return t('webui.download.summary.statusDone', {}, 'Done')
  return t('webui.download.summary.statusFailed', {}, 'Failed')
}

function retryFailed(): void {
  const retry = failedItems.value.map((r) => r.retryJob)
  void runBatchDownloadJobs(retry)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && batchSummaryState.open && batchSummaryState.summary) {
    event.stopPropagation()
    batchSummaryState.close()
  }
  if (event.key === 'Tab' && batchSummaryState.open) {
    const root = document.querySelector<HTMLElement>('[data-testid="download-batch-summary"]')
    const focusables = root ? Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]')) : []
    if (!focusables.length) return
    event.preventDefault()
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement
    if (event.shiftKey && (active === first || !root!.contains(active))) last.focus()
    else if (!event.shiftKey && (active === last || !root!.contains(active))) first.focus()
    else focusables[(focusables.indexOf(active as HTMLElement) + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length]?.focus()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
function eaLinkHref(r: { retryJob: DownloadJobSpec }): string {
  if (r.retryJob.earlyAccessUrl) return r.retryJob.earlyAccessUrl
  const mid = r.retryJob.body?.model_id
  const vid = r.retryJob.body?.model_version_id
  if (mid) return `https://civitai.com/models/${mid}${vid ? `?modelVersionId=${vid}` : ''}`
  return 'https://civitai.com'
}

</script>

<template>
  <Teleport to="body">
    <div
      v-if="batchSummaryState.open && batchSummaryState.summary"
      class="fixed inset-0 z-[115] grid place-items-center bg-black/55 p-4 backdrop-blur-[2px]"
      data-testid="dl-summary-overlay"
      @pointerdown.self="batchSummaryState.close()"
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="download-batch-summary"
        class="flex max-h-[85vh] w-[560px] max-w-full flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <div class="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 class="text-base font-semibold text-ink-strong">
            {{ t('webui.download.summary.title', {}, 'Download summary') }}
          </h2>
          <button
            type="button"
            class="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink"
            :aria-label="t('webui.download.summary.close', {}, 'Close')"
            data-testid="dl-summary-close"
            @click="batchSummaryState.close()"
          >
            <X :size="18" />
          </button>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div class="flex flex-wrap items-center gap-3 text-xs font-medium">
            <span data-testid="dl-summary-succeeded" class="text-accent">
              {{ t('webui.download.summary.succeededCount', { count: batchSummaryState.summary.succeeded }, '{count} succeeded') }}
            </span>
            <span data-testid="dl-summary-failed" class="text-danger">
              {{ t('webui.download.summary.failedCount', { count: batchSummaryState.summary.failed }, '{count} failed') }}
            </span>
            <span data-testid="dl-summary-cancelled" class="text-ink-soft">
              {{ t('webui.download.summary.cancelledCount', { count: batchSummaryState.summary.cancelled }, '{count} cancelled') }}
            </span>
          </div>

          <ul class="mt-4 space-y-2">
            <li
              v-for="r in batchSummaryState.summary.results"
              :key="r.key + r.label"
              data-testid="dl-summary-item"
              class="rounded-xl border border-line p-3"
            >
              <div class="flex items-start justify-between gap-2">
                <span class="text-sm font-medium text-ink-strong">{{ r.label }}</span>
                <span class="shrink-0 rounded bg-hover px-1.5 py-0.5 text-[11px] text-ink-soft">{{ statusLabel(r) }}</span>
              </div>
              <p v-if="r.error" data-testid="dl-summary-error" class="mt-1.5 text-xs text-danger">{{ r.error }}</p>
              <a
                v-if="r.earlyAccess"
                :href="eaLinkHref(r)"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="dl-summary-ea-link"
                class="mt-2 inline-block text-xs font-medium text-accent hover:underline"
              >
                {{ t('webui.download.summary.buyOrUnlock', {}, 'Buy or unlock on CivitAI') }}
              </a>
            </li>
          </ul>
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <button
            type="button"
            data-testid="dl-summary-close-bottom"
            class="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink-soft hover:bg-hover hover:text-ink"
            @click="batchSummaryState.close()"
          >
            {{ t('webui.download.summary.close', {}, 'Close') }}
          </button>
          <button
            type="button"
            data-testid="dl-summary-retry-failed"
            :disabled="!failedItems.length || batchSummaryState.running"
            class="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
            @click="retryFailed"
          >
            {{ t('webui.download.summary.retryFailed', { count: failedItems.length }, 'Retry failed ({count})') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
