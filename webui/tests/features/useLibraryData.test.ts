import { describe, expect, it } from 'vitest'
import { flattenModelPages, listParamsFor, searchOptionsKey } from '@/features/library/useLibraryData'
import type { LoraModel, ModelListResponse } from '@/api/types'
import type { LibraryFilters } from '@/features/library/libraryQuery'

const filters: LibraryFilters = {
  folder: 'Illustrious/anime',
  search: 'portrait',
  sort: 'date:desc',
  favoritesOnly: true,
  updatesOnly: false,
  recursive: true,
  baseModels: [],
  modelTypes: [],
  tagInclude: [],
  tagExclude: [],
  tagLogic: 'any',
  autoTagInclude: [],
  autoTagExclude: [],
  license: {},
  vlmModelId: '',
  vlmBaseModel: '',
  vlmLabel: '',
}

const searchOptions = {
  filename: true,
  modelname: false,
  tags: true,
  creator: false,
  triggerWords: true,
}

function model(filePath: string): LoraModel {
  return {
    model_name: filePath,
    file_name: filePath,
    file_path: filePath,
    folder: '',
  }
}

describe('listParamsFor', () => {
  it('maps URL filters and search prefs to the API list contract', () => {
    const params = listParamsFor(filters, 2, { group_by_model: true }, searchOptions)
    expect(params).toMatchObject({
      page: 2,
      page_size: 60,
      sort_by: 'date:desc',
      folder: 'Illustrious/anime',
      recursive: true,
      search: 'portrait',
      fuzzy: true,
      favorites_only: true,
      update_available_only: false,
      group_by_model: true,
      search_filename: true,
      search_modelname: false,
      search_tags: true,
      search_creator: false,
      search_trigger_words: true,
    })
  })

  it('keeps an empty folder for root and defaults group-by off', () => {
    const params = listParamsFor({ ...filters, folder: '', search: '', favoritesOnly: false }, 1)
    expect(params.folder).toBe('')
    expect(params.group_by_model).toBe(false)
    expect(params.search).toBe('')
  })

  it('passes recursive=false and base_model filters when non-default', () => {
    const params = listParamsFor(
      { ...filters, folder: '', recursive: false, baseModels: ['FLUX.1 D', 'Pony'] },
      1,
    )
    expect(params.recursive).toBe(false)
    expect(params.base_model).toEqual(['FLUX.1 D', 'Pony'])
  })
})

describe('flattenModelPages', () => {
  const page = (items: LoraModel[], pageNo = 1, totalPages = 2): ModelListResponse => ({
    items,
    total: 2,
    page: pageNo,
    page_size: 60,
    total_pages: totalPages,
  })

  it('returns an empty list when there are no pages', () => {
    expect(flattenModelPages(undefined)).toEqual([])
    expect(flattenModelPages([])).toEqual([])
  })

  it('flattens pages in order and removes duplicates caused by shifting pages', () => {
    const pages = [page([model('/m/a'), model('/m/b')], 1), page([model('/m/b'), model('/m/c')], 2)]
    expect(flattenModelPages(pages).map((item) => item.file_path)).toEqual(['/m/a', '/m/b', '/m/c'])
  })

  it('supports items without file_path using folder + file_name as the fallback key', () => {
    const a = { ...model(''), file_name: 'x', folder: 'Anime' }
    const b = { ...model(''), file_name: 'x', folder: 'Anime' }
    const pages = [page([a, b], 1, 1)]
    expect(flattenModelPages(pages)).toHaveLength(1)
  })
})

describe('searchOptionsKey', () => {
  it('changes whenever a search field toggle changes', () => {
    expect(searchOptionsKey(searchOptions)).toBe('true|false|true|false|true')
    expect(searchOptionsKey({ ...searchOptions, tags: false })).not.toBe(searchOptionsKey(searchOptions))
  })
})
