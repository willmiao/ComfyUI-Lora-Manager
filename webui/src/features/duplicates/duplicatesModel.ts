import type { LoraModel } from '@/api/types'
import type { DuplicateGroup } from '@/api/lora'
import { formatFileSize } from '@/lib/format'
import { readStorage, writeStorage } from '@/runtime/theme'

/** Special keep-map selection meaning "keep every file in this group (mark 0 for deletion)". */
export const KEEP_ALL = '__KEEP_ALL__'

export type KeepStrategy = 'first' | 'newest' | 'largest' | 'shortest_path' | 'shortest_name'
export type GroupSortMode = 'reclaim_desc' | 'count_desc' | 'hash'

/** group.hash -> kept file_path (or KEEP_ALL). One keep target per group -> all other files marked. */
export type KeepMap = Record<string, string>

function tsOf(m: LoraModel): number {
  const mod = typeof m.modified === 'number' ? m.modified : Number(m.modified)
  if (Number.isFinite(mod) && mod > 0) return mod
  const civ = m.civitai as { updatedAt?: unknown } | undefined
  const parsed = civ?.updatedAt ? Date.parse(String(civ.updatedAt)) : 0
  return Number.isFinite(parsed) ? parsed : 0
}

export function chooseKeepPath(models: LoraModel[], strategy: KeepStrategy): string {
  if (!models.length) return ''
  if (strategy === 'first') return models[0]!.file_path
  let best = models[0]!
  for (let i = 1; i < models.length; i++) {
    const m = models[i]!
    if (strategy === 'newest' && tsOf(m) > tsOf(best)) best = m
    else if (strategy === 'largest' && Number(m.file_size || 0) > Number(best.file_size || 0)) best = m
    else if (strategy === 'shortest_path' && m.file_path.length < best.file_path.length) best = m
    else if (strategy === 'shortest_name' && (m.file_name || '').length < (best.file_name || '').length) best = m
  }
  return best.file_path
}

export function buildInitialKeepMap(groups: DuplicateGroup[], strategy: KeepStrategy): KeepMap {
  const map: KeepMap = {}
  for (const g of groups || []) {
    if (!g?.hash || !Array.isArray(g.models) || g.models.length < 2) continue
    map[g.hash] = chooseKeepPath(g.models, strategy)
  }
  return map
}

export function setGroupKeepSelection(keepMap: KeepMap, hash: string, selection: string): KeepMap {
  return { ...keepMap, [hash]: selection }
}

/** Pure safety rule: NEVER mark all files in a group for deletion. */
export function markedPathsForGroup(group: DuplicateGroup, keepMap: KeepMap): string[] {
  if (!group || !Array.isArray(group.models) || group.models.length < 2) return []
  const paths = group.models.map((m) => m.file_path)
  const sel = keepMap[group.hash]
  if (!sel || sel === KEEP_ALL) return []
  const validKeep = paths.includes(sel) ? sel : paths[0]!
  return paths.filter((p) => p !== validKeep)
}

export interface CleanupSummary {
  totalGroups: number
  visibleGroups: number
  ignoredGroupCount: number
  totalDuplicateModels: number
  extraCopiesCount: number
  markedCount: number
  markedBytes: number
  potentialBytes: number
  markedPaths: string[]
}

export function computeCleanupSummary(
  groups: DuplicateGroup[],
  keepMap: KeepMap,
  ignoredHashes: Iterable<string>,
): CleanupSummary {
  const ignored = new Set(ignoredHashes || [])
  const list = groups || []
  const visible = list.filter((g) => !ignored.has(g.hash))
  const defaultKeep = buildInitialKeepMap(list, 'first')

  let totalDuplicateModels = 0
  let extraCopiesCount = 0
  let markedCount = 0
  let markedBytes = 0
  let potentialBytes = 0
  const markedPaths: string[] = []

  for (const g of visible) {
    totalDuplicateModels += g.models.length
    extraCopiesCount += Math.max(0, g.models.length - 1)
    const defaultMarked = markedPathsForGroup(g, defaultKeep)
    for (const p of defaultMarked) {
      const model = g.models.find((m) => m.file_path === p)
      potentialBytes += Number(model?.file_size || 0)
    }
  }

  for (const g of list) {
    if (ignored.has(g.hash)) continue
    const marked = markedPathsForGroup(g, keepMap)
    for (const p of marked) {
      markedPaths.push(p)
      markedCount += 1
      const model = g.models.find((m) => m.file_path === p)
      markedBytes += Number(model?.file_size || 0)
    }
  }

  return {
    totalGroups: list.length,
    visibleGroups: visible.length,
    ignoredGroupCount: list.length - visible.length,
    totalDuplicateModels,
    extraCopiesCount,
    markedCount,
    markedBytes,
    potentialBytes,
    markedPaths,
  }
}

export function groupMarkedBytes(group: DuplicateGroup, keepMap: KeepMap): number {
  const marked = new Set(markedPathsForGroup(group, keepMap))
  return group.models.reduce((acc, m) => acc + (marked.has(m.file_path) ? Number(m.file_size || 0) : 0), 0)
}

export function sortDuplicateGroups(groups: DuplicateGroup[], mode: GroupSortMode, keepMap: KeepMap): DuplicateGroup[] {
  const list = [...(groups || [])]
  if (mode === 'hash') return list.sort((a, b) => a.hash.localeCompare(b.hash))
  if (mode === 'count_desc') return list.sort((a, b) => b.models.length - a.models.length)
  return list.sort((a, b) => groupMarkedBytes(b, keepMap) - groupMarkedBytes(a, keepMap))
}

export function toggleIgnoredHash(list: string[], hash: string): string[] {
  return list.includes(hash) ? list.filter((h) => h !== hash) : [...list, hash]
}

export const IGNORED_DUPLICATE_STORAGE_KEY = 'ignored_duplicate_hashes'

export function parseIgnoredHashes(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0))]
  } catch {
    return []
  }
}

export function readIgnoredDuplicateHashes(): string[] {
  return parseIgnoredHashes(readStorage(IGNORED_DUPLICATE_STORAGE_KEY))
}

export function writeIgnoredDuplicateHashes(hashes: string[]): void {
  writeStorage(IGNORED_DUPLICATE_STORAGE_KEY, JSON.stringify(hashes))
}

export function formatReclaimBytes(bytes: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const label = formatFileSize(bytes)
  return label && label !== '—' ? label : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
