import { computed } from 'vue'
import { useRoute, useRouter, type LocationQuery, type LocationQueryRaw } from 'vue-router'
import type { SortValue } from '@/api/types'
import { DEFAULT_SORT, normalizeSort } from '@/api/lora'
import { readBooleanPreference, readPreference, writePreference } from '@/runtime/storage'
import { STORAGE_KEYS } from '@/lib/storageKeys'

export interface LibraryFilters {
  folder: string
  search: string
  sort: SortValue
  favoritesOnly: boolean
  updatesOnly: boolean
  recursive: boolean
  baseModels: string[]
}

export const LIBRARY_STATE_KEYS = ['folder', 'q', 'sort', 'fav', 'updates', 'rec', 'base_model'] as const

export function firstQueryString(value: unknown): string {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : ''
  return typeof value === 'string' ? value : ''
}

export function queryStringArray(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : value !== undefined && value !== null ? [value] : []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

export function readLibraryFilters(query: LocationQuery | Record<string, unknown>): LibraryFilters {
  const q = query as Record<string, unknown>
  const recRaw = firstQueryString(q.rec).toLowerCase()
  return {
    folder: firstQueryString(q.folder).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
    search: firstQueryString(q.q),
    sort: normalizeSort(firstQueryString(q.sort)),
    favoritesOnly: firstQueryString(q.fav) === '1' || firstQueryString(q.fav) === 'true',
    updatesOnly: firstQueryString(q.updates) === '1' || firstQueryString(q.updates) === 'true',
    recursive: !(recRaw === '0' || recRaw === 'false'),
    baseModels: queryStringArray(q.base_model),
  }
}

export function hasLibraryState(query: LocationQuery | Record<string, unknown>): boolean {
  const q = query as Record<string, unknown>
  return LIBRARY_STATE_KEYS.some((key) => key in q)
}

export function buildLibraryQuery(
  current: LocationQuery | Record<string, unknown>,
  patch: Partial<LibraryFilters> = {},
): LocationQueryRaw {
  // Preserve unknown params (preview flag, future detail/modal keys), but keep
  // the library's own state normalized.
  const next: LocationQueryRaw = {}
  for (const [key, value] of Object.entries(current)) {
    if (typeof value === 'string') next[key] = value
    else if (Array.isArray(value)) next[key] = value.filter((item): item is string => typeof item === 'string')
  }
  for (const key of LIBRARY_STATE_KEYS) delete next[key]

  const merged: LibraryFilters = { ...readLibraryFilters(current), ...patch }
  if (merged.folder) next.folder = merged.folder
  const search = merged.search.trim()
  if (search) next.q = search
  next.sort = normalizeSort(merged.sort)
  if (merged.favoritesOnly) next.fav = '1'
  if (merged.updatesOnly) next.updates = '1'
  if (merged.recursive === false) next.rec = '0'
  if (merged.baseModels.length) {
    next.base_model = merged.baseModels.length === 1 ? merged.baseModels[0] : [...merged.baseModels]
  }
  return next
}

/**
 * Seed a bare `/loras` entry from the legacy localStorage preferences so the
 * user's last folder and sort survive the migration. Returns null when the
 * URL already carries library state (including deep links and back/forward).
 */
export function createInitialLibraryQuery(query: LocationQuery | Record<string, unknown>): LocationQueryRaw | null {
  if (hasLibraryState(query)) return null
  const savedFolder = readPreference(STORAGE_KEYS.loraFolder, '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const savedSort = normalizeSort(readPreference(STORAGE_KEYS.loraSort, DEFAULT_SORT))
  const recursive = readBooleanPreference(STORAGE_KEYS.loraRecursive, true)
  return buildLibraryQuery(query, { folder: savedFolder, sort: savedSort, recursive })
}

export function filterKey(filters: LibraryFilters): string {
  return JSON.stringify([
    filters.folder,
    filters.search,
    filters.sort,
    filters.favoritesOnly,
    filters.updatesOnly,
    filters.recursive !== false,
    filters.baseModels || [],
  ])
}

export function useLibraryRouteState() {
  const route = useRoute()
  const router = useRouter()
  const filters = computed(() => readLibraryFilters(route.query))

  async function update(patch: Partial<LibraryFilters>, options: { push?: boolean } = {}) {
    if (patch.folder !== undefined) {
      writePreference(STORAGE_KEYS.loraFolder, patch.folder)
    }
    if (patch.sort !== undefined) {
      writePreference(STORAGE_KEYS.loraSort, patch.sort)
    }
    if (patch.recursive !== undefined) {
      writePreference(STORAGE_KEYS.loraRecursive, String(patch.recursive))
    }
    const query = buildLibraryQuery(route.query, patch)
    const location = { path: route.path, query, hash: route.hash }
    // Folder/sort/filter selections are meaningful navigable states, so they
    // enter history (back/forward). Search typing uses replace to avoid one
    // history entry per keystroke.
    if (options.push) return router.push(location)
    return router.replace(location)
  }

  function setFolder(folder: string) {
    return update({ folder }, { push: true })
  }

  function setSearch(search: string) {
    return update({ search })
  }

  function setSort(sort: SortValue) {
    return update({ sort }, { push: true })
  }

  function setFavoritesOnly(value: boolean) {
    return update({ favoritesOnly: value }, { push: true })
  }

  function setUpdatesOnly(value: boolean) {
    return update({ updatesOnly: value }, { push: true })
  }

  function setRecursive(value: boolean) {
    return update({ recursive: value }, { push: true })
  }

  function setBaseModels(models: string[]) {
    return update({ baseModels: models })
  }

  function clearSearch() {
    return update({ search: '' })
  }

  function resetFilters() {
    return update(
      { search: '', favoritesOnly: false, updatesOnly: false, folder: '', sort: DEFAULT_SORT, baseModels: [] },
      { push: true },
    )
  }

  return {
    filters,
    update,
    setFolder,
    setSearch,
    setSort,
    setFavoritesOnly,
    setUpdatesOnly,
    setRecursive,
    setBaseModels,
    clearSearch,
    resetFilters,
  }
}
