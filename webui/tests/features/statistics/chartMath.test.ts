import { describe, expect, it } from 'vitest'
import { computeDonutArcs, computeLineChart, computeScatterLayout, computeStackedBars } from '@/features/statistics/chartMath'
import { formatBytes } from '@/features/statistics/utils'

describe('statistics chart math & formatters', () => {
  it('formats bytes across units and guards non-positive values', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(-5)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1024)).toBe('1.00 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.00 MB')
    expect(formatBytes(10 * 1024 ** 3)).toBe('10.0 GB')
  })

  it('computes donut arcs and percentages for positive segments only', () => {
    const { arcs, total } = computeDonutArcs([
      { label: 'A', value: 50, color: '#111' },
      { label: 'B', value: 0, color: '#222' },
      { label: 'C', value: 50, color: '#333' },
    ])
    expect(total).toBe(100)
    expect(arcs.length).toBe(2)
    expect(arcs[0]!.pct).toBeCloseTo(50)
    expect(arcs[0]!.dasharray).toBeTruthy()
  })

  it('stacks bars and scales line paths within bounds', () => {
    const stacked = computeStackedBars(['A', 'B'], [{ key: 's1', name: 'S1', color: '#abc', values: [2, 4] }])
    expect(stacked.rects.length).toBe(2)
    expect(stacked.xLabels.map((l) => l.label)).toEqual(['A', 'B'])

    const line = computeLineChart(['2026-01-01', '2026-01-02'], [{ key: 'l', name: 'L', color: '#abc', values: [1, 5] }])
    expect(line.series[0]!.pathD.startsWith('M')).toBe(true)
    expect(line.series[0]!.areaD).toContain('Z')
    expect(line.xLabels[0]!.label).toBe('01-01')
  })

  it('maps scatter points monotonically on log size and linear usage', () => {
    const { dots } = computeScatterLayout([
      { id: '1', name: 'small', size: 1, usageCount: 0, color: '#111' },
      { id: '2', name: 'big', size: 100, usageCount: 10, color: '#222' },
    ])
    expect(dots[1]!.cx).toBeGreaterThan(dots[0]!.cx)
    expect(dots[1]!.cy).toBeLessThan(dots[0]!.cy)
  })
})
