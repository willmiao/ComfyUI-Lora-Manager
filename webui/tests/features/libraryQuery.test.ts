import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildLibraryQuery,
  createInitialLibraryQuery,
  firstQueryString,
  hasLibraryState,
  readLibraryFilters,
} from '@/features/library/libraryQuery'

beforeEach(() => {
  localStorage.clear()
})

describe('readLibraryFilters', () => {
  it('normalizes URL state and converts legacy boolean flags', () => {
    expect(
      readLibraryFilters({
        folder: '\\Flux.1 D\\style/',
        q: 'portrait',
        sort: 'name',
        fav: 'true',
        updates: '1',
      }),
    ).toEqual({
      folder: 'Flux.1 D/style',
      search: 'portrait',
      sort: 'name:asc',
      favoritesOnly: true,
      updatesOnly: true,
      recursive: true,
      baseModels: [],
      modelTypes: [],
      tagInclude: [],
      tagExclude: [],
      tagLogic: 'any' as const,
      autoTagInclude: [],
      autoTagExclude: [],
      license: {},
      vlmModelId: '',
      vlmBaseModel: '',
      vlmLabel: '',
    })
  })

  it('falls back to defaults for unknown sort and missing keys', () => {
    expect(readLibraryFilters({ sort: 'bogus' })).toEqual({
      folder: '',
      search: '',
      sort: 'name:asc',
      favoritesOnly: false,
      updatesOnly: false,
      recursive: true,
      baseModels: [],
      modelTypes: [],
      tagInclude: [],
      tagExclude: [],
      tagLogic: 'any' as const,
      autoTagInclude: [],
      autoTagExclude: [],
      license: {},
      vlmModelId: '',
      vlmBaseModel: '',
      vlmLabel: '',
    })
  })

  it('reads the first value of array query params', () => {
    expect(firstQueryString(['a', 'b'])).toBe('a')
    expect(firstQueryString([42])).toBe('')
    expect(firstQueryString(undefined)).toBe('')
    expect(firstQueryString('x')).toBe('x')
  })
})

describe('buildLibraryQuery', () => {
  it('sets/removes only library state while preserving unrelated params', () => {
    const current = {
      ui: 'next',
      model: '/models/a.safetensors',
      folder: 'Anime',
      q: 'cat',
      sort: 'name:asc',
      fav: '1',
      updates: '1',
    }
    const next = buildLibraryQuery(current, {
      folder: 'Flux.1 D/style',
      search: '  portrait  ',
      sort: 'size:desc',
      favoritesOnly: false,
      updatesOnly: true,
    })
    expect(next).toEqual({
      ui: 'next',
      model: '/models/a.safetensors',
      folder: 'Flux.1 D/style',
      q: 'portrait',
      sort: 'size:desc',
      updates: '1',
    })
  })

  it('omits empty search/folder and false toggles, always keeping a normalized sort', () => {
    const next = buildLibraryQuery(
      { folder: 'Anime', q: 'cat', fav: '1', updates: '1', sort: 'name:asc' },
      { folder: '', search: '   ', favoritesOnly: false, updatesOnly: false },
    )
    expect(next).toEqual({ sort: 'name:asc' })
  })

  it('preserves the sort and folder when patching only a search', () => {
    const next = buildLibraryQuery({ folder: 'Anime', sort: 'name:asc', ui: 'next' }, { search: 'face' })
    expect(next).toEqual({ folder: 'Anime', sort: 'name:asc', ui: 'next', q: 'face' })
  })
})

describe('createInitialLibraryQuery', () => {
  it('returns null when the URL already carries any library state', () => {
    expect(createInitialLibraryQuery({ sort: 'name:asc' })).toBeNull()
    expect(createInitialLibraryQuery({ q: 'x' })).toBeNull()
    expect(createInitialLibraryQuery({ folder: 'Anime' })).toBeNull()
    expect(createInitialLibraryQuery({ fav: '1' })).toBeNull()
    expect(hasLibraryState({ updates: '1' })).toBe(true)
  })

  it('seeds folder and sort from the legacy localStorage preferences', () => {
    localStorage.setItem('lora_manager_loras_activeFolder', 'Anime/style')
    localStorage.setItem('lora_manager_loras_sort', 'name')
    expect(createInitialLibraryQuery({ ui: 'next' })).toEqual({
      ui: 'next',
      folder: 'Anime/style',
      sort: 'name:asc',
    })
  })

  it('uses defaults when preferences are absent and preserves preview flag', () => {
    expect(createInitialLibraryQuery({ ui: 'next' })).toEqual({ ui: 'next', sort: 'name:asc' })
    expect(createInitialLibraryQuery({})).toEqual({ sort: 'name:asc' })
  })

  it('preserves unknown params such as ?model= when seeding a library entry', () => {
    expect(createInitialLibraryQuery({ ui: 'next', model: '/models/a.safetensors' })).toEqual({
      ui: 'next',
      model: '/models/a.safetensors',
      sort: 'name:asc',
    })
  })

  it('normalizes a stale/invalid stored sort and blank folder', () => {
    localStorage.setItem('lora_manager_loras_activeFolder', '')
    localStorage.setItem('lora_manager_loras_sort', 'nope')
    expect(createInitialLibraryQuery({})).toEqual({ sort: 'name:asc' })
  })

  it('reads legacy unprefixed keys when the prefixed key is missing', () => {
    localStorage.setItem('loras_activeFolder', 'Pony')
    localStorage.setItem('loras_sort', 'date')
    expect(createInitialLibraryQuery({})).toEqual({ folder: 'Pony', sort: 'date:desc' })
  })
})
