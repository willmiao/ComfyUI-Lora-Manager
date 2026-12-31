import type { AppSettings } from '@/api/types'
import { t } from '@/i18n'
import type { LibraryFilters } from './libraryQuery'

export type TriState = 'include' | 'exclude'

export interface ClassicFilterShape {
  baseModel: string[]
  tags: Record<string, TriState>
  autoTags: Record<string, TriState>
  modelTypes: string[]
  license: Record<string, TriState>
  tagLogic: 'any' | 'all'
}

export const EMPTY_WILDCARD_MARKER = '__EMPTY_WILDCARD_RESULT__'
export const NO_TAGS_FILTER_KEY = '__no_tags__'
export const AUTO_TAG_OPTIONS = ['I2V', 'T2V', 'TI2V', 'Lightning', 'Turbo'] as const

/**
 * Legacy `templates/components/header.html` renders the Model types section only
 * for `loras`, `checkpoints` and `other`. Legacy `FilterManager.createAutoTagFilters()`
 * inserts Auto Tags right after that section and returns early when it is absent,
 * so Auto Tags shares the exact same page visibility as Model types.
 */
export function supportsModelTypeFilters(apiPrefix: string | undefined): boolean {
  return apiPrefix === 'loras' || apiPrefix === 'checkpoints' || apiPrefix === 'other'
}

export const ADVANCED_LICENSE_KEYS = ['sellModel', 'genServices', 'merges', 'mergeRelicense'] as const
export const LORA_AVAILABILITY_OPTIONS = [
  { value: 'ready', labelKey: 'webui.recipes.availReady' },
  { value: 'missing', labelKey: 'webui.recipes.missingChip' },
  { value: 'deleted', labelKey: 'recipes.resources.deleted' },
] as const

export function cycleTriState(current?: TriState): TriState | undefined {
  if (!current) return 'include'
  if (current === 'include') return 'exclude'
  return undefined
}

export function triRecordFromArrays(include: string[], exclude: string[]): Record<string, TriState> {
  const out: Record<string, TriState> = {}
  for (const tag of include || []) if (tag) out[tag] = 'include'
  for (const tag of exclude || []) if (tag) out[tag] = 'exclude'
  return out
}

export function toggleTriTagArrays(
  include: string[],
  exclude: string[],
  tag: string,
): { include: string[]; exclude: string[] } {
  const record = triRecordFromArrays(include, exclude)
  const next = cycleTriState(record[tag])
  if (next) record[tag] = next
  else delete record[tag]
  return {
    include: Object.keys(record).filter((key) => record[key] === 'include'),
    exclude: Object.keys(record).filter((key) => record[key] === 'exclude'),
  }
}

export function serializeLicenseMap(license: Record<string, TriState>): string[] {
  return Object.entries(license || {})
    .filter(([, state]) => state === 'include' || state === 'exclude')
    .map(([key, state]) => `${key}:${state}`)
    .sort()
}

export function parseLicenseParam(values: string[]): Record<string, TriState> {
  const out: Record<string, TriState> = {}
  for (const entry of values || []) {
    const idx = entry.indexOf(':')
    if (idx <= 0) continue
    const key = entry.slice(0, idx)
    const state = entry.slice(idx + 1)
    if (!/^[A-Za-z_]+$/.test(key)) continue
    if (state === 'include' || state === 'exclude') out[key] = state
  }
  return out
}

export function licenseListQueryParams(license: Record<string, TriState>): {
  credit_required?: boolean
  allow_selling_generated_content?: boolean
  license_permission: string[]
} {
  const out: {
    credit_required?: boolean
    allow_selling_generated_content?: boolean
    license_permission: string[]
  } = { license_permission: [] }
  const map = license || {}
  if (map.noCredit === 'include') out.credit_required = false
  else if (map.noCredit === 'exclude') out.credit_required = true
  if (map.allowSelling === 'include') out.allow_selling_generated_content = true
  else if (map.allowSelling === 'exclude') out.allow_selling_generated_content = false
  for (const key of ADVANCED_LICENSE_KEYS) {
    const state = map[key]
    if (state === 'include' || state === 'exclude') out.license_permission.push(`${key}:${state}`)
  }
  return out
}

export function activeFilterCount(f: LibraryFilters): number {
  const licenseCount = Object.values(f.license || {}).filter((s) => s === 'include' || s === 'exclude').length
  return (
    (f.baseModels?.length || 0) +
    (f.tagInclude?.length || 0) +
    (f.tagExclude?.length || 0) +
    (f.autoTagInclude?.length || 0) +
    (f.autoTagExclude?.length || 0) +
    (f.modelTypes?.length || 0) +
    licenseCount +
    (f.loraAvail?.length || 0) +
    (f.hasWorkflow ? 1 : 0)
  )
}

/** Convert URL-shaped filters to classic `loras_filters` storage/preset shape. */
export function filtersToClassicShape(f: LibraryFilters): ClassicFilterShape {
  return {
    baseModel: (f.baseModels || []).filter((m) => m !== EMPTY_WILDCARD_MARKER),
    tags: triRecordFromArrays(f.tagInclude || [], f.tagExclude || []),
    autoTags: triRecordFromArrays(f.autoTagInclude || [], f.autoTagExclude || []),
    modelTypes: [...(f.modelTypes || [])],
    license: { ...(f.license || {}) },
    tagLogic: f.tagLogic === 'all' ? 'all' : 'any',
  }
}

