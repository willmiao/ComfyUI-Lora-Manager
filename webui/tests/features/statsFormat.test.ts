import { describe, expect, it } from 'vitest'
import {
  areaPath,
  deltaPercent,
  formatLastUsed,
  linePath,
  niceAxisMax,
  pickTickIndices,
  pluralize,
  toPlotPoints,
} from '@/features/statistics/statsFormat'

describe('statsFormat chart helpers', () => {
  it('builds monotone line and area paths with horizontal tangents', () => {
    const pts = [
      { x: 0, y: 100 },
      { x: 50, y: 40 },
      { x: 100, y: 100 },
    ]
    const d = linePath(pts)
    expect(d.startsWith('M 0 100')).toBe(true)
    expect(d).toContain('C 25 100, 25 40, 50 40')
    expect(areaPath(pts, 110)).toBe(`${d} L 100 110 L 0 110 Z`)
    expect(linePath([])).toBe('')
  })

  it('niceAxisMax produces integer ticks that cover max value', () => {
    const ticks = niceAxisMax(41, true)
    expect(ticks[0]).toBe(0)
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(41)
    expect(ticks.every((t) => Number.isInteger(t))).toBe(true)
    expect(niceAxisMax(0, true)[0]).toBe(0)
    expect(niceAxisMax(2, true)).toEqual([0, 1, 2])
    expect(niceAxisMax(1, true)).toEqual([0, 1])
    expect(niceAxisMax(3, true)).toEqual([0, 1, 2, 3])
  })

  it('pickTickIndices includes endpoints and respects maxTicks', () => {
    const idx = pickTickIndices(30, 7)
    expect(idx.length).toBeLessThanOrEqual(7)
    expect(idx[0]).toBe(0)
    expect(idx[idx.length - 1]).toBe(29)
    expect(pickTickIndices(4, 7)).toEqual([0, 1, 2, 3])
    expect(pickTickIndices(0, 7)).toEqual([])
  })

  it('toPlotPoints maps values onto pixel baseline', () => {
    const pts = toPlotPoints([0, 10, 5], 40, 140, 200, 20, 10)
    expect(pts[0]).toEqual({ x: 40, y: 200 })
    expect(pts[1]).toEqual({ x: 90, y: 20 })
    expect(pts[2]).toEqual({ x: 140, y: 110 })
  })

  it('deltaPercent, lastUsed labels and pluralization', () => {
    expect(deltaPercent(412, 349)).toBe(18)
    expect(deltaPercent(10, 0)).toBeNull()
    expect(formatLastUsed(null, { today: 'T', yesterday: 'Y' })).toBe('—')
    expect(pluralize(1, 'file', 'files')).toBe('1 file')
    expect(pluralize(3, 'file', 'files')).toBe('3 files')
  })
})
