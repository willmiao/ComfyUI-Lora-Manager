<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck, LoaderCircle, TriangleAlert, X } from '@lucide/vue'
import { t } from '@/i18n'
import { useTaskStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import { recipeMissingBatchState, resetRecipeMissingBatchState } from '../recipeBatchDownloadState'

const props = defineProps<{
  recipeId: string
}>()

const taskStore = useTaskStore()
const ui = useUiStore()
const state = recipeMissingBatchState

const isRunning = computed(() => state.phase === 'preparing' || state.phase === 'downloading')
const visible = computed(
  () =>
    state.recipeId === props.recipeId &&
    (isRunning.value || (state.phase === 'done' && Boolean(state.summaryText))),
)

const currentTask = computed(() =>
  state.currentTaskId ? taskStore.items.find((task) => task.id === state.currentTaskId) || null : null,
)
const settledCount = computed(() => state.ok + state.fail + state.skip + state.cancelled)

const cancellingNow = computed(
  () => state.cancelRequested || Boolean(currentTask.value && currentTask.value.canCancel === false),
)
const cancelLabel = computed(() =>
  cancellingNow.value ? t('common.status.cancelling', {}) : t('common.actions.cancel', {}),
)
const canCancelNow = computed(() => {
  if (state.phase === 'preparing') return !state.cancelRequested
  if (state.phase !== 'downloading' || !state.currentTaskId) return false
  return !currentTask.value || currentTask.value.canCancel !== false
})

function onCancel(): void {
  if (state.phase === 'preparing') {
    state.cancelRequested = true
    return
  }
  if (state.currentTaskId) void taskStore.cancelTask(state.currentTaskId)
}

function openTaskDock(): void {
  ui.taskCenterOpen = false
  taskStore.setCollapsed(false)
}
</script>

<template>
  <div
    v-if="visible"
    class="mt-1.5 rounded-[10px] border px-3 py-2.5"
    :class="!isRunning
      ? state.summaryKind === 'success'
        ? 'border-success/30 bg-success/10'
        : state.summaryKind === 'warning'
          ? 'border-amber/35 bg-amber/10'
          : 'border-line bg-surface-2'
      : 'border-accent-border bg-accent-soft/20'"
    :data-phase="state.phase"
    data-testid="recipe-batch-download-banner"
    :role="isRunning ? 'status' : undefined"
    :aria-live="isRunning ? 'polite' : undefined"
  >
    <!-- Lightweight in-detail status; live progress bars run in Task Dock -->
    <template v-if="isRunning">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2 text-xs font-medium text-ink">
          <LoaderCircle :size="14" :stroke-width="1.8" class="flex-none animate-spin text-accent" aria-hidden="true" />
          <span v-if="state.phase === 'preparing'" class="truncate">{{ t('recipes.resources.preparingDownload', {}) }}</span>
          <template v-else>
            <span class="truncate">{{ t('webui.recipes.downloadMissingLoRAs', {}) }}</span>
            <span class="lm-t-micro flex-none font-mono text-accent" data-testid="recipe-batch-download-count">
              {{ settledCount }}/{{ state.total }}
            </span>
          </template>
        </div>
        <div class="flex flex-none items-center gap-1.5">
          <button
            type="button"
            class="lm-t-label inline-flex h-6 items-center rounded-md border border-line bg-surface px-2 font-medium text-ink-soft hover:bg-hover"
            data-testid="recipe-batch-download-view-tasks"
            @click="openTaskDock"
          >
            {{ t('webui.recipes.viewTasksAction', {}) }}
          </button>
          <button
            type="button"
            class="lm-t-label inline-flex h-6 flex-none items-center rounded-md border border-line bg-surface px-2 font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
            :disabled="!canCancelNow"
            data-testid="recipe-batch-download-cancel"
            @click="onCancel"
          >
            {{ cancelLabel }}
          </button>
        </div>
      </div>

      <div v-if="state.phase === 'downloading'" class="lm-t-micro mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-muted">
        <span class="min-w-0 flex-1 truncate" :title="state.currentLabel" data-testid="recipe-batch-download-current">
          {{ state.currentLabel }}
        </span>
        <span class="flex-none font-mono tabular-nums" data-testid="recipe-batch-download-counters">
          {{ t('webui.tasks.okShort', {}) }} {{ state.ok }} · {{ t('webui.tasks.failShort', {}) }} {{ state.fail }}
          <template v-if="state.skip"> · {{ t('webui.tasks.skipShort', {}) }} {{ state.skip }}</template>
        </span>
      </div>
    </template>

    <!-- Brief finished summary (auto-dismissed by controller) -->
    <div v-else class="flex items-center gap-2 text-xs" data-testid="recipe-batch-download-summary">
      <CircleCheck
        v-if="state.summaryKind === 'success'"
        :size="14"
        :stroke-width="1.8"
        class="flex-none text-success"
        aria-hidden="true"
      />
      <TriangleAlert
        v-else-if="state.summaryKind === 'warning'"
        :size="14"
        :stroke-width="1.8"
        class="flex-none text-amber"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1 font-medium text-ink">{{ state.summaryText }}</span>
      <button
        type="button"
        class="lm-t-label flex-none rounded-md border border-line bg-surface px-2 py-0.5 font-medium text-ink-soft hover:bg-hover"
        data-testid="recipe-batch-download-summary-view-tasks"
        @click="openTaskDock"
      >
        {{ t('webui.recipes.viewTasksAction', {}) }}
      </button>
      <button
        type="button"
        class="grid size-5 flex-none place-items-center rounded text-muted hover:bg-hover hover:text-ink"
        :aria-label="t('common.actions.close', {})"
        data-testid="recipe-batch-download-dismiss"
        @click="resetRecipeMissingBatchState"
      >
        <X :size="12" :stroke-width="2" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