function normalizeClassicTagMap(raw: unknown): Record<string, TriState> {
  const out: Record<string, TriState> = {}
  if (Array.isArray(raw)) {
    // Legacy array form defaults to include.
    for (const item of raw) if (typeof item === 'string' && item.trim()) out[item.trim()] = 'include'
    return out
  }
  if (!raw || typeof raw !== 'object') return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || !key.trim()) continue
    if (value === 'include' || value === 'exclude') out[key] = value
  }
  return out
}

/** Convert classic `loras_filters` / preset `filters` object into LibraryFilters patch. */
export function classicShapeToFilterPatch(raw: unknown): Partial<LibraryFilters> {
  if (!raw || typeof raw !== 'object') return {}
  const obj = raw as Record<string, unknown>
  const tags = normalizeClassicTagMap(obj.tags)
  const autoTags = normalizeClassicTagMap(obj.autoTags)
  const tagInclude = Object.keys(tags).filter((k) => tags[k] === 'include')
  const tagExclude = Object.keys(tags).filter((k) => tags[k] === 'exclude')
  const autoTagInclude = Object.keys(autoTags).filter((k) => autoTags[k] === 'include')
  const autoTagExclude = Object.keys(autoTags).filter((k) => autoTags[k] === 'exclude')
  const baseModels = Array.isArray(obj.baseModel)
    ? obj.baseModel.filter((m): m is string => typeof m === 'string' && Boolean(m.trim()) && m !== EMPTY_WILDCARD_MARKER)
    : []
  const modelTypes = Array.isArray(obj.modelTypes)
    ? obj.modelTypes.filter((m): m is string => typeof m === 'string' && Boolean(m.trim()))
    : []
  const license: Record<string, TriState> = {}
  if (obj.license && typeof obj.license === 'object') {
    for (const [key, value] of Object.entries(obj.license as Record<string, unknown>)) {
      if (value === 'include' || value === 'exclude') license[key] = value
    }
  }
  return {
    baseModels,
    tagInclude,
    tagExclude,
    tagLogic: obj.tagLogic === 'all' ? 'all' : 'any',
    autoTagInclude,
    autoTagExclude,
    modelTypes,
    license,
  }
}

/** One entry in the backend `filter_presets[page]` list stored in settings. */
export interface FilterPresetEntry {
  name: string
  filters: ClassicFilterShape
  createdAt?: number
}

export function validatePresetName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return t('toast.error.presetNameEmpty', {})
  if (trimmed.length > 30) {
    return t('toast.error.presetNameTooLong', { max: 30 })
  }
  if (/[<>'&]/.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return t('toast.error.presetNameInvalidChars', {})
  }
  return ''
}

export function readFilterPresets(
  settings: AppSettings | undefined,
  pageType = 'loras',
): FilterPresetEntry[] {
  const pageKey = pageType || 'loras'
  const raw = settings?.filter_presets as Record<string, unknown> | undefined
  const list = raw && Array.isArray(raw[pageKey]) ? raw[pageKey] : []
  const out: FilterPresetEntry[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.name !== 'string' || !rec.name) continue
    out.push({
      name: rec.name,
      filters:
        rec.filters && typeof rec.filters === 'object'
          ? (rec.filters as ClassicFilterShape)
          : filtersToClassicShape(emptyClassicInput()),
      createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : undefined,
    })
  }
  return out
}

function emptyClassicInput(): LibraryFilters {
  return {
    folder: '', search: '', sort: 'name:asc', favoritesOnly: false, updatesOnly: false,
    recursive: true, baseModels: [], tagInclude: [], tagExclude: [], tagLogic: 'any',
    autoTagInclude: [], autoTagExclude: [], modelTypes: [], license: {},
    vlmModelId: '', vlmBaseModel: '', vlmLabel: '',
  }
}

export function buildFilterPresetsSetting(
  settings: AppSettings | undefined,
  pageType: string,
  presets: FilterPresetEntry[],
): Record<string, unknown> {
  const pageKey = pageType || 'loras'
  const current = (settings?.filter_presets || {}) as Record<string, unknown>
  return { ...current, [pageKey]: presets.map((p) => ({ ...p })) }
}

export function upsertPresetEntry(list: FilterPresetEntry[], entry: FilterPresetEntry): FilterPresetEntry[] {
  const rest = list.filter((p) => p.name !== entry.name)
  return [...rest, entry]
}

export function removePresetEntry(list: FilterPresetEntry[], name: string): FilterPresetEntry[] {
  return list.filter((p) => p.name !== name)
}

export function presetEntryToPatch(entry: FilterPresetEntry, knownBaseModels: string[]): Partial<LibraryFilters> {
  const rawBase = Array.isArray(entry.filters?.baseModel) ? entry.filters.baseModel : []
  const hasWildcard = rawBase.some((m) => typeof m === 'string' && m.includes('*'))
  const patch = classicShapeToFilterPatch(entry.filters)
  if (hasWildcard) {
    patch.baseModels = expandBaseModelWildcards(rawBase, knownBaseModels)
  }
  return patch
}

export function expandBaseModelWildcards(patterns: string[], knownBaseModels: string[]): string[] {
  const out: string[] = []
  const add = (value: string) => { if (value && !out.includes(value)) out.push(value) }
  for (const pattern of patterns || []) {
    if (!pattern) continue
    if (!pattern.includes('*')) {
      add(pattern)
      continue
    }
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
    const re = new RegExp(`^${escaped}$`, 'i')
    for (const name of knownBaseModels || []) {
      if (re.test(name)) add(name)
    }
  }
  if (!out.length && (patterns || []).some((p) => p && p.includes('*'))) return [EMPTY_WILDCARD_MARKER]
  return out
}
