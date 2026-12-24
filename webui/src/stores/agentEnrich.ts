import { ref } from 'vue'
import { defineStore } from 'pinia'

/** UI state for the AI-provider setup guide opened from menu actions. */
export const useAgentEnrichStore = defineStore('agentEnrich', () => {
  const setupDialogOpen = ref(false)
  const pendingPaths = ref<string[]>([])
  const setupBusy = ref(false)
  const recheckFailed = ref(false)

  function openSetup(paths: string[]): void {
    pendingPaths.value = [...paths]
    recheckFailed.value = false
    setupDialogOpen.value = true
  }

  function closeSetup(): void {
    if (setupBusy.value) return
    setupDialogOpen.value = false
    recheckFailed.value = false
  }

  return {
    setupDialogOpen,
    pendingPaths,
    setupBusy,
    recheckFailed,
    openSetup,
    closeSetup,
  }
})
