import { describe, expect, it } from 'vitest'
import {
  MAX_SPACER_PX,
  computeSpacerMetrics,
  domFromLogical,
  logicalFromDom,
  pagesForItemRange,
  visibleRowWindow,
} from '@/features/library/virtualWindow'

describe('pagesForItemRange', () => {
  it('covers item range plus prefetch pages and clamps to totalPages', () => {
    expect(pagesForItemRange(0, 120, 60, 1)).toEqual([1, 2, 3])
    expect(pagesForItemRange(1000, 1120, 60, 2)).toEqual([15, 16, 17, 18, 19, 20, 21])
    expect(pagesForItemRange(500, 560, 60, 2, 10)).toEqual([7, 8, 9, 10])
    expect(pagesForItemRange(59_900, 60_000, 60, 2, 10)).toEqual([10])
  })

  it('never returns empty page list for non-zero range and caps runaway ranges', () => {
    expect(pagesForItemRange(0, 1, 60, 0, 1)).toEqual([1])
    expect(pagesForItemRange(0, 10_000_000, 60, 0).length).toBeLessThanOrEqual(64)
  })
})

describe('stateless bounded spacer mapping', () => {
  it('is exact 1:1 below threshold and proportional above it (200k in 2 cols)', () => {
    const native = computeSpacerMetrics(2000, 390, 1000) // 780k px
    expect(native.isCompressed).toBe(false)
    expect(logicalFromDom(12345, native)).toBe(12345)
    expect(domFromLogical(12345, native)).toBe(12345)

    // 200k items in 2 columns = 100,000 rows * 390px = 39,000,000 px > browser cap
    const huge = computeSpacerMetrics(100_000, 390, 900)
    expect(huge.isCompressed).toBe(true)
    expect(huge.spacerHeightPx).toBe(MAX_SPACER_PX)
    expect(huge.spacerHeightPx).toBeLessThan(33_554_428)
    expect(huge.maxLogicalOffsetPx).toBe(39_000_000 - 900)

    // Round-trip proportional mapping stays consistent at arbitrary positions
    for (const ratio of [0, 0.001, 0.13, 0.5, 0.87, 0.999, 1]) {
      const dom = huge.maxDomScrollPx * ratio
      const logical = logicalFromDom(dom, huge)
      expect(logical).toBeCloseTo(huge.maxLogicalOffsetPx * ratio, 3)
      expect(domFromLogical(logical, huge)).toBeCloseTo(dom, 3)
    }
  })

  it('computes visible row window with overscan clamped to list bounds', () => {
    expect(visibleRowWindow(0, 900, 390, 100, 5)).toEqual({
      startRow: 0, endRow: 8, firstVisibleRow: 0, lastVisibleRowExclusive: 3,
    })
    const bottom = visibleRowWindow(39_000_000 - 900, 900, 390, 100_000, 5)
    expect(bottom.endRow).toBe(100_000)
    expect(bottom.lastVisibleRowExclusive).toBe(100_000)
  })
})
