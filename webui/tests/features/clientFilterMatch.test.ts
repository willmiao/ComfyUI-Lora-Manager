import { describe, expect, it } from 'vitest'
import { matchesExactClientFilters } from '@/features/library/clientFilterMatch'
import type { LibraryFilters } from '@/features/library/libraryQuery'
import type { LoraModel } from '@/api/types'

const baseFilters: LibraryFilters = {
  folder: '', search: '', sort: 'name:asc', favoritesOnly: false, updatesOnly: false,
  recursive: true, baseModels: [], modelTypes: [], tagInclude: [], tagExclude: [], tagLogic: 'any',
  autoTagInclude: [], autoTagExclude: [], license: {}, vlmModelId: '', vlmBaseModel: '', vlmLabel: '',
}

const model = (patch: Partial<LoraModel> = {}): LoraModel => ({
  model_name: 'Test', file_name: 'test', file_path: '/m/test.safetensors', folder: '', favorite: false,
  ...patch,
} as LoraModel)

describe('matchesExactClientFilters', () => {
  it('never flags items based on fuzzy search or server-side tag filters', () => {
    const filters: LibraryFilters = {
      ...baseFilters, search: 'zzz-no-match', tagInclude: ['nonexistent-tag'], updatesOnly: true,
    }
    expect(matchesExactClientFilters(model(), filters)).toBe(true)
  })

  it('checks favoritesOnly with live favorite override', () => {
    const filters = { ...baseFilters, favoritesOnly: true }
    expect(matchesExactClientFilters(model({ favorite: false }), filters)).toBe(false)
    expect(matchesExactClientFilters(model({ favorite: false }), filters, true)).toBe(true)
    expect(matchesExactClientFilters(model({ favorite: true }), filters, false)).toBe(false)
  })

  it('checks base model membership without guessing when model base_model is missing', () => {
    const filters = { ...baseFilters, baseModels: ['Flux.1'] }
    expect(matchesExactClientFilters(model({ base_model: 'SDXL 1.0' }), filters)).toBe(false)
    expect(matchesExactClientFilters(model({ base_model: 'Flux.1' }), filters)).toBe(true)
    expect(matchesExactClientFilters(model({ base_model: null }), filters)).toBe(true)
  })

  it('checks folder path with recursive toggle and normalized separators', () => {
    const recursive = { ...baseFilters, folder: 'Anime', recursive: true }
    expect(matchesExactClientFilters(model({ folder: 'Anime/Sub' }), recursive)).toBe(true)
    expect(matchesExactClientFilters(model({ folder: 'Anime2' }), recursive)).toBe(false)
    expect(matchesExactClientFilters(model({ folder: 'Other' }), recursive)).toBe(false)

    const exact = { ...baseFilters, folder: 'Anime', recursive: false }
    expect(matchesExactClientFilters(model({ folder: 'Anime' }), exact)).toBe(true)
    expect(matchesExactClientFilters(model({ folder: 'Anime/Sub' }), exact)).toBe(false)
  })
})
