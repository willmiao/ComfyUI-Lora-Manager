import { describe, expect, it } from 'vitest'
import { computeGridColumns } from '@/features/library/gridDensity'

describe('library grid density columns', () => {
  it('keeps the base responsive container thresholds', () => {
    expect(computeGridColumns(519, 'default', 800)).toBe(2)
    expect(computeGridColumns(520, 'default', 800)).toBe(3)
    expect(computeGridColumns(760, 'default', 1100)).toBe(4)
    expect(computeGridColumns(1020, 'default', 1400)).toBe(5)
    expect(computeGridColumns(1020, 'compact', 2500)).toBe(5)
  })

  it('makes default, medium and compact progressively denser at desktop sizes', () => {
    // 1440 CSS viewport (1142px grid): medium already splits into 6 columns.
    expect(computeGridColumns(1142, 'default', 1440)).toBe(5)
    expect(computeGridColumns(1142, 'medium', 1440)).toBe(6)
    expect(computeGridColumns(1142, 'compact', 1440)).toBe(6)

    // 1600px: 5 / 6 / 7 columns.
    expect(computeGridColumns(1302, 'default', 1600)).toBe(5)
    expect(computeGridColumns(1302, 'medium', 1600)).toBe(6)
    expect(computeGridColumns(1302, 'compact', 1600)).toBe(7)

    // 1920px: 6 / 7 / 8 columns.
    expect(computeGridColumns(1622, 'default', 1920)).toBe(6)
    expect(computeGridColumns(1622, 'medium', 1920)).toBe(7)
    expect(computeGridColumns(1622, 'compact', 1920)).toBe(8)

    // 2K / 2560px capped grid (2024px): 7 / 8 / 9 columns.
    expect(computeGridColumns(2024, 'default', 2560)).toBe(7)
    expect(computeGridColumns(2024, 'medium', 2560)).toBe(8)
    expect(computeGridColumns(2024, 'compact', 2560)).toBe(9)
  })

  it('keeps the 2K 2348px CSS viewport (Brave at 109%) distinct as well', () => {
    expect(computeGridColumns(2024, 'default', 2348)).toBe(7)
    expect(computeGridColumns(2024, 'medium', 2348)).toBe(8)
    expect(computeGridColumns(2024, 'compact', 2348)).toBe(9)
  })

  it('keeps 1760px and 2200px tier boundaries stable', () => {
    expect(computeGridColumns(1462, 'default', 1759)).toBe(5)
    expect(computeGridColumns(1462, 'default', 1760)).toBe(6)
    expect(computeGridColumns(1462, 'medium', 1760)).toBe(7)
    expect(computeGridColumns(1462, 'compact', 1760)).toBe(8)
    expect(computeGridColumns(1902, 'default', 2200)).toBe(7)
    expect(computeGridColumns(1902, 'medium', 2200)).toBe(8)
    expect(computeGridColumns(1902, 'compact', 2200)).toBe(9)
  })

  it('narrows columns when the docked inspector reduces the grid', () => {
    expect(computeGridColumns(1270, 'default', 1920)).toBe(6)
    expect(computeGridColumns(1270, 'medium', 1920)).toBe(6)
    expect(computeGridColumns(1270, 'compact', 1920)).toBe(7)
  })

  it('keeps compact at least as dense as default and medium', () => {
    for (const viewport of [1280, 1440, 1600, 1760, 1920, 2200, 2348, 2560]) {
      for (const width of [1142, 1302, 1462, 1622, 1704, 1904, 2024]) {
        const compact = computeGridColumns(width, 'compact', viewport)
        const medium = computeGridColumns(width, 'medium', viewport)
        const def = computeGridColumns(width, 'default', viewport)
        expect(compact).toBeGreaterThanOrEqual(medium)
        expect(compact).toBeGreaterThanOrEqual(def)
        expect(medium).toBeGreaterThanOrEqual(def)
      }
    }
  })
})
