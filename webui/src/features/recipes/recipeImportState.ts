import { reactive } from 'vue'
import type { RecipeImportSummary } from './recipeTypes'

/** App-wide singleton state for Recipe Import Wizard and Import Summary dialog. */
export const importWizardState = reactive({
  open: false,
  initialSourceText: '',
  initialFolder: '',
  openWithSource(sourceText = '', folder = '') {
    this.initialSourceText = sourceText
    this.initialFolder = folder
    this.open = true
  },
  close() {
    this.open = false
  },
})

export const importSummaryState = reactive({
  open: false,
  summary: null as RecipeImportSummary | null,
  openSummary(summary: RecipeImportSummary) {
    this.summary = summary
    this.open = true
  },
  close() {
    this.open = false
  },
})
