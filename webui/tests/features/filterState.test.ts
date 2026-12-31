import { describe, expect, it } from 'vitest'
import enCatalog from '../../../locales/en.json'
import { setI18nMessagesForTests } from '@/i18n'
import {
  activeFilterCount,
  buildFilterPresetsSetting,
  classicShapeToFilterPatch,
  cycleTriState,
  expandBaseModelWildcards,
  filtersToClassicShape,
  licenseListQueryParams,
  parseLicenseParam,
  presetEntryToPatch,
  readFilterPresets,
  serializeLicenseMap,
  toggleTriTagArrays,
  upsertPresetEntry,
  removePresetEntry,
  validatePresetName,
} from '@/features/library/filterState'
import type { LibraryFilters } from '@/features/library/libraryQuery'

const base: LibraryFilters = {
  folder: '', search: '', sort: 'name:asc', favoritesOnly: false, updatesOnly: false,
  recursive: true, baseModels: [], modelTypes: [], tagInclude: [], tagExclude: [], tagLogic: 'any',
  autoTagInclude: [], autoTagExclude: [], license: {}, vlmModelId: '', vlmBaseModel: '', vlmLabel: '',
}

describe('tri-state & filter state helpers', () => {
  it('cycles include -> exclude -> off', () => {
    expect(cycleTriState(undefined)).toBe('include')
    expect(cycleTriState('include')).toBe('exclude')
    expect(cycleTriState('exclude')).toBeUndefined()
  })

  it('toggles tag arrays mutually exclusively', () => {
    let s = toggleTriTagArrays([], [], 'anime')
    expect(s).toEqual({ include: ['anime'], exclude: [] })
    s = toggleTriTagArrays(s.include, s.exclude, 'anime')
    expect(s).toEqual({ include: [], exclude: ['anime'] })
    s = toggleTriTagArrays(s.include, s.exclude, 'anime')
    expect(s).toEqual({ include: [], exclude: [] })
  })

  it('maps classic tri-state tags, auto tags and license to API query params and back', () => {
    const license = parseLicenseParam(['noCredit:include', 'allowSelling:exclude', 'merges:exclude'])
    expect(license).toEqual({ noCredit: 'include', allowSelling: 'exclude', merges: 'exclude' })
    expect(serializeLicenseMap(license)).toEqual(['allowSelling:exclude', 'merges:exclude', 'noCredit:include'])
    expect(licenseListQueryParams(license)).toEqual({
      credit_required: false,
      allow_selling_generated_content: false,
      license_permission: ['merges:exclude'],
    })

    const f: LibraryFilters = {
      ...base,
      baseModels: ['FLUX.1 D'],
      tagInclude: ['anime', '__no_tags__'],
      tagExclude: ['nsfw'],
      tagLogic: 'all',
      autoTagInclude: ['I2V'],
      autoTagExclude: ['Turbo'],
      modelTypes: ['lora', 'dora'],
      license,
    }
    const classic = filtersToClassicShape(f)
    expect(classic.tags).toEqual({ anime: 'include', '__no_tags__': 'include', nsfw: 'exclude' })
    expect(classic.license.noCredit).toBe('include')
    const roundTrip = classicShapeToFilterPatch(classic)
    expect(roundTrip.tagInclude).toEqual(f.tagInclude)
    expect(roundTrip.tagExclude).toEqual(f.tagExclude)
    expect(roundTrip.autoTagExclude).toEqual(['Turbo'])
    expect(activeFilterCount(f)).toBe(1 + 2 + 1 + 1 + 1 + 2 + 3)
  })

  it('validates preset names per classic rules and upserts/removes', () => {
    setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    expect(validatePresetName('Flux dark')).toBe('')
    expect(validatePresetName('')).toBe('Preset name cannot be empty')
    expect(validatePresetName('a'.repeat(31))).toBe('Preset name must be 30 characters or less')
    expect(validatePresetName('bad<name>')).toBe('Preset name contains invalid characters')
    expect(validatePresetName('a&b')).toBe('Preset name contains invalid characters')

    setI18nMessagesForTests('zh-CN', {
      toast: {
        error: {
          presetNameEmpty: '预设名称不能为空',
          presetNameTooLong: '预设名称不能超过 {max} 个字符',
          presetNameInvalidChars: '预设名称包含无效字符',
        },
      },
    })
    try {
      expect(validatePresetName('  ')).toBe('预设名称不能为空')
      expect(validatePresetName('a'.repeat(31))).toBe('预设名称不能超过 30 个字符')
      expect(validatePresetName('a<b')).toBe('预设名称包含无效字符')
      expect(validatePresetName('合法名称')).toBe('')
    } finally {
      setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
    }

    const p1 = { name: 'One', filters: filtersToClassicShape(base) }
    let list = upsertPresetEntry([], p1)
    list = upsertPresetEntry(list, { name: 'One', filters: filtersToClassicShape({ ...base, tagLogic: 'all' }) })
    expect(list).toHaveLength(1)
    expect(list[0]!.filters.tagLogic).toBe('all')
    expect(removePresetEntry(list, 'One')).toHaveLength(0)
  })

  it('expands base model wildcards for presets including empty-wildcard marker', () => {
    expect(expandBaseModelWildcards(['Flux*'], ['FLUX.1 D', 'Flux.1 Schnell', 'Pony'])).toEqual(['FLUX.1 D', 'Flux.1 Schnell'])
    expect(expandBaseModelWildcards(['ZZZ*'], ['Pony'])).toEqual(['__EMPTY_WILDCARD_RESULT__'])
    expect(expandBaseModelWildcards(['SDXL*', 'Pony'], ['SDXL 1.0', 'Pony'])).toEqual(['SDXL 1.0', 'Pony'])
    const entry = {
      name: 'W',
      filters: filtersToClassicShape({ ...base, baseModels: ['Flux*'] }),
    }
    expect(presetEntryToPatch(entry, ['FLUX.1 D']).baseModels).toEqual(['FLUX.1 D'])
  })

  it('reads and writes presets per page without touching other pages', () => {
    const loraPreset = {
      name: 'LoraPreset',
      filters: filtersToClassicShape({ ...base, tagInclude: ['anime'] }),
      createdAt: 1,
    }
    const checkpointPreset = {
      name: 'CheckpointPreset',
      filters: filtersToClassicShape({ ...base, baseModels: ['SDXL 1.0'] }),
      createdAt: 2,
    }
    const settings = {
      filter_presets: {
        loras: [loraPreset],
        checkpoints: [checkpointPreset],
        embeddings: [],
      },
    }

    expect(readFilterPresets(settings, 'loras')).toEqual([loraPreset])
    expect(readFilterPresets(settings, 'checkpoints')).toEqual([checkpointPreset])
    expect(readFilterPresets(settings, 'workflows')).toEqual([])
    expect(readFilterPresets(undefined, 'loras')).toEqual([])

    const next = buildFilterPresetsSetting(settings, 'checkpoints', [checkpointPreset, loraPreset])
    expect(next.loras).toEqual([loraPreset])
    expect(next.checkpoints).toEqual([checkpointPreset, loraPreset])
    expect(next.embeddings).toEqual([])
    expect(buildFilterPresetsSetting(undefined, 'loras', [loraPreset])).toEqual({ loras: [loraPreset] })
  })
})
