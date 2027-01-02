<script setup lang="ts">
import { computed, watch } from 'vue'
import { ChevronDown, ChevronUp, ListTodo, LoaderCircle, X } from '@lucide/vue'
import { useTaskStore, type TaskEntry } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import { batchSummaryState } from '@/features/download/downloadUiState'
import { t } from '@/i18n'

const store = useTaskStore()
const uiStore = useUiStore()

const expandedItems = computed(() => store.items.filter((item) => !item.suppressInExpanded))
const expandedActiveCount = computed(
  () => expandedItems.value.filter((item) => item.status === 'running' || item.status === 'paused').length,
)
const hasCompleted = computed(() => store.items.some((item) => item.status === 'completed'))
const hasRunning = computed(() => store.items.some((item) => item.status === 'running'))

// Temporarily collapse expanded cards while the detail overlay is open so stacked bottom-right
// cards never cover detail version row buttons. The user's own collapse preference is untouched,
// so closing the overlay restores the previous layout.
watch(
  () => uiStore.detailOverlayOpen,
  (open) => {
    store.setTemporaryCollapsed('detail-overlay', open)
  },
  { immediate: true },
)

// Expanding TaskDock closes the header Bell TaskCenter so only one task surface is expanded.
watch(
  () => store.collapsed,
  (collapsed) => {
    if (!collapsed && uiStore.taskCenterOpen) uiStore.taskCenterOpen = false
  },
)

function isRetryDisabled(task: TaskEntry): boolean {
  if (task.kind === 'download') return batchSummaryState.running
  return store.items.some(
    (item) => item.id !== task.id && item.kind === task.kind && (item.status === 'running' || item.status === 'paused'),
  )
}

function hasProgress(task: TaskEntry): boolean {
  return task.progress !== null && task.progress !== undefined
}

function progressWidth(task: TaskEntry): string {
  const value = Math.min(100, Math.max(0, Math.round(task.progress ?? 0)))
  return `${value}%`
}

function hasCounters(task: TaskEntry): boolean {
  const counters = task.counters
  return Boolean(
    counters &&
      (counters.ok !== undefined || counters.fail !== undefined || counters.skip !== undefined),
  )
}

</script>

