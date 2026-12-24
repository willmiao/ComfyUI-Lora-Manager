import { reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import type { MetadataFetchSummaryData } from '@/features/library/metadataFetchReport'

const MAX_REPORTS = 5

/** In-memory bounded cache for Fetch all metadata reports (never persisted to localStorage). */
export const useFetchReportStore = defineStore('fetchReport', () => {
  const reports = reactive(new Map<string, MetadataFetchSummaryData>())
  const activeReportKey = ref<string | null>(null)
  const activeSummary = ref<MetadataFetchSummaryData | null>(null)
  const modalOpen = ref(false)
  let seq = 0

  function saveReport(summary: MetadataFetchSummaryData): string {
    const key = `fetch-report-${Date.now()}-${++seq}`
    reports.set(key, summary)
    while (reports.size > MAX_REPORTS) {
      const oldestKey = reports.keys().next().value as string | undefined
      if (!oldestKey || oldestKey === activeReportKey.value) {
        // Stop evicting if only the currently open report remains; bump insertion order otherwise.
        if (oldestKey && reports.size > 1) {
          const value = reports.get(oldestKey)!
          reports.delete(oldestKey)
          reports.set(oldestKey, value)
          continue
        }
        break
      }
      reports.delete(oldestKey)
    }
    return key
  }

  function openReport(key: string): boolean {
    const summary = reports.get(key)
    if (!summary) return false
    activeReportKey.value = key
    activeSummary.value = summary
    modalOpen.value = true
    return true
  }

  function closeModal(): void {
    modalOpen.value = false
  }

  return {
    reports,
    activeReportKey,
    activeSummary,
    modalOpen,
    saveReport,
    openReport,
    closeModal,
  }
})
