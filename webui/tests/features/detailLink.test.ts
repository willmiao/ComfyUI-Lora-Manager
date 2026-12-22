import { describe, expect, it } from 'vitest'
import {
  adjacentModelPath,
  decodeLegacyModelHash,
  queryWithDetailModel,
  queryWithoutDetailModel,
  readDetailModelQuery,
} from '@/features/library/detailLink'

describe('detail deep links', () => {
  it('reads the SPA ?model= query, including repeated values', () => {
    expect(readDetailModelQuery({ model: '/m/a.safetensors' })).toBe('/m/a.safetensors')
    expect(readDetailModelQuery({ model: ['/m/a.safetensors', '/m/b.safetensors'] })).toBe('/m/a.safetensors')
    expect(readDetailModelQuery({ model: '  ' })).toBeNull()
    expect(readDetailModelQuery({})).toBeNull()
  })

  it('decodes legacy #model= hashes and ignores other hashes', () => {
    const path = '/models/loras/Flux.1 D/style/1.safetensors'
    expect(decodeLegacyModelHash(`#model=${encodeURIComponent(path)}`)).toBe(path)
    expect(decodeLegacyModelHash(`model=${encodeURIComponent(path)}`)).toBe(path)
    expect(decodeLegacyModelHash('#recipe=123')).toBeNull()
    expect(decodeLegacyModelHash('#model=')).toBeNull()
    expect(decodeLegacyModelHash('#model=%E0%A4%A')).toBeNull()
    expect(decodeLegacyModelHash('')).toBeNull()
  })

  it('adds and removes ?model= while preserving other query state', () => {
    const current = { ui: 'next', folder: 'Anime', q: 'cat', sort: 'name:asc' }
    expect(queryWithDetailModel(current, '/m/a.safetensors')).toEqual({
      ui: 'next',
      folder: 'Anime',
      q: 'cat',
      sort: 'name:asc',
      model: '/m/a.safetensors',
    })
    expect(queryWithDetailModel({ model: '/m/old.safetensors', ui: 'next' }, '/m/new.safetensors')).toEqual({
      ui: 'next',
      model: '/m/new.safetensors',
    })
    expect(queryWithoutDetailModel({ ...current, model: '/m/a.safetensors' })).toEqual(current)
    expect(queryWithoutDetailModel({})).toEqual({})
  })

  it('finds adjacent paths in the loaded order', () => {
    const paths = ['/m/a', '/m/b', '/m/c']
    expect(adjacentModelPath(paths, '/m/a', 'prev')).toBeNull()
    expect(adjacentModelPath(paths, '/m/a', 'next')).toBe('/m/b')
    expect(adjacentModelPath(paths, '/m/b', 'prev')).toBe('/m/a')
    expect(adjacentModelPath(paths, '/m/b', 'next')).toBe('/m/c')
    expect(adjacentModelPath(paths, '/m/c', 'next')).toBeNull()
    expect(adjacentModelPath(paths, '/m/missing', 'next')).toBeNull()
    expect(adjacentModelPath(paths, null, 'prev')).toBeNull()
  })
})
