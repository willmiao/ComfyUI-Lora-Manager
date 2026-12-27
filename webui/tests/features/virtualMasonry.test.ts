import { describe, expect, it } from 'vitest'
import { estimateMasonryItemHeight, IncrementalMasonryLayout } from '@/features/library/virtualMasonry'

function makeItems(count: number, start = 0) {
  return Array.from({ length: count }, (_, i) => {
    const idx = start + i
    return {
      file_path: `/recipes/r-${idx}.json`,
      width: 800,
      height: 600 + ((idx * 37) % 900),
    }
  })
}

function assertNoLaneOverlap(layout: IncrementalMasonryLayout, cols: number, gapPx = 14) {
  for (let c = 0; c < cols; c++) {
    const lane = layout.positions.filter((p) => p.col === c).sort((a, b) => a.top - b.top)
    for (let i = 1; i < lane.length; i++) {
      const prev = lane[i - 1]!
      const cur = lane[i]!
      expect(cur.top).toBeGreaterThanOrEqual(prev.top + prev.size + gapPx - 1e-6)
    }
  }
}

describe('IncrementalMasonryLayout', () => {
  it('estimates height using ModelCard fallback ratio 4:5 and chrome height', () => {
    expect(estimateMasonryItemHeight({ width: 800, height: 1200 }, 200, 100)).toBe(400)
    expect(estimateMasonryItemHeight({ width: undefined, height: undefined }, 200, 100)).toBe(350)
    expect(estimateMasonryItemHeight({ width: 0, height: 0 }, 200, 100)).toBe(350)
  })

  it('assigns shortest lanes incrementally and never moves previously placed items on append', () => {
    const layout = new IncrementalMasonryLayout(4, 14)
    const first = makeItems(240)
    const all = [...first, ...makeItems(360, 240)]
    layout.ensureLaidOut(first, 250, 108)
    expect(layout.laidOutLength).toBe(240)
    assertNoLaneOverlap(layout, 4)
    const snapshot = layout.positions.map((p) => ({ ...p }))

    layout.ensureLaidOut(all, 250, 108)
    expect(layout.laidOutLength).toBe(600)
    for (let i = 0; i < snapshot.length; i++) {
      expect(layout.positions[i]).toEqual(snapshot[i])
    }
    assertNoLaneOverlap(layout, 4)
  })

  it('measureAt shifts only downstream items in the same lane by delta and keeps no-overlap invariant', () => {
    const layout = new IncrementalMasonryLayout(3, 14)
    const items = makeItems(300)
    layout.ensureLaidOut(items, 250, 108)

    const targetIdx = 10
    const target = layout.positions[targetIdx]!
    const sameLaneBefore = layout.positions
      .filter((p) => p.col === target.col && p.index > targetIdx)
      .map((p) => ({ index: p.index, top: p.top }))
    const otherLaneBefore = layout.positions
      .filter((p) => p.col !== target.col)
      .map((p) => ({ index: p.index, top: p.top }))
    const oldSize = target.size
    const newSize = oldSize + 73

    expect(layout.measureAt(targetIdx, newSize)).toBe(true)
    expect(layout.positions[targetIdx]!.size).toBe(newSize)
    for (const before of sameLaneBefore) {
      expect(layout.positions[before.index]!.top).toBeCloseTo(before.top + 73, 6)
    }
    for (const before of otherLaneBefore) {
      expect(layout.positions[before.index]!.top).toBe(before.top)
    }
    // Repeated identical measurement is a no-op.
    expect(layout.measureAt(targetIdx, newSize)).toBe(false)
    assertNoLaneOverlap(layout, 3)
  })

  it('visibleEntries matches brute-force window query across deep jumps and bottom bounds', () => {
    const cols = 5
    const layout = new IncrementalMasonryLayout(cols, 14)
    layout.ensureLaidOut(makeItems(5000), 260, 108)
    const cardW = 260
    const vh = 1000
    const overscan = 800
    const scrollOffsets = [0, 1, 300, 2500, 12345, layout.totalHeightPx - 2000, layout.totalHeightPx - vh, 0]

    for (const scrollTop of scrollOffsets) {
      const entries = layout.visibleEntries(scrollTop, vh, overscan, cardW)
      const expected = layout.positions.filter((p) => {
        const bottom = p.top + p.size
        return bottom >= Math.max(0, scrollTop - overscan) && p.top <= scrollTop + vh + overscan
      })
      expect(entries.length).toBe(expected.length)
      expect(entries.length).toBeLessThan(300)
      for (const e of entries) {
        expect(e.leftPx).toBeCloseTo(e.col * (cardW + 14), 6)
        expect(e.widthPx).toBe(cardW)
      }
    }
  })

  it('resets cleanly when the item list is replaced by a different filter or shrunk prefix', () => {
    const layout = new IncrementalMasonryLayout(4, 14)
    layout.ensureLaidOut(makeItems(300), 250, 108)
    const replacement = makeItems(40).map((m, i) => ({ ...m, file_path: `/other/${i}.json` }))
    const res = layout.ensureLaidOut(replacement, 250, 108)
    expect(res.rebuilt).toBe(true)
    expect(layout.laidOutLength).toBe(40)
    expect(layout.positions[0]!.key).toBe('/other/0.json')
    assertNoLaneOverlap(layout, 4)
  })

  it('rebuilds when middle items change file_path or reorder with identical length and first key', () => {
    const layout = new IncrementalMasonryLayout(4, 14)
    const original = makeItems(120)
    layout.ensureLaidOut(original, 250, 108)

    // Moving items within a recursive root keeps them in the list but rewrites
    // file_path in place (indices 2..6 changed, length and index 0 unchanged).
    const movedInPlace = original.map((m, i) =>
      i >= 2 && i <= 6 ? { ...m, file_path: `/sub/${m.file_path.split('/').pop()}` } : m,
    )
    const res = layout.ensureLaidOut(movedInPlace, 250, 108)
    expect(res.rebuilt).toBe(true)
    expect(layout.positions.map((p) => p.key)).toEqual(movedInPlace.map((m) => m.file_path))
    assertNoLaneOverlap(layout, 4)

    // Reordered prefix with same length and same first item must also rebuild.
    const reordered = [...movedInPlace]
    const [a, b] = [reordered[10]!, reordered[30]!]
    reordered[10] = b
    reordered[30] = a
    const res2 = layout.ensureLaidOut(reordered, 250, 108)
    expect(res2.rebuilt).toBe(true)
    expect(layout.positions.map((p) => p.key)).toEqual(reordered.map((m) => m.file_path))
    assertNoLaneOverlap(layout, 4)
  })

  it('lays out 20,000 items incrementally and queries scroll slices fast', () => {
    const layout = new IncrementalMasonryLayout(5, 14)
    const items = makeItems(20_000)
    const t0 = performance.now()
    for (let loaded = 60; loaded <= 20_000; loaded += 60) {
      layout.ensureLaidOut(items.slice(0, loaded), 260, 108)
    }
    layout.ensureLaidOut(items, 260, 108)
    const t1 = performance.now()
    assertNoLaneOverlapSample(layout, 5)
    expect(layout.laidOutLength).toBe(20_000)

    const t2 = performance.now()
    for (let s = 0; s < 500; s++) {
      const entries = layout.visibleEntries((s / 500) * layout.totalHeightPx, 1200, 1400, 260)
      expect(entries.length).toBeGreaterThan(0)
      expect(entries.length).toBeLessThan(250)
    }
    const t3 = performance.now()
    expect(t1 - t0).toBeLessThan(3000)
    expect(t3 - t2).toBeLessThan(1000)
  })
})

function assertNoLaneOverlapSample(layout: IncrementalMasonryLayout, cols: number) {
  for (let c = 0; c < cols; c++) {
    let prevEnd = -1
    for (const p of layout.positions) {
      if (p.col !== c) continue
      expect(p.top).toBeGreaterThanOrEqual(prevEnd - 1e-6)
      prevEnd = p.top + p.size + 14
    }
  }
}
