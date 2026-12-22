import { beforeEach, describe, expect, it } from 'vitest'
import type { LoraModel } from '@/api/types'
import {
  KEEP_ALL,
  buildInitialKeepMap,
  chooseKeepPath,
  computeCleanupSummary,
  formatReclaimBytes,
  markedPathsForGroup,
  parseIgnoredHashes,
  readIgnoredDuplicateHashes,
  setGroupKeepSelection,
  sortDuplicateGroups,
  toggleIgnoredHash,
  writeIgnoredDuplicateHashes,
} from '@/features/duplicates/duplicatesModel'

const m = (path: string, size: number, modified: number, fileName?: string): LoraModel => ({
  file_path: path, file_name: fileName || path.split('/').pop()!, model_name: fileName || 'm',
  file_size: size, modified, sha256: 'a'.repeat(64), folder: '', preview_nsfw_level: 0,
} as LoraModel)

const groups = [
  { hash: 'h1', models: [m('/orig/long_style_v1.safetensors', 200, 100, 'long_style_v1.safetensors'), m('/a/copy1.safetensors', 200, 300, 'copy1.safetensors'), m('/a/copy2.safetensors', 200, 200, 'copy2.safetensors')] },
  { hash: 'h2', models: [m('/deep/folder/orig2.safetensors', 100, 500, 'orig2.safetensors'), m('/b.safetensors', 150, 400, 'b.safetensors')] },
]

describe('duplicatesModel pure helpers & safety invariants', () => {
  beforeEach(() => localStorage.clear())

  it('chooses keep per strategy deterministically', () => {
    expect(chooseKeepPath(groups[0]!.models, 'first')).toBe('/orig/long_style_v1.safetensors')
    expect(chooseKeepPath(groups[0]!.models, 'newest')).toBe('/a/copy1.safetensors')
    expect(chooseKeepPath(groups[1]!.models, 'largest')).toBe('/b.safetensors')
    expect(chooseKeepPath(groups[1]!.models, 'shortest_path')).toBe('/b.safetensors')
    expect(chooseKeepPath(groups[0]!.models, 'shortest_name')).toBe('/a/copy1.safetensors')
  })

  it('computes summary with at least 1 keep per group and exact marked bytes', () => {
    const map = buildInitialKeepMap(groups, 'first')
    expect(map.h1).toBe('/orig/long_style_v1.safetensors')
    const sum1 = computeCleanupSummary(groups, map, [])
    expect(sum1.totalGroups).toBe(2)
    expect(sum1.extraCopiesCount).toBe(3) // group1 2 extras + group2 1 extra
    expect(sum1.markedCount).toBe(3)
    expect(sum1.markedBytes).toBe(2 * 200 + 150)
    expect(sum1.potentialBytes).toBe(sum1.markedBytes)

    // Ignore group h2 -> excluded from marked cleanup
    const sumIgnored = computeCleanupSummary(groups, map, ['h2'])
    expect(sumIgnored.visibleGroups).toBe(1)
    expect(sumIgnored.ignoredGroupCount).toBe(1)
    expect(sumIgnored.markedCount).toBe(2)
    expect(sumIgnored.markedPaths).not.toContain('/deep/folder/orig2.safetensors')
  })

  it('never marks all group files for deletion even with stale keep path or KEEP_ALL', () => {
    const stale = setGroupKeepSelection({}, 'h1', '/nonexistent/path.safetensors')
    expect(markedPathsForGroup(groups[0]!, stale).length).toBe(2) // falls back to first model as keep
    const keepAll = setGroupKeepSelection({}, 'h1', KEEP_ALL)
    expect(markedPathsForGroup(groups[0]!, keepAll)).toEqual([])
  })

  it('sorts groups by marked bytes, count or hash without mutating input', () => {
    const map = buildInitialKeepMap(groups, 'first')
    const sorted = sortDuplicateGroups(groups, 'reclaim_desc', map)
    expect(sorted[0]!.hash).toBe('h1') // 400 marked bytes vs 100
    expect(sortDuplicateGroups(groups, 'hash', map)[0]!.hash).toBe('h1')
  })

  it('persists local ignored hashes robustly', () => {
    expect(parseIgnoredHashes('not json')).toEqual([])
    const t = toggleIgnoredHash([], 'abc')
    expect(t).toEqual(['abc'])
    writeIgnoredDuplicateHashes(t)
    expect(readIgnoredDuplicateHashes()).toEqual(['abc'])
    expect(toggleIgnoredHash(t, 'abc')).toEqual([])
    expect(formatReclaimBytes(0)).toBe('0 B')
  })
})
