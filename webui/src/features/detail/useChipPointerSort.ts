import { computed, onScopeDispose, ref, type Ref } from 'vue'

export interface ChipSortDragState {
  fromIndex: number
  insertIndex: number
  pointerX: number
  pointerY: number
  offsetX: number
  offsetY: number
  width: number
  height: number
  word: string
}

export interface UseChipPointerSortOptions {
  items: Ref<string[]>
  /** Attribute marking rendered chip elements used for hit-testing (e.g. data-trigger-sort-chip). */
  chipAttr: string
  /** CSS selector for the dragged chip card (e.g. .lm-trig-edit-chip). */
  itemSelector: string
  isDisabled?: () => boolean
  onCommit?: () => void
}

/**
 * Pointer drag-and-drop reorder shared by Trigger Words and Tags inline editors:
 * 5px lift threshold, placeholder slot, pointer-following ghost, Esc/pointercancel
 * snapshot restore, and swallowing the trailing click after drop.
 */
export function useChipPointerSort(opts: UseChipPointerSortOptions) {
  const listEl = ref<HTMLElement | null>(null)
  const sortDrag = ref<ChipSortDragState | null>(null)
  let pendingSort: {
    fromIndex: number
    startX: number
    startY: number
    pointerId: number
    itemEl: HTMLElement
  } | null = null
  let sortSnapshot: string[] = []

  const renderSlots = computed<Array<{ key: string; isPlaceholder: boolean; sourceIndex: number }>>(() => {
    const total = opts.items.value.length
    const drag = sortDrag.value
    if (!drag) {
      return Array.from({ length: total }, (_, index) => ({
        key: `chip-${index}`,
        isPlaceholder: false,
        sourceIndex: index,
      }))
    }
    const others: Array<{ key: string; isPlaceholder: boolean; sourceIndex: number }> = []
    for (let index = 0; index < total; index++) {
      if (index === drag.fromIndex) continue
      others.push({ key: `chip-${index}`, isPlaceholder: false, sourceIndex: index })
    }
    const insertAt = Math.max(0, Math.min(others.length, drag.insertIndex))
    others.splice(insertAt, 0, { key: 'drop-placeholder', isPlaceholder: true, sourceIndex: -1 })
    return others
  })

  function isActive(): boolean {
    return Boolean(sortDrag.value || pendingSort)
  }

  function cleanup(): void {
    pendingSort = null
    sortDrag.value = null
    sortSnapshot = []
    document.removeEventListener('pointermove', onPointerMove, true)
    document.removeEventListener('pointerup', onPointerUp, true)
    document.removeEventListener('pointercancel', onPointerCancel, true)
    if (typeof window !== 'undefined') window.removeEventListener('blur', onWindowBlur)
    if (typeof document !== 'undefined') document.body.style.userSelect = ''
  }

  function updateInsertIndex(pointerX: number, pointerY: number): void {
    const drag = sortDrag.value
    const container = listEl.value
    if (!drag || !container) return
    const others = Array.from(
      container.querySelectorAll<HTMLElement>(`[${opts.chipAttr}]`),
    ).filter((el) => Number(el.getAttribute('data-source-index')) !== drag.fromIndex)
    if (!others.length) {
      drag.insertIndex = 0
      return
    }
    let insertAfterPos = -1
    for (let pos = 0; pos < others.length; pos++) {
      const rect = others[pos]!.getBoundingClientRect()
      if (pointerY < rect.top) {
        insertAfterPos = pos - 1
        break
      }
      if (pointerY <= rect.bottom && pointerX < rect.left + rect.width / 2) {
        insertAfterPos = pos - 1
        break
      }
      insertAfterPos = pos
    }
    drag.insertIndex = Math.max(0, insertAfterPos + 1)
  }

  function onHandlePointerDown(index: number, event: PointerEvent): void {
    if (typeof event.button === 'number' && event.button !== 0) return
    if (sortDrag.value || pendingSort || opts.isDisabled?.()) return
    const handle = event.currentTarget as HTMLElement | null
    const itemEl = handle?.closest<HTMLElement>(opts.itemSelector)
    if (!itemEl) return
    cleanup()
    pendingSort = {
      fromIndex: index,
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      itemEl,
    }
    sortSnapshot = [...opts.items.value]
    document.addEventListener('pointermove', onPointerMove, true)
    document.addEventListener('pointerup', onPointerUp, true)
    document.addEventListener('pointercancel', onPointerCancel, true)
    if (typeof window !== 'undefined') window.addEventListener('blur', onWindowBlur)
  }

  function onPointerMove(event: PointerEvent): void {
    if (pendingSort) {
      const pending = pendingSort
      const dx = event.clientX - pending.startX
      const dy = event.clientY - pending.startY
      if (Math.hypot(dx, dy) < 5) return
      const rect = pending.itemEl.getBoundingClientRect()
      event.preventDefault()
      pendingSort = null
      sortDrag.value = {
        fromIndex: pending.fromIndex,
        insertIndex: pending.fromIndex,
        pointerX: event.clientX,
        pointerY: event.clientY,
        offsetX: pending.startX - rect.left,
        offsetY: pending.startY - rect.top,
        width: rect.width || 160,
        height: rect.height || 32,
        word: opts.items.value[pending.fromIndex] || '',
      }
      document.body.style.userSelect = 'none'
      updateInsertIndex(event.clientX, event.clientY)
      return
    }
    const drag = sortDrag.value
    if (!drag) return
    event.preventDefault()
    drag.pointerX = event.clientX
    drag.pointerY = event.clientY
    updateInsertIndex(event.clientX, event.clientY)
  }

  function onPointerUp(): void {
    finishSort(true)
  }

  function onPointerCancel(): void {
    finishSort(false)
  }

  function onWindowBlur(): void {
    finishSort(false)
  }

  function finishSort(commit: boolean): void {
    const drag = sortDrag.value
    const hadPending = Boolean(pendingSort)
    const snapshot = [...sortSnapshot]
    cleanup()
    if (!drag) {
      void hadPending
      return
    }
    if (commit) {
      const effective = snapshot.length ? snapshot : opts.items.value
      const others = effective.map((_, index) => index).filter((index) => index !== drag.fromIndex)
      const insertAt = Math.max(0, Math.min(others.length, drag.insertIndex))
      const orderedIndices = [
        ...others.slice(0, insertAt),
        drag.fromIndex,
        ...others.slice(insertAt),
      ]
      opts.items.value = orderedIndices.map((index) => effective[index] ?? '')
      opts.onCommit?.()
    }
    sortSnapshot = []
    const swallowClick = (clickEvent: Event) => {
      clickEvent.preventDefault()
      clickEvent.stopPropagation()
    }
    document.addEventListener('click', swallowClick, true)
    setTimeout(() => document.removeEventListener('click', swallowClick, true), 0)
  }

  onScopeDispose(() => cleanup())

  return { listEl, sortDrag, renderSlots, isActive, cleanup, onHandlePointerDown, finishSort }
}
