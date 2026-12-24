<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { X } from '@lucide/vue'
import { batchSummaryState, type BatchDownloadResultItem } from '@/features/download/downloadUiState'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { useToastStore } from '@/stores/toasts'
import { t } from '@/i18n'

const toast = useToastStore()

const failedItems = computed(() =>
  (batchSummaryState.summary?.results || []).filter((r) => !r.ok && !r.cancelled && !r.skipped),
)

const cancelledItems = computed(() => {
  const s = batchSummaryState.summary
  if (!s || !s.cancelled) return []
  return (s.results || []).filter((r) => r.cancelled && !r.skipped)
})

const listItems = computed(() => [...failedItems.value, ...cancelledItems.value])

const retryTargets = computed(() =>
  (batchSummaryState.summary?.results || []).filter((r) => ((!r.ok && !r.cancelled) || r.cancelled) && !r.skipped),
)

const retryLabel = computed(() => {
  const count = retryTargets.value.length
  if ((batchSummaryState.summary?.cancelled || 0) > 0) {
    return t('webui.download.summary.retryUnfinished', { count }, 'Retry unfinished ({count})')
  }
  return t('modals.downloadBatchSummary.retryFailed', { count }, 'Retry Failed ({count})')
})

function statusLabel(r: BatchDownloadResultItem): string {
  if (r.skipped) return t('recipes.batchImport.skipped', {}, 'Skipped')
  if (r.cancelled) return t('webui.download.summary.statusCancelled', {}, 'Cancelled')
  if (r.ok) return t('webui.download.summary.statusDone', {}, 'Done')
  return t('modals.downloadBatchSummary.statFailed', {}, 'Failed')
}

function retryFailed(): void {
  if (batchSummaryState.running) return
  const retry = retryTargets.value.map((r) => r.retryJob)
  if (!retry.length) return
  batchSummaryState.close()
  void runBatchDownloadJobs(retry)
}

function isApiDownloadUrl(url: string): boolean {
  return /^https?:\/\/[^/]+\/api\/download\//i.test(url) || url.startsWith('/api/download/')
}

function eaLinkHref(r: BatchDownloadResultItem): string {
  // Early access links must open a CivitAI page to buy/unlock, never a direct
  // or backend /api/download/... endpoint.
  const earlyAccessUrl = r.retryJob.earlyAccessUrl?.trim()
  if (earlyAccessUrl && !isApiDownloadUrl(earlyAccessUrl)) return earlyAccessUrl

  for (const candidate of [r.sourceUrl, r.retryJob.sourceUrl]) {
    const trimmed = candidate?.trim()
    if (trimmed && !isApiDownloadUrl(trimmed)) return trimmed
  }

  const mid = r.retryJob.body?.model_id
  const vid = r.retryJob.body?.model_version_id
  if (mid) return `https://civitai.com/models/${mid}${vid ? `?modelVersionId=${vid}` : ''}`
  return 'https://civitai.com'
}

function buildReport(): string {
  const s = batchSummaryState.summary
  if (!s) return ''
  const lines = [
    'Download Batch Report',
    `Date: ${new Date().toLocaleString()}`,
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
    const url = r.sourceUrl || r.retryJob.sourceUrl
    if (url) lines.push(`URL: ${url}`)
  })
  return lines.join('\n')
}

