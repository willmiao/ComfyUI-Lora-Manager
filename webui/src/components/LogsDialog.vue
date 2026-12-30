<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowDownToLine,
  Check,
  Copy,
  Download,
  Eraser,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  X,
} from '@lucide/vue'
import { fetchRuntimeLogs, type RuntimeLogEntry, type RuntimeLogLevelFilter } from '@/api/logs'
import {
  buildLogDownloadFilename,
  downloadTextFile,
  formatLogTime,
  formatLogsForExport,
  levelBadgeClass,
} from '@/lib/logFormat'
import { t } from '@/i18n'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const POLL_INTERVAL_MS = 2000
const ERROR_RETRY_MS = 5000
const SEARCH_DEBOUNCE_MS = 250
const INITIAL_LIMIT = 1000
const EXPORT_LIMIT = 2000
const MAX_VISIBLE_ENTRIES = 2000

const LEVEL_OPTIONS: Array<{ value: RuntimeLogLevelFilter; labelKey: string; testId: string }> = [
  { value: 'DEBUG', labelKey: 'webui.logs.levelAll', testId: 'logs-level-all' },
  { value: 'INFO', labelKey: 'webui.logs.levelInfo', testId: 'logs-level-info' },
  { value: 'WARNING', labelKey: 'webui.logs.levelWarning', testId: 'logs-level-warning' },
  { value: 'ERROR', labelKey: 'webui.logs.levelError', testId: 'logs-level-error' },
]

const dialogEl = ref<HTMLElement | null>(null)
const closeBtnEl = ref<HTMLButtonElement | null>(null)
const listEl = ref<HTMLElement | null>(null)

const entries = ref<RuntimeLogEntry[]>([])
const minLevel = ref<RuntimeLogLevelFilter>('INFO')
const searchDraft = ref('')
const appliedQuery = ref('')
const live = ref(true)
const follow = ref(true)
const loading = ref(false)
const errorText = ref('')
const noticeText = ref('')
const copied = ref(false)
const exporting = ref(false)
const cursor = ref(0)
const totalBuffered = ref(0)
const capacity = ref(5000)
const lastUpdatedAt = ref<number | null>(null)

const levelOptions = computed(() =>
  LEVEL_OPTIONS.map((opt) => ({
    ...opt,
    label: t(opt.labelKey, {}),
  })),
)

// The server reports the size of its whole buffer, so an empty view with
// buffered entries is a filtered view (level/search/cleared), not an idle log.
const hasBufferedLogs = computed(() => totalBuffered.value > 0)
const emptyTitleText = computed(() =>
  hasBufferedLogs.value ? t('webui.logs.emptyTitle', {}) : t('webui.logs.noLogsTitle', {}),
)
const emptyBodyText = computed(() =>
  hasBufferedLogs.value ? t('webui.logs.emptyFilterBody', {}) : t('webui.logs.emptyBody', {}),
)

let requestSeq = 0
let activeController: AbortController | null = null
let pollTimer: ReturnType<typeof setTimeout> | null = null
let searchTimer: ReturnType<typeof setTimeout> | null = null
let noticeTimer: ReturnType<typeof setTimeout> | null = null
let copiedTimer: ReturnType<typeof setTimeout> | null = null
let previouslyFocused: HTMLElement | null = null
let programmaticScroll = false

function clearTimer(handle: ReturnType<typeof setTimeout> | null): null {
  if (handle !== null) clearTimeout(handle)
  return null
}

function showNotice(message: string, durationMs = 3500): void {
  noticeText.value = message
  noticeTimer = clearTimer(noticeTimer)
  noticeTimer = setTimeout(() => {
    noticeText.value = ''
  }, durationMs)
}

function scheduleNextPoll(delayMs: number): void {
  pollTimer = clearTimer(pollTimer)
  if (!props.open || !live.value) return
  pollTimer = setTimeout(() => {
    pollTimer = null
    void pollOnce()
  }, delayMs)
}

function scrollToBottom(): void {
  const el = listEl.value
  if (!el) return
  programmaticScroll = true
  el.scrollTop = el.scrollHeight
  void nextTick(() => {
    programmaticScroll = false
  })
}

function isAborted(error: unknown): boolean {
  return (error as { name?: string })?.name === 'AbortError'
}

