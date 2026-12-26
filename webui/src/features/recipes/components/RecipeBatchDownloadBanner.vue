<script setup lang="ts">
import { computed } from 'vue'
import { CheckCircle2, LoaderCircle, TriangleAlert, X } from '@lucide/vue'
import { t } from '@/i18n'
import { useTaskStore } from '@/stores/tasks'
import { recipeMissingBatchState, resetRecipeMissingBatchState } from '../recipeBatchDownloadState'

const props = defineProps<{
  recipeId: string
}>()

const taskStore = useTaskStore()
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
const currentProgress = computed(() => {
  const p = currentTask.value?.progress
  return typeof p === 'number' && Number.isFinite(p) ? Math.round(p) : null
})
const settledCount = computed(() => state.ok + state.fail + state.skip + state.cancelled)

const overallPercent = computed<number | null>(() => {
  if (state.phase !== 'downloading' || !state.total) return null
  const inFlight =
    currentTask.value?.status === 'running' && currentProgress.value !== null ? currentProgress.value / 100 : 0
  return Math.min(100, Math.max(0, Math.round(((settledCount.value + inFlight) / state.total) * 100)))
})
const barStyle = computed(() => (overallPercent.value !== null ? { width: `${overallPercent.value}%` } : undefined))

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
    <!-- Active batch: overall progress + current item + counts + cancel -->
    <template v-if="isRunning">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2 text-xs font-medium text-ink">
          <LoaderCircle :size="14" :stroke-width="2" class="flex-none animate-spin text-accent" aria-hidden="true" />
          <span v-if="state.phase === 'preparing'" class="truncate">{{ t('recipes.resources.preparingDownload', {}) }}</span>
          <template v-else>
            <span class="truncate">{{ t('webui.recipes.downloadMissingLoRAs', {}) }}</span>
            <span class="flex-none font-mono text-[11px] text-accent" data-testid="recipe-batch-download-count">
              {{ settledCount }}/{{ state.total }}
            </span>
          </template>
        </div>
        <button
          type="button"
          class="inline-flex h-6 flex-none items-center rounded-md border border-line bg-surface px-2 text-[11px] font-medium text-ink-soft hover:bg-hover disabled:opacity-50"
          :disabled="!canCancelNow"
          data-testid="recipe-batch-download-cancel"
          @click="onCancel"
        >
          {{ cancelLabel }}
        </button>
      </div>

      <div class="mt-2 h-1 w-full overflow-hidden rounded bg-line" data-testid="recipe-batch-download-progress">
        <div
          v-if="barStyle"
          key="batch-bar-deterministic"
          class="h-full rounded bg-accent transition-[width] duration-200"
          :style="barStyle"
        />
        <div
          v-else
          key="batch-bar-indeterminate"
          class="h-full w-full rounded bg-accent animate-pulse"
        />
      </div>

      <div v-if="state.phase === 'downloading'" class="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted">
        <span class="min-w-0 flex-1 truncate" :title="state.currentLabel" data-testid="recipe-batch-download-current">
          {{ state.currentLabel }}
        </span>
        <div class="flex flex-none items-center gap-2 font-mono tabular-nums">
          <span v-if="currentProgress !== null" class="text-accent">{{ currentProgress }}%</span>
          <span v-if="currentTask?.bytesLabel" class="text-muted">{{ currentTask.bytesLabel }}</span>
          <span data-testid="recipe-batch-download-counters">
            {{ t('webui.tasks.okShort', {}) }} {{ state.ok }} · {{ t('webui.tasks.failShort', {}) }} {{ state.fail }}
            <template v-if="state.skip"> · {{ t('webui.tasks.skipShort', {}) }} {{ state.skip }}</template>
          </span>
        </div>
      </div>
    </template>

    <!-- Brief finished summary (auto-dismissed by controller) -->
    <div v-else class="flex items-center gap-2 text-xs" data-testid="recipe-batch-download-summary">
      <CheckCircle2
        v-if="state.summaryKind === 'success'"
        :size="14"
        class="flex-none text-success"
        aria-hidden="true"
      />
      <TriangleAlert
        v-else-if="state.summaryKind === 'warning'"
        :size="14"
        class="flex-none text-amber"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1 font-medium text-ink">{{ state.summaryText }}</span>
      <button
        type="button"
        class="grid size-5 flex-none place-items-center rounded text-muted hover:bg-hover hover:text-ink"
        :aria-label="t('common.actions.close', {})"
        data-testid="recipe-batch-download-dismiss"
        @click="resetRecipeMissingBatchState"
      >
        <X :size="12" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
