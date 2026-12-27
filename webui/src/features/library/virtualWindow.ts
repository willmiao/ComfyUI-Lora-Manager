/**
 * Pure math for windowed (random-access page) loading and stateless virtual row
 * scrolling with a bounded DOM spacer height.
 *
 * Chromium/Blink clamps layout heights / scrollHeight at 33,554,428 px (measured).
 * A 200k-item library in 2 columns at a 390px row pitch needs ~39,000,000 px, which
 * exceeds that ceiling. When total logical height exceeds MAX_SPACER_PX (16M px),
 * the DOM spacer uses MAX_SPACER_PX and maps scrollTop proportionally to logical
 * scroll offsets. Rendered rows are positioned inside the spacer relative to the
 * current DOM scrollTop (`dom + rowLogicalTop - logicalOffset`), so row pitch on
 * screen remains exact 1:1 pixels (no vertical compression of cards) while the
 * scrollbar thumb and native keyboard scrolling stay stateless and drift-free.
 */

export const MAX_SPACER_PX = 16_000_000

export interface SpacerMetrics {
  isCompressed: boolean
  spacerHeightPx: number
  maxDomScrollPx: number
  maxLogicalOffsetPx: number
  totalLogicalHeightPx: number
}

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min
  return Math.min(Math.max(value, min), max)
}

export function pagesForItemRange(
  startIndex: number,
  endIndexExclusive: number,
  pageSize: number,
  prefetchPages = 2,
  totalPages?: number,
): number[] {
  const size = Math.max(1, Math.floor(pageSize) || 1)
  const start = Math.max(0, Math.floor(startIndex))
  const end = Math.max(start + 1, Math.floor(endIndexExclusive))
  let first = Math.max(1, Math.floor(start / size) + 1 - prefetchPages)
  let last = Math.max(first, Math.floor((end - 1) / size) + 1 + prefetchPages)
  if (totalPages && totalPages > 0) {
    last = Math.min(totalPages, last)
    first = Math.min(first, last)
  }
  const MAX_ACTIVE_PAGES = 64
  if (last - first + 1 > MAX_ACTIVE_PAGES) {
    last = first + MAX_ACTIVE_PAGES - 1
    if (totalPages && totalPages > 0) last = Math.min(last, totalPages)
  }
  const pages: number[] = []
  for (let p = first; p <= last; p++) pages.push(p)
  return pages
}

export function computeSpacerMetrics(totalRows: number, pitchPx: number, viewportHeightPx: number): SpacerMetrics {
  const rows = Math.max(0, Math.ceil(totalRows))
  const pitch = Math.max(1, pitchPx)
  const vh = Math.max(1, viewportHeightPx)
  const totalHeight = rows * pitch
  if (totalHeight <= MAX_SPACER_PX) {
    return {
      isCompressed: false,
      spacerHeightPx: totalHeight,
      maxDomScrollPx: Math.max(0, totalHeight - vh),
      maxLogicalOffsetPx: Math.max(0, totalHeight - vh),
      totalLogicalHeightPx: totalHeight,
    }
  }
  const spacer = MAX_SPACER_PX
  return {
    isCompressed: true,
    spacerHeightPx: spacer,
    maxDomScrollPx: Math.max(1, spacer - vh),
    maxLogicalOffsetPx: Math.max(0, totalHeight - vh),
    totalLogicalHeightPx: totalHeight,
  }
}

export function logicalFromDom(domScrollPx: number, m: SpacerMetrics): number {
  if (m.maxDomScrollPx <= 0 || m.maxLogicalOffsetPx <= 0) return 0
  return clamp(clamp(domScrollPx, 0, m.maxDomScrollPx) / m.maxDomScrollPx, 0, 1) * m.maxLogicalOffsetPx
}

export function domFromLogical(logicalOffsetPx: number, m: SpacerMetrics): number {
  if (m.maxLogicalOffsetPx <= 0 || m.maxDomScrollPx <= 0) return 0
  return clamp(clamp(logicalOffsetPx, 0, m.maxLogicalOffsetPx) / m.maxLogicalOffsetPx, 0, 1) * m.maxDomScrollPx
}

export function visibleRowWindow(
  logicalOffsetPx: number,
  viewportHeightPx: number,
  pitchPx: number,
  totalRows: number,
  overscanRows = 4,
): { startRow: number; endRow: number; firstVisibleRow: number; lastVisibleRowExclusive: number } {
  const rows = Math.max(0, Math.floor(totalRows))
  if (rows === 0) return { startRow: 0, endRow: 0, firstVisibleRow: 0, lastVisibleRowExclusive: 0 }
  const pitch = Math.max(1, pitchPx)
  const vh = Math.max(1, viewportHeightPx)
  const logical = clamp(logicalOffsetPx, 0, Math.max(0, rows * pitch - 1))
  const firstVisible = Math.min(rows - 1, Math.floor(logical / pitch))
  const lastVisibleExcl = Math.min(rows, Math.max(firstVisible + 1, Math.ceil((logical + vh) / pitch)))
  const startRow = Math.max(0, firstVisible - overscanRows)
  const endRow = Math.min(rows, lastVisibleExcl + overscanRows)
  return { startRow, endRow, firstVisibleRow: firstVisible, lastVisibleRowExclusive: lastVisibleExcl }
}


/**
 * Leading + trailing throttle for virtual window range updates. During fast
 * scrollbar drags `rowWindow` can change on every frame (~60 Hz); throttling to
 * one commit per `intervalMs` prevents `useQueries` from subscribing to and
 * fetching intermediate windows the user is merely passing through, while the
 * trailing timer guarantees the final resting position is always committed.
 */
export function createRangeThrottle<T>(
  intervalMs: number,
  emit: (value: T) => void,
): { push: (value: T) => void; flush: () => void; cancel: () => void } {
  let lastEmitAt = 0
  let pending: T | null = null
  let hasPending = false
  let timer: ReturnType<typeof setTimeout> | null = null

  function flush(): void {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (!hasPending) return
    const value = pending as T
    pending = null
    hasPending = false
    lastEmitAt = Date.now()
    emit(value)
  }

  function push(value: T): void {
    const now = Date.now()
    if (timer === null && now - lastEmitAt >= intervalMs) {
      lastEmitAt = now
      emit(value)
      return
    }
    pending = value
    hasPending = true
    if (timer === null) {
      const wait = Math.max(0, intervalMs - (now - lastEmitAt))
      timer = setTimeout(flush, wait)
    }
  }

  function cancel(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending = null
    hasPending = false
  }

  return { push, flush, cancel }
}
