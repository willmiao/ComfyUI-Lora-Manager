<script lang="ts">
import { t } from '@/i18n'

export function formatRelativeTime(ts: number, nowMs = Date.now()): string {
  if (!Number.isFinite(ts)) return ''
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ''
  const diffMs = nowMs - ts
  if (diffMs < 60_000) return t('webui.tasks.justNow', {})
  if (diffMs < 3_600_000) {
    const minutes = Math.max(1, Math.floor(diffMs / 60_000))
    return t('webui.tasks.minutesAgo', { count: minutes })
  }
  if (diffMs < 86_400_000) {
    const hours = Math.floor(diffMs / 3_600_000)
    return t('webui.tasks.hoursAgo', { count: hours })
  }
  if (diffMs < 7 * 86_400_000) {
    const days = Math.floor(diffMs / 86_400_000)
    return t('webui.tasks.daysAgo', { count: days })
  }
  return date.toLocaleDateString()
}
</script>

<script setup lang="ts">
import { batchSummaryState, downloadWizardState } from '@/features/download/downloadUiState'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { X } from '@lucide/vue'
import { useTaskStore, type TaskEntry, type TaskStatus } from '@/stores/tasks'
import { profileForRoutePath } from '@/features/library/modelLibraryProfile'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const taskStore = useTaskStore()
const activeTab = ref<'active' | 'history'>('active')

const activeTasks = computed(() =>
  taskStore.items.filter((task) => task.status === 'running' || task.status === 'paused'),
)

const hasCompletedHistory = computed(() =>
  taskStore.history.some((entry) => entry.status === 'completed'),
)

function hasCounters(task: TaskEntry): boolean {
  const counters = task.counters
  return Boolean(
    counters &&
      (counters.ok !== undefined || counters.fail !== undefined || counters.skip !== undefined),
  )
}

function closeAndRestoreFocus(): void {
  emit('close')
  document.querySelector<HTMLElement>('[data-testid="header-task-center-trigger"]')?.focus()
}

function onTabKeydown(event: KeyboardEvent): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const next = event.key === 'Home'
    ? 'active'
    : event.key === 'End'
      ? 'history'
      : activeTab.value === 'active'
        ? 'history'
        : 'active'
  activeTab.value = next
  const id = next === 'active' ? 'task-center-tab-active' : 'task-center-tab-history'
  void nextTick(() => document.getElementById(id)?.focus())
}

function isRetryDisabled(entry: TaskEntry): boolean {
  if (batchSummaryState.running) return true
  return taskStore.items.some(
    (task) => task.id !== entry.id && task.kind === entry.kind && (task.status === 'running' || task.status === 'paused'),
  )
}

function hasProgress(task: TaskEntry): boolean {
  return task.progress !== null && task.progress !== undefined
}

function progressWidth(task: TaskEntry): string {
  const value = Math.min(100, Math.max(0, Number(task.progress) || 0))
  return `${value}%`
}

function historyStatusLabel(status: TaskStatus): string {
  if (status === 'completed') return t('settings.metadataArchive.completed', {})
  if (status === 'error') return t('modals.downloadBatchSummary.statFailed', {})
  if (status === 'cancelled') return t('webui.tasks.statusCancelled', {})
  if (status === 'rate_limited') return t('webui.tasks.rateLimited')
  return status
}

function formatTime(createdAt: number): string {
  const date = new Date(createdAt)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString()
}

function onKeydown(event: KeyboardEvent) {
  // Capture phase so an earlier window bubble listener (e.g. LibraryView bulk Escape) cannot win.
  if (props.open && event.key === 'Escape' && !event.defaultPrevented) {
    if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')) return
    event.preventDefault()
    event.stopImmediatePropagation()
    closeAndRestoreFocus()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
})
function openLastBatchSummary(): void {
  if (!batchSummaryState.summary) return
  batchSummaryState.openSummary(batchSummaryState.summary)
  emit('close')
}
function openWizardFromTaskCenter(): void {
  const prefix = typeof window !== 'undefined' ? profileForRoutePath(window.location.pathname)?.apiPrefix : ''
  downloadWizardState.openWithUrls('', '', undefined, prefix || 'loras')
  emit('close')
}
</script>

