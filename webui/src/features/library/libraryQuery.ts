import { computed } from 'vue'
import { useRoute, useRouter, type LocationQuery, type LocationQueryRaw } from 'vue-router'
import type { SortValue } from '@/api/types'
import { DEFAULT_SORT, normalizeSort } from '@/api/lora'
import { readBooleanPreference, readPreference, writePreference } from '@/runtime/storage'
import { readStorage, writeStorage } from '@/runtime/theme'
import { classicShapeToFilterPatch, filtersToClassicShape, parseLicenseParam, serializeLicenseMap, type TriState } from './filterState'
import { pageStorageKeys } from '@/lib/storageKeys'

export interface LibraryFilters {
  folder: string
  search: string
  sort: SortValue
  favoritesOnly: boolean
  updatesOnly: boolean
  recursive: boolean
  baseModels: string[]
  modelTypes: string[]
  tagInclude: string[]
  tagExclude: string[]
  tagLogic: 'any' | 'all'
  autoTagInclude: string[]
  autoTagExclude: string[]
  license: Record<string, TriState>
  /** Recipe library: LoRA availability facets and embedded-workflow flag. */
  loraAvail?: string[]
  hasWorkflow?: boolean
  /** View Local Versions (VLM) mode: CivitAI modelId to list all local versions of. */
  vlmModelId: string
  vlmBaseModel: string
  vlmLabel: string
}

export const LIBRARY_STATE_KEYS = [
  'folder', 'q', 'sort', 'fav', 'updates', 'rec', 'base_model',
  'model_type', 'tag_include', 'tag_exclude', 'tag_logic',
  'auto_tag_include', 'auto_tag_exclude', 'lic', 'vlm', 'vlm_base', 'vlm_name',
  'avail', 'wf',
] as const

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
  const loraAvail = queryStringArray(q.avail)
  const hasWorkflow = firstQueryString(q.wf) === '1' || firstQueryString(q.wf) === 'true'
  return {
    folder: firstQueryString(q.folder).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
    search: firstQueryString(q.q),
    sort: normalizeSort(firstQueryString(q.sort)),
    favoritesOnly: firstQueryString(q.fav) === '1' || firstQueryString(q.fav) === 'true',
    updatesOnly: firstQueryString(q.updates) === '1' || firstQueryString(q.updates) === 'true',
    recursive: !(recRaw === '0' || recRaw === 'false'),
    baseModels: queryStringArray(q.base_model),
    modelTypes: queryStringArray(q.model_type),
    tagInclude: queryStringArray(q.tag_include),
    tagExclude: queryStringArray(q.tag_exclude),
    tagLogic: firstQueryString(q.tag_logic) === 'all' ? 'all' : 'any',
    autoTagInclude: queryStringArray(q.auto_tag_include),
    autoTagExclude: queryStringArray(q.auto_tag_exclude),
    license: parseLicenseParam(queryStringArray(q.lic)),
    vlmModelId: firstQueryString(q.vlm).trim(),
    vlmBaseModel: firstQueryString(q.vlm_base).trim(),
    vlmLabel: firstQueryString(q.vlm_name).trim(),
    ...(loraAvail.length ? { loraAvail } : {}),
    ...(hasWorkflow ? { hasWorkflow: true } : {}),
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
  const setArr = (key: string, arr: string[]) => {
    if (arr.length) next[key] = arr.length === 1 ? arr[0] : [...arr]
  }
  setArr('base_model', merged.baseModels)
  setArr('model_type', merged.modelTypes)
  setArr('tag_include', merged.tagInclude)
  setArr('tag_exclude', merged.tagExclude)
  if (merged.tagLogic === 'all') next.tag_logic = 'all'
  setArr('auto_tag_include', merged.autoTagInclude)
  setArr('auto_tag_exclude', merged.autoTagExclude)
  setArr('lic', serializeLicenseMap(merged.license))
  setArr('avail', merged.loraAvail || [])
  if (merged.hasWorkflow) next.wf = '1'
  if (merged.vlmModelId) {
    next.vlm = merged.vlmModelId
    if (merged.vlmBaseModel) next.vlm_base = merged.vlmBaseModel
    if (merged.vlmLabel) next.vlm_name = merged.vlmLabel
  }
  return next
}