async function loadInitial(): Promise<void> {
  pollTimer = clearTimer(pollTimer)
  activeController?.abort()
  const controller = new AbortController()
  activeController = controller
  const seq = ++requestSeq
  loading.value = true
  try {
    const data = await fetchRuntimeLogs(
      {
        since: 0,
        level: minLevel.value,
        q: appliedQuery.value || undefined,
        limit: INITIAL_LIMIT,
      },
      undefined,
      controller.signal,
    )
    if (seq !== requestSeq || !props.open) return
    entries.value = data.entries || []
    cursor.value = data.next_since
    totalBuffered.value = data.total_buffered
    capacity.value = data.capacity
    errorText.value = ''
    lastUpdatedAt.value = Date.now()
    await nextTick()
    if (follow.value) scrollToBottom()
  } catch (error) {
    if (isAborted(error) || seq !== requestSeq) return
    errorText.value = (error as Error)?.message || String(error)
  } finally {
    if (seq === requestSeq) {
      loading.value = false
      scheduleNextPoll(errorText.value ? ERROR_RETRY_MS : POLL_INTERVAL_MS)
    }
  }
}

async function pollOnce(): Promise<void> {
  if (!props.open || !live.value) return
  const controller = new AbortController()
  activeController = controller
  const seq = requestSeq
  loading.value = true
  try {
    const data = await fetchRuntimeLogs(
      {
        since: cursor.value,
        level: minLevel.value,
        q: appliedQuery.value || undefined,
        limit: EXPORT_LIMIT,
      },
      undefined,
      controller.signal,
    )
    if (seq !== requestSeq || !props.open) return
    if (data.reset) {
      entries.value = data.entries || []
    } else if (data.entries?.length) {
      const lastExistingId = entries.value.length
        ? entries.value[entries.value.length - 1].id
        : 0
      const incoming = data.entries.filter((entry) => entry.id > lastExistingId)
      const merged = [...entries.value, ...incoming]
      entries.value =
        merged.length > MAX_VISIBLE_ENTRIES
          ? merged.slice(merged.length - MAX_VISIBLE_ENTRIES)
          : merged
    }
    cursor.value = data.next_since
    totalBuffered.value = data.total_buffered
    capacity.value = data.capacity
    errorText.value = ''
    lastUpdatedAt.value = Date.now()
    if (follow.value && data.entries?.length) {
      await nextTick()
      scrollToBottom()
    }
  } catch (error) {
    if (isAborted(error) || seq !== requestSeq) return
    errorText.value = (error as Error)?.message || String(error)
  } finally {
    if (seq === requestSeq) {
      loading.value = false
      scheduleNextPoll(errorText.value ? ERROR_RETRY_MS : POLL_INTERVAL_MS)
    }
  }
}

function selectLevel(level: RuntimeLogLevelFilter): void {
  if (minLevel.value === level) return
  minLevel.value = level
  void loadInitial()
}

function toggleLive(): void {
  live.value = !live.value
  if (live.value) {
    void pollOnce()
  } else {
    pollTimer = clearTimer(pollTimer)
  }
}

function toggleFollow(): void {
  follow.value = !follow.value
  if (follow.value) scrollToBottom()
}

function onListScroll(): void {
  if (programmaticScroll || !listEl.value) return
  const el = listEl.value
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 32
  follow.value = nearBottom
}

function clearView(): void {
  entries.value = []
  showNotice(t('webui.logs.clearViewHint', {}))
}

