import { ref } from 'vue'
import { defineStore } from 'pinia'
import { readStorage, writeStorage } from '@/runtime/theme'

const MIGRATION_KEY = '_sidebar_migration_done'
const PAGES = ['loras', 'recipes', 'checkpoints', 'embeddings', 'other', 'workflows', 'wildcards']

function readBoolKey(key: string, fallback = false): boolean {
  const raw = readStorage(key)
  if (raw === null || raw === '') return fallback
  return raw === 'true' || raw === '1'
}

function removeLegacyKey(key: string): void {
  try {
    localStorage.removeItem(`lora_manager_${key}`)
    localStorage.removeItem(key)
  } catch {
    // Ignore storage access failures.
  }
}

/**
 * One-time migration of legacy sidebar visibility prefs (classic
 * `_migrateOldSettings`): global `show_folder_sidebar=false` or old unpinned
 * (`${page}_sidebarPinned=false`) hid the sidebar per page.
 */
export function migrateLegacySidebarPrefs(showFolderSidebar?: boolean): void {
  if (readStorage(MIGRATION_KEY) === 'true') return
  const globalHidden = showFolderSidebar === false
  for (const page of PAGES) {
    if (globalHidden) writeStorage(`${page}_sidebarDisabled`, 'true')
    const unpinnedRaw = readStorage(`${page}_sidebarPinned`)
    const wasUnpinned = unpinnedRaw === 'false' || unpinnedRaw === '0'
    if (wasUnpinned && !readBoolKey(`${page}_sidebarDisabled`, false)) {
      writeStorage(`${page}_sidebarDisabled`, 'true')
    }
    removeLegacyKey(`${page}_sidebarPinned`)
  }
  writeStorage(MIGRATION_KEY, 'true')
}

export const SIDEBAR_NARROW_BREAKPOINT = 1120

export const useSidebarStore = defineStore('sidebar', () => {
  const pageType = ref('loras')
  const disabledKey = () => `${pageType.value}_sidebarDisabled`
  const viewModeKey = () => `${pageType.value}_displayMode`
  const hidden = ref(readBoolKey(disabledKey(), false))
  const viewMode = ref<'tree' | 'list'>(readStorage(viewModeKey()) === 'list' ? 'list' : 'tree')
  const isNarrow = ref(false)
  const mobileDrawerOpen = ref(false)
  let mediaQuery: MediaQueryList | null = null
  let viewportBound = false

  function onMediaChange(e: MediaQueryListEvent | MediaQueryList): void {
    isNarrow.value = e.matches
    if (!e.matches) mobileDrawerOpen.value = false
  }

  function bindViewport(): void {
    if (viewportBound || typeof window === 'undefined') return
    viewportBound = true
    if (typeof window.matchMedia === 'function') {
      mediaQuery = window.matchMedia(`(max-width: ${SIDEBAR_NARROW_BREAKPOINT - 1}px)`)
      isNarrow.value = mediaQuery.matches
      mediaQuery.addEventListener?.('change', onMediaChange)
    } else {
      // Non-browser test environments without matchMedia default to desktop.
      isNarrow.value = false
    }
  }

  function unbindViewport(): void {
    if (mediaQuery) {
      mediaQuery.removeEventListener?.('change', onMediaChange)
      mediaQuery = null
    }
    viewportBound = false
  }

  function syncFromStorage(): void {
    hidden.value = readBoolKey(disabledKey(), false)
    viewMode.value = readStorage(viewModeKey()) === 'list' ? 'list' : 'tree'
  }

  function setPageType(nextPageType: string): void {
    const next = nextPageType || 'loras'
    if (pageType.value === next) {
      syncFromStorage()
      return
    }
    pageType.value = next
    syncFromStorage()
  }

  function setViewMode(mode: 'tree' | 'list'): void {
    viewMode.value = mode
    writeStorage(viewModeKey(), mode)
  }

  function setHidden(value: boolean): void {
    hidden.value = value
    writeStorage(disabledKey(), String(value))
    if (!value) mobileDrawerOpen.value = false
  }

  function toggleHidden(): void {
    setHidden(!hidden.value)
  }

  function openDrawer(): void {
    mobileDrawerOpen.value = true
  }

  function closeDrawer(): void {
    mobileDrawerOpen.value = false
  }

  return {
    hidden,
    viewMode,
    isNarrow,
    mobileDrawerOpen,
    bindViewport,
    unbindViewport,
    syncFromStorage,
    setPageType,
    setViewMode,
    setHidden,
    toggleHidden,
    openDrawer,
    closeDrawer,
  }
})
