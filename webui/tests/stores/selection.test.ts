import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSelectionStore } from '@/stores/selection'

const IDS = ['/m/a', '/m/b', '/m/c', '/m/d', '/m/e']

describe('selection store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('starts outside bulk mode with an empty selection', () => {
    const store = useSelectionStore()
    expect(store.bulkMode).toBe(false)
    expect(store.count).toBe(0)
    expect(store.selected).toEqual([])
  })

  it('enters and exits bulk mode, clearing selection and anchor', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.toggle(IDS[0])
    expect(store.count).toBe(1)
    store.exitBulk()
    expect(store.bulkMode).toBe(false)
    expect(store.selected).toEqual([])
    expect(store.anchor).toBeNull()
    store.toggleBulk()
    expect(store.bulkMode).toBe(true)
    store.toggleBulk()
    expect(store.bulkMode).toBe(false)
  })

  it('a plain click toggles a card and sets the shift anchor', () => {
    const store = useSelectionStore()
    store.enterBulk()
    expect(store.activate(IDS[0], IDS)).toBe('toggle')
    expect(store.selected).toEqual([IDS[0]])
    expect(store.anchor).toBe(IDS[0])
    expect(store.isSelected(IDS[0])).toBe(true)
    store.activate(IDS[0], IDS)
    expect(store.selected).toEqual([])
    expect(store.anchor).toBe(IDS[0])
  })

  it('shift-click selects the inclusive range from the anchor', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.activate(IDS[0], IDS)
    expect(store.activate(IDS[3], IDS, true)).toBe('range')
    expect([...store.selected].sort()).toEqual([...IDS.slice(0, 4)].sort())
    // Anchor stays on the original plain-clicked card.
    expect(store.anchor).toBe(IDS[0])
  })

  it('shift-click on the anchor itself narrows to just the anchor instead of toggling it off', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.activate(IDS[1], IDS)
    store.activate(IDS[3], IDS, true)
    expect(store.selected).toEqual(IDS.slice(1, 4))
    expect(store.activate(IDS[1], IDS, true)).toBe('range')
    expect(store.selected).toEqual([IDS[1]])
    expect(store.anchor).toBe(IDS[1])
  })

  it('works when the shift target precedes the anchor', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.activate(IDS[3], IDS)
    store.activate(IDS[1], IDS, true)
    expect([...store.selected].sort()).toEqual([IDS[1], IDS[2], IDS[3]].sort())
  })

  it('re-derives the range from the same anchor on consecutive shift-clicks and drops outside selections', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.activate(IDS[0], IDS)
    store.activate(IDS[2], IDS, true)
    expect(store.selected).toEqual(IDS.slice(0, 3))
    store.activate(IDS[4], IDS, true)
    expect(store.selected).toEqual(IDS)
    store.activate(IDS[1], IDS, true)
    expect(store.selected).toEqual(IDS.slice(0, 2))

    // Demonstrate that a prior selection outside the new range is dropped.
    store.activate(IDS[0], IDS)
    store.activate(IDS[2], IDS, true)
    store.selectIds([IDS[4]])
    store.activate(IDS[1], IDS, true)
    expect(store.selected).toEqual(IDS.slice(0, 2))
  })

  it('falls back to a plain toggle when there is no usable anchor', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.activate(IDS[2], IDS, true)
    expect(store.selected).toEqual([IDS[2]])
    expect(store.anchor).toBe(IDS[2])
  })

  it('falls back to a toggle when the anchor is no longer in the loaded list', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.activate(IDS[0], IDS)
    const filtered = IDS.filter((id) => id !== IDS[0])
    store.activate(IDS[3], filtered, true)
    expect([...store.selected].sort()).toEqual([IDS[0], IDS[3]].sort())
    expect(store.anchor).toBe(IDS[3])
  })

  it('select-all-loaded adds every listed item without clearing prior selections', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.toggle(IDS[0])
    store.selectAllLoaded(IDS)
    expect([...store.selected].sort()).toEqual([...IDS].sort())
    store.clear()
    expect(store.selected).toEqual([])
    expect(store.anchor).toBeNull()
    expect(store.bulkMode).toBe(true)
  })

  it('supports removing one selection while keeping a valid anchor', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.selectAllLoaded(IDS.slice(0, 3))
    store.removeSelected(IDS[0])
    expect(store.selected).toEqual(IDS.slice(1, 3))
    expect(store.anchor).toBe(IDS[1])
  })

  it('selectAllMatching selects a lazy filter scope and resolves paths once', async () => {
    const store = useSelectionStore()
    store.enterBulk()
    const loadPaths = vi.fn().mockResolvedValue(IDS)
    store.selectAllMatching('key-a', 5, loadPaths)

    expect(store.allMatching).toBe(true)
    expect(store.scopeKey).toBe('key-a')
    expect(store.count).toBe(5)
    expect(store.isSelected('/m/unloaded.safetensors')).toBe(true)
    expect(loadPaths).not.toHaveBeenCalled()

    await expect(store.resolvePaths()).resolves.toEqual(IDS)
    await expect(store.resolvePaths()).resolves.toEqual(IDS)
    expect(loadPaths).toHaveBeenCalledTimes(1)

    store.toggle(IDS[1])
    expect(store.count).toBe(4)
    expect(store.isSelected(IDS[1])).toBe(false)
    await expect(store.resolvePaths()).resolves.toEqual([IDS[0], IDS[2], IDS[3], IDS[4]])

    store.clear()
    expect(store.allMatching).toBe(false)
    expect(store.count).toBe(0)
  })

  it('exiting bulk or selecting explicit ids drops the all-matching scope', () => {
    const store = useSelectionStore()
    store.enterBulk()
    store.selectAllMatching('key-a', 5, vi.fn().mockResolvedValue(IDS))
    store.selectIds([IDS[0]], false)
    expect(store.allMatching).toBe(false)
    expect(store.selected).toEqual([IDS[0]])
    expect(store.count).toBe(1)

    store.selectAllMatching('key-b', 5, vi.fn().mockResolvedValue(IDS))
    store.exitBulk()
    expect(store.allMatching).toBe(false)
    expect(store.count).toBe(0)
  })
})
