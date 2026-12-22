import { describe, expect, it } from 'vitest'
import {
  buildFolderTree,
  buildLoraListQuery,
  findFolder,
  folderAncestors,
  normalizeSort,
} from '@/api/lora'
import type { FolderIndexNode } from '@/api/types'

describe('buildLoraListQuery', () => {
  it('encodes the defaults the new library relies on', () => {
    const query = buildLoraListQuery({})
    expect(query.get('page')).toBe('1')
    expect(query.get('page_size')).toBe('60')
    expect(query.get('sort_by')).toBe('date:desc')
    expect(query.get('recursive')).toBe('true')
    expect(query.has('folder')).toBe(false)
    expect(query.has('search')).toBe(false)
  })

  it('appends repeated multi-value filter params for filters/presets/VLM', () => {
    const query = buildLoraListQuery({
      recursive: false,
      folder: '',
      base_model: ['FLUX.1 D', 'Pony'],
      tag_include: ['anime'],
      tag_exclude: ['nsfw'],
      tag_logic: 'all',
      auto_tag_include: ['I2V'],
      license_permission: ['merges:exclude'],
      credit_required: false,
      civitai_model_id: 667004,
    })
    expect(query.get('recursive')).toBe('false')
    expect(query.get('folder')).toBe('')
    expect(query.getAll('base_model')).toEqual(['FLUX.1 D', 'Pony'])
    expect(query.getAll('tag_include')).toEqual(['anime'])
    expect(query.getAll('tag_exclude')).toEqual(['nsfw'])
    expect(query.get('tag_logic')).toBe('all')
    expect(query.getAll('auto_tag_include')).toEqual(['I2V'])
    expect(query.getAll('license_permission')).toEqual(['merges:exclude'])
    expect(query.get('credit_required')).toBe('false')
    expect(query.get('civitai_model_id')).toBe('667004')
    expect(normalizeSort('random:12345')).toBe('random:12345')
  })

  it('caps page size and passes folder, filters and sort', () => {
    const query = buildLoraListQuery({
      page: 3,
      page_size: 500,
      sort_by: 'size:desc',
      folder: 'Illustrious/anime',
      favorites_only: true,
      update_available_only: true,
      group_by_model: true,
    })
    expect(query.get('page')).toBe('3')
    expect(query.get('page_size')).toBe('100')
    expect(query.get('folder')).toBe('Illustrious/anime')
    expect(query.get('favorites_only')).toBe('true')
    expect(query.get('update_available_only')).toBe('true')
    expect(query.get('group_by_model')).toBe('true')
  })

  it('sends an explicit search contract only when a search is present', () => {
    const empty = buildLoraListQuery({ search: '   ' })
    expect(empty.has('search')).toBe(false)
    expect(empty.has('search_filename')).toBe(false)

    const query = buildLoraListQuery({ search: ' portrait ', fuzzy: true })
    expect(query.get('search')).toBe('portrait')
    expect(query.get('fuzzy')).toBe('true')
    expect(query.get('search_filename')).toBe('true')
    expect(query.get('search_modelname')).toBe('true')
    expect(query.get('search_tags')).toBe('true')
    expect(query.get('search_creator')).toBe('false')
    expect(query.get('search_trigger_words')).toBe('false')
  })

  it('keeps an empty folder when recursive is off (root-level models only)', () => {
    const query = buildLoraListQuery({ folder: '', recursive: false })
    expect(query.get('recursive')).toBe('false')
    expect(query.has('folder')).toBe(true)
    expect(query.get('folder')).toBe('')
    const omitted = buildLoraListQuery({ folder: 'Anime', recursive: false })
    expect(omitted.get('folder')).toBe('Anime')
  })
})

describe('folder tree helpers', () => {
  const root: FolderIndexNode = {
    count: 9,
    folders: {
      Anime: {
        count: 5,
        folders: {
          anime: { count: 3, folders: {} },
          style: { count: 2, folders: {} },
        },
      },
      Flux: {
        count: 4,
        folders: {
          style: { count: 4, folders: {} },
        },
      },
    },
  }

  it('builds a path-aware nested folder tree with subtree counts', () => {
    const tree = buildFolderTree(root)
    expect(tree.map((node) => [node.path, node.count, node.children.length])).toEqual([
      ['Anime', 5, 2],
      ['Flux', 4, 1],
    ])
    expect(tree[0].children.map((node) => [node.path, node.count])).toEqual([
      ['Anime/anime', 3],
      ['Anime/style', 2],
    ])
    expect(tree[1].children[0].path).toBe('Flux/style')
  })

  it('handles missing or empty roots defensively', () => {
    expect(buildFolderTree(undefined)).toEqual([])
    expect(buildFolderTree({ count: 0, folders: {} })).toEqual([])
    expect(buildFolderTree(null)).toEqual([])
  })

  it('finds folders and computes ancestors', () => {
    const tree = buildFolderTree(root)
    expect(findFolder(tree, 'Anime/style')?.count).toBe(2)
    expect(findFolder(tree, 'Anime/missing')).toBeNull()
    expect(folderAncestors('Anime/anime/soft')).toEqual(['Anime', 'Anime/anime'])
    expect(folderAncestors('Anime')).toEqual([])
    expect(folderAncestors('')).toEqual([])
  })
})

describe('normalizeSort', () => {
  it('migrates legacy sort values and rejects unknown ones', () => {
    expect(normalizeSort('name')).toBe('name:asc')
    expect(normalizeSort('date')).toBe('date:desc')
    expect(normalizeSort('size')).toBe('size:desc')
    expect(normalizeSort('usage:asc')).toBe('usage:asc')
    expect(normalizeSort('published:desc')).toBe('published:desc')
    expect(normalizeSort('nonsense')).toBe('name:asc')
    expect(normalizeSort(null)).toBe('name:asc')
  })
})
