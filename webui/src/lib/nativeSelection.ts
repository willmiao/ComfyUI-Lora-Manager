const NON_CLEARING_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .select-text'

/** Collapse any non-empty native document text selection, if supported. */
export function clearNativeTextSelection(): void {
  try {
    const selection = window.getSelection?.()
    if (selection && !selection.isCollapsed) selection.removeAllRanges()
  } catch {
    // Selection API may be unavailable in non-browser environments.
  }
}

export function shouldClearNativeSelectionOnPointerDown(event: PointerEvent): boolean {
  if (event.type !== 'pointerdown' || event.button !== 0 || event.shiftKey) return false
  const target = event.target
  if (target instanceof Element && target.closest(NON_CLEARING_SELECTOR)) return false
  return true
}

export function handleNativeSelectionPointerDown(event: PointerEvent): void {
  if (!shouldClearNativeSelectionOnPointerDown(event)) return
  clearNativeTextSelection()
}

/**
 * Capture-phase window guard for leftover native text selection. Blank grid
 * areas and Reka layers preventDefault pointer/mousedown, buttons and cards
 * never collapse a selection natively, and `.stop` modifiers block bubbling;
 * a capture listener handles all of them without touching default actions or
 * event propagation.
 */
export function installNativeSelectionGuard(target: Window = window): () => void {
  target.addEventListener('pointerdown', handleNativeSelectionPointerDown, true)
  return () => target.removeEventListener('pointerdown', handleNativeSelectionPointerDown, true)
}
