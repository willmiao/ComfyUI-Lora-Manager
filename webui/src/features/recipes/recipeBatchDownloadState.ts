import { reactive } from 'vue'

export type RecipeMissingBatchPhase = 'idle' | 'preparing' | 'downloading' | 'done'

export interface RecipeMissingBatchUiState {
  phase: RecipeMissingBatchPhase
  recipeId: string | null
  total: number
  completed: number
  ok: number
  fail: number
  skip: number
  cancelled: number
  currentTaskId: string | null
  currentLabel: string
  summaryText: string
  summaryKind: 'success' | 'warning' | 'info'
  cancelRequested: boolean
}

/** Singleton progress state for the direct "download missing LoRAs" batch (RecipeDetailSheet banner). */
export const recipeMissingBatchState = reactive<RecipeMissingBatchUiState>({
  phase: 'idle',
  recipeId: null,
  total: 0,
  completed: 0,
  ok: 0,
  fail: 0,
  skip: 0,
  cancelled: 0,
  currentTaskId: null,
  currentLabel: '',
  summaryText: '',
  summaryKind: 'info',
  cancelRequested: false,
})

export function resetRecipeMissingBatchState(): void {
  recipeMissingBatchState.phase = 'idle'
  recipeMissingBatchState.recipeId = null
  recipeMissingBatchState.total = 0
  recipeMissingBatchState.completed = 0
  recipeMissingBatchState.ok = 0
  recipeMissingBatchState.fail = 0
  recipeMissingBatchState.skip = 0
  recipeMissingBatchState.cancelled = 0
  recipeMissingBatchState.currentTaskId = null
  recipeMissingBatchState.currentLabel = ''
  recipeMissingBatchState.summaryText = ''
  recipeMissingBatchState.summaryKind = 'info'
  recipeMissingBatchState.cancelRequested = false
}

export function isRecipeMissingBatchActiveFor(recipeId: string): boolean {
  return (
    recipeMissingBatchState.recipeId === recipeId &&
    (recipeMissingBatchState.phase === 'preparing' || recipeMissingBatchState.phase === 'downloading')
  )
}