<template>
  <Teleport to="body">
    <div
      v-if="store.items.length"
      class="pointer-events-none fixed bottom-5 right-5 z-[135] w-[360px] max-w-[calc(100vw-24px)]"
      data-testid="task-dock-root"
    >
      <button
        v-if="store.collapsed || !expandedItems.length"
        type="button"
        class="pointer-events-auto ml-auto flex items-center gap-2 rounded-full border border-line-strong bg-surface px-3 py-1.5 lm-t-label font-medium text-ink-soft shadow-[var(--lm-shadow)] transition-colors hover:bg-hover hover:text-ink"
        data-testid="task-dock-collapsed"
        @click="store.setCollapsed(false)"
      >
        <LoaderCircle
          v-if="hasRunning"
          :size="14"
          :stroke-width="1.8"
          class="animate-spin text-accent"
          aria-hidden="true"
          data-testid="task-dock-collapsed-spinner"
        />
        <ListTodo v-else :size="14" :stroke-width="1.8" aria-hidden="true" />
        <span>{{ store.activeCount || store.items.length }} {{ (store.activeCount || store.items.length) === 1 ? t('webui.tasks.taskOne', {}) : t('webui.tasks.taskMany', {}) }}</span>
        <span
          v-if="store.activeCount > 0"
          class="text-accent"
          data-testid="task-dock-collapsed-active"
        >· {{ hasRunning ? t('webui.tasks.running', {}) : t('webui.tasks.paused', {}) }}</span>
        <ChevronUp :size="14" :stroke-width="1.8" class="text-muted" aria-hidden="true" />
      </button>

      <div
        v-else
        class="pointer-events-auto overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[var(--lm-shadow)]"
        data-testid="task-dock"
      >
        <div class="flex items-center gap-2 border-b border-line px-3 py-2">
          <h2 class="lm-t-label font-semibold text-ink-strong">
            {{ t('webui.tasks.title', {}) }}
          </h2>
          <span
            class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-soft px-1 font-mono lm-t-micro font-semibold text-accent"
            data-testid="task-dock-active-count"
          >
            {{ expandedActiveCount }}
          </span>
          <div class="ml-auto flex items-center gap-1">
            <button
              type="button"
              class="rounded-md px-1.5 py-0.5 lm-t-label text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
              :disabled="!hasCompleted"
              data-testid="task-dock-clear"
              @click="store.clearCompleted()"
            >
              {{ t('webui.tasks.clearCompleted') }}
            </button>
            <button
              type="button"
              class="grid size-6 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
              :aria-label="t('webui.tasks.collapse', {})"
              data-testid="task-dock-collapse"
              @click="store.setCollapsed(true)"
            >
              <ChevronDown :size="14" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div class="max-h-[min(60vh,520px)] space-y-[7px] overflow-y-auto p-2">
          <div
            v-for="task in expandedItems"
            :key="task.id"
            class="rounded-[10px] border border-line bg-surface px-3 py-2.5"
            data-testid="task-card"
            :data-task-id="task.id"
            :data-status="task.status"
          >
            <div class="flex items-start justify-between gap-2">
              <p class="min-w-0 break-words lm-t-label font-medium text-ink-strong">{{ task.title }}</p>
              <div class="flex shrink-0 items-center gap-1">
                <button
                  v-if="task.canPause"
                  type="button"
                  class="rounded-md border border-line-strong px-1.5 py-0.5 lm-t-label text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  data-testid="task-pause"
                  @click="store.togglePauseTask(task.id)"
                >
                  {{ task.status === 'paused' ? t('webui.tasks.resume', {}) : t('webui.tasks.pause', {}) }}
                </button>
                <button
                  v-if="(task.status === 'error' || task.status === 'cancelled' || task.status === 'rate_limited') && store.hasRetryHandler(task.id)"
                  type="button"
                  class="rounded-md border border-line px-1.5 py-0.5 lm-t-label font-medium text-accent transition-colors hover:bg-hover disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
                  :disabled="isRetryDisabled(task)"
                  data-testid="task-retry"
                  @click="void store.retryTask(task.id, task)"
                >
                  {{ t('modals.autoOrganizePreview.retry', {}) }}
                </button>
                <button
                  v-if="task.actionLabel && store.hasActionHandler(task.id)"
                  type="button"
                  class="rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 lm-t-label font-medium text-accent transition-colors hover:bg-accent hover:text-accent-ink"
                  data-testid="task-action"
                  @click="store.runActionHandler(task.id)"
                >
                  {{ task.actionLabel }}
                </button>
                <button
                  v-if="task.canCancel"
                  type="button"
                  class="rounded-md border border-line-strong px-1.5 py-0.5 lm-t-label text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  data-testid="task-cancel"
                  @click="store.cancelTask(task.id)"
                >
                  {{ t('common.actions.cancel', {}) }}
                </button>
                <button
                  v-if="task.status === 'completed' || task.status === 'error' || task.status === 'cancelled' || task.status === 'rate_limited'"
                  type="button"
                  class="grid size-5 place-items-center rounded text-muted transition-colors hover:bg-hover hover:text-ink"
                  :aria-label="t('webui.tasks.dismiss', {})"
                  data-testid="task-dismiss"
                  @click="store.remove(task.id)"
                >
                  <X :size="12" :stroke-width="2" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div v-if="task.status === 'running' || task.status === 'paused'" class="mt-1.5">
              <div class="flex items-center justify-between lm-t-micro text-muted">
                <span class="font-sans" data-testid="task-status-label">{{ task.status === 'paused' ? t('webui.tasks.paused', {}) : t('webui.tasks.running', {}) }}</span>
                <span v-if="hasProgress(task)" class="font-mono tabular-nums" data-testid="task-progress-text">{{ Math.round(task.progress ?? 0) }}%</span>
              </div>
              <div class="mt-1 h-1 overflow-hidden rounded-full bg-surface-3">
                <div
                  v-if="hasProgress(task)"
                  class="h-full rounded-full bg-accent transition-[width] duration-200"
                  :style="{ width: progressWidth(task) }"
                  data-testid="task-progress-bar"
                />
                <div v-else class="lm-indeterminate-bar h-full rounded-full bg-accent" data-testid="task-progress-indeterminate" />
              </div>
            </div>
            <div v-else class="mt-1.5 text-xs font-medium" :class="task.status === 'error' ? 'text-danger' : task.status === 'completed' ? 'text-success' : task.status === 'rate_limited' ? 'text-amber' : 'text-muted'" data-testid="task-finished-status">
              {{ task.status === 'completed' ? t('settings.metadataArchive.completed') : task.status === 'error' ? t('modals.downloadBatchSummary.statFailed') : task.status === 'rate_limited' ? t('webui.tasks.rateLimited') : t('webui.tasks.statusCancelled') }}
            </div>

            <p v-if="task.currentLabel" class="mt-1 truncate lm-t-label text-muted" :title="task.currentLabel">
              {{ task.currentLabel }}
            </p>
            <p v-if="task.detail && task.detail !== task.errorText" class="mt-0.5 font-mono lm-t-micro text-muted">{{ task.detail }}</p>
            <p v-if="hasCounters(task)" class="mt-0.5 font-mono lm-t-micro text-muted">
              {{ t('webui.tasks.okShort', {}) }} {{ task.counters?.ok ?? 0 }} · {{ t('webui.tasks.failShort', {}) }} {{ task.counters?.fail ?? 0 }}<template v-if="task.counters?.skip !== undefined"> · {{ t('webui.tasks.skipShort', {}) }} {{ task.counters.skip }}</template>
            </p>
            <p v-if="task.bytesLabel" class="mt-0.5 font-mono lm-t-micro text-muted">{{ task.bytesLabel }}</p>
            <p v-if="task.errorText" class="mt-1 break-words lm-t-label" :class="task.status === 'rate_limited' ? 'text-amber' : 'text-danger'">{{ task.errorText }}</p>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