async function copyReport(): Promise<void> {
  const text = buildReport()
  if (!text) return
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const copied = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
      document.body.removeChild(ta)
      if (!copied) throw new Error('copy failed')
    }
    toast.success(t('uiHelpers.clipboard.copied', {}, 'Copied to clipboard'))
  } catch {
    toast.error(t('uiHelpers.clipboard.copyFailed', {}, 'Copy failed'))
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented) return
  if (event.key === 'Escape' && batchSummaryState.open && batchSummaryState.summary) {
    event.preventDefault()
    event.stopImmediatePropagation()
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
</script>

<template>
  <Teleport to="body">
    <div
      v-if="batchSummaryState.open && batchSummaryState.summary"
      class="fixed inset-0 z-[115] grid place-items-center p-4 backdrop-blur-[2px]"
      style="background: var(--lm-overlay)"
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
          <h2 class="lm-t-h2 font-semibold text-ink-strong">
            {{ t('webui.download.summary.title', {}, 'Download summary') }}
          </h2>
          <button
            type="button"
            class="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {}, 'Close')"
            data-testid="dl-summary-close"
            @click="batchSummaryState.close()"
          >
            <X :size="18" />
          </button>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div class="flex flex-wrap items-center gap-3 text-xs font-medium">
            <span data-testid="dl-summary-succeeded" class="font-semibold text-success">
              {{ t('webui.download.summary.succeededCount', { count: batchSummaryState.summary.succeeded }, '{count} succeeded') }}
            </span>
            <span data-testid="dl-summary-failed" class="font-semibold text-danger">
              {{ t('webui.download.summary.failedCount', { count: batchSummaryState.summary.failed }, '{count} failed') }}
            </span>
            <span data-testid="dl-summary-skipped" class="text-amber">
              {{ t('webui.download.summary.skippedCount', { count: batchSummaryState.summary.skipped ?? 0 }, '{count} skipped') }}
            </span>
            <span v-if="(batchSummaryState.summary.cancelled || 0) > 0" data-testid="dl-summary-cancelled" class="text-ink-soft">
              {{ t('webui.download.summary.cancelledCount', { count: batchSummaryState.summary.cancelled }, '{count} cancelled') }}
            </span>
            <span data-testid="dl-summary-total" class="ml-auto text-muted">
              {{ t('webui.download.summary.totalCount', { count: batchSummaryState.summary.total }, '{count} total') }}
            </span>
          </div>

          <ul class="mt-4 space-y-2">
            <li
              v-for="r in listItems"
              :key="r.key + r.label"
              data-testid="dl-summary-item"
              :data-status="r.cancelled ? 'cancelled' : r.skipped ? 'skipped' : r.ok ? 'completed' : 'error'"
              :class="[
                'rounded-lg border border-danger/25 bg-danger/10 p-2.5',
                r.cancelled ? 'opacity-70' : '',
              ]"
            >
              <div data-testid="batch-summary-failure-row">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="min-w-0 flex-1 break-words text-xs font-semibold" :class="r.cancelled ? 'text-ink-soft' : 'text-ink'">{{ r.label }}</span>
                  <div class="ml-auto flex flex-wrap items-center gap-2">
                    <span class="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-soft">{{ statusLabel(r) }}</span>
                    <a
                      v-if="r.earlyAccess"
                      :href="eaLinkHref(r)"
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="dl-summary-ea-link"
                      class="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <span>{{ t('webui.download.summary.buyOrUnlock', {}, 'Buy or unlock on CivitAI') }}</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                    <a
                      v-else-if="r.sourceUrl || r.retryJob.sourceUrl || r.retryJob.earlyAccessUrl"
                      :href="eaLinkHref(r)"
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="batch-summary-source-link"
                      class="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <span>{{ r.earlyAccess ? t('webui.download.summary.buyOrUnlock', {}, 'Buy or unlock on CivitAI') : t('webui.download.summary.openSource', {}, 'Open source') }}</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  </div>
                </div>
                <p v-if="r.error" data-testid="dl-summary-error" class="mt-1.5 text-xs text-danger">
                  <template v-if="!r.cancelled">{{ t('modals.downloadBatchSummary.statFailed', {}, 'Failed') }}: </template>{{ r.error }}
                </p>
              </div>
            </li>
          </ul>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
          <button
            type="button"
            data-testid="batch-summary-copy"
            class="mr-auto rounded-lg border border-line h-9 px-3.5 lm-t-sm font-medium text-ink-soft hover:bg-hover hover:text-ink"
            @click="void copyReport()"
          >
            {{ t('modals.downloadBatchSummary.copyReport', {}, 'Copy Report') }}
          </button>
          <button
            type="button"
            data-testid="dl-summary-close-bottom"
            class="rounded-lg border border-line h-9 px-3.5 lm-t-sm font-medium text-ink-soft hover:bg-hover hover:text-ink"
            @click="batchSummaryState.close()"
          >
            {{ t('common.actions.close', {}, 'Close') }}
          </button>
          <button
            type="button"
            data-testid="dl-summary-retry-failed"
            :disabled="!retryTargets.length || batchSummaryState.running"
            class="rounded-lg bg-accent h-9 px-3.5 lm-t-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
            @click="retryFailed"
          >
            {{ retryLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
