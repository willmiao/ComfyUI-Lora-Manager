import type { LocationQuery, LocationQueryRaw } from 'vue-router'

export const MODEL_QUERY_KEY = 'model'

function firstString(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    for (const entry of value) if (typeof entry === 'string') return entry
  }
  return ''
}

/** The model file path stored in `?model=` (absolute path, SPA deep link). */
export function readDetailModelQuery(query: LocationQuery): string | null {
  const value = firstString(query[MODEL_QUERY_KEY]).trim()
  return value || null
}

/**
 * Legacy deep links use `#model=<encoded absolute file_path>`. Keep them
 * working for bookmarks and external links while the SPA uses `?model=`.
 */
export function decodeLegacyModelHash(hash: string): string | null {
  if (!hash) return null
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  if (!raw.startsWith('model=')) return null
  const encoded = raw.slice('model='.length)
  if (!encoded) return null
  try {
    const decoded = decodeURIComponent(encoded).trim()
    return decoded || null
  } catch {
    return null
  }
}

export function queryWithDetailModel(query: LocationQuery, filePath: string): LocationQueryRaw {
  const next: LocationQueryRaw = {}
  for (const [key, value] of Object.entries(query)) {
    if (key === MODEL_QUERY_KEY || value === undefined || value === null) continue
    next[key] = value
  }
  next[MODEL_QUERY_KEY] = filePath
  return next
}

export function queryWithoutDetailModel(query: LocationQuery): LocationQueryRaw {
  const next: LocationQueryRaw = {}
  for (const [key, value] of Object.entries(query)) {
    if (key === MODEL_QUERY_KEY || value === undefined || value === null) continue
    next[key] = value
  }
  return next
}

/** Previous/next card in the currently loaded order; null at the ends. */
export function adjacentModelPath(
  orderedPaths: readonly string[],
  current: string | null | undefined,
  direction: 'prev' | 'next',
): string | null {
  if (!current) return null
  const index = orderedPaths.indexOf(current)
  if (index < 0) return null
  const target = index + (direction === 'prev' ? -1 : 1)
  return target >= 0 && target < orderedPaths.length ? orderedPaths[target] : null
}
