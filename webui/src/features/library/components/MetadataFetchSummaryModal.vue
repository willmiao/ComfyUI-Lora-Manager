<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { AlertTriangle, Copy, Download, X } from '@lucide/vue'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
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

const dialogRef = ref<HTMLElement | null>(null)
const closeBtnRef = ref<HTMLButtonElement | null>(null)
const toast = useToastStore()

const titleText = computed(() => {
  if (props.summary?.rateLimited) return t('webui.fetchAll.rateLimitedTitle', {}, 'Metadata fetch paused — rate limit')
  if (props.summary?.cancelled) return t('webui.fetchAll.cancelledTitle', {}, 'Metadata fetch cancelled')
  return t('webui.fetchAll.reportTitle', {}, 'Metadata fetch report')
})

const subtitleText = computed(() => {
  const s = props.summary
  if (!s) return ''
  const scanned = s.total || s.processed
  const base = t(
    'webui.fetchAll.reportSubtitle',
    { succeeded: s.succeeded, failed: s.failedCount, skipped: s.skippedCount, total: scanned },
    `${s.succeeded} updated, ${s.failedCount} failed, ${s.skippedCount} skipped — ${scanned} scanned`,
  )
  if (s.rateLimited) {
    return `${base} · ${t('webui.fetchAll.rateLimitedHint', {}, 'CivitAI rate limit reached. Remaining items were deferred — retry later.')}`
  }
  if (s.cancelled) {
    return `${base} · ${t('webui.fetchAll.cancelledHint', {}, 'The operation was stopped before all items finished.')}`
  }
  if (s.offlineSkipped > 0 || s.notProcessed > 0) {
    return `${base} · ${t('webui.fetchAll.offlineHint', { offline: s.offlineSkipped, remaining: s.notProcessed }, `${s.offlineSkipped} offline skipped, ${s.notProcessed} not processed`)}`
  }
  return base
})

const hasFailures = computed(() => Boolean(props.summary && (props.summary.failedCount > 0 || props.summary.failures.length > 0)))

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
  toast.success(t('webui.fetchAll.reportCopied', {}, 'Report copied to clipboard'))
}