/**
 * Seed a bare `/loras` entry from the legacy localStorage preferences so the
 * user's last folder and sort survive the migration. Returns null when the
 * URL already carries library state (including deep links and back/forward).
 */
export function createInitialLibraryQuery(
  query: LocationQuery | Record<string, unknown>,
  pageType = 'loras',
): LocationQueryRaw | null {
  if (hasLibraryState(query)) return null
  const keys = pageStorageKeys(pageType)
  const savedFolder = readPreference(keys.folder, '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const defaultSort: SortValue = pageType === 'recipes' ? 'date:desc' : DEFAULT_SORT
  const savedSort = normalizeSort(readPreference(keys.sort, defaultSort))
  const recursive = readBooleanPreference(keys.recursive, true)
  let savedFilterPatch: Partial<LibraryFilters> = {}
  const rawFilters = readStorage(keys.filters)
  if (rawFilters) {
    try {
      savedFilterPatch = classicShapeToFilterPatch(JSON.parse(rawFilters))
    } catch {
      savedFilterPatch = {}
    }
  }
  return buildLibraryQuery(query, { folder: savedFolder, sort: savedSort, recursive, ...savedFilterPatch })
}

export function persistClassicFilters(filters: LibraryFilters, pageType = 'loras'): void {
  const snapshot = filtersToClassicShape(filters) as unknown as Record<string, unknown>
  writeStorage(pageStorageKeys(pageType).filters, JSON.stringify(snapshot))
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
    filters.modelTypes || [],
    filters.tagInclude || [],
    filters.tagExclude || [],
    filters.tagLogic || 'any',
    filters.autoTagInclude || [],
    filters.autoTagExclude || [],
    serializeLicenseMap(filters.license || {}),
    filters.loraAvail || [],
    Boolean(filters.hasWorkflow),
    filters.vlmModelId || '',
    filters.vlmBaseModel || '',
  ])
}

export function useLibraryRouteState(pageType = 'loras') {
  const route = useRoute()
  const router = useRouter()
  const keys = pageStorageKeys(pageType)
  const filters = computed(() => readLibraryFilters(route.query))

  async function update(patch: Partial<LibraryFilters>, options: { push?: boolean; sortKey?: string } = {}) {
    if (patch.folder !== undefined) {
      writePreference(keys.folder, patch.folder)
    }
    if (patch.sort !== undefined) {
      writePreference(options.sortKey || keys.sort, patch.sort)
    }
    if (patch.recursive !== undefined) {
      writePreference(keys.recursive, String(patch.recursive))
    }
    persistClassicFilters({ ...readLibraryFilters(route.query), ...patch }, pageType)
    const query = buildLibraryQuery(route.query, patch)
    const location = { path: route.path, query, hash: route.hash }
    // Folder/sort/filter selections are meaningful navigable states, so they
    // enter history (back/forward). Search typing uses replace to avoid one
    // history entry per keystroke.
    if (options.push) return router.push(location)
    return router.replace(location)
  }

  function setFolder(folder: string) {
    // Folder navigation exits View Local Versions (classic parity): keeping
    // civitai_model_id together with folder would intersect them and often show 0 cards.
    return update({ folder, vlmModelId: '', vlmBaseModel: '', vlmLabel: '' }, { push: true })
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
    writeStorage(keys.activePreset, '')
    return update(
      {
        search: '', favoritesOnly: false, updatesOnly: false, folder: '', sort: DEFAULT_SORT,
        baseModels: [], modelTypes: [], tagInclude: [], tagExclude: [], tagLogic: 'any',
        autoTagInclude: [], autoTagExclude: [], license: {}, vlmModelId: '', vlmBaseModel: '', vlmLabel: '',
        loraAvail: [], hasWorkflow: false,
      },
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
