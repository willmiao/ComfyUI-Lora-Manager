import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

/**
 * Selection model for bulk mode. Mirrors the legacy BulkManager's range rules:
 * a plain click toggles the card and becomes the anchor; shift-click from an
 * anchor re-derives the selected range and drops selections outside it.
 * Selection is keyed by `file_path` so it survives filtering the loaded pages.
 */
export const useSelectionStore = defineStore('selection', () => {
  const bulkMode = ref(false)
  const selected = ref<string[]>([])
  const anchor = ref<string | null>(null)

  const count = computed(() => selected.value.length)
  const selectedSet = computed(() => new Set(selected.value))

  function isSelected(filePath: string): boolean {
    return selectedSet.value.has(filePath)
  }

  function enterBulk(): void {
    bulkMode.value = true
  }

  function exitBulk(): void {
    bulkMode.value = false
    selected.value = []
    anchor.value = null
  }

  function toggleBulk(): void {
    if (bulkMode.value) exitBulk()
    else enterBulk()
  }

  function toggle(filePath: string): void {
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
      selected.value = orderedIds.slice(start, end + 1)
      return 'range'
    }

    // Shift-click without a valid anchor falls back to a plain toggle and
    // becomes the new anchor; so does a plain click.
    if (shiftKey && anchor.value !== null && (anchorIndex === -1 || targetIndex === -1)) {
      selected.value = isSelected(filePath) ? selected.value : [...selected.value, filePath]
      anchor.value = filePath
      return 'toggle'
    }

    toggle(filePath)
    return 'toggle'
  }

  function selectIds(ids: string[], additive = true): void {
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

  function selectAllLoaded(orderedIds: string[]): void {
    selectIds(orderedIds, true)
  }

  function removeSelected(filePath: string): void {
    selected.value = selected.value.filter((id) => id !== filePath)
    if (anchor.value === filePath) anchor.value = selected.value[0] ?? null
  }

  return {
    bulkMode,
    selected,
    selectedSet,
    anchor,
    count,
    isSelected,
    enterBulk,
    exitBulk,
    toggleBulk,
    toggle,
    clear,
    activate,
    selectIds,
    selectAllLoaded,
    removeSelected,
  }
})
