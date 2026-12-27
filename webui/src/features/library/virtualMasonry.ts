import type { LoraModel } from '@/api/types'

export interface MasonryPosition {
  index: number
  key: string
  col: number
  top: number
  size: number
}

export interface MasonryRenderedEntry {
  index: number
  key: string
  col: number
  leftPx: number
  topPx: number
  widthPx: number
}

/**
 * Pure cover-height + chrome estimate matching ModelCard's masonry coverStyle
 * (`w = Number(width || 4) || 4`, `h = Number(height || 5) || 5`). Exact heights
 * are patched via `measureAt` as ResizeObserver reports real DOM card sizes.
 */
export function estimateMasonryItemHeight(
  model: Pick<LoraModel, 'width' | 'height'> | null | undefined,
  cardWidthPx: number,
  chromeHeightPx: number,
): number {
  const w = Number(model?.width || 4) || 4
  const h = Number(model?.height || 5) || 5
  const ratio = h > 0 && w > 0 ? h / w : 1.25
  return Math.max(60, cardWidthPx * ratio + chromeHeightPx)
}

/**
 * Incremental shortest-column masonry layout over a contiguous loaded prefix.
 * Appending items only touches new positions; measuring a card patches its
 * height and shifts only later items in the same lane, never reassigning lanes.
 */
export class IncrementalMasonryLayout {
  readonly positions: MasonryPosition[] = []
  private lanePositions: MasonryPosition[][] = []
  private laneEnds: number[] = []
  private columns: number
  private gapPx: number
  private laidOutCount = 0
  private firstKey: string | null = null

  constructor(columns = 4, gapPx = 14) {
    this.columns = Math.max(1, Math.floor(columns) || 1)
    this.gapPx = gapPx
    this.resetColumns(columns)
  }

  get laidOutLength(): number {
    return this.laidOutCount
  }

  get columnCount(): number {
    return this.columns
  }

  get totalHeightPx(): number {
    if (!this.positions.length) return 0
    return Math.max(0, Math.max(...this.laneEnds) - this.gapPx)
  }

  resetColumns(columns: number): void {
    this.columns = Math.max(1, Math.floor(columns) || 1)
    this.lanePositions = Array.from({ length: this.columns }, () => [])
    this.laneEnds = new Array<number>(this.columns).fill(0)
  }

  /** Change column count and drop all placed positions. */
  setColumns(columns: number): void {
    this.resetColumns(columns)
    this.positions.length = 0
    this.laidOutCount = 0
    this.firstKey = null
  }

  clear(): void {
    this.positions.length = 0
    this.resetColumns(this.columns)
    this.laidOutCount = 0
    this.firstKey = null
  }

  /**
   * Append any newly loaded items to positions. If the item list was replaced
   * (filter change, refresh, or prefix shrink) or column count changed, rebuild
   * positions from scratch and report `rebuilt: true` so caller can reset scroll.
   */
  ensureLaidOut(
    items: Array<{ file_path: string; width?: number | null; height?: number | null }>,
    cardWidthPx: number,
    chromeHeightPx: number,
    keyOf: (item: { file_path: string }, index: number) => string = (item) => item.file_path,
  ): { rebuilt: boolean; appended: number } {
    const nextFirstKey = items.length > 0 ? keyOf(items[0]!, 0) : null
    // Same length + same first key is not enough: an in-place removal, reorder,
    // or file_path change (e.g. moving cards while root is recursive) can keep
    // both unchanged while invalidating already placed positions and keys.
    let prefixMismatch = false
    const checkCount = Math.min(this.laidOutCount, items.length)
    for (let i = 0; i < checkCount; i++) {
      if (this.positions[i]?.key !== keyOf(items[i]!, i)) {
        prefixMismatch = true
        break
      }
    }
    const replaced =
      items.length < this.laidOutCount ||
      prefixMismatch ||
      (this.laidOutCount > 0 && nextFirstKey !== this.firstKey)
    if (replaced) {
      this.clear()
    }
    if (items.length === 0) {
      this.firstKey = null
      return { rebuilt: replaced, appended: 0 }
    }
    const start = this.laidOutCount
    this.firstKey = nextFirstKey
    for (let i = this.laidOutCount; i < items.length; i++) {
      const item = items[i]!
      let bestCol = 0
      let bestEnd = this.laneEnds[0] ?? 0
      for (let c = 1; c < this.columns; c++) {
        const end = this.laneEnds[c] ?? 0
        if (end < bestEnd) {
          bestEnd = end
          bestCol = c
        }
      }
      const size = estimateMasonryItemHeight(item, cardWidthPx, chromeHeightPx)
      const pos: MasonryPosition = {
        index: i,
        key: keyOf(item, i),
        col: bestCol,
        top: this.laneEnds[bestCol] ?? 0,
        size,
      }
      this.positions.push(pos)
      this.lanePositions[bestCol]!.push(pos)
      this.laneEnds[bestCol] = pos.top + pos.size + this.gapPx
      this.laidOutCount++
    }
    return { rebuilt: replaced, appended: items.length - start }
  }

