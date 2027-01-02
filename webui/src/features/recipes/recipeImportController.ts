import { t } from '@/i18n'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { runBatchDownloadJobs } from '@/features/download/useDownloadController'
import { batchSummaryState } from '@/features/download/downloadUiState'
import { saveRecipeFromImport } from './recipeApi'
import { importSummaryState } from './recipeImportState'
import { runRecipeImportBatch, type ImportTaskStoreLike } from './recipeImportRunner'
import type { TaskEntry } from '@/stores/tasks'
import type { RecipeImportJobSpec } from './recipeTypes'

/**
 * Start recipe import jobs after the wizard has already closed.
 * - Pure single-recipe import (no LoRA downloads) runs without TaskDock flash and gives a single toast.
 * - Batch or LoRA-download imports register a TaskStore card with live counters and Summary action.
 */
let importBatchSeq = 0

export async function runRecipeImportWithTasks(
  jobs: RecipeImportJobSpec[],
  onSaved: () => void,
): Promise<void> {
  if (!jobs.length) return
  const taskStore = useTaskStore()
  const toast = useToastStore()
  const hasDownloads = jobs.some((j) => j.downloadSelectedLoras.length > 0)
  const lightOnly = jobs.length === 1 && !hasDownloads
  const taskId = lightOnly
    ? `recipe-import-light-${Date.now()}`
    : `recipe-import-batch-${Date.now()}-${++importBatchSeq}`

  const noopTaskStore = {
    upsert: () => {},
    patch: () => {},
    registerCancelHandler: () => {},
    unregisterCancelHandler: () => {},
    registerActionHandler: () => {},
  }

  const storeBridge: ImportTaskStoreLike = {
    upsert: (entry) => taskStore.upsert(entry as unknown as TaskEntry),
    patch: (id, patch) => taskStore.patch(id, patch as Partial<TaskEntry>),
    registerCancelHandler: (id, handler) => taskStore.registerCancelHandler(id, handler),
    unregisterCancelHandler: (id) => taskStore.unregisterCancelHandler(id),
    registerActionHandler: (id, handler) => taskStore.registerActionHandler(id, handler),
  }

  const summary = await runRecipeImportBatch(jobs, {
    taskStore: lightOnly ? noopTaskStore : storeBridge,
    batchTaskId: taskId,
    saveRecipe: (params, signal) => saveRecipeFromImport(params, signal),
    runDownloadJobs: async (downloadJobs) => {
      // Refresh recipe cards as each missing LoRA lands and once more when the batch ends.
      await runBatchDownloadJobs(downloadJobs, {
        onItemSettled: (r) => {
          if (r.ok) onSaved()
        },
      })
      onSaved()
    },
    onSummaryReady: (s) => {
      // Never stack two same-z BatchSummaryDialog modals on top of each other.
      batchSummaryState.close()
      importSummaryState.openSummary(s)
    },
    onBatchSaved: onSaved,
    messages: {
      taskTitle: t('webui.recipes.importWizard.title', {}),
      summaryActionLabel: t('webui.recipes.importSummary.summaryActionLabel', {}),
      cancellingText: t('webui.recipes.importWizard.cancellingText', {}),
      saveFailedText: t('webui.recipes.importWizard.saveFailed', {}),
    },
  })

  // Clean completion: one toast, never modal + toast for the same event.
  if (summary.failed === 0 && summary.cancelled === 0) {
    toast.success(
      summary.succeeded === 1
        ? t('webui.recipes.importSummary.importSuccessOne', { count: 1 })
        : t('webui.recipes.importSummary.importSuccessMany', { count: summary.succeeded }),
    )
  }
}

export async function retryRecipeImportJobs(jobs: RecipeImportJobSpec[], onSaved: () => void): Promise<void> {
  importSummaryState.close()
  await runRecipeImportWithTasks(jobs, onSaved)
}
