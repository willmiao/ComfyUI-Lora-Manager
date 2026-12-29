import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'

/**
 * Selection model for bulk mode. Mirrors the legacy BulkManager's range rules:
 * a plain click toggles the card and becomes the anchor; shift-click from an
 * anchor re-derives the selected range and drops selections outside it.
 * Selection is keyed by `file_path` (or recipe id) so it survives filtering the
 * loaded pages.
 *
 * Ctrl+A ("select all matching filters") is represented as a scoped selection:
 * the scope stores the filter-set size and a lazy loader for the matching keys,
 * so selecting a huge filtered set never loads cards or model payloads.
 */
export interface SelectionScope {
  key: string
  count: number
  loadPaths: () => Promise<string[]>
}

export const useSelectionStore = defineStore('selection', () => {
  const bulkMode = ref(false)
  const selected = ref<string[]>([])
  const anchor = ref<string | null>(null)
  const scope = shallowRef<SelectionScope | null>(null)
  const scopeExcluded = ref<string[]>([])

  // Cache the in-flight/resolved key list for the active scope. Cleared whenever
  // the scope changes; exclusions are applied on every resolvePaths call.
  let scopePathsPromise: Promise<string[]> | null = null

  const count = computed(() =>
    scope.value ? Math.max(0, scope.value.count - scopeExcluded.value.length) : selected.value.length,
  )
  const selectedSet = computed(() => new Set(selected.value))
  const scopeExcludedSet = computed(() => new Set(scopeExcluded.value))
  const allMatching = computed(() => scope.value !== null)
  const scopeKey = computed(() => scope.value?.key ?? null)
  const scopeCount = computed(() => scope.value?.count ?? 0)

  function isSelected(filePath: string): boolean {
    if (scope.value) return !scopeExcludedSet.value.has(filePath)
    return selectedSet.value.has(filePath)
  }

  function resetScope(): void {
    scope.value = null
    scopeExcluded.value = []
    scopePathsPromise = null
  }

  function enterBulk(): void {
    bulkMode.value = true
  }

  function exitBulk(): void {
    bulkMode.value = false
    selected.value = []
    anchor.value = null
    resetScope()
  }

  function toggleBulk(): void {
    if (bulkMode.value) exitBulk()
    else enterBulk()
  }

  function toggle(filePath: string): void {
    if (scope.value) {
      if (scopeExcludedSet.value.has(filePath)) {
        scopeExcluded.value = scopeExcluded.value.filter((id) => id !== filePath)
      } else {
        scopeExcluded.value = [...scopeExcluded.value, filePath]
      }
      anchor.value = filePath
      return
    }
    if (isSelected(filePath)) {
      selected.value = selected.value.filter((id) => id !== filePath)
    } else {
      selected.value = [...selected.value, filePath]
    }
    anchor.value = filePath
  }

  function clear(): void {
    selected.value = []
    anchor.value = null
    resetScope()
  }

  /**
   * Apply a click / shift-click. `orderedIds` is the current loaded order.
   * Returns the effective action for affordances/tests.
   */
  function activate(filePath: string, orderedIds: string[], shiftKey = false): 'range' | 'toggle' {
    const anchorIndex = anchor.value !== null ? orderedIds.indexOf(anchor.value) : -1
    const targetIndex = orderedIds.indexOf(filePath)

    // Shift-click on the anchor itself narrows the range to just the anchor
    // (classic `selectRangeFromAnchor`), rather than toggling it off.
    if (shiftKey && anchor.value !== null && anchorIndex !== -1 && targetIndex !== -1) {
      const start = Math.min(anchorIndex, targetIndex)
      const end = Math.max(anchorIndex, targetIndex)
      // A shift-click replaces the selection with the new range derived from
      // the original anchor, matching the legacy BulkManager behaviour.
      resetScope()
      selected.value = orderedIds.slice(start, end + 1)
      return 'range'
    }

    // Shift-click without a valid anchor falls back to a plain toggle and
    // becomes the new anchor; so does a plain click.
    if (shiftKey && anchor.value !== null && (anchorIndex === -1 || targetIndex === -1)) {
      if (scope.value) {
        if (!scopeExcludedSet.value.has(filePath)) {
          scopeExcluded.value = [...scopeExcluded.value, filePath]
        }
      } else if (!isSelected(filePath)) {
        selected.value = [...selected.value, filePath]
      }
      anchor.value = filePath
      return 'toggle'
    }

    toggle(filePath)
    return 'toggle'
  }

  function selectIds(ids: string[], additive = true): void {
    if (scope.value) resetScope()
    if (!additive) {
      selected.value = [...new Set(ids)]
      anchor.value = ids[0] ?? null
      return
    }
    const next = new Set(selected.value)
    for (const id of ids) next.add(id)
    selected.value = [...next]
    if (anchor.value === null && ids.length > 0) anchor.value = ids[0]
  }

  /**
   * Select every item matching the current filter set. `loadPaths` is only
   * called when an action needs the concrete keys; the local total drives the
   * count until then.
   */
  function selectAllMatching(key: string, total: number, loadPaths: () => Promise<string[]>): void {
    if (total <= 0) {
      clear()
      return
    }
    selected.value = []
    anchor.value = null
    scopeExcluded.value = []
    scopePathsPromise = null
    scope.value = { key, count: total, loadPaths }
  }

  function selectAllLoaded(orderedIds: string[]): void {
    selectIds(orderedIds, true)
  }

  /** Resolve the concrete keys for the current selection (lazy for scoped selection). */
  async function resolvePaths(): Promise<string[]> {
    const activeScope = scope.value
    if (!activeScope) return [...selected.value]

    if (!scopePathsPromise) {
      const pending = Promise.resolve()
        .then(() => activeScope.loadPaths())
        .then((paths) => Array.from(new Set((paths || []).filter(Boolean))))
      let tracked: Promise<string[]>
      tracked = pending.catch((error) => {
        if (scopePathsPromise === tracked) scopePathsPromise = null
        throw error
      })
      scopePathsPromise = tracked
    }
    const paths = await scopePathsPromise
    if (scope.value?.key !== activeScope.key) return []
    if (!scopeExcluded.value.length) return paths
    const excluded = new Set(scopeExcluded.value)
    return paths.filter((path) => !excluded.has(path))
  }

  function removeSelected(filePath: string): void {
    if (scope.value) {
      if (!scopeExcludedSet.value.has(filePath)) {
        scopeExcluded.value = [...scopeExcluded.value, filePath]
      }
      if (anchor.value === filePath) anchor.value = null
      return
    }
    selected.value = selected.value.filter((id) => id !== filePath)
    if (anchor.value === filePath) anchor.value = selected.value[0] ?? null
  }

  return {
    bulkMode,
    selected,
    selectedSet,
    anchor,
    scope,
    scopeExcluded,
    allMatching,
    scopeKey,
    scopeCount,
    count,
    isSelected,
    enterBulk,
    exitBulk,
    toggleBulk,
    toggle,
    clear,
    activate,
    selectIds,
    selectAllMatching,
    selectAllLoaded,
    resolvePaths,
    removeSelected,
  }
})