  /** Rebuild every position (e.g. after column-count or container-width change). */
  rebuildAll(
    items: Array<{ file_path: string; width?: number | null; height?: number | null }>,
    cardWidthPx: number,
    chromeHeightPx: number,
    keyOf: (item: { file_path: string }, index: number) => string = (item) => item.file_path,
  ): void {
    this.clear()
    this.ensureLaidOut(items, cardWidthPx, chromeHeightPx, keyOf)
  }

  /**
   * Apply a measured DOM height for `index` and shift downstream items in the
   * same lane by the delta. Returns true if layout geometry changed.
   */
  measureAt(index: number, actualHeightPx: number): boolean {
    if (index < 0 || index >= this.laidOutCount || !(actualHeightPx > 0)) return false
    const pos = this.positions[index]
    if (!pos) return false
    const delta = actualHeightPx - pos.size
    if (Math.abs(delta) < 0.5) return false
    pos.size = actualHeightPx

    const laneList = this.lanePositions[pos.col]!
    // Binary search laneList by `index` for O(log n + shifted) cost.
    let lo = 0
    let hi = laneList.length - 1
    let found = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const val = laneList[mid]!.index
      if (val === index) {
        found = mid
        break
      }
      if (val < index) lo = mid + 1
      else hi = mid - 1
    }
    const startIdx = found >= 0 ? found + 1 : 0
    for (let i = startIdx; i < laneList.length; i++) {
      laneList[i]!.top += delta
    }
    this.laneEnds[pos.col] = (this.laneEnds[pos.col] ?? 0) + delta
    return true
  }

  /** Return rendered window slice (visible + overscan) with pixel geometry. */
  visibleEntries(
    scrollTopPx: number,
    viewportHeightPx: number,
    overscanPx: number,
    cardWidthPx: number,
  ): MasonryRenderedEntry[] {
    const minY = Math.max(0, scrollTopPx - overscanPx)
    const maxY = scrollTopPx + viewportHeightPx + overscanPx
    const colStep = cardWidthPx + this.gapPx
    const out: MasonryRenderedEntry[] = []
    for (let c = 0; c < this.columns; c++) {
      const list = this.lanePositions[c]!
      if (!list.length) continue
      // First item whose bottom >= minY.
      let lo = 0
      let hi = list.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        const p = list[mid]!
        if (p.top + p.size >= minY) hi = mid
        else lo = mid + 1
      }
      for (let i = lo; i < list.length; i++) {
        const p = list[i]!
        if (p.top > maxY) break
        out.push({
          index: p.index,
          key: p.key,
          col: c,
          leftPx: c * colStep,
          topPx: p.top,
          widthPx: cardWidthPx,
        })
      }
    }
    return out
  }
}
