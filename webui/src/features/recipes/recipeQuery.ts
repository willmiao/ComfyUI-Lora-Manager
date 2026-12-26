import type { LocationQuery, LocationQueryRaw } from 'vue-router'
import type { RecipeAvailabilityFilter, RecipePageQuery } from './recipeTypes'

export const DEFAULT_RECIPE_SORT = 'date:desc'

export const RECIPE_SORT_VALUES = [
  'date:desc',
  'date:asc',
  'name:asc',
  'name:desc',
  'loras_count:desc',
  'loras_count:asc',
  'opened:desc',
] as const

export interface RecipeSortOption {
  value: string
  labelKey: string
}

export const RECIPE_SORT_OPTIONS: RecipeSortOption[] = [
  { value: 'date:desc', labelKey: 'recipes.controls.sort.dateDesc' },
  { value: 'date:asc', labelKey: 'recipes.controls.sort.dateAsc' },
  { value: 'name:asc', labelKey: 'recipes.controls.sort.nameAsc' },
  { value: 'name:desc', labelKey: 'recipes.controls.sort.nameDesc' },
  { value: 'loras_count:desc', labelKey: 'recipes.controls.sort.lorasCountDesc' },
  { value: 'loras_count:asc', labelKey: 'recipes.controls.sort.lorasCountAsc' },
  { value: 'opened:desc', labelKey: 'recipes.controls.sort.openedDesc' },
]

export function cleanRelativeFolder(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function asStringArray(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? raw.split(',') : []
  return list.map((item) => String(item).trim()).filter(Boolean)
}

export function readRecipeQuery(query: LocationQuery | Record<string, unknown>): RecipePageQuery {
  const rawSort = typeof query.sort === 'string' ? query.sort : ''
  const sort = (RECIPE_SORT_VALUES as readonly string[]).includes(rawSort) ? rawSort : DEFAULT_RECIPE_SORT
  const avail = asStringArray(query.avail).filter(
    (v): v is RecipeAvailabilityFilter => v === 'ready' || v === 'missing' || v === 'deleted',
  )
  return {
    search: typeof query.q === 'string' ? query.q.trim() : '',
    folder: cleanRelativeFolder(query.folder),
    recursive: query.rec !== '0',
    sort,
    favoritesOnly: query.fav === '1',
    baseModels: asStringArray(query.base_model),
    tagInclude: asStringArray(query.tag_include),
    avail: Array.from(new Set(avail)),
    hasWorkflow: query.wf === '1',
  }
}

export function buildRecipeQuery(
  current: LocationQuery | Record<string, unknown>,
  patch: Partial<RecipePageQuery>,
): LocationQueryRaw {
  const next: LocationQueryRaw = {}
  for (const [key, raw] of Object.entries(current)) {
    if (key === 'sort' || key === 'q' || key === 'folder' || key === 'rec' || key === 'fav' || key === 'base_model' || key === 'tag_include' || key === 'avail' || key === 'wf') continue
    if (typeof raw === 'string') next[key] = raw
    else if (Array.isArray(raw)) next[key] = raw.filter((item): item is string => typeof item === 'string')
  }
  const merged: RecipePageQuery = { ...readRecipeQuery(current), ...patch }
  if (merged.search.trim()) next.q = merged.search.trim()
  const folder = cleanRelativeFolder(merged.folder)
  if (folder) next.folder = folder
  if (!merged.recursive) next.rec = '0'
  if (merged.sort && merged.sort !== DEFAULT_RECIPE_SORT) next.sort = merged.sort
  if (merged.favoritesOnly) next.fav = '1'
  const arr = (key: string, values: string[]) => {
    if (values.length === 1) next[key] = values[0]!
    else if (values.length > 1) next[key] = [...values]
  }
  arr('base_model', merged.baseModels)
  arr('tag_include', merged.tagInclude)
  arr('avail', merged.avail)
  if (merged.hasWorkflow) next.wf = '1'
  return next
}

export function recipeActiveFilterCount(q: RecipePageQuery): number {
  return (
    (q.baseModels.length ? 1 : 0) +
    (q.tagInclude.length ? 1 : 0) +
    (q.avail.length ? 1 : 0) +
    (q.hasWorkflow ? 1 : 0)
  )
}

export function hasNarrowingRecipeFilter(q: RecipePageQuery): boolean {
  return recipeActiveFilterCount(q) > 0 || q.favoritesOnly || Boolean(q.search)
}

export function recipeListQueryParams(q: RecipePageQuery, page: number, pageSize: number): URLSearchParams {
  const params = new URLSearchParams()
  params.set('page', String(page))
  params.set('page_size', String(pageSize))
  params.set('sort_by', q.sort || DEFAULT_RECIPE_SORT)
  if (q.search) params.set('search', q.search)
  if (q.folder) params.set('folder', q.folder)
  params.set('recursive', q.recursive ? 'true' : 'false')
  if (q.baseModels.length) params.set('base_models', q.baseModels.join(','))
  if (q.favoritesOnly) params.set('favorite', 'true')
  for (const tag of q.tagInclude) params.append('tag_include', tag)
  if (q.avail.length) params.set('lora_availability', q.avail.join(','))
  if (q.hasWorkflow) params.set('has_workflow', 'true')
  return params
}

export function readRecipeDetailQueryId(query: LocationQuery | Record<string, unknown>): string {
  const raw = query.recipe
  return typeof raw === 'string' ? raw : ''
}

export function withRecipeDetailQuery(
  query: LocationQuery | Record<string, unknown>,
  id: string | null,
): LocationQueryRaw {
  const next: LocationQueryRaw = {}
  for (const [key, raw] of Object.entries(query)) {
    if (key === 'recipe') continue
    if (typeof raw === 'string') next[key] = raw
    else if (Array.isArray(raw)) next[key] = raw.filter((item): item is string => typeof item === 'string')
  }
  if (id) next.recipe = id
  return next
}