async function onCopy(): Promise<void> {
  if (!entries.value.length) return
  try {
    if (!navigator.clipboard) throw new Error('unavailable')
    await navigator.clipboard.writeText(formatLogsForExport(entries.value))
    copied.value = true
    copiedTimer = clearTimer(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch {
    showNotice(t('webui.logs.copyFailed', {}))
  }
}

async function onExport(): Promise<void> {
  if (exporting.value) return
  exporting.value = true
  try {
    const data = await fetchRuntimeLogs({
      since: 0,
      level: minLevel.value,
      q: appliedQuery.value || undefined,
      limit: EXPORT_LIMIT,
    })
    const text = formatLogsForExport(data.entries || [])
    if (!text) {
      showNotice(t('webui.logs.exportEmpty', {}))
      return
    }
    downloadTextFile(text, buildLogDownloadFilename())
  } catch (error) {
    showNotice(t('webui.logs.exportFailed', { message: (error as Error)?.message || String(error) }))
  } finally {
    exporting.value = false
  }
}

function close(): void {
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation?.()
    close()
    return
  }
  if (event.key === 'Tab' && dialogEl.value) {
    const focusables = Array.from(
      dialogEl.value.querySelectorAll<HTMLElement>(
        'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => !el.hasAttribute('disabled'))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement as HTMLElement | null
    if (event.shiftKey && (active === first || !dialogEl.value.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (active === last || !dialogEl.value.contains(active))) {
      event.preventDefault()
      first.focus()
    }
  }
}

watch(
  searchDraft,
  (value) => {
    searchTimer = clearTimer(searchTimer)
    if (!props.open) return
    searchTimer = setTimeout(() => {
      appliedQuery.value = value.trim()
      void loadInitial()
    }, SEARCH_DEBOUNCE_MS)
  },
)

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      previouslyFocused = (document.activeElement as HTMLElement | null) ?? null
      live.value = true
      follow.value = true
      errorText.value = ''
      noticeText.value = ''
      window.addEventListener('keydown', onKeydown, true)
      void nextTick(() => closeBtnEl.value?.focus())
      void loadInitial()
    } else if (wasOpen) {
      window.removeEventListener('keydown', onKeydown, true)
      pollTimer = clearTimer(pollTimer)
      searchTimer = clearTimer(searchTimer)
      noticeTimer = clearTimer(noticeTimer)
      copiedTimer = clearTimer(copiedTimer)
      activeController?.abort()
      requestSeq++
      if (previouslyFocused?.isConnected) {
        const target = previouslyFocused
        void nextTick(() => target.focus())
      }
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  pollTimer = clearTimer(pollTimer)
  searchTimer = clearTimer(searchTimer)
  noticeTimer = clearTimer(noticeTimer)
  copiedTimer = clearTimer(copiedTimer)
  activeController?.abort()
  requestSeq++
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[260] grid place-items-center bg-[var(--lm-overlay)] p-4"
      data-testid="logs-backdrop"
      @pointerdown.self="close"
    >
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('webui.logs.title', {})"
        data-testid="logs-dialog"
        class="flex h-[min(740px,calc(100vh-40px))] w-[min(1080px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-menu-bg)] shadow-[var(--lm-menu-shadow)]"
        @keydown.stop
      >
        <div class="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--lm-menu-sep)] px-5 py-3.5">
          <div class="min-w-0">
            <div class="flex items-center gap-2.5">
              <ScrollText :size="16" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
              <h3 class="lm-t-dialog font-semibold text-ink-strong">{{ t('webui.logs.title', {}) }}</h3>
              <span
                class="lm-t-badge inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2 py-0.5 font-medium"
                :class="live ? 'text-success' : 'text-muted'"
                data-testid="logs-live-badge"
              >
                <span class="size-1.5 rounded-full bg-current" />
                {{ live ? t('webui.logs.live', {}) : t('webui.logs.paused', {}) }}
              </span>
            </div>
            <p class="lm-t-label mt-1 text-muted">{{ t('webui.logs.subtitle', {}) }}</p>
          </div>
          <button
            ref="closeBtnEl"
            type="button"
            class="grid size-8 flex-none place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="logs-close"
            @click="close"
          >
            <X :size="16" :stroke-width="1.8" />
          </button>
        </div>

        <div class="shrink-0 space-y-2.5 px-5 pt-3.5">
          <div class="flex flex-wrap items-center gap-2.5">
            <div
              class="inline-flex items-center rounded-lg border border-line bg-surface p-0.5"
              role="group"
              :aria-label="t('webui.logs.levelFilterLabel', {})"
            >
              <button
                v-for="opt in levelOptions"
                :key="opt.value"
                type="button"
                class="lm-t-label rounded-md px-2.5 py-1 font-medium transition-colors"
                :class="minLevel === opt.value ? 'bg-accent-soft text-nav-active' : 'text-muted hover:text-ink'"
                :aria-pressed="minLevel === opt.value"
                :data-testid="opt.testId"
                @click="selectLevel(opt.value)"
              >
                {{ opt.label }}
              </button>
            </div>

            <div class="relative min-w-[200px] flex-1">
              <input
                v-model="searchDraft"
                type="text"
                autocomplete="off"
                spellcheck="false"
                class="lm-t-label h-9 w-full rounded-lg border border-line bg-surface pr-8 pl-3 text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                :placeholder="t('webui.logs.searchPlaceholder', {})"
                :aria-label="t('webui.logs.searchLabel', {})"
                data-testid="logs-search"
              />
              <button
                v-if="searchDraft"
                type="button"
                class="absolute top-1/2 right-2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted hover:text-ink"
                :aria-label="t('common.actions.clear', {})"
                data-testid="logs-search-clear"
                @click="searchDraft = ''"
              >
                <X :size="12" :stroke-width="2" />
              </button>
            </div>

            <button
              type="button"
              class="lm-t-label inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 font-medium transition-colors"
              :class="live ? 'text-ink hover:bg-hover' : 'text-accent hover:bg-hover'"
              :title="live ? t('webui.logs.pausePolling', {}) : t('webui.logs.resumePolling', {})"
              data-testid="logs-live-toggle"
              @click="toggleLive"
            >
              <Pause v-if="live" :size="14" :stroke-width="1.8" aria-hidden="true" />
              <Play v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
              <span>{{ live ? t('webui.logs.pausePolling', {}) : t('webui.logs.resumePolling', {}) }}</span>
            </button>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                class="lm-t-micro inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium transition-colors"
                :class="follow ? 'border-accent/40 bg-accent-soft text-accent' : 'border-line bg-surface text-muted hover:text-ink'"
                :title="t('webui.logs.followHint', {})"
                :aria-pressed="follow"
                data-testid="logs-follow-toggle"
                @click="toggleFollow"
              >
                <ArrowDownToLine :size="12" :stroke-width="2" aria-hidden="true" />
                {{ t('webui.logs.follow', {}) }}
              </button>
              <button
                type="button"
                class="lm-t-micro inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 font-medium text-muted hover:text-ink"
                data-testid="logs-refresh"
                @click="loadInitial"
              >
                <RefreshCw :size="12" :stroke-width="2" :class="loading ? 'animate-spin' : ''" aria-hidden="true" />
                {{ t('webui.logs.refresh', {}) }}
              </button>
              <button
                type="button"
                class="lm-t-micro inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 font-medium text-muted hover:text-ink disabled:opacity-50"
                :title="t('webui.logs.clearViewHint', {})"
                :disabled="!entries.length"
                data-testid="logs-clear-view"
                @click="clearView"
              >
                <Eraser :size="12" :stroke-width="2" aria-hidden="true" />
                {{ t('webui.logs.clearView', {}) }}
              </button>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                class="lm-t-micro inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 font-medium text-muted hover:text-ink disabled:opacity-50"
                :disabled="!entries.length"
                data-testid="logs-copy"
                @click="onCopy"
              >
                <Check v-if="copied" :size="12" :stroke-width="2" class="text-success" aria-hidden="true" />
                <Copy v-else :size="12" :stroke-width="2" aria-hidden="true" />
                {{ copied ? t('webui.logs.copied', {}) : t('webui.logs.copy', {}) }}
              </button>
              <button
                type="button"
                class="lm-t-micro inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 font-medium text-muted hover:text-ink disabled:opacity-50"
                :disabled="exporting"
                data-testid="logs-export"
                @click="onExport"
              >
                <Download :size="12" :stroke-width="2" aria-hidden="true" />
                {{ exporting ? t('webui.logs.exporting', {}) : t('webui.logs.exportLog', {}) }}
              </button>
            </div>
          </div>
        </div>

        <div class="flex min-h-0 flex-1 flex-col px-5 pt-3 pb-3">
          <div
            v-if="errorText"
            role="alert"
            class="lm-t-label mb-2 flex items-center justify-between gap-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-danger"
            data-testid="logs-error"
          >
            <span class="min-w-0 break-words">{{ t('webui.logs.loadError', {}) }}: {{ errorText }}</span>
            <button
              type="button"
              class="lm-t-micro shrink-0 rounded border border-danger/40 px-2 py-0.5 font-medium hover:bg-danger/15"
              data-testid="logs-retry"
              @click="loadInitial"
            >
              {{ t('webui.logs.retry', {}) }}
            </button>
          </div>

          <div class="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-line bg-surface">
            <div
              ref="listEl"
              class="h-full overflow-y-auto p-1.5 font-mono"
              data-testid="logs-list"
              @scroll="onListScroll"
            >
              <div
                v-for="entry in entries"
                :key="entry.id"
                class="flex items-baseline gap-2.5 rounded-md px-2 py-1 hover:bg-hover"
                :data-level="entry.level"
                data-testid="logs-row"
              >
                <span class="lm-t-micro shrink-0 tabular-nums text-muted">{{ formatLogTime(entry.ts) }}</span>
                <span class="lm-t-micro w-14 shrink-0 font-semibold" :class="levelBadgeClass(entry.level)">{{ entry.level }}</span>
                <span
                  class="lm-t-micro hidden w-48 shrink-0 truncate text-muted sm:inline"
                  :title="entry.logger"
                >
                  {{ entry.source }}
                </span>
                <span class="lm-t-label min-w-0 flex-1 whitespace-pre-wrap break-words text-ink">{{ entry.message }}</span>
              </div>

              <div
                v-if="!entries.length"
                class="flex h-full min-h-[200px] flex-col items-center justify-center px-6 text-center"
                data-testid="logs-empty"
              >
                <template v-if="!loading || errorText">
                  <p class="lm-t-base font-semibold text-ink">{{ emptyTitleText }}</p>
                  <p class="lm-t-label mt-1.5 max-w-lg text-muted">{{ emptyBodyText }}</p>
                </template>
              </div>
            </div>
          </div>
        </div>

        <div class="lm-t-micro flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--lm-menu-sep)] px-5 py-2.5 text-muted">
          <div class="tabular-nums" data-testid="logs-stats">
            <span>{{ t('webui.logs.showingCount', { shown: entries.length }) }}</span>
            <span> · </span>
            <span>{{ t('webui.logs.bufferedCount', { total: totalBuffered, capacity }) }}</span>
          </div>
          <div class="min-w-0 truncate" aria-live="polite" data-testid="logs-notice">{{ noticeText }}</div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