<template>
  <div
    v-if="open"
    id="task-center-panel"
    role="dialog"
    :aria-label="t('webui.tasks.title', {})"
    data-state="open"
    data-testid="task-center"
    class="flex w-[380px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-line-strong bg-surface text-ink shadow-[var(--lm-menu-shadow)]"
    @pointerdown.stop
    @click.stop
  >
    <!-- Header -->
    <div class="flex items-center justify-between border-b border-line px-3.5 py-2.5">
      <div class="flex items-center gap-2">
        <h2 class="text-sm font-semibold text-ink-strong">{{ t('webui.tasks.title', {}) }}</h2>
        <span
          data-testid="task-center-active-count"
          class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-soft px-1 font-mono lm-t-micro font-semibold text-accent"
        >
          {{ taskStore.activeCount }}
        </span>
      </div>
      <button
        type="button"
        data-testid="task-center-close"
        :aria-label="t('common.actions.close', {})"
        class="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink"
        @click="closeAndRestoreFocus"
      >
        <X :size="16" :stroke-width="1.8" />
      </button>
    </div>

    <!-- Tabs -->
    <div
      class="flex gap-4 border-b border-line px-3.5 pt-1.5 text-xs font-medium"
      role="tablist"
      :aria-label="t('webui.tasks.title', {})"
    >
      <button
        id="task-center-tab-active"
        type="button"
        role="tab"
        data-testid="task-center-tab-active"
        aria-controls="task-center-panel-active"
        :aria-selected="activeTab === 'active'"
        :tabindex="activeTab === 'active' ? 0 : -1"
        :class="activeTab === 'active' ? 'border-b-2 border-accent pb-1.5 text-accent font-semibold' : 'pb-1.5 text-ink-soft'"
        @click="activeTab = 'active'"
        @keydown="onTabKeydown"
      >
        {{ t('webui.tasks.tabActive', {}) }}
      </button>
      <button
        id="task-center-tab-history"
        type="button"
        role="tab"
        data-testid="task-center-tab-history"
        aria-controls="task-center-panel-history"
        :aria-selected="activeTab === 'history'"
        :tabindex="activeTab === 'history' ? 0 : -1"
        :class="activeTab === 'history' ? 'border-b-2 border-accent pb-1.5 text-accent font-semibold' : 'pb-1.5 text-ink-soft'"
        @click="activeTab = 'history'"
        @keydown="onTabKeydown"
      >
        {{ t('webui.tasks.tabHistory', {}) }}
      </button>
    </div>

    <!-- Body -->
    <div class="task-center-body overflow-y-auto p-3">
      <div
        v-if="activeTab === 'active'"
        id="task-center-panel-active"
        role="tabpanel"
        aria-labelledby="task-center-tab-active"
        tabindex="0"
        class="space-y-2"
      >
        <p v-if="!activeTasks.length" data-testid="task-center-empty" class="py-6 text-center text-xs text-ink-soft">
          {{ t('webui.tasks.noActive', {}) }}
        </p>
        <div
          v-for="task in activeTasks"
          :key="task.id"
          data-testid="task-center-item"
          :data-id="task.id"
          class="rounded-lg border border-line p-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="truncate text-xs font-medium text-ink-strong">{{ task.title }}</span>
            <span v-if="hasProgress(task)" class="shrink-0 lm-t-micro text-ink-soft">{{ Math.round(task.progress || 0) }}%</span>
          </div>
          <p v-if="task.detail || task.currentLabel" class="mt-0.5 truncate lm-t-micro text-ink-soft">
            {{ task.detail || task.currentLabel }}
          </p>
          <p v-if="task.errorText" class="mt-0.5 lm-t-micro text-danger">{{ task.errorText }}</p>
          <p v-if="task.bytesLabel" class="mt-0.5 font-mono lm-t-micro text-ink-soft">{{ task.bytesLabel }}</p>
          <p v-if="hasCounters(task)" class="mt-0.5 font-mono lm-t-micro text-ink-soft">
            {{ t('webui.tasks.okShort', {}) }} {{ task.counters?.ok ?? 0 }} · {{ t('webui.tasks.failShort', {}) }} {{ task.counters?.fail ?? 0 }}<template v-if="task.counters?.skip !== undefined"> · {{ t('webui.tasks.skipShort', {}) }} {{ task.counters.skip }}</template>
          </p>
          <div
            v-if="hasProgress(task) || task.status === 'running'"
            class="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-3"
          >
            <div
              v-if="hasProgress(task)"
              class="h-full bg-accent"
              :style="{ width: progressWidth(task) }"
            ></div>
            <div
              v-else
              class="lm-indeterminate-bar h-full rounded-full bg-accent"
              data-testid="task-center-progress-indeterminate"
            />
          </div>
          <div v-if="task.canPause || task.canCancel || (task.actionLabel && taskStore.hasActionHandler(task.id, task.actionHistoryKey))" class="mt-2 flex items-center gap-2">
            <button
              v-if="task.actionLabel && taskStore.hasActionHandler(task.id, task.actionHistoryKey)"
              type="button"
              data-testid="task-center-action"
              class="rounded border border-line px-2 py-0.5 lm-t-micro font-medium text-accent hover:bg-hover"
              @click="taskStore.runActionHandler(task.id, task.actionHistoryKey)"
            >
              {{ task.actionLabel }}
            </button>
            <button
              v-if="task.canPause"
              type="button"
              data-testid="task-center-pause"
              class="rounded border border-line px-2 py-0.5 lm-t-micro font-medium text-ink hover:bg-hover"
              @click="taskStore.togglePauseTask(task.id)"
            >
              {{ task.status === 'paused' ? t('webui.tasks.resume', {}) : t('webui.tasks.pause', {}) }}
            </button>
            <button
              v-if="task.canCancel"
              type="button"
              data-testid="task-center-cancel"
              class="rounded border border-line px-2 py-0.5 lm-t-micro font-medium text-danger hover:bg-hover"
              @click="taskStore.cancelTask(task.id)"
            >
              {{ t('common.actions.cancel', {}) }}
            </button>
          </div>
        </div>
      </div>

      <div
        v-else
        id="task-center-panel-history"
        role="tabpanel"
        aria-labelledby="task-center-tab-history"
        tabindex="0"
        class="space-y-2"
      >
        <p v-if="!taskStore.history.length" data-testid="task-center-history-empty" class="py-6 text-center text-xs text-ink-soft">
          {{ t('webui.tasks.noHistory', {}) }}
        </p>
        <div
          v-for="entry in taskStore.history"
          :key="`${entry.id}:${entry.createdAt}`"
          data-testid="task-center-history-item"
          :data-status="entry.status"
          class="rounded-lg border border-line p-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="truncate text-xs font-medium text-ink-strong">{{ entry.title }}</span>
            <span class="shrink-0 lm-t-micro" :class="entry.status === 'rate_limited' ? 'text-amber' : 'text-ink-soft'">{{ historyStatusLabel(entry.status) }}</span>
          </div>
          <p
            v-if="entry.errorText || entry.detail"
            data-testid="task-center-history-detail"
            class="mt-0.5 break-all lm-t-micro"
            :class="entry.status === 'error' ? 'text-danger' : entry.status === 'cancelled' && entry.errorText ? 'text-amber' : 'text-ink-soft'"
          >
            {{ entry.errorText || entry.detail }}
          </p>
          <p v-if="entry.bytesLabel" class="mt-0.5 font-mono lm-t-micro text-ink-soft">{{ entry.bytesLabel }}</p>
          <p v-if="hasCounters(entry)" class="mt-0.5 font-mono lm-t-micro text-ink-soft">
            {{ t('webui.tasks.okShort', {}) }} {{ entry.counters?.ok ?? 0 }} · {{ t('webui.tasks.failShort', {}) }} {{ entry.counters?.fail ?? 0 }}<template v-if="entry.counters?.skip !== undefined"> · {{ t('webui.tasks.skipShort', {}) }} {{ entry.counters.skip }}</template>
          </p>
          <div class="mt-1.5 flex items-center justify-between gap-2">
            <span data-testid="task-center-history-time" class="lm-t-label text-ink-soft" :title="formatTime(entry.createdAt)">{{ formatRelativeTime(entry.createdAt) }}</span>
            <div class="flex items-center gap-1.5">
              <button
                v-if="entry.actionLabel && taskStore.hasActionHandler(entry.id, entry.actionHistoryKey)"
                type="button"
                data-testid="task-center-history-action"
                class="rounded border border-line px-2 py-0.5 lm-t-micro font-medium text-accent hover:bg-hover"
                @click="taskStore.runActionHandler(entry.id, entry.actionHistoryKey)"
              >
                {{ entry.actionLabel }}
              </button>
              <button
                v-if="taskStore.hasRetryHandler(entry.id)"
                type="button"
                :disabled="isRetryDisabled(entry)"
                data-testid="task-center-retry"
                class="rounded border border-line px-2 py-0.5 lm-t-micro font-medium text-accent hover:bg-hover disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
                @click="void taskStore.retryTask(entry.id, entry)"
              >
                {{ t('modals.autoOrganizePreview.retry', {}) }}
              </button>
              <button
                type="button"
                data-testid="task-center-history-dismiss"
                class="grid size-5 place-items-center rounded text-muted transition-colors hover:bg-hover hover:text-ink"
                :aria-label="t('webui.tasks.dismiss', {})"
                :title="t('webui.tasks.dismiss', {})"
                @click="taskStore.dismissHistoryEntry(entry.id, entry.createdAt)"
              >
                <X :size="12" :stroke-width="2" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Footer -->
    <div class="flex items-center justify-between gap-2 border-t border-line px-3.5 py-2 lm-t-micro">
      <button
        type="button"
        data-testid="task-center-clear-completed"
        :disabled="!hasCompletedHistory"
        class="font-medium text-ink-soft transition-colors hover:text-ink disabled:opacity-50 disabled:hover:text-ink"
        @click="taskStore.clearCompleted()"
      >{{ t('webui.tasks.clearCompleted') }}</button>
      <button
        v-if="batchSummaryState.summary && !batchSummaryState.running"
        type="button"
        class="truncate text-ink-soft hover:text-accent hover:underline"
        data-testid="task-center-open-batch-summary"
        @click="openLastBatchSummary"
      >{{ t('webui.download.summary.title', {}) }}</button>
      <button
        type="button"
        class="shrink-0 text-ink-soft hover:text-accent hover:underline"
        data-testid="task-center-open-download-wizard"
        @click="openWizardFromTaskCenter"
      >{{ t('webui.download.openWizard', {}) }}</button>
    </div>
  </div>
</template>

<style scoped>
.task-center-body {
  min-height: min(140px, calc(100vh - 190px));
  max-height: min(360px, calc(100vh - 190px));
  min-height: min(140px, calc(100dvh - 190px));
  max-height: min(360px, calc(100dvh - 190px));
}
</style>
