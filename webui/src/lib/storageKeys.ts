/** Legacy localStorage keys (prefix `lora_manager_` is added by storage helpers). */
export const STORAGE_KEYS = {
  theme: 'theme',
  themePreset: 'theme_preset',
  loraSort: 'loras_sort',
  loraFolder: 'loras_activeFolder',
  loraRecursive: 'loras_recursiveSearch',
  loraSearchPrefs: 'loras_search_prefs',
} as const
