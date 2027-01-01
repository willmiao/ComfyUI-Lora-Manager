import { describe, expect, it } from 'vitest'
import type { FolderNode } from '@/api/types'
import {
  compareFolderPaths,
  filterNonEmptyFolderTree,
  mergeExtraFoldersIntoTree,
} from '@/features/library/folderActions'

function legacyMerge(nodes: FolderNode[], extraPaths: string[]): FolderNode[] {
  const compare = (a: FolderNode, b: FolderNode): number =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name)
  const clone = (list: FolderNode[]): FolderNode[] =>
    list.map((n) => ({ ...n, children: clone(n.children || []) })).sort(compare)
  const root = clone(nodes || [])
  const sorted = [...new Set((extraPaths || []).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b),
  )
  for (const rel of sorted) {
    const segs = rel.split('/').filter(Boolean)
    let list = root
    let curPath = ''
    for (const seg of segs) {
      curPath = curPath ? `${curPath}/${seg}` : seg
      let found = list.find((n) => n.path === curPath)
      if (!found) {
        found = { name: seg, path: curPath, count: 0, children: [] }
        list.push(found)
        list.sort(compare)
      }
      list = found.children
    }
  }
  return root
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
  }
  return value
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('mergeExtraFoldersIntoTree', () => {
  it('matches the legacy merge result and preserves counts without mutating inputs', () => {
    const base = deepFreeze([
      { name: 'Beta', path: 'Beta', count: 4, children: [
        { name: 'sub', path: 'Beta/sub', count: 2, children: [] },
      ] },
      { name: 'alpha', path: 'alpha', count: 3, children: [
        { name: 'C', path: 'alpha/C', count: 0, children: [] },
      ] },
      { name: 'éclair', path: 'éclair', count: 1, children: [] },
    ])
    const extras = [
      'Beta/sub/deep',
      'beta',
      'Alpha/new',
      'alpha/C',
      '/leading//double/trail/',
      'eclair',
      '模型/测试',
      '',
      '   ',
      'Beta/sub/deep',
    ]
    const result = mergeExtraFoldersIntoTree(base, extras)
    expect(result).toEqual(legacyMerge(base as FolderNode[], extras))
    expect(base[0].name).toBe('Beta')
    expect(result.find((n) => n.path === 'alpha')?.count).toBe(3)
    const upperAlpha = result.find((n) => n.name === 'Alpha')
    expect(upperAlpha?.children.find((n) => n.name === 'new')?.count).toBe(0)
  })

  it('handles nullish or empty extra paths identically to legacy', () => {
    const base: FolderNode[] = [
      { name: 'b', path: 'b', count: 1, children: [] },
      { name: 'a', path: 'a', count: 2, children: [] },
    ]
    expect(mergeExtraFoldersIntoTree(base, null)).toEqual(legacyMerge(base, []))
    expect(mergeExtraFoldersIntoTree(base, undefined)).toEqual(legacyMerge(base, []))
    expect(mergeExtraFoldersIntoTree([], new Set(['z/x', 'a']))).toEqual(legacyMerge([], ['z/x', 'a']))
  })

  it('matches legacy across randomized trees and extra paths', () => {
    const rand = mulberry32(1317)
    const names = ['a', 'B', 'Alpha', 'alpha', 'b', 'Z', 'é', 'e', '中', 'node 1', 'node+2']
    const pick = (arr: string[]) => arr[Math.floor(rand() * arr.length)]
    for (let trial = 0; trial < 40; trial++) {
      const build = (prefix: string, depth: number): FolderNode[] => {
        const count = Math.floor(rand() * 5)
        const nodes: FolderNode[] = []
        for (let i = 0; i < count; i++) {
          const name = `${pick(names)}-${i}`
          const path = prefix ? `${prefix}/${name}` : name
          nodes.push({
            name,
            path,
            count: Math.floor(rand() * 10),
            children: depth < 3 ? build(path, depth + 1) : [],
          })
        }
        return nodes
      }
      const base = build('', 0)
      const extras: string[] = []
      for (let i = 0; i < 80; i++) {
        const depth = 1 + Math.floor(rand() * 4)
        const segs = Array.from({ length: depth }, () => `${pick(names)}-${Math.floor(rand() * 6)}`)
        extras.push(segs.join('/'))
      }
      expect(mergeExtraFoldersIntoTree(base, extras)).toEqual(legacyMerge(base, extras))
    }
  })

  it('completes large wide-folder merges without per-insertion re-sorting (#1317)', () => {
    const base: FolderNode[] = []
    for (let i = 0; i < 2000; i++) {
      const name = `base-${String(i).padStart(5, '0')}`
      base.push({ name, path: name, count: 2, children: [] })
    }
    const extras: string[] = []
    for (let i = 0; i < 20000; i++) {
      const name = `pack-${String(i).padStart(5, '0')}`
      extras.push(name)
      for (let j = 0; j < 3; j++) extras.push(`${name}/sub-${j}`)
    }

    const start = performance.now()
    const merged = mergeExtraFoldersIntoTree(base, extras)
    const elapsed = performance.now() - start

    expect(elapsed).toBeLessThan(4000)
    expect(merged).toHaveLength(22000)
    for (let i = 1; i < merged.length; i++) {
      expect(compareFolderPaths(merged[i - 1].name, merged[i].name)).toBeLessThan(0)
    }
    const sample = merged.find((n) => n.name === 'pack-12345')!
    expect(sample.count).toBe(0)
    expect(sample.children.map((c) => c.name)).toEqual(['sub-0', 'sub-1', 'sub-2'])
    expect(filterNonEmptyFolderTree(merged)).toHaveLength(2000)
  }, 5000)
})