function onDownloadCsv(): void {
  if (!props.summary) return
  downloadTextFile(
    `metadata-refresh-failures-${Date.now()}.csv`,
    buildMetadataFailureCsvText(props.summary),
    'text/csv;charset=utf-8;',
  )
  toast.success(t('webui.fetchAll.csvDownloadStarted', {}, 'CSV download started'))
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const buttons = Array.from(
    dialogRef.value?.querySelectorAll<HTMLButtonElement>('button:not([disabled]), [href]') ?? [],
  ).filter((el): el is HTMLButtonElement => el instanceof HTMLButtonElement && !el.disabled)
  if (!buttons.length) return
  event.preventDefault()
  const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const nextIndex =
    currentIndex < 0
      ? event.shiftKey
        ? buttons.length - 1
        : 0
      : (currentIndex + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length
  buttons[nextIndex]?.focus()
}

watch(
  () => props.open,
  (open) => {
    window.removeEventListener('keydown', onKeydown, true)
    if (open) {
      window.addEventListener('keydown', onKeydown, true)
      void nextTick(() => {
        if (props.open) closeBtnRef.value?.focus()
      })
    }
  },
  { immediate: true, flush: 'post' },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && summary"
      class="fixed inset-0 z-[118] grid place-items-center bg-black/55 p-4"
      data-testid="fetch-summary-overlay"
      @click.self="emit('close')"
    >
      <div
        ref="dialogRef"
        role="dialog"
        aria-modal="true"
        aria-label="Metadata refresh report"
        class="flex max-h-[86vh] w-[680px] max-w-full flex-col rounded-2xl border border-line-strong bg-surface p-5 text-ink shadow-[var(--lm-menu-shadow)]"
        data-testid="fetch-summary-modal"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex min-w-0 items-start gap-3">
            <span
              class="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border"
              :class="summary.failedCount > 0
                ? 'border-danger/35 bg-danger/10 text-danger'
                : 'border-line-strong bg-surface-2 text-subtle'"
              aria-hidden="true"
            >
              <AlertTriangle v-if="summary.failedCount > 0 || summary.rateLimited" :size="17" :stroke-width="1.8" />
              <Download v-else :size="17" :stroke-width="1.8" />
            </span>
            <div class="min-w-0">
              <h2 class="m-0 lm-t-h2 font-semibold tracking-[-0.01em] text-ink-strong">{{ titleText }}</h2>
              <p class="mt-1 lm-t-xs leading-relaxed text-muted" data-testid="fetch-summary-subtitle">{{ subtitleText }}</p>
            </div>
          </div>
          <button
            type="button"
            class="grid size-8 shrink-0 place-items-center rounded-lg text-subtle transition-colors hover:bg-hover hover:text-ink"
            data-testid="fetch-summary-x"
            :aria-label="t('common.actions.close', {}, 'Close')"
            @click="emit('close')"
          >
            <X :size="16" :stroke-width="1.9" aria-hidden="true" />
          </button>
        </div>

        <div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div class="rounded-xl border border-line bg-surface-2 px-3 py-2">
            <div class="text-[11px] font-medium uppercase tracking-[0.06em] text-subtle">{{ t('webui.fetchAll.statUpdated', {}, 'Updated') }}</div>
            <div class="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ink" data-testid="fetch-stat-updated">{{ summary.succeeded }}</div>
          </div>
          <div class="rounded-xl border border-line bg-surface-2 px-3 py-2">
            <div class="text-[11px] font-medium uppercase tracking-[0.06em] text-subtle">{{ t('modals.metadataFetchSummary.statFailed', {}, 'Failed') }}</div>
            <div
              class="mt-0.5 font-mono text-lg font-semibold tabular-nums"
              :class="summary.failedCount > 0 ? 'text-danger' : 'text-ink'"
              data-testid="fetch-stat-failed"
            >{{ summary.failedCount }}</div>
          </div>
          <div class="rounded-xl border border-line bg-surface-2 px-3 py-2">
            <div class="text-[11px] font-medium uppercase tracking-[0.06em] text-subtle">{{ t('modals.metadataFetchSummary.statSkipped', {}, 'Skipped') }}</div>
            <div class="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ink" data-testid="fetch-stat-skipped">{{ summary.skippedCount }}</div>
          </div>
          <div class="rounded-xl border border-line bg-surface-2 px-3 py-2">
            <div class="text-[11px] font-medium uppercase tracking-[0.06em] text-subtle">{{ t('webui.fetchAll.statTotalScanned', {}, 'Total scanned') }}</div>
            <div class="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ink" data-testid="fetch-stat-total">{{ summary.total || summary.processed }}</div>
          </div>
          <div class="rounded-xl border border-line bg-surface-2 px-3 py-2">
            <div class="text-[11px] font-medium uppercase tracking-[0.06em] text-subtle">{{ t('modals.metadataFetchSummary.statDuration', {}, 'Duration') }}</div>
            <div class="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ink" data-testid="fetch-stat-duration">{{ Math.round(summary.elapsedSeconds) }}s</div>
          </div>
        </div>

        <div class="mt-4 min-h-0 flex-1 overflow-y-auto">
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
              : t('webui.fetchAll.noFailures', {}, 'No failures recorded.') }}
          </div>
        </div>

        <div class="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button
            v-if="hasFailures"
            type="button"
            class="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
            data-testid="fetch-summary-copy"
            @click="onCopyReport"
          >
            <Copy :size="13" :stroke-width="1.8" aria-hidden="true" />
            {{ t('webui.fetchAll.copyReport', {}, 'Copy report') }}
          </button>
          <button
            v-if="hasFailures"
            type="button"
            class="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
            data-testid="fetch-summary-csv"
            @click="onDownloadCsv"
          >
            <Download :size="13" :stroke-width="1.8" aria-hidden="true" />
            {{ t('modals.metadataFetchSummary.downloadCsv', {}, 'Download CSV') }}
          </button>
          <button
            ref="closeBtnRef"
            type="button"
            class="h-9 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-colors hover:bg-accent-strong"
            data-testid="fetch-summary-close"
            @click="emit('close')"
          >
            {{ t('common.actions.close', {}, 'Close') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
