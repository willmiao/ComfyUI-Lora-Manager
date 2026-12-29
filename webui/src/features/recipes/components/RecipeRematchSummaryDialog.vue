<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { CircleCheck, Copy, LoaderCircle, TriangleAlert, CircleX } from '@lucide/vue'
import { t } from '@/i18n'
import { copyText } from '@/lib/clipboard'
import { useToastStore } from '@/stores/toasts'
import BatchSummaryDialog from '@/components/BatchSummaryDialog.vue'
import { buildRematchReportText, rematchSummaryHeaderKind, undoRematchL4Match, type RematchSummaryData } from '../rematchSummary'

const props = defineProps<{
  open: boolean
  summary: RematchSummaryData | null
}>()

const emit = defineEmits<{
  close: []
  undone: []
}>()

const toast = useToastStore()
const undoneIndexes = reactive(new Set<number>())
const undoingIndexes = reactive(new Set<number>())
const copied = ref(false)

const headerKind = computed(() => (props.summary ? rematchSummaryHeaderKind(props.summary) : 'success'))
const headerIcon = computed(() =>
  headerKind.value === 'success' ? CircleCheck : headerKind.value === 'warning' ? TriangleAlert : CircleX,
)
const titleText = computed(() => {
  if (headerKind.value === 'error') return t('modals.rematchSummary.failed', {})
  if (headerKind.value === 'warning') return t('modals.rematchSummary.completedWithWarnings', {})
  return t('modals.rematchSummary.successMessage', { entries: props.summary?.matchedEntries ?? 0 })
})
const subtitleText = computed(() =>
  props.summary ? `${props.summary.matchedRecipes}/${props.summary.total} (${t(`modals.rematchSummary.scope_${props.summary.scope}`, {})})` : '',
)
const stats = computed(() => {
  const s = props.summary
  if (!s) return []
  return [
    { key: 'matched', label: t('modals.rematchSummary.statMatched', {}), value: s.matchedEntries, testid: 'recipe-rematch-stat-matched' },
    { key: 'review', label: t('modals.rematchSummary.statReview', {}), value: s.l4Matches.length, testid: 'recipe-rematch-stat-review' },
    { key: 'unresolved', label: t('modals.rematchSummary.statUnresolved', {}), value: s.unresolvedEntries, testid: 'recipe-rematch-stat-unresolved' },
    { key: 'errors', label: t('modals.rematchSummary.statErrors', {}), value: s.errors, danger: s.errors > 0, testid: 'recipe-rematch-stat-errors' },
  ]
})

async function onUndo(index: number): Promise<void> {
  const match = props.summary?.l4Matches[index]
  if (!match || undoneIndexes.has(index) || undoingIndexes.has(index)) return
  undoingIndexes.add(index)
  try {
    await undoRematchL4Match(match)
    undoneIndexes.add(index)
    emit('undone')
  } catch (error) {
    toast.error(t('modals.rematchResults.undoFailed', { message: (error as Error)?.message || '' }))
  } finally {
    undoingIndexes.delete(index)
  }
}

async function onCopyReport(): Promise<void> {
  if (!props.summary) return
  const scopeLabel = t(`modals.rematchSummary.scope_${props.summary.scope}`, {})
  const text = buildRematchReportText(props.summary, undoneIndexes, new Date(), scopeLabel)
  try {
    await copyText(text)
    copied.value = true
    toast.success(t('toast.api.copiedToClipboard', {}))
    setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    toast.error(t('webui.library.clipboardFailed', {}))
  }
}
</script>

<template>
  <BatchSummaryDialog
    :open="Boolean(open && summary)"
    :title="titleText"
    :subtitle="subtitleText"
    :icon="headerIcon"
    :tone="headerKind === 'success' ? 'neutral' : headerKind === 'error' ? 'danger' : 'warning'"
    :stats="stats"
    :close-label="t('modals.rematchSummary.close', {})"
    test-id-prefix="recipe-rematch-summary"
    dialog-testid="recipe-rematch-summary-dialog"
    @close="emit('close')"
  >
    <template v-if="summary">
      <div v-if="summary.l4Matches.length">
        <h3 class="mt-0 mb-2 text-xs font-semibold text-ink">
          {{ t('modals.rematchSummary.reviewSection', { count: summary.l4Matches.length }) }}
        </h3>
        <ul class="m-0 flex list-none flex-col gap-1.5 p-0" data-testid="recipe-rematch-review-list">
          <li
            v-for="(match, index) in summary.l4Matches"
            :key="`${match.recipe_id}-${index}`"
            class="flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2"
            :class="undoneIndexes.has(index) ? 'opacity-60' : ''"
            :data-testid="`recipe-rematch-l4-row-${index}`"
          >
            <div class="min-w-0 flex-1 text-xs">
              <div class="flex items-baseline gap-2 font-medium text-ink">
                <span class="shrink-0 font-mono lm-t-micro text-subtle">#{{ index + 1 }}</span>
                <span class="truncate" :title="match.recipe_id">{{ match.recipe_id }}</span>
                <span class="truncate text-muted">· {{ match.entry }} → {{ match.file_name }}</span>
              </div>
            </div>
            <button
              type="button"
              class="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
              :disabled="undoneIndexes.has(index) || undoingIndexes.has(index)"
              :data-testid="`recipe-rematch-undo-${index}`"
              @click="onUndo(index)"
            >
              <LoaderCircle v-if="undoingIndexes.has(index)" :size="12" :stroke-width="2" class="animate-spin" aria-hidden="true" />
              {{
                undoneIndexes.has(index)
                  ? t('modals.rematchResults.undone', {})
                  : t('modals.rematchResults.undo', {})
              }}
            </button>
          </li>
        </ul>
      </div>
    </template>

    <template #actions>
      <button
        type="button"
        class="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
        data-testid="recipe-rematch-copy-report"
        @click="onCopyReport"
      >
        <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
        {{ copied ? t('toast.api.copiedToClipboard', {}) : t('modals.rematchSummary.copyReport', {}) }}
      </button>
    </template>
  </BatchSummaryDialog>
</template>
