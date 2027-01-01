/** Legacy localStorage keys (prefix `lora_manager_` is added by storage helpers). */
export const STORAGE_KEYS = {
  theme: 'theme',
  themePreset: 'theme_preset',
  loraSort: 'loras_sort',
  loraFolder: 'loras_activeFolder',
  loraRecursive: 'loras_recursiveSearch',
  loraSearchPrefs: 'loras_search_prefs',
  showUpdateNotifications: 'show_update_notifications',
  nightlyUpdateNotifyDate: 'nightly_notify_date',
  updateRecap: 'pending_update_recap',
} as const

/** Page-scoped legacy localStorage keys (`loras_*`, `checkpoints_*`, `embeddings_*`, ...). */
export function pageStorageKeys(pageType = 'loras') {
  return {
    folder: `${pageType}_activeFolder`,
    sort: `${pageType}_sort`,
    sortGrouped: `${pageType}_sort_grouped`,
    recursive: `${pageType}_recursiveSearch`,
    filters: `${pageType}_filters`,
    activePreset: `${pageType}_active_preset`,
    presetLastUsed: `${pageType}_preset_last_used`,
    expandedNodes: `${pageType}_expandedNodes`,
    showEmptyFolders: `${pageType}_showEmptyFolders`,
  }
}
